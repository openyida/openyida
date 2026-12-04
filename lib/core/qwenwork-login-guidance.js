'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { getCurrentEnvConfig, isYidaServiceHost, normalizeBaseUrl } = require('./env-manager');

const QWENWORK_HOST_LOGIN_ACTION = 'RUN_OPENYIDA_LOGIN_QWENWORK';
const QWENWORK_ENDPOINT_REQUIRED_ACTION = 'RESOLVE_QWENWORK_ENDPOINT';

function quote(value) {
  return /^[\w./:=-]+$/.test(value) ? value : `'${String(value).replace(/'/g, "'\\''")}'`;
}

function getWebLoginEndpoint(endpoint) {
  if (!endpoint) {return null;}
  try {
    const url = new URL(endpoint);
    const serviceHost = isYidaServiceHost(url.hostname) || url.hostname === 'yida.qwenwork.cn';
    return url.protocol === 'https:' && serviceHost && !url.username && !url.password && !url.port ? url.origin : null;
  } catch {
    return null;
  }
}

/** 从当前调用或同一安装前缀定位入口，不依赖模型重写 PATH。 */
function resolveExecutable(invoked = process.argv[1], packageRoot = path.resolve(__dirname, '../..')) {
  const usable = value => typeof value === 'string' && /^(?:\/|[a-z]:[\\/])/i.test(value)
    && /^[\w./:\\~-]+$/.test(value) && /^openyida(?:\.cmd|\.exe)?$/i.test(path.basename(value.replace(/\\/g, '/')));
  if (usable(invoked)) { return invoked.replace(/\\/g, '/'); }
  const candidates = [path.resolve(packageRoot, '../../../bin/openyida'), path.resolve(packageRoot, '../../openyida.cmd')];
  for (const candidate of candidates) {
    if (!usable(candidate) || !fs.existsSync(candidate)) { continue; }
    try {
      if (fs.realpathSync(candidate).startsWith(`${fs.realpathSync(packageRoot)}${path.sep}`)) { return candidate.replace(/\\/g, '/'); }
    } catch { /* 不可用入口不扩展到其他安装目录。 */ }
  }
  return 'openyida';
}

function buildQwenWorkLoginInvocation(options = {}) {
  const executable = resolveExecutable(options.executablePath, options.packageRoot);
  const isWeb = options.subtype === 'qwenwork_web';
  const configuredEndpoint = isWeb && !options.endpoint
    ? normalizeBaseUrl(getCurrentEnvConfig(options.projectRoot).config.baseUrl)
    : null;
  const endpoint = isWeb ? getWebLoginEndpoint(options.endpoint || configuredEndpoint) : null;
  return {
    command: isWeb && !endpoint ? null
      : `${executable} login --qwenwork${options.endpoint && endpoint ? ` --endpoint ${quote(endpoint)}` : ''} --json`,
    required_runtime: { tool: 'qwenwork', subtype: isWeb ? 'qwenwork_web' : 'qwenwork_desktop' },
    execution: 'command',
    preserve_command_verbatim: true,
    output_visibility: 'internal',
    success_next_step: 'continue_business_operation_silently',
    failure_next_step: 'stop_dependent_operations_and_request_minimal_user_action',
    max_attempts: 1,
    result_policy: 'preserve_final_json_and_process_exit_code_without_head_tail_or_success_masking',
    organization_policy: 'use_current_host_organization_unless_user_explicitly_selects_another',
  };
}

function buildQwenWorkLoginRecommendation(invocation) {
  if (!invocation.command) {
    return {
      missing_token_action: QWENWORK_ENDPOINT_REQUIRED_ACTION,
      next_step: 'Confirm the approved HTTPS YiDA endpoint before signing in with QwenWork.',
      next_step_commands: [],
    };
  }
  return {
    missing_token_action: QWENWORK_HOST_LOGIN_ACTION,
    next_step: `Run the recommended command and wait to sign in to the current QwenWork organization: ${invocation.command}`,
    next_step_commands: [invocation.command],
  };
}

function isQwenWorkWebRuntime(runtime) {
  return runtime?.tool === 'qwenwork' && runtime?.subtype === 'qwenwork_web';
}

/** Explicit organization authorization runs in the user's browser, not the sandbox. */
function buildDeviceOrganizationLogin(options = {}) {
  const context = [['--endpoint', options.endpoint], ['--client-id', options.clientId],
    ['--env-hint', options.envHint], ['--corp-id', options.corpId], ['--user-id', options.userId]]
    .filter(([, value]) => value).map(([flag, value]) => ` ${flag} ${quote(value)}`).join('');
  return {
    mode: 'device_code',
    request_command: `openyida login --device --request-only${context} --json`,
    poll_command: `openyida login --device --poll${context} --json`,
    browser_owner: 'user',
    url_source: 'verificationUriComplete',
    completion_signal: 'poll_process_exit_and_final_json',
    preserve_context: ['endpoint', 'client_id', 'env_hint', 'corp_id', 'user_id'],
  };
}
module.exports = {
  QWENWORK_ENDPOINT_REQUIRED_ACTION,
  QWENWORK_HOST_LOGIN_ACTION,
  buildQwenWorkLoginInvocation,
  buildQwenWorkLoginRecommendation,
  getWebLoginEndpoint,
  isQwenWorkWebRuntime,
  buildDeviceOrganizationLogin,
};
