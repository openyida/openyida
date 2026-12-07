'use strict';
const { t } = require('../core/i18n');
const { sessionIdentity } = require('./session-identity');
const { CliError } = require('../core/cli-error');
const { loadTokenSession, resolveTokenSession, isEnvTokenAuthMode, hasEnvTokenCredential, saveTokenSession, getAuthSelectionRevision } = require('./token-store');
const { detectRuntimeCapabilities } = require('../core/utils');
const { isQwenWorkWebRuntime } = require('../core/qwenwork-login-guidance');
const { exchangeQwenWorkCloudSession } = require('./qwenwork-cloud');
const { tokenLogin, tokenRefresh, isRefreshAuthRequired, getRefreshFailureDetails } = require('./token-auth');

function failure(code) {
  return new CliError(t('qwenwork.login_check_failed'), { code, details: {
    stage: 'authentication', owner: 'openyida',
    retryable: false,
    nextAction: code === 'QWENWORK_LOGIN_IDENTITY_MISMATCH'
      ? 'select_target_organization_in_host_then_retry' : 'retry_after_host_state_changes',
    output_visibility: 'internal',
  } });
}
function summary(ok, session = {}) { return { ok, status: ok ? 'ok' : 'not_logged_in', can_auto_use: ok, ...(ok ? sessionIdentity(session) : {}) }; }

const CLOUD_LOGIN_FALLBACK_ERRORS = new Set([
  'QWENWORK_CREDENTIAL_MISSING', 'QWENWORK_GATEWAY_MISSING', 'QWENWORK_CLOUD_CREDENTIAL_INVALID',
  'QWENWORK_CLOUD_HTTP_ERROR', 'QWENWORK_CLOUD_EXCHANGE_REJECTED',
  'QWENWORK_CLOUD_REQUEST_FAILED', 'QWENWORK_CLOUD_REQUEST_TIMED_OUT', 'QWENWORK_LOGIN_CHECK_FAILED',
]);

/** 云端免登失败后复用普通 OAuth；保留调用方的身份约束，校验通过后才保存。 */
async function loginCloudFallback(options, runtime, dependencies, cloudError) {
  const env = { ...(options.env || process.env) };
  for (const name of ['QWENWORK_AGENT_TOKEN', 'MULE_AGENT_TOKEN', 'AGENT_TOKEN']) { delete env[name]; }
  const oauthOptions = {
    ...options, env, persist: false,
    noBrowser: options.noBrowser || !runtime.capabilities?.desktop_shell,
  };
  let result;
  try {
    result = await (dependencies.login || tokenLogin)(oauthOptions);
    if (options.userId && result?.user_id !== options.userId) { throw failure('QWENWORK_LOGIN_IDENTITY_MISMATCH'); }
    if (!result || result.ok === false || !result.access_token || !await verify(result, options)) {
      throw failure('QWENWORK_LOGIN_FAILED');
    }
  } catch (error) {
    if (error.code === 'TOKEN_AUTH_REQUIRED' && error.details?.reason === 'oauth_target_identity_mismatch') {
      throw failure('QWENWORK_LOGIN_IDENTITY_MISMATCH');
    }
    if (error instanceof CliError && error.code === 'QWENWORK_LOGIN_IDENTITY_MISMATCH') { throw error; }
    // 保留云端的脱敏诊断，不回显 OAuth 异常中可能携带的授权参数或凭据。
    cloudError.details = { ...cloudError.details, oauth_fallback_failed: true };
    throw cloudError;
  }
  const saved = saveTokenSession(result, options);
  return summary(true, saved);
}

