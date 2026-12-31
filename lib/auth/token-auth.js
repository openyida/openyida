'use strict';

const { sessionIdentity } = require('./session-identity');

const http = require('http');
const https = require('https');
const { t } = require('../core/i18n');
const path = require('path');
const { createHash } = require('crypto');

const {
  DINGTALK_OAUTH_CLIENT_ID,
  DINGTALK_INTL_LOGIN_ORIGIN,
  getCurrentEnvConfig,
  normalizeBaseUrl,
  resolveEndpoint,
} = require('../core/env-manager');
const { getTraceHeaders } = require('../core/trace-context');
const { runDingtalkLoopback } = require('./oauth-loopback');
const { selectDingtalkLoginOrigin } = require('./dingtalk-login');
const {
  clearTokenSession,
  deleteUserAuthProfile,
  getTokenFilePath,
  getSandboxTokenFilePath,
  isEnvTokenAuthMode,
  listUserAuthProfiles,
  loadLocalTokenSession,
  loadSandboxTokenSession,
  loadTokenSession,
  loadUserProfileFile,
  maskToken,
  normalizeCorpName,
  resolveTokenSession,
  saveBusinessContext,
  saveTokenSession,
  authProfileRevision,
} = require('./token-store');
const { withProfileLock } = require('./profile-lock');
const { readManagedContext } = require('../agent/managed-context');
const { isCodexWindowsOAuth, finalizeStandaloneLogin } = require('./codex-windows');

const DEFAULT_AUTH_PATH_PREFIX = '/openapi/cli/v1/auth';
const DEFAULT_DEVICE_POLL_TIMEOUT_MS = 10 * 60 * 1000;
const TOKEN_REFRESH_PATH = `${DEFAULT_AUTH_PATH_PREFIX}/refresh`;
const REFRESH_AUTH_REQUIRED_STATUSES = new Set([
  'missing_refresh_token',
  'invalid_refresh_token',
  'token_not_issued',
]);
const SANDBOX_REFRESH_CODES = new Set([
  ...REFRESH_AUTH_REQUIRED_STATUSES, 'invalid_grant', 'service_unavailable',
  'server_error', 'temporarily_unavailable', 'refresh_timeout', 'refresh_interrupted',
  'sandbox_identity_changed',
]);

function stripTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function appendPath(baseUrl, path) {
  return `${stripTrailingSlash(baseUrl)}${path.startsWith('/') ? path : `/${path}`}`;
}

function getArgEndpoint(options = {}) {
  return options.endpoint ||
    (options.env && options.env.OPENYIDA_ENDPOINT) ||
    null;
}

function resolveTokenBaseUrl(options = {}) {
  const explicitEndpoint = getArgEndpoint(options);
  if (explicitEndpoint) {
    const baseUrl = normalizeBaseUrl(explicitEndpoint, null);
    if (!baseUrl) {
      throw new Error('invalid base_url: pass a valid --endpoint value');
    }
    return baseUrl;
  }

  const { config } = getCurrentEnvConfig(options.projectRoot);
  const env = options.env || process.env;
  const baseUrl = normalizeBaseUrl(env.OPENYIDA_ENDPOINT || config.baseUrl, null);
  if (!baseUrl) {
    throw new Error('missing base_url: pass --endpoint or set OPENYIDA_ENDPOINT');
  }
  return baseUrl;
}

function requestJson(method, url, body, headers = {}, options = {}) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const data = body === undefined || body === null ? null : Buffer.from(JSON.stringify(body));
    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const socketTimeoutMs = positiveNumber(options.timeoutMs, 0);
    let timeoutId = null;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      callback(value);
    };
    const resolveOnce = value => finish(resolve, value);
    const rejectOnce = error => finish(reject, error);

    const request = transport.request({
      method,
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      signal: options.signal,
      headers: {
        accept: 'application/json',
        ...getTraceHeaders(),
        ...headers,
        ...(data ? {
          'content-type': 'application/json',
          'content-length': data.length,
        } : {}),
      },
    }, (response) => {
      options.onResponseStatus?.(response.statusCode);
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', rejectOnce);
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let payload = null;
        if (text) {
          try {
            payload = JSON.parse(text);
          } catch {
            payload = { raw: text };
          }
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const location = response.headers && response.headers.location;
          const message = payload && payload.message
            ? payload.message
            : `http_${response.statusCode}${location ? `: ${location}` : ''}`;
          const error = new Error(message);
          error.statusCode = response.statusCode;
          error.payload = payload;
          error.headers = response.headers;
          error.location = location;
          rejectOnce(error);
          return;
        }
        resolveOnce(payload || {});
      });
    });

    if (socketTimeoutMs > 0) {
      // Node's socket timeout is reset by network activity, so it cannot enforce
      // the caller's wall-clock budget. Use an independent timer that also
      // covers response bodies which trickle data without ever completing.
      timeoutId = setTimeout(() => {
        const error = new Error('request timed out');
        error.code = 'request_timeout';
        rejectOnce(error);
        request.destroy(error);
      }, socketTimeoutMs);
    }

    request.on('error', rejectOnce);
    if (data) {
      request.write(data);
    }
    request.end();
  });
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function sanitizeRawTokenResponse(response) {
  if (!response || typeof response !== 'object') {
    return response;
  }
  const clone = Array.isArray(response) ? [...response] : { ...response };
  delete clone.access_token;
  delete clone.accessToken;
  delete clone.refresh_token;
  delete clone.refreshToken;
  if (clone.data && typeof clone.data === 'object') {
    clone.data = sanitizeRawTokenResponse(clone.data);
  }
  if (clone.content && typeof clone.content === 'object') {
    clone.content = sanitizeRawTokenResponse(clone.content);
  }
  return clone;
}

function getTokenPayload(response) {
  if (!response || typeof response !== 'object') {
    return response || {};
  }
  return response.data || response.content || response;
}

function isPersistEndpointEnabled() {
  return ['1', 'true', 'yes', 'on'].includes(
    String(process.env.OPENYIDA_PERSIST_ENDPOINT || '').trim().toLowerCase()
  );
}

function normalizeTokenResponse(response, baseUrl, clientId) {
  const data = getTokenPayload(response);
  // When OPENYIDA_PERSIST_ENDPOINT is enabled, keep the explicitly configured
  // endpoint in the token session instead of the business domain returned by
  // the auth service. This prevents the stored base_url from drifting to a
  // different host (e.g. after token refresh in pre-production environments).
  const envBaseUrl = isPersistEndpointEnabled()
    ? normalizeBaseUrl(process.env.OPENYIDA_ENDPOINT, null)
    : null;
  const resolvedBaseUrl = normalizeBaseUrl(
    envBaseUrl || data.base_url || data.baseUrl || baseUrl,
    baseUrl
  );
  return {
    ...sessionIdentity(data),
    auth_mode: 'token',
    credential_source: data.credential_source,
    status: data.status || 'ok',
    can_auto_use: true,
    message: data.message || data.errorMsg || response.errorMsg,
    token_type: data.token_type || data.tokenType || 'Bearer',
    access_token: data.access_token || data.accessToken,
    refresh_token: data.refresh_token || data.refreshToken,
    expires_in: data.expires_in || data.expiresIn,
    expires_at: data.expires_at || data.expiresAt,
    base_url: resolvedBaseUrl,
    client_id: data.client_id || data.clientId || clientId,
    corp_id: data.corp_id || data.corpId,
    corp_name: normalizeCorpName(data),
    user_id: data.user_id || data.userId,
    user_name: data.user_name || data.userName,
    open_user_id: data.open_user_id || data.openUserId,
    scope: data.scope,
    raw: sanitizeRawTokenResponse(response),
  };
}

function requireOkResponse(response) {
  const data = getTokenPayload(response);
  const status = data.status || data.code || response.status || response.code;
  if (typeof status === 'string' && status.startsWith('need_')) {
    return;
  }
  if (status && status !== 'ok' && status !== 'success' && status !== true && status !== 200) {
    const error = new Error(data.message || data.error || response.message || response.error || String(status));
    error.payload = response;
    throw error;
  }
  if (response && response.success === false) {
    const error = new Error(response.errorMsg || response.message || 'request_failed');
    error.payload = response;
    throw error;
  }
}

function createTokenAuthRequiredError(reason, sourceError, diagnostics, guidance = {}) {
  const { CliError } = require('../core/cli-error');
  const hostGuidance = !!guidance.missing_token_action;
  const nextStep = hostGuidance ? {
    missing_token_action: guidance.missing_token_action,
    next_step: guidance.next_step,
    next_step_commands: guidance.next_step_commands,
  } : {};
  return new CliError(
    hostGuidance
      ? `not_logged_in: ${guidance.next_step}`
      : 'not_logged_in: token auth is unavailable. Run openyida login first.',
    {
      code: 'TOKEN_AUTH_REQUIRED',
      details: {
        authMode: 'token',
        reason,
        ...(diagnostics ? { refreshFailure: diagnostics } : { sourceStatusCode: sourceError?.statusCode }),
        ...nextStep,
      },
    }
  );
}

function createAuthProfileSelectionError(status) {
  const reason = status.failure_reason || status.status;
  if (reason === 'auth_store_access_denied') {
    const { CliError } = require('../core/cli-error');
    return new CliError(t('login.storage_access_denied'), {
      code: 'AUTH_STORE_ACCESS_DENIED',
      details: { failure_reason: reason, retryable: false, nextAction: 'repair_auth_storage',
        next_step_commands: status.next_step_commands, storage_errors: status.storage_errors },
    });
  }
  if (status.missing_token_action || !['profile_required', 'profile_not_found'].includes(reason)) {return null;}
  const { CliError } = require('../core/cli-error');
  return new CliError(t(`common.auth_${reason}`), {
    code: reason === 'profile_required' ? 'AUTH_PROFILE_REQUIRED' : 'AUTH_PROFILE_NOT_FOUND',
    details: {
      authMode: 'token',
      status: reason,
      failure_reason: reason,
      auth_profile: status.auth_profile,
      candidate_count: status.candidate_count,
      candidates: status.candidates,
      next_step: status.next_step,
      next_step_commands: status.next_step_commands,
    },
  });
}

function createTokenRefreshFailedError(reason, sourceError, diagnostics) {
  const { CliError } = require('../core/cli-error');
  return new CliError(
    'token_refresh_failed: failed to refresh access token. Please retry later.',
    {
      code: 'TOKEN_REFRESH_FAILED',
      details: {
        authMode: 'token',
        reason,
        ...(diagnostics ? { refreshFailure: diagnostics } : { sourceStatusCode: sourceError?.statusCode }),
      },
    }
  );
}