/** 只校验服务端状态；是否回退 OAuth 由调用方决定。 */
async function verify(session, options = {}) {
  if (!session || !session.access_token) { return false; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 15000);
  try {
    const response = await (options.fetch || globalThis.fetch)(`${session.base_url.replace(/\/$/, '')}/openapi/cli/v1/auth/status`, {
      headers: { authorization: `Bearer ${session.access_token}`, accept: 'application/json' },
      redirect: 'error', signal: controller.signal,
    });
    if ([401, 403].includes(response.status)) { await response.body?.cancel(); return false; }
    if (!response.ok) { await response.body?.cancel(); throw failure('QWENWORK_LOGIN_CHECK_FAILED'); }
    const reader = response.body?.getReader();
    if (!reader) { throw failure('QWENWORK_LOGIN_CHECK_FAILED'); }
    const chunks = []; let size = 0;
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        size += part.value.byteLength;
        if (size > 65536) { await reader.cancel(); throw failure('QWENWORK_LOGIN_CHECK_FAILED'); }
        chunks.push(part.value);
      }
    } finally { reader.releaseLock(); }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value.status !== 'ok' || value.can_auto_use !== true || value.auth_mode !== 'token') {
      if (['not_logged_in', 'invalid_access_token', 'token_expired', 'auth_required'].includes(value.status)) { return false; }
      throw failure('QWENWORK_LOGIN_CHECK_FAILED');
    }
    if (value.corp_id !== session.corp_id || value.user_id !== session.user_id ||
      (options.corpId && value.corp_id !== options.corpId) ||
      (options.userId && value.user_id !== options.userId)) { throw failure('QWENWORK_LOGIN_IDENTITY_MISMATCH'); }
    return true;
  } catch (error) {
    if (error instanceof CliError) { throw error; }
    throw failure('QWENWORK_LOGIN_CHECK_FAILED');
  } finally { clearTimeout(timer); }
}