function getRefreshFailureStatus(value) {
  if (!value || typeof value !== 'object') {
    return '';
  }
  const payload = value.payload && typeof value.payload === 'object'
    ? value.payload
    : value;
  const data = getTokenPayload(payload);
  return String(data.status || data.code || payload.status || payload.code || '').toLowerCase();
}

function getRefreshFailureDetails(failure, session) {
  const payload = failure?.payload || failure || {};
  const data = getTokenPayload(payload);
  const diagnostics = failure?.isCliError ? failure.details?.refreshFailure : undefined;
  const credentials = [session?.access_token, session?.refresh_token]
    .filter(value => typeof value === 'string' && value).map(value => value.toLowerCase());
  const codes = [
    diagnostics?.refreshErrorCode,
    data.status, data.code, data.errorCode, data.error_code, data.error,
    payload.status, payload.code, payload.errorCode, payload.error_code, payload.error,
    failure?.code === 'ABORT_ERR' ? 'refresh_timeout' : undefined,
    failure?.code === 'ECONNRESET' ? 'refresh_interrupted' : undefined,
  ].filter(value => typeof value === 'string').map(value => value.toLowerCase())
    .filter(value => SANDBOX_REFRESH_CODES.has(value) && !credentials.some(token => value.includes(token)));
  const status = failure?.statusCode ?? diagnostics?.refreshHttpStatus;
  const code = codes.find(value => REFRESH_AUTH_REQUIRED_STATUSES.has(value) || value === 'invalid_grant') || codes[0];
  return {
    refreshPath: TOKEN_REFRESH_PATH,
    ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { refreshHttpStatus: status } : {}),
    ...(code ? { refreshErrorCode: code } : {}),
  };
}

function isRefreshAuthRequired(value) {
  return (value?.isCliError && value.code === 'TOKEN_AUTH_REQUIRED' && value.details?.refreshFailure?.refreshPath === TOKEN_REFRESH_PATH) ||
    REFRESH_AUTH_REQUIRED_STATUSES.has(getRefreshFailureStatus(value));
}

async function tokenLogin(options = {}) {
  const external = require('./auth-provider');
  if (external.hasAuthProvider()) {
    return external.getAuthContext(options) || external.prepareAuthProvider(options);
  }
  const env = options.env || process.env;
  if (options.requirePersistence && options.persist !== false && isCodexWindowsOAuth(options)) {
    const status = tokenStatus(options);
    if (status.failure_reason === 'auth_store_access_denied') { return status; }
  }
  if (isEnvTokenAuthMode(env)) {
    const status = tokenStatus(options);
    if (status && status.can_auto_use) {
      return {
        ...status,
        ok: true,
        status: 'ok',
        can_auto_use: true,
        message: 'env token bootstrap credentials are already available; OAuth login was skipped',
      };
    }
    return {
      ...status,
      ok: false,
      auth_mode: 'token',
      auth_source: status && status.auth_source ? status.auth_source : 'env',
      auth_store: status && status.auth_store ? status.auth_store : 'env',
      status: status && status.status ? status.status : 'not_logged_in',
      can_auto_use: false,
      message: status && status.message
        ? status.message
        : 'env token bootstrap credential is missing. Ask the runtime to inject OPENYIDA_ACCESS_TOKEN or OPENYIDA_REFRESH_TOKEN.',
    };
  }

  const selectionRevision = require('./token-store').getAuthSelectionRevision(options);
  if (options.device) {
    const { isQwenWorkWebRuntime } = require('../core/qwenwork-login-guidance');
    const runtime = options.runtime || require('../core/utils').detectRuntimeCapabilities({ env });
    if (isQwenWorkWebRuntime(runtime)) {
      const organizationContext = {
        selectionRevision,
        corpId: options.corpId || env.OPENYIDA_AUTH_CORP_ID || null,
        userId: options.userId || env.OPENYIDA_AUTH_USER_ID || null,
        envHint: options.envHint || '',
        hostBinding: createHash('sha256').update(JSON.stringify([
          env.QWENWORK_AGENT_TOKEN || env.MULE_AGENT_TOKEN || env.AGENT_TOKEN || '',
          env.QWENWORK_GATEWAY_URL || env.MULE_GATEWAY_URL || '',
        ])).digest('hex'),
      };
      if (options.organizationContext && JSON.stringify(options.organizationContext) !== JSON.stringify(organizationContext)) {
        const { CliError } = require('../core/cli-error');
        throw new CliError(t('login.device_context_mismatch'), { code: 'DEVICE_CONTEXT_MISMATCH' });
      }
      options = { ...options, organizationContext };
      if (!options.deviceLocked) {
        const pendingPath = require('./oauth-device').getPendingFilePath(options);
        return withProfileLock(`device:${pendingPath}`, options, () => tokenLogin({ ...options, deviceLocked: true }));
      }
    }
  }
  const baseUrl = resolveTokenBaseUrl(options);
  const authBaseUrl = appendPath(baseUrl, DEFAULT_AUTH_PATH_PREFIX);
  const clientId = options.clientId || process.env.OPENYIDA_DINGTALK_CLIENT_ID || DINGTALK_OAUTH_CLIENT_ID;
  const scope = options.scope || process.env.OPENYIDA_DINGTALK_SCOPE || 'openid corpid';

  let response;
  if (options.device) {
    // Device Authorization Grant (RFC 8628): sandbox / headless login.
    const deviceMod = require('./oauth-device');

    if (options.deviceRequestOnly) {
      // Step 1: request device code, persist to disk, exit without polling.
      // The caller (agent/sandbox) will prompt the user to authorize in a
      // browser, then invoke Step 2 (--poll) in a separate process.
      const previous = options.organizationContext && deviceMod.loadPendingDeviceCode(options);
      const reusable = previous && previous.expiresAt > Date.now() && previous.authBaseUrl === authBaseUrl &&
        previous.clientId === clientId && previous.envHint === (options.envHint || '') &&
        JSON.stringify(previous.organizationContext) === JSON.stringify(options.organizationContext);
      const code = reusable ? previous : await deviceMod.requestDeviceCode({
        authBaseUrl,
        clientId,
        scope,
        envHint: options.envHint,
        timeoutMs: options.timeoutMs || env.OPENYIDA_OAUTH_TIMEOUT_MS,
      });
      const resolveUrl = (value) => {
        if (!value || /^https?:\/\//i.test(value)) {
          return value;
        }
        try {
          const origin = new URL(baseUrl).origin;
          return new URL(value, origin).toString();
        } catch {
          return value;
        }
      };
      const verificationUri = resolveUrl(code.verificationUri);
      const verificationUriComplete = resolveUrl(code.verificationUriComplete);
      const record = reusable ? previous : deviceMod.savePendingDeviceCode(
        { ...code, verificationUri, verificationUriComplete },
        { authBaseUrl, clientId, scope, envHint: options.envHint },
        options
      );
      const expiresIn = reusable ? Math.max(0, Math.ceil((record.expiresAt - Date.now()) / 1000)) : record.expiresIn;
      // Emit the same awaiting_verification event as the combined flow so
      // agent runtimes can parse one schema regardless of mode.
      if (options.onDeviceState) {
        options.onDeviceState({
          state: 'awaiting_verification',
          verificationUri,
          verificationUriComplete,
          userCode: code.userCode,
          expiresIn,
          interval: code.interval,
        });
      }
      if (!options.quiet) {
        process.stderr.write([
          '',
          t('login.device_title'),
          `  ${t('login.device_open')} ${verificationUriComplete}`,
          '',
        ].join('\n') + '\n');
      }
      return {
        ok: true,
        status: 'device_code_issued',
        can_auto_use: false,
        deviceCode: record.deviceCode,
        userCode: record.userCode,
        verificationUri,
        verificationUriComplete,
        expiresIn,
        expiresAt: record.expiresAt,
        message: 'device code issued; run "openyida login --device --poll" after browser authorization',
      };
    }

    if (options.devicePoll) {
      // Step 2: load persisted device code, poll until token or expiry.
      const pending = deviceMod.loadPendingDeviceCode(options);
      if (!pending) {
        return {
          ok: false,
          status: 'no_pending_device_code',
          can_auto_use: false,
          message: 'no pending device code found; run "openyida login --device --request-only" first',
        };
      }
      // Check if the device code has already expired.
      if (pending.expiresAt && Date.now() >= pending.expiresAt) {
        deviceMod.clearPendingDeviceCode(options);
        return {
          ok: false,
          status: 'device_code_expired',
          can_auto_use: false,
          message: 'pending device code has expired; request a new one',
        };
      }
      // A pending code belongs to the authorization context that issued it.
      // Do not redeem it under another environment/client and then persist the
      // token using the current command's unrelated profile metadata.
      if (pending.authBaseUrl !== authBaseUrl || pending.clientId !== clientId
        || (options.envHint && options.envHint !== pending.envHint)
        || JSON.stringify(pending.organizationContext) !== JSON.stringify(options.organizationContext)) {
        const { CliError } = require('../core/cli-error');
        throw new CliError(t('login.device_context_mismatch'), {
          code: 'DEVICE_CONTEXT_MISMATCH',
        });
      }
      const pollStartedAt = Date.now();
      const pollDeadline = Math.min(
        pollStartedAt + positiveNumber(
          options.timeoutMs || env.OPENYIDA_OAUTH_TIMEOUT_MS,
          DEFAULT_DEVICE_POLL_TIMEOUT_MS
        ),
        positiveNumber(pending.expiresAt, pollStartedAt + DEFAULT_DEVICE_POLL_TIMEOUT_MS)
      );
      response = await deviceMod.pollDeviceToken({
        authBaseUrl: pending.authBaseUrl,
        clientId: pending.clientId,
        deviceCode: pending.deviceCode,
        intervalMs: (pending.interval || 5) * 1000,
        deadline: pollDeadline,
        onState: options.onDeviceState,
      });
      deviceMod.clearPendingDeviceCode(options);
      requireOkResponse(response);
    } else {
      // Combined flow: request + poll in one process (original behavior).
      response = await deviceMod.runDeviceCodeFlow({
        authBaseUrl,
        clientId,
        scope,
        envHint: options.envHint,
        quiet: options.quiet,
        onState: options.onDeviceState,
        timeoutMs: options.timeoutMs || env.OPENYIDA_OAUTH_TIMEOUT_MS,
      });
      requireOkResponse(response);
    }
  } else {
    const loginOrigin = await selectDingtalkLoginOrigin({ ...options, baseUrl });
    const callback = await runDingtalkLoopback({
      clientId,
      loginOrigin,
      forceLogin: loginOrigin === DINGTALK_INTL_LOGIN_ORIGIN,
      scope,
      prompt: options.prompt,
      port: options.port,
      quiet: options.quiet,
      noBrowser: options.noBrowser,
      showAuthUrl: options.showAuthUrl,
      timeoutMs: options.timeoutMs,
    });

    response = await requestJson('POST', appendPath(authBaseUrl, '/dingtalk/token'), {
      code: callback.code,
      authCode: callback.authCode,
      redirectUri: callback.redirectUri,
      state: callback.state,
      clientId,
    });
    requireOkResponse(response);
  }

  const normalized = normalizeTokenResponse(response, baseUrl, clientId);
  if (!normalized.access_token) {
    return {
      ...normalized,
      ok: false,
      status: 'token_not_issued',
      can_auto_use: false,
      message: 'auth service did not return access_token',
    };
  }
  const selectedCorp = options.corpId || env.OPENYIDA_AUTH_CORP_ID;
  const selectedUser = options.userId || env.OPENYIDA_AUTH_USER_ID;
  if ((selectedCorp && selectedCorp !== normalized.corp_id) ||
      (selectedUser && selectedUser !== normalized.user_id)) {
    throw createTokenAuthRequiredError('oauth_target_identity_mismatch');
  }
  normalized.credential_source = 'dingtalk_oauth';
  if (options.verifySession && !await verifyTokenSession(normalized, options)) {
    throw createTokenAuthRequiredError('oauth_session_verification_failed');
  }
  // 调用方可先校验服务端状态，再提交认证档案与项目选择。
  if (options.persist === false) { return normalized; }
  const saved = saveTokenSession(normalized, { ...options, selectionRevision });
  if (options.verifySession) {
    const restored = loadTokenSession(options);
    if (!restored || restored.access_token !== saved.access_token || restored.corp_id !== saved.corp_id ||
        restored.user_id !== saved.user_id || restored.base_url !== saved.base_url) {
      throw createTokenAuthRequiredError('oauth_selection_unavailable');
    }
  }
  return finalizeStandaloneLogin(saved, options);
}