/** 网页态优先消费宿主凭据，认证失败回退普通 OAuth；其他宿主保持原流程。 */
async function performQwenWorkLogin(options = {}, dependencies = {}) {
  options = { ...options, selectionRevision: getAuthSelectionRevision(options) };
  const env = options.env || process.env;
  const runtime = options.runtime || detectRuntimeCapabilities({ env });
  if (isQwenWorkWebRuntime(runtime) && !isEnvTokenAuthMode(env) && !hasEnvTokenCredential(env)) {
    if (options.checkOnly) {
      const session = loadTokenSession(options);
      if (options.hostLogin && session && !['qwenwork_cloud', 'qwenwork_desktop'].includes(session.credential_source)) {
        return summary(false);
      }
      return summary(await verify(session, options), session || {});
    }
    const selectedProfile = options.authProfile || options.profile || env.OPENYIDA_AUTH_PROFILE;
    const selectedSession = selectedProfile ? loadTokenSession(options) : null;
    if (selectedProfile && !selectedSession) { throw failure('AUTH_PROFILE_REQUIRED'); }
    // 已选择的独立 OAuth 身份优先于宿主免登；不把宿主组织覆盖到业务选择上。
    const localResolution = resolveTokenSession(options);
    const localSession = localResolution.session;
    if (!options.hostLogin && (localResolution.profile_resolution === 'project_pointer' || selectedProfile || options.corpId || options.userId) &&
        localSession && !['qwenwork_cloud', 'qwenwork_desktop'].includes(localSession.credential_source)) {
      if (await verify(localSession, options)) { return summary(true, localSession); }
      if (localSession.refresh_token) {
        const refreshed = await (dependencies.refresh || tokenRefresh)(options);
        if (await verify(refreshed, options)) { return summary(true, refreshed); }
      }
      throw failure('QWENWORK_LOGIN_REFRESH_FAILED');
    }
    const cloudOptions = {
      ...options,
      endpoint: options.endpoint || env.OPENYIDA_ENDPOINT || selectedSession?.base_url,
      corpId: options.corpId || env.OPENYIDA_AUTH_CORP_ID || selectedSession?.corp_id,
      userId: options.userId || env.OPENYIDA_AUTH_USER_ID || selectedSession?.user_id,
    };
    let session;
    try {
      session = await exchangeQwenWorkCloudSession(cloudOptions);
      if (!await verify(session, cloudOptions)) { throw failure('QWENWORK_LOGIN_CHECK_FAILED'); }
    } catch (error) {
      if (!CLOUD_LOGIN_FALLBACK_ERRORS.has(error.code)) { throw error; }
      return loginCloudFallback(cloudOptions, runtime, dependencies, error);
    }
    saveTokenSession(session, options);
    return summary(true, session);
  }
  const resolution = resolveTokenSession(options);
  if (resolution.status === 'profile_required') {
    // 受管桌面的身份由客户端绑定；历史 profile 歧义不能让状态检查跳过宿主签票。
    // 只返回未就绪，不选择凭据、发起 OAuth 或放宽显式身份约束。
    const hostCheck = options.checkOnly && runtime.tool === 'qwenwork' && runtime.subtype === 'qwenwork_desktop' &&
      /^[a-f0-9]{64}$/.test(env.QWENWORK_CLIENT_OPENYIDA_IDENTITY || '') &&
      ![options.authProfile, options.profile, options.corpId, options.userId,
        env.OPENYIDA_AUTH_PROFILE, env.OPENYIDA_AUTH_CORP_ID, env.OPENYIDA_AUTH_USER_ID].some(Boolean);
    if (hostCheck) { return summary(false); }
    throw failure('AUTH_PROFILE_REQUIRED');
  }
  if (runtime.tool === 'qwenwork' && resolution.status === 'profile_not_found' &&
    (options.corpId || options.userId || env.OPENYIDA_AUTH_CORP_ID || env.OPENYIDA_AUTH_USER_ID)) {
    throw failure('QWENWORK_LOGIN_IDENTITY_MISMATCH');
  }
  let session = loadTokenSession(options);
  if (options.hostLogin && session && !['qwenwork_cloud', 'qwenwork_desktop'].includes(session.credential_source)) {
    session = null;
  }
  if (session && options.endpoint && new URL(session.base_url).origin !== new URL(options.endpoint).origin) {
    session = null;
  }
  if (await verify(session, options)) { return summary(true, session); }
  if (options.checkOnly) { return summary(false); }
  if (session?.refresh_token) {
    try {
      const refreshed = await (dependencies.refresh || tokenRefresh)(options);
      if (refreshed && refreshed.ok !== false && refreshed.access_token) {
        if (await verify(refreshed, options)) { return summary(true, refreshed); }
      } else if (!isRefreshAuthRequired(refreshed)) { throw failure('QWENWORK_LOGIN_REFRESH_FAILED'); }
    } catch (error) {
      if (!isRefreshAuthRequired(error) && ![401, 403].includes(error.statusCode)) {
        if (error.code === 'TOKEN_REFRESH_FAILED' && error.details?.refreshFailure) {
          const refreshFailure = failure('QWENWORK_LOGIN_REFRESH_FAILED');
          refreshFailure.details.refreshFailure = getRefreshFailureDetails(error);
          throw refreshFailure;
        }
        if (error instanceof CliError) { throw error; }
        throw failure('QWENWORK_LOGIN_REFRESH_FAILED');
      }
    }
  }
  if (isEnvTokenAuthMode(env) || isQwenWorkWebRuntime(runtime)) { throw failure('QWENWORK_LOGIN_FAILED'); }
  const result = await (dependencies.login || tokenLogin)(options);
  if (!result || result.ok === false || !result.access_token || !await verify(result, options)) {
    throw failure('QWENWORK_LOGIN_FAILED');
  }
  return summary(true, result);
}

async function ensureQwenWorkLogin(options = {}, dependencies = {}) {
  try {
    const result = await performQwenWorkLogin(options, dependencies);
    return result.ok && (options.corpId || options.userId) ? { ...result, target_match: 'matched' } : result;
  } catch (error) {
    const terminal = failure(error instanceof CliError ? error.code : 'QWENWORK_LOGIN_FAILED');
    if (error instanceof CliError) {
      error.details = { ...terminal.details, ...error.details,
        retryable: false, nextAction: terminal.details.nextAction, output_visibility: 'internal' };
      throw error;
    }
    throw terminal;
  }
}

async function run(args, options = {}) {
  const result = await ensureQwenWorkLogin({ ...options, hostLogin: true, checkOnly: args.includes('--check-only') });
  if (args.includes('--json') && !args.includes('--quiet') && process.env.YIDA_QUIET !== '1') {
    console.log(JSON.stringify(result));
  }
  if (!result.ok) { process.exitCode = 1; }
  return result;
}
module.exports = { ensureQwenWorkLogin, run };