async function verifyTokenSession(normalized, options = {}) {
  let status;
  try {
    status = await requestJson('GET', appendPath(normalized.base_url, '/openapi/cli/v1/auth/status'),
      null, { authorization: `Bearer ${normalized.access_token}` },
      { signal: AbortSignal.timeout(Math.min(options.timeoutMs || 15000, 15000)) });
  } catch (error) {
    if ([401, 403].includes(error.statusCode)) { return false; }
    throw createTokenRefreshFailedError('oauth_session_verification_failed', null, {
      requestPath: '/openapi/cli/v1/auth/status',
      httpStatus: error.statusCode,
      status: error.code === 'ABORT_ERR' ? 'verification_timeout' : 'verification_request_failed',
    });
  }
  if (['not_logged_in', 'invalid_access_token', 'token_expired', 'auth_required'].includes(status?.status)) { return false; }
  if (!status || status.status !== 'ok' || status.can_auto_use !== true || status.auth_mode !== 'token' ||
      status.corp_id !== normalized.corp_id || status.user_id !== normalized.user_id) {
    throw createTokenAuthRequiredError('oauth_session_verification_failed');
  }
  return true;
}

function tokenStatus(options = {}) {
  const managed = readManagedContext(options.env || process.env);
  if (managed) {
    return {
      ok: true,
      auth_mode: 'token',
      auth_source: 'task_grant',
      auth_store: 'runtime_memory',
      auth_profile: '',
      persistence_scope: 'attempt',
      user_auth_store_writable: false,
      status: 'ok',
      can_auto_use: true,
      base_url: managed.baseUrl,
      corp_id: managed.corpId,
      user_id: managed.userId,
    };
  }
  const resolution = resolveTokenSession({ ...options, captureStoreErrors: isCodexWindowsOAuth(options) });
  if (resolution.failure_reason === 'auth_store_access_denied') {
    const failure = { ...resolution };
    delete failure.session;
    return failure;
  }
  const session = resolution.session;
  if (!session || (!session.access_token && !session.refresh_token)) {
    const env = options.env || process.env;
    const envTokenMode = isEnvTokenAuthMode(env);
    const hostGuidance = !!resolution.missing_token_action;
    const failureReason = hostGuidance ? 'not_found' : resolution.status;
    const status = {
      ok: false,
      auth_mode: 'token',
      auth_source: resolution.auth_source || (envTokenMode ? 'env' : undefined),
      auth_store: resolution.auth_store,
      auth_profile: resolution.auth_profile,
      status: failureReason === 'profile_required' ? 'profile_required' : 'not_logged_in',
      can_auto_use: false,
      failure_reason: envTokenMode ? 'env_token_missing' : failureReason,
      missing_token_action: resolution.missing_token_action,
      message: (hostGuidance ? undefined : resolution.message) || (envTokenMode
        ? 'env token bootstrap credential is missing. Ask the runtime to inject OPENYIDA_ACCESS_TOKEN or OPENYIDA_REFRESH_TOKEN.'
        : undefined),
      next_step: resolution.next_step || (envTokenMode
        ? 'Ask the runtime to inject OPENYIDA_ACCESS_TOKEN or OPENYIDA_REFRESH_TOKEN; stop until credentials are available.'
        : 'Run openyida login to add an auth profile.'),
      next_step_commands: resolution.next_step_commands,
      candidate_count: hostGuidance ? undefined : resolution.candidate_count,
      candidates: hostGuidance ? undefined : resolution.candidates,
      user_auth_store_writable: resolution.user_auth_store_writable,
      persistence_scope: resolution.persistence_scope,
      warning: resolution.warning,
    };
    if (!envTokenMode) {
      status.token_file = require('./token-store').getTokenFilePath(options);
    }
    return status;
  }
  if (!session.access_token && session.refresh_token) {
    return {
      ok: true,
      auth_mode: 'token',
      auth_source: session.auth_source,
      credential_source: session.credential_source || (resolution.profile_resolution === 'project_pointer' ? 'legacy_oauth' : undefined),
      auth_store: session.auth_store,
      auth_profile: session.auth_profile,
      persistence_scope: session.persistence_scope,
      user_auth_store_writable: session.user_auth_store_writable,
      warning: session.warning,
      status: 'ok',
      can_auto_use: true,
      refresh_token: maskToken(session.refresh_token),
      base_url: resolveEndpoint(session, options.projectRoot),
      corp_id: session.corp_id,
      corp_name: session.corp_name,
      user_id: session.user_id,
    };
  }
  return {
    // Local expiry metadata is advisory. Let the business endpoint decide
    // whether this access token must be refreshed.
    ok: true,
    auth_mode: 'token',
    auth_source: session.auth_source,
    credential_source: session.credential_source || (resolution.profile_resolution === 'project_pointer' ? 'legacy_oauth' : undefined),
    auth_store: session.auth_store,
    auth_profile: session.auth_profile,
    persistence_scope: session.persistence_scope,
    user_auth_store_writable: session.user_auth_store_writable,
    warning: session.warning,
    status: 'ok',
    can_auto_use: true,
    token_type: session.token_type,
    access_token: maskToken(session.access_token),
    refresh_token: maskToken(session.refresh_token),
    expires_at: session.expires_at ? new Date(session.expires_at).toISOString() : undefined,
    base_url: resolveEndpoint(session, options.projectRoot),
    ...sessionIdentity(session),
    corp_id: session.corp_id,
    corp_name: session.corp_name,
    user_id: session.user_id,
    user_name: session.user_name,
  };
}

function sandboxCredentialVersion(session) {
  if (!session?.access_token) {return null;}
  return createHash('sha256').update(JSON.stringify([
    session.access_token, session.refresh_token,
  ])).digest('hex');
}

async function tokenRefresh(options = {}) {
  const external = require('./auth-provider');
  if (external.hasAuthProvider()) {
    return external.prepareAuthProvider({ ...options, force: true });
  }
  const env = options.env || process.env;
  if (readManagedContext(env)) {throw createTokenAuthRequiredError('managed_task_grant_cannot_refresh');}
  let session;
  if (isCodexWindowsOAuth(options)) {
    const resolution = resolveTokenSession({ ...options, captureStoreErrors: true });
    if (resolution.failure_reason === 'auth_store_access_denied') {throw createAuthProfileSelectionError(resolution);}
    session = resolution.session;
  } else { session = loadTokenSession(options); }
  if (isEnvTokenAuthMode(env)) {
    const cacheFile = getSandboxTokenFilePath(options) || path.resolve(getTokenFilePath(options));
    const lockKey = `sandbox:${path.basename(cacheFile)}`;
    const rejectedVersion = options.rejectedCredentialVersion === undefined
      ? sandboxCredentialVersion(session)
      : options.rejectedCredentialVersion;
    // Coordinate using the same workspace cache that publishes the new credentials.
    return withProfileLock(lockKey, { ...options, authDir: path.dirname(cacheFile) }, async () => {
      const current = loadTokenSession(options);
      if (current?.access_token && sandboxCredentialVersion(current) !== rejectedVersion) {
        return current;
      }
      return tokenRefreshUnlocked(options, current);
    });
  }
  if (!session?.auth_profile) {
    return tokenRefreshUnlocked(options, session);
  }
  const profileId = session.auth_profile;
  const revision = authProfileRevision(profileId, options);
  return withProfileLock(profileId, options, async () => {
    const current = loadUserProfileFile(profileId, options);
    if (!current) {throw createTokenAuthRequiredError('profile_revoked');}
    // Reuse the result of a concurrent refresh instead of rotating twice.
    if (authProfileRevision(profileId, options) !== revision) {return current;}
    return tokenRefreshUnlocked(
      { ...options, authProfile: profileId, persistProfilePointer: false, refreshRevision: revision },
      { ...current, refresh_token: current.refresh_token || session.refresh_token }
    );
  });
}

async function tokenRefreshUnlocked(options, session) {
  if (!session || !session.refresh_token) {
    return {
      ok: false,
      auth_mode: 'token',
      auth_source: session && session.auth_source,
      status: 'missing_refresh_token',
      can_auto_use: false,
    };
  }

  // Token exchange follows the active environment endpoint, just like the
  // legacy login bootstrap. The response may return a different corp base_url
  // for business requests and generated application links.
  // 桌面会话沿用首次换票的可信 origin；刷新不受后续全局环境切换影响。
  const env = options.env || process.env;
  const envTokenMode = isEnvTokenAuthMode(env);
  const desktopSession = session.credential_source === 'qwenwork_desktop';
  const boundSession = desktopSession || ['dingtalk_oauth', 'legacy_oauth'].includes(session.credential_source);
  const authBaseUrlValue = boundSession ? session.base_url : resolveTokenBaseUrl({
    projectRoot: options.projectRoot,
    endpoint: options.endpoint,
    env: options.env,
  });
  const clientId = options.clientId || session.client_id || DINGTALK_OAUTH_CLIENT_ID;
  let response;
  let responseStatus;
  try {
    response = await requestJson('POST', appendPath(authBaseUrlValue, TOKEN_REFRESH_PATH), {
      refreshToken: session.refresh_token,
      clientId,
    }, {}, envTokenMode ? {
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
      onResponseStatus: status => { responseStatus = status; },
    } : undefined);
    requireOkResponse(response);
  } catch (error) {
    if (!envTokenMode) {throw error;}
    // The explicit auth refresh command also reaches this boundary. Keep the
    // response status and code without exposing the body, headers or message.
    error.statusCode ??= responseStatus;
    const diagnostics = getRefreshFailureDetails(error, session);
    const reason = diagnostics.refreshErrorCode;
    const refreshError = REFRESH_AUTH_REQUIRED_STATUSES.has(reason) || reason === 'invalid_grant'
      ? createTokenAuthRequiredError(reason, error, diagnostics)
      : createTokenRefreshFailedError('refresh_request_failed', error, diagnostics);
    refreshError.statusCode = error.statusCode;
    throw refreshError;
  }
  const data = getTokenPayload(response);
  const responseBusinessBaseUrl = data.base_url || data.baseUrl;
  if (desktopSession && responseBusinessBaseUrl !== undefined) {
    try {
      const value = new URL(responseBusinessBaseUrl);
      if (typeof responseBusinessBaseUrl !== 'string' || responseBusinessBaseUrl.length > 2048 || /\s/.test(responseBusinessBaseUrl) ||
        value.protocol !== 'https:' || value.username || value.password || value.pathname !== '/' || value.search || value.hash) { throw new Error(); }
    } catch { throw createTokenAuthRequiredError('refresh_origin_mismatch'); }
  }
  const businessBaseUrl = session.base_url || authBaseUrlValue;
  const corpId = data.corp_id || data.corpId || session.corp_id;
  const userId = data.user_id || data.userId || session.user_id;
  const inheritClassification = [data.identity_type, data.organization_type].every(value => value === undefined || value === null || value === '')
    && corpId === session.corp_id && userId === session.user_id;
  const normalized = normalizeTokenResponse({
    ...data,
    ...(inheritClassification ? sessionIdentity(session) : {}),
    corp_id: corpId,
    corp_name: data.corp_name || data.corpName || data.name || session.corp_name,
    user_id: userId,
    user_name: data.user_name || data.userName || session.user_name,
    refresh_token: data.refresh_token || data.refreshToken || session.refresh_token,
    credential_source: data.credential_source || session.credential_source,
  }, businessBaseUrl, clientId);
  if (!normalized.access_token) {
    if (envTokenMode) {
      return {
        ok: false,
        auth_mode: 'token',
        auth_source: session.auth_source,
        status: 'token_not_issued',
        can_auto_use: false,
        statusCode: responseStatus,
      };
    }
    return {
      ...normalized,
      ok: false,
      status: 'token_not_issued',
      can_auto_use: false,
      message: normalized.message || 'auth service did not return access_token',
    };
  }
  if (options.refreshRevision && authProfileRevision(session.auth_profile, options) !== options.refreshRevision) {
    throw createTokenAuthRequiredError('profile_changed_during_refresh');
  }
  if (session.auth_profile && (normalized.corp_id !== session.corp_id || normalized.user_id !== session.user_id)) {
    throw createTokenAuthRequiredError('profile_identity_changed_during_refresh');
  }
  if (envTokenMode && ['corp_id', 'user_id'].some(key => session[key] && session[key] !== normalized[key])) {
    const reason = 'sandbox_identity_changed';
    const diagnostics = getRefreshFailureDetails({ status: reason, statusCode: responseStatus }, session);
    throw createTokenAuthRequiredError(reason, undefined, diagnostics);
  }
  if (responseBusinessBaseUrl && normalized.corp_id) {
    try {
      saveBusinessContext({
        corp_id: normalized.corp_id,
        corp_name: normalized.corp_name,
        base_url: responseBusinessBaseUrl,
      }, options);
    } catch {
      // The refresh result remains usable in this process even when the
      // cross-process business context cache cannot be written.
    }
  }
  if (envTokenMode && ['env', 'project_legacy'].includes(session.auth_source)) {
    const saved = saveTokenSession({ ...normalized, auth_source: 'env' }, options);
    env.OPENYIDA_ACCESS_TOKEN = normalized.access_token;
    if (normalized.refresh_token) {
      env.OPENYIDA_REFRESH_TOKEN = normalized.refresh_token;
    }
    if (normalized.expires_at) {
      env.OPENYIDA_ACCESS_TOKEN_EXPIRES_AT = String(normalized.expires_at);
    }
    return saved;
  }
  return saveTokenSession(normalized, options);
}

async function revokeTokenSession(session) {
  if (!session || !session.refresh_token || !session.base_url) {
    return;
  }
  try {
    await requestJson('POST', appendPath(appendPath(session.base_url, DEFAULT_AUTH_PATH_PREFIX), '/logout'), {
      refreshToken: session.refresh_token,
    }, session.access_token ? {
      authorization: `${session.token_type || 'Bearer'} ${session.access_token}`,
    } : {});
  } catch {
    // Local logout should still clear the credential cache.
  }
}

function toLogoutProfileSummary(session = {}) {
  const summary = {
    auth_profile: session.auth_profile,
    corp_id: session.corp_id,
    corp_name: session.corp_name,
    user_id: session.user_id,
    user_name: session.user_name,
    auth_store: session.auth_store,
    last_used_at: session.last_used_at,
  };
  Object.keys(summary).forEach((key) => {
    if (summary[key] === undefined || summary[key] === null || summary[key] === '') {
      delete summary[key];
    }
  });
  return summary;
}

async function tokenLogout(options = {}) {
  const external = require('./auth-provider');
  if (external.hasAuthProvider()) { external.rejectAuthProviderOperation(); }
  const authProfile = options.authProfile || options.profile;
  const deleteAllProfiles = options.allProfiles === true || options.all === true;
  if (deleteAllProfiles) {
    const profiles = listUserAuthProfiles(options);
    const deletedProfiles = [];
    for (const profile of profiles) {
      await withProfileLock(profile.auth_profile, options, async () => {
        const current = loadUserProfileFile(profile.auth_profile, options);
        await revokeTokenSession(current);
        if (deleteUserAuthProfile(profile.auth_profile, options)) {deletedProfiles.push(toLogoutProfileSummary(current));}
      });
    }
    clearTokenSession(options);
    return {
      ok: true,
      auth_mode: 'token',
      status: 'logged_out',
      can_auto_use: false,
      auth_store: 'user',
      persistence_scope: 'user',
      deleted_profile_count: deletedProfiles.length,
      deleted_profiles: deletedProfiles,
      project_unbound: true,
    };
  }

  if (authProfile) {
    const deleted = await withProfileLock(authProfile, options, async () => {
      const profileSession = loadUserProfileFile(authProfile, options);
      await revokeTokenSession(profileSession);
      return deleteUserAuthProfile(authProfile, options);
    });
    clearTokenSession(options);
    return {
      ok: true,
      auth_mode: 'token',
      status: deleted ? 'logged_out' : 'profile_not_found',
      can_auto_use: false,
      auth_profile: authProfile,
      auth_store: 'user',
      persistence_scope: 'user',
      deleted_profile_count: deleted ? 1 : 0,
      project_unbound: true,
      message: deleted
        ? 'auth profile deleted'
        : 'auth profile not found; run openyida auth profiles to list available profiles',
    };
  }

  const legacySession = loadSandboxTokenSession(options) || loadLocalTokenSession(options);
  await revokeTokenSession(legacySession);
  clearTokenSession(options);
  return {
    ok: true,
    auth_mode: 'token',
    status: 'project_unbound',
    can_auto_use: false,
    deleted_profile_count: 0,
    project_unbound: true,
    message: 'current project auth pointer cleared; shared auth profiles were kept',
  };
}

async function getAccessToken(options = {}) {
  const sandbox = isEnvTokenAuthMode(options.env || process.env);
  const resolution = resolveTokenSession({ ...options, captureStoreErrors: isCodexWindowsOAuth(options) });
  let session = resolution.session;
  if (!session) {
    const selectionError = createAuthProfileSelectionError(resolution);
    if (selectionError) {throw selectionError;}
  }
  // Do not reject a token from local expiry metadata. The business endpoint is
  // the authority: requestWithAutoLogin refreshes only after it rejects the
  // access token, then retries with the newly persisted local session.
  if (session && !session.access_token && session.refresh_token) {
    try {
      session = await tokenRefresh({ ...options, rejectedCredentialVersion: null });
    } catch (error) {
      if (error.isCliError && error.details?.refreshFailure?.refreshPath === TOKEN_REFRESH_PATH) {throw error;}
      if (isRefreshAuthRequired(error)) {
        throw createTokenAuthRequiredError(
          getRefreshFailureStatus(error) || 'refresh_token_invalid',
          error,
          sandbox ? getRefreshFailureDetails(error) : undefined
        );
      }
      throw createTokenRefreshFailedError('refresh_request_failed', error, sandbox ? getRefreshFailureDetails(error) : undefined);
    }
    if (!session || session.ok === false || !session.access_token) {
      if (isRefreshAuthRequired(session)) {
        throw createTokenAuthRequiredError(
          getRefreshFailureStatus(session) || 'refresh_token_invalid',
          session,
          sandbox ? getRefreshFailureDetails(session) : undefined
        );
      }
      throw createTokenRefreshFailedError(
        getRefreshFailureStatus(session) || 'refresh_response_invalid',
        session,
        sandbox ? getRefreshFailureDetails(session) : undefined
      );
    }
  }
  if (session?.access_token) {
    if (options.onCredentialVersion && sandbox) {
      options.onCredentialVersion(sandboxCredentialVersion(session));
    }
    return session.access_token;
  }
  throw createTokenAuthRequiredError('not_logged_in', undefined, undefined, resolution);
}

module.exports = {
  tokenLogin,
  verifyTokenSession,
  tokenStatus,
  tokenRefresh,
  tokenLogout,
  getAccessToken,
  requestJson,
  normalizeTokenResponse,
  resolveTokenBaseUrl,
  isRefreshAuthRequired,
  getRefreshFailureDetails,
  createTokenAuthRequiredError,
  createTokenRefreshFailedError,
  getTokenPayload,
  createAuthProfileSelectionError,
};
