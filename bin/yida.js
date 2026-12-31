#!/usr/bin/env node
/**
 * openyida - 宜搭命令行工具
 *
 * 安装：npm install -g openyida
 * 用法：openyida <命令> [参数]（别名：yida）
 *
 * 命令清单维护在 lib/core/command-manifest.js，供 help 和 agent JSON 共用。
 */

'use strict';

const { version: currentVersion } = require('../package.json');
const { t } = require('../lib/core/i18n');
const { warn } = require('../lib/core/chalk');
const {
  CliError,
  isCliError,
  shouldUseStructuredErrorOutput,
  toErrorPayload,
} = require('../lib/core/cli-error');
const { COMMAND_GROUPS, buildCommandManifest, findCommandSuggestion } = require('../lib/core/command-manifest');
const { initTraceContext, filterTraceCliArgs } = require('../lib/core/trace-context');

const invocationArgs = filterTraceCliArgs(process.argv.slice(2));
const command = invocationArgs[0];
const args = invocationArgs.slice(1);
const rawArgs = invocationArgs.slice(1);
const { beginCommandReceipt } = require('../lib/agent/command-receipt');
let commandReceipt;

function shouldUseEnvManagement(argsList) {
  const subCommand = argsList[0];
  return !!subCommand && subCommand !== '--json';
}

function printHelp() {
  const RESET   = '\x1b[0m';
  const BOLD    = '\x1b[1m';
  const DIM     = '\x1b[2m';
  const CYAN    = '\x1b[36m';
  const GREEN   = '\x1b[32m';
  const YELLOW  = '\x1b[33m';

  const SEP = `${DIM}${'─'.repeat(60)}${RESET}`;

  /**
   * 渲染一组命令列表。
   * @param {string} groupTitle - 分组标题
   * @param {Array<[string, string]>} commands - [命令, 描述] 数组
   */
  function renderGroup(groupTitle, commands) {
    console.log(`\n  ${BOLD}${CYAN}${groupTitle}${RESET}`);
    const maxCmdLen = Math.max(...commands.map(([cmd]) => cmd.length));
    const padWidth = Math.min(maxCmdLen + 2, 50);
    for (const [cmd, desc] of commands) {
      if (cmd.length >= padWidth) {
        console.log(`    ${GREEN}${cmd}${RESET}`);
        console.log(`      ${DIM}${desc}${RESET}`);
      } else {
        console.log(`    ${GREEN}${cmd.padEnd(padWidth)}${RESET}${DIM}${desc}${RESET}`);
      }
    }
  }

  // ── 标题 ──
  console.log('');
  console.log(`  ${BOLD}${CYAN}OpenYida${RESET} ${DIM}v${currentVersion}${RESET}`);
  console.log(`  ${DIM}${t('help.subtitle')}${RESET}`);
  console.log(`  ${DIM}"We are on the verge of the Singularity"${RESET}`);
  console.log('');
  console.log(`  ${YELLOW}${t('help.usage')}${RESET}  openyida <command> [args...]`);
  console.log(`  ${DIM}${t('help.alias')}${RESET}  yida`);
  console.log(`  ${DIM}--session-id <id>${RESET}  ${t('cli.session_id_option')}`);
  console.log(SEP);

  for (const group of COMMAND_GROUPS) {
    renderGroup(
      t(group.titleKey),
      group.commands
        .filter(entry => !entry.hidden)
        .map(entry => [entry.usage, t(entry.descriptionKey)])
    );
  }

  // ── 快速上手 ──
  console.log(SEP);
  console.log(`\n  ${BOLD}${CYAN}${t('help.quickstart_title')}${RESET}`);
  console.log(`    ${DIM}${RESET} openyida login`);
  console.log(`    ${DIM}${RESET} openyida create-app "${t('help.quickstart_app_name')}"`);
  console.log(`    ${DIM}${RESET} openyida create-form create APP_XXX "${t('help.quickstart_form_name')}" .cache/openyida/forms/fields.json`);
  console.log('');
  console.log(`  ${DIM}${t('help.docs')} https://demo.aliwork.com/o/openyida/helpCenter  ·  https://github.com/openyida/openyida${RESET}`);
  console.log('');
}

/**
 * 检测是否首次运行（安装后第一次执行 openyida 命令）。
 * 通过 ~/.openyida/first-run-done 标记文件判断。
 * 若是首次运行，打印新手引导并写入标记文件。
 */
function handleFirstRunGuide() {
  const os = require('os');
  const path = require('path');
  const fs = require('fs');

  const OPENYIDA_DIR = path.join(os.homedir(), '.openyida');
  const FIRST_RUN_FLAG = path.join(OPENYIDA_DIR, 'first-run-done');

  // 已运行过，跳过引导
  if (fs.existsSync(FIRST_RUN_FLAG)) {return;}

  // 写入标记，避免重复展示
  try {
    fs.mkdirSync(OPENYIDA_DIR, { recursive: true });
    fs.writeFileSync(FIRST_RUN_FLAG, new Date().toISOString(), 'utf8');
  } catch {
    // 写入失败不影响主流程
  }

  const RESET   = '\x1b[0m';
  const BOLD    = '\x1b[1m';
  const DIM     = '\x1b[2m';
  const CYAN    = '\x1b[36m';
  const GREEN   = '\x1b[32m';
  const YELLOW  = '\x1b[33m';
  const BLUE    = '\x1b[34m';
  const MAGENTA = '\x1b[35m';
  const BG_CYAN = '\x1b[46m';
  const WHITE   = '\x1b[37m';

  const SEP = `${DIM}${'─'.repeat(60)}${RESET}`;

  console.log('');
  console.log(`${BG_CYAN}${WHITE}${BOLD}${t('cli.first_run_title')}${RESET}`);
  console.log(SEP);
  console.log(t('cli.first_run_welcome', `${GREEN}${BOLD}`, RESET));
  console.log('');
  console.log(`${BOLD}${CYAN}${t('cli.first_run_way1_title')}${RESET}`);
  console.log(t('cli.first_run_way1_desc'));
  console.log('');
  console.log(`  ${YELLOW}${t('cli.first_run_prompt1')}${RESET}`);
  console.log(`  ${YELLOW}${t('cli.first_run_prompt2')}${RESET}`);
  console.log(`  ${YELLOW}${t('cli.first_run_prompt3')}${RESET}`);
  console.log('');
  console.log(`${BOLD}${CYAN}${t('cli.first_run_way2_title')}${RESET}`);
  console.log('');
  console.log(`  ${YELLOW}${t('cli.first_run_prompt4')}${RESET}`);
  console.log('');
  console.log(`${BOLD}${CYAN}${t('cli.first_run_examples_title')}${RESET}`);
  console.log('');
  console.log(`  ${MAGENTA}•${RESET} ${t('cli.first_run_examples')}`);
  console.log('');
  console.log(SEP);
  console.log(`${BOLD}${BLUE}${t('cli.first_run_tips_title')}${RESET}`);
  console.log('');
  console.log(t('cli.first_run_tip1', CYAN, RESET));
  console.log(t('cli.first_run_tip2', CYAN, RESET));
  console.log(t('cli.first_run_tip3'));
  console.log('');
  console.log(SEP);
  console.log(`  ${DIM}${t('cli.first_run_footer1')}${RESET}`);
  console.log(`  ${DIM}${t('cli.first_run_footer2')}${RESET}`);
  console.log('');
  console.log(`  ${DIM}${t('cli.first_run_footer3')}${RESET}`);
  console.log('');
}

const TOKEN_OUTPUT_SECRET_KEYS = new Set([
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
]);

function maskSensitiveAuthOutput(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }
  const { maskToken } = require('../lib/auth/token-store');
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveAuthOutput(item));
  }
  const output = {};
  Object.entries(value).forEach(([key, item]) => {
    if (TOKEN_OUTPUT_SECRET_KEYS.has(key)) {
      output[key] = maskToken(item);
    } else {
      output[key] = maskSensitiveAuthOutput(item);
    }
  });
  return output;
}

function printLoginResult(result) {
  if (result?.auth_mode !== 'external') { noteLoginCommandResult(result); }

  if (!result) {
    console.log(JSON.stringify({
      type: 'login_result',
      ok: false,
      status: 'login_failed',
      can_auto_use: false,
      error: 'login_failed',
    }));
    return;
  }

  const tokenUsable = result.ok !== undefined
    ? !!result.ok
    : (result.can_auto_use !== false && !!result.access_token);
  const summary = {
    type: 'login_result',
    ok: tokenUsable,
    status: result.status || (tokenUsable ? 'ok' : 'token_not_issued'),
    auth_mode: result.auth_mode || 'token',
    auth_source: result.auth_source || result.authSource,
    auth_store: result.auth_store || result.authStore,
    auth_profile: result.auth_profile || result.authProfile,
    persistence_scope: result.persistence_scope || result.persistenceScope,
    user_auth_store_writable: result.user_auth_store_writable !== undefined
      ? result.user_auth_store_writable
      : result.userAuthStoreWritable,
    can_auto_use: result.can_auto_use !== undefined ? !!result.can_auto_use : tokenUsable,
    token_type: result.auth_mode === 'external' ? undefined : (result.token_type || 'Bearer'),
    access_token: maskSensitiveAuthOutput({ access_token: result.access_token }).access_token,
    expires_at: result.expires_at ? new Date(result.expires_at).toISOString() : undefined,
    base_url: result.base_url,
    corp_id: result.corp_id,
    user_id: result.user_id,
    user_name: result.user_name,
    failure_reason: result.failure_reason,
    message: result.message,
    warning: result.warning,
    ...(['auth_persistence_failed', 'auth_store_access_denied'].includes(result.failure_reason) ||
      (result.warning?.startsWith('project_auth_pointer_unavailable') && result.next_step_commands) ? {
        storage_errors: result.storage_errors,
        next_step: result.next_step,
        next_step_commands: result.next_step_commands,
      } : {}),
    raw: tokenUsable ? undefined : result.raw,
  };
  console.log(JSON.stringify(summary));
  if (result.failure_reason === 'auth_persistence_failed' || result.failure_reason === 'auth_store_access_denied') {
    process.exitCode = 1;
  }
}

function noteLoginCommandResult(result) {
  try {
    const { recordLoginEvent, printLoginLoopFeedbackHint } = require('../lib/feedback/feedback');
    let status = 'failed';
    let reason = 'login_failed';

    const tokenLoginOk = result && result.auth_mode === 'token' &&
      (result.access_token || (result.status === 'ok' && result.can_auto_use));
    const storageFailed = ['auth_persistence_failed', 'auth_store_access_denied'].includes(result && result.failure_reason);
    if (result && !storageFailed && (tokenLoginOk || (result.status === 'ok' && result.can_auto_use))) {
      status = 'success';
      reason = 'login_ok';
    } else if (result && result.status === 'need_corp_selection') {
      status = 'success';
      reason = 'need_corp_selection';
    } else if (result && result.status) {
      reason = result.status;
    }

    const loopStatus = recordLoginEvent(status, {
      mode: args.join(' ') || 'default',
      reason,
      command: 'openyida login',
    });
    if (status !== 'success') {
      printLoginLoopFeedbackHint(loopStatus);
    }
  } catch {
    // Login feedback tracking is best-effort and must not affect CLI output.
  }
}

function getArgValue(cliArgs, name) {
  const index = cliArgs.indexOf(name);
  if (index === -1 || !cliArgs[index + 1] || cliArgs[index + 1].startsWith('--')) {
    return null;
  }
  return cliArgs[index + 1];
}

function getFirstPositionalArg(cliArgs, startIndex = 0) {
  const valueFlags = new Set([
    '--client-id',
    '--corp-id',
    '--endpoint',
    '--base-url',
    '--login-url',
    '--profile',
    '--user-id',
    '--env-hint',
    '--dingtalk',
  ]);
  for (let index = startIndex; index < cliArgs.length; index++) {
    const arg = cliArgs[index];
    if (valueFlags.has(arg)) {
      index++;
      continue;
    }
    if (!arg.startsWith('--')) {
      return arg;
    }
  }
  return null;
}

const UNSUPPORTED_LEGACY_LOGIN_FLAGS = new Set([
  '--qr',
  '--qr-code',
  '--agent-qr',
  '--codex-qr',
  '--agent-poll',
  '--codex-poll',
  '--browser',
  '--codex',
  '--qoder',
]);

function findUnsupportedLegacyLoginFlag(...argLists) {
  for (const argList of argLists) {
    for (const arg of argList || []) {
      if (UNSUPPORTED_LEGACY_LOGIN_FLAGS.has(arg)) {
        return arg;
      }
    }
  }
  return null;
}

function parseLoginTargetArg(value) {
  const raw = String(value || '').trim();
  if (!raw) {return null;}

  const hasProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  if (!hasProtocol) {
    if (raw.startsWith('/') || raw.startsWith('.') || raw.includes('\\')) {return null;}
    const hostPart = raw.split('/')[0];
    if (!hostPart.includes('.') && hostPart !== 'localhost') {return null;}
  }

  try {
    return new URL(hasProtocol ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

function applyLoginTargetUrl(value) {
  const parsedUrl = parseLoginTargetArg(value);
  if (!parsedUrl) {return false;}

  const {
    deriveBaseUrlFromDingtalkOAuthUrl,
    inferEnvironmentNameFromUrl,
    inferLoginUrlForBaseUrl,
    normalizeBaseUrl,
    normalizeHostname,
  } = require('../lib/core/env-manager');

  const targetHref = parsedUrl.href;
  const redirectBaseUrl = deriveBaseUrlFromDingtalkOAuthUrl(targetHref, null);
  const endpoint = normalizeBaseUrl(redirectBaseUrl || parsedUrl.origin, null);
  const inferredEnv = inferEnvironmentNameFromUrl(redirectBaseUrl || targetHref);

  if (inferredEnv) {
    process.env.OPENYIDA_ENV = inferredEnv;
  }
  if (endpoint) {
    process.env.OPENYIDA_ENDPOINT = endpoint;
  }

  const host = normalizeHostname(targetHref);
  const isDingtalkLoginHost = host.endsWith('dingtalk.com') || host.endsWith('dingtalk.io');
  const normalizedPath = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  const hasCustomLoginPath = normalizedPath !== '/' && normalizedPath !== '/workPlatform';
  process.env.OPENYIDA_LOGIN_URL = isDingtalkLoginHost || hasCustomLoginPath
    ? targetHref
    : inferLoginUrlForBaseUrl(endpoint || parsedUrl.origin);

  return true;
}

function applyLoginEnvironmentName(envName) {
  process.env.OPENYIDA_ENV = envName;
  const { resolveEnvNameAlias, INTERNATIONAL_BASE_URL } = require('../lib/core/env-manager');
  if (resolveEnvNameAlias(envName) === 'intl' && (command === 'login' || (command === 'auth' && rawArgs[0] === 'login'))) {
    applyLoginTargetUrl(INTERNATIONAL_BASE_URL);
  }
}

function applyLoginEnvironmentFlags(cliArgs, options = {}) {
  const envFlagMap = {
    '--public': 'public',
    '--intl': 'intl',
    '--overseas': 'intl',
    '--international': 'intl',
    '--global': 'intl',
    '--yidaapps': 'intl',
    '--alibaba': 'alibaba',
    '--internal': 'alibaba',
    '--intranet': 'alibaba',
  };
  const valuePassthroughFlags = new Set([
    '--corp-id',
    '--client-id',
    '--profile',
    '--user-id',
    '--env-hint',
    '--dingtalk',
  ]);
  const targetUrlFlags = new Set([
    '--endpoint',
    '--base-url',
    '--login-url',
  ]);
  const inferTargetUrl = !!options.inferTargetUrl;
  const filteredArgs = [];

  for (let index = 0; index < cliArgs.length; index++) {
    const arg = cliArgs[index];
    if (arg === '--env') {
      const envName = cliArgs[index + 1];
      if (envName && !envName.startsWith('--')) {
        applyLoginEnvironmentName(envName);
        index++;
      }
      continue;
    }
    if (inferTargetUrl && targetUrlFlags.has(arg)) {
      const targetUrl = cliArgs[index + 1];
      if (targetUrl && !targetUrl.startsWith('--') && applyLoginTargetUrl(targetUrl)) {
        index++;
        continue;
      }
    }
    if (valuePassthroughFlags.has(arg)) {
      filteredArgs.push(arg);
      if (cliArgs[index + 1] && !cliArgs[index + 1].startsWith('--')) {
        filteredArgs.push(cliArgs[index + 1]);
        index++;
      }
      continue;
    }
    if (envFlagMap[arg]) {
      applyLoginEnvironmentName(envFlagMap[arg]);
      continue;
    }
    if (inferTargetUrl && !arg.startsWith('--') && applyLoginTargetUrl(arg)) {
      continue;
    }
    filteredArgs.push(arg);
  }

  return filteredArgs;
}

function applyGlobalEnvironmentFlags() {
  const filteredArgs = applyLoginEnvironmentFlags(args);
  args.splice(0, args.length, ...filteredArgs);
}

// 解析全局 --session-id：注入 trace context 并从 args 中剔除，
// 避免子命令解析报错。
function applyTraceContextFlags() {
  initTraceContext({ args: process.argv.slice(2) });
  const filteredArgs = filterTraceCliArgs(args);
  args.splice(0, args.length, ...filteredArgs);
}

// 解析全局 --quiet 开关：从 args 中剔除并设置 YIDA_QUIET=1，让 chalk.js
// 的所有装饰输出（banner/step/info/...）变 no-op，AI 即可直接 `... --quiet | jq`。
function applyQuietFlag() {
  const idx = args.indexOf('--quiet');
  if (idx !== -1) {
    process.env.YIDA_QUIET = '1';
    args.splice(idx, 1);
  }
}

function throwCliUsage(...lines) {
  throw new CliError(lines.filter(Boolean).join('\n'), {
    code: 'INVALID_ARGUMENTS',
  });
}

function formatSuggestionMessage(suggestion) {
  if (!suggestion) {
    return '';
  }
  if (suggestion.message_key) {
    return t(suggestion.message_key, ...(suggestion.message_args || []));
  }
  return '';
}

function throwUnknownCommand(commandName, commandArgs = []) {
  const suggestion = findCommandSuggestion([commandName, ...commandArgs]);
  const lines = [t('cli.unknown_command', commandName)];
  if (commandName === 'flash-to-prd') {
    lines.push(t('cli.flash_note_skill'));
  }
  if (suggestion) {
    lines.push(t('cli.command_suggestion', suggestion.suggested_usage));
    const suggestionMessage = formatSuggestionMessage(suggestion);
    if (suggestionMessage) {
      lines.push(suggestionMessage);
    }
  }
  lines.push(t('cli.run_help'));
  throw new CliError(lines.filter(Boolean).join('\n'), {
    code: 'INVALID_ARGUMENTS',
    details: suggestion ? { suggestion } : undefined,
  });
}

function hasHelpFlag(cliArgs = []) {
  return cliArgs.includes('--help') || cliArgs.includes('-h');
}

function printCommandUsage(...lines) {
  console.log(lines.filter(Boolean).join('\n'));
}

const MANIFEST_HELP_PATHS = Object.freeze({
  'get-schema': ['get-schema'],
  'query-data': ['data'],
  'data-manage': ['data'],
  data: ['data'],
  report: ['report'],
  'create-process': ['create-process'],
  'configure-process': ['configure-process'],
  'create-report': ['create-report'],
  'append-chart': ['append-chart'],
  'save-share-config': ['save-share-config'],
  'verify-short-url': ['verify-short-url'],
  'integration-create': ['integration', 'create'],
  'save-permission': ['save-permission'],
  'get-permission': ['get-permission'],
  copy: ['copy'],
});

function printManifestCommandHelp(commandName) {
  const canonicalPath = MANIFEST_HELP_PATHS[commandName];
  if (!canonicalPath) {
    return false;
  }

  const manifest = buildCommandManifest({ t, version: currentVersion });
  const matches = manifest.commands.filter((entry) =>
    canonicalPath.every((token, index) => entry.path[index] === token)
  );
  const exact = matches.find((entry) => entry.path.length === canonicalPath.length);
  const entries = exact ? [exact] : matches;
  if (entries.length === 0) {
    return false;
  }

  printCommandUsage(...entries.flatMap((entry) => [
    ...(entry.usage_variants || [entry.usage]),
    entry.description,
    ...(entry.notes || []),
    ...(entry.examples || []),
  ]));
  return true;
}

function printLoginHelp() {
  printCommandUsage(t('cli.login_usage'), t('cli.login_example'), t('dingtalk_login.help'));
}

function buildTokenLoginOptions(loginArgs) {
  const device = loginArgs.includes('--device');
  const dingtalkIndex = loginArgs.indexOf('--dingtalk');
  const dingtalkVersion = dingtalkIndex < 0 ? undefined : loginArgs[dingtalkIndex + 1];
  if (dingtalkIndex >= 0 && !['domestic', 'intl'].includes(dingtalkVersion)) {
    throwCliUsage(t('dingtalk_login.invalid_version'));
  }
  return {
    dingtalkVersion,
    requirePersistence: require('../lib/auth/codex-windows').isCodexWindowsOAuth(),
    clientId: getArgValue(loginArgs, '--client-id'),
    corpId: getArgValue(loginArgs, '--corp-id'),
    userId: getArgValue(loginArgs, '--user-id'),
    authProfile: getArgValue(loginArgs, '--profile'),
    verifySession: require('../lib/core/utils').detectRuntimeCapabilities().tool === 'qwenwork',
    quiet: process.env.YIDA_QUIET === '1' || loginArgs.includes('--quiet'),
    noBrowser: device || loginArgs.includes('--no-browser'),
    device,
    deviceRequestOnly: loginArgs.includes('--request-only'),
    devicePoll: loginArgs.includes('--poll'),
    envHint: getArgValue(loginArgs, '--env-hint'),
    // Machine-readable progress events for agent runtimes (sandbox browsers,
    // CI dashboards). Emits one JSON line per state transition.
    onDeviceState: (state) => {
      if (device) {
        process.stdout.write(JSON.stringify({ type: 'device_login_state', ...state }) + '\n');
      }
    },
  };
}

function buildLogoutOptions(logoutArgs) {
  return {
    authProfile: getArgValue(logoutArgs, '--profile'),
    allProfiles: logoutArgs.includes('--all'),
  };
}

function printAuthHelp() {
  printCommandUsage(t('cli.auth_usage'), t('cli.auth_example'));
}

function assertNoUnsupportedLegacyLoginFlags(...argLists) {
  const flag = findUnsupportedLegacyLoginFlag(...argLists);
  if (!flag) {
    return;
  }
  throwCliUsage(
    t('cli.login_unsupported_option', flag),
    t('cli.login_usage'),
    t('cli.login_example')
  );
}

async function main() {
  const { assertManagedInvocation, resolveManagedHelp } = require('../lib/agent/managed-run');
  const { readManagedContext } = require('../lib/agent/managed-context');
  if (readManagedContext() && [command, ...rawArgs].some(arg => arg === '--help' || arg === '-h')) {
    assertManagedInvocation(command, rawArgs);
    const entries = resolveManagedHelp(command, rawArgs, { t, version: currentVersion });
    // Managed help is static and local: no Receipt, auth, update, first-run
    // guide or business command module may run on this path.
    commandReceipt = { finish() {} };
    if (rawArgs.includes('--json')) {
      console.log(JSON.stringify({ name: 'openyida', version: currentVersion, commands: entries }, null, 2));
    } else {
      printCommandUsage(...entries.flatMap(entry => [...(entry.usage_variants || [entry.usage]), entry.description, ...(entry.examples || [])]));
    }
    return;
  }
  const external = require('../lib/auth/auth-provider');
  external.assertRequiredAuthProvider();
  // Template-only preflight; managed runs retain their existing guard contract.
  if (command === 'solution-template' && !hasHelpFlag(rawArgs) && !readManagedContext()) {
    require('../lib/solution-template/solution-template').assertIndependentLocalAgent();
  }
  commandReceipt = beginCommandReceipt({ command, args: rawArgs });
  process.once('exit', code => {
    try {commandReceipt.finish(code);} catch {process.exitCode = 1;}
  });
  assertManagedInvocation(command, rawArgs);
  applyQuietFlag();
  applyTraceContextFlags();
  // 一次性票据只在当前进程消费，不能先自更新并重启命令。
  switch (command) {
    case 'login-qwenwork':
      if (external.hasAuthProvider()) {
        external.rejectAuthProviderOperation();
      }
      await require('../lib/auth/qwenwork-desktop').run(args);
      return;
  }
  const runtimeEndpoint = process.env.OPENYIDA_ENDPOINT;
  applyGlobalEnvironmentFlags();
  if (external.hasAuthProvider() && (command === 'login' || command === 'auth')) {
    applyLoginEnvironmentFlags(command === 'auth' ? args.slice(1) : args, { inferTargetUrl: true });
  }
  if (external.hasAuthProvider() && command && command !== '--version' && command !== '-v' &&
      command !== '--help' && command !== '-h' && command !== 'commands' && !hasHelpFlag(args)) {
    // The runtime owns both the target and credentials. Never switch to a local profile.
    if (runtimeEndpoint !== process.env.OPENYIDA_ENDPOINT ||
        args.some(arg => ['--profile', '--auth-profile'].includes(arg.split('=', 1)[0]))) {
      external.rejectAuthProviderOperation();
    }
    await external.prepareAuthProvider({ command, args });
  }
  // 显式免登使用宿主身份；普通 login / auth login 保留用户主动 OAuth。
  if (!external.hasAuthProvider() && (command === 'login' || (command === 'auth' && args[0] === 'login')) && args.includes('--qwenwork')) {
    const loginArgs = applyLoginEnvironmentFlags(command === 'auth' ? args.slice(1) : args, { inferTargetUrl: true });
    if (hasHelpFlag(loginArgs)) { printLoginHelp(); return; }
    assertNoUnsupportedLegacyLoginFlags(rawArgs, loginArgs);
    await require('../lib/auth/qwenwork-login').run(loginArgs, buildTokenLoginOptions(loginArgs));
    return;
  }

  const { maybeAutoUpdate } = require('../lib/core/update');
  const updateResult = external.hasAuthProvider() ? {} : await maybeAutoUpdate({
    currentVersion,
    command,
    args,
    argv: process.argv,
  });
  if (updateResult.reexecuted) {
    process.exitCode = updateResult.exitCode;
    return;
  }

  if (!command || command === '--help' || command === '-h') {
    if (!external.hasAuthProvider()) { handleFirstRunGuide(); }
    printHelp();
    return;
  }

  if (command === '--version' || command === '-v') {
    console.log(currentVersion);
    return;
  }

  if (hasHelpFlag(args) && printManifestCommandHelp(command)) {
    return;
  }

  const { runWithCommandContext } = require('../lib/core/command-context');
  return runWithCommandContext(dispatchCommand);
}

async function dispatchCommand() {
  const external = require('../lib/auth/auth-provider');
  switch (command) {
    case 'commands': {
      if (args[0] === 'validate' || args[0] === 'build') {
        const { runCommandsContract } = require('../lib/core/command-contract');
        await runCommandsContract(args);
        break;
      }
      const manifest = buildCommandManifest({ t, version: currentVersion });
      console.log(JSON.stringify(manifest, null, 2));
      break;
    }

    case 'agent-capabilities': {
      const { run } = require('../lib/core/agent-capabilities');
      await run(args);
      break;
    }

    case 'agent': {
      const { run } = require('../lib/agent/cmd');
      await run(args);
      break;
    }

    case 'env': {
      if (shouldUseEnvManagement(args)) {
        const { run } = require('../lib/core/env-cmd');
        await run(args);
      } else {
        const { run } = require('../lib/core/env');
        run(args);
      }
      break;
    }

    case 'copy': {
      const { run } = require('../lib/core/copy');
      run(args);
      break;
    }

    case 'sample': {
      const { run } = require('../lib/core/sample');
      await run(args);
      break;
    }

    case 'login': {
      const loginArgs = applyLoginEnvironmentFlags(args, { inferTargetUrl: true });
      const { getAuthStatus } = require('../lib/core/utils');
      if (hasHelpFlag(loginArgs)) {
        printLoginHelp();
      } else {
        assertNoUnsupportedLegacyLoginFlags(rawArgs, loginArgs);
        if (loginArgs.includes('--check-only')) {
          console.log(JSON.stringify(getAuthStatus(buildTokenLoginOptions(loginArgs)), null, 2));
        } else {
          const { tokenLogin } = require('../lib/auth/token-auth');
          const result = await tokenLogin(buildTokenLoginOptions(loginArgs));
          printLoginResult(result);
        }
      }
      break;
    }

    case 'logout': {
      const { tokenLogout } = require('../lib/auth/token-auth');
      console.log(JSON.stringify(await tokenLogout(buildLogoutOptions(args)), null, 2));
      break;
    }

    case 'auth': {
      const subCommand = args[0];
      if (external.hasAuthProvider() && ['qwenwork', 'profiles', 'profile'].includes(subCommand)) {
        external.rejectAuthProviderOperation();
      }
      if (subCommand === 'qwenwork') {
        await require('../lib/auth/qwenwork').run(args.slice(1));
        break;
      }
      const authArgs = applyLoginEnvironmentFlags(args.slice(1), { inferTargetUrl: true });
      const { getAuthStatus } = require('../lib/core/utils');
      const { tokenLogin, tokenLogout, tokenRefresh } = require('../lib/auth/token-auth');
      if (!subCommand || subCommand === '--help' || subCommand === '-h') {
        printAuthHelp();
      } else if (subCommand === 'status') {
        console.log(JSON.stringify(getAuthStatus(buildTokenLoginOptions(authArgs)), null, 2));
      } else if (subCommand === 'profiles') {
        const { listAuthProfiles } = require('../lib/auth/profile');
        console.log(JSON.stringify(listAuthProfiles(buildTokenLoginOptions(authArgs)), null, 2));
      } else if (subCommand === 'profile') {
        const profileSubCommand = authArgs[0];
        if (profileSubCommand === 'list') {
          const { listAuthProfiles } = require('../lib/auth/profile');
          console.log(JSON.stringify(listAuthProfiles(buildTokenLoginOptions(authArgs.slice(1))), null, 2));
        } else if (profileSubCommand === 'switch') {
          const target = getFirstPositionalArg(authArgs, 1);
          const { switchAuthProfile } = require('../lib/auth/profile');
          console.log(JSON.stringify(switchAuthProfile(target, buildTokenLoginOptions(authArgs)), null, 2));
        } else {
          throwCliUsage(t('cli.auth_usage'), t('cli.auth_example'));
        }
      } else if (subCommand === 'login') {
        if (hasHelpFlag(authArgs)) {
          printLoginHelp();
        } else {
          assertNoUnsupportedLegacyLoginFlags(rawArgs.slice(1), authArgs);
          const result = await tokenLogin(buildTokenLoginOptions(authArgs));
          printLoginResult(result);
        }
      } else if (subCommand === 'refresh') {
        console.log(JSON.stringify(maskSensitiveAuthOutput(await tokenRefresh()), null, 2));
      } else if (subCommand === 'logout') {
        console.log(JSON.stringify(await tokenLogout(buildLogoutOptions(authArgs)), null, 2));
      } else {
        throwCliUsage(t('cli.auth_usage'), t('cli.auth_example'));
      }
      break;
    }

    case 'org': {
      if (external.hasAuthProvider()) {
        external.rejectAuthProviderOperation();
      }
      const orgArgs = applyLoginEnvironmentFlags(args, { inferTargetUrl: true });
      const { run } = require('../lib/auth/org');
      await run(orgArgs);
      break;
    }

    case 'cool-card': {
      const { run } = require('../lib/app/cool-card');
      await run(args);
      break;
    }
    case 'analysis': {
      await require('../lib/app/analysis').run(args);
      break;
    }
    case 'chart-colors': {
      const { run } = require('../lib/app/chart-colors');
      await run(args);
      break;
    }
    case 'data-card': {
      const { run } = require('../lib/app/data-card');
      await run(args);
      break;
    }
    case 'plugin': {
      const { run } = require('../lib/plugin/plugin-lifecycle');
      await run(args);
      break;
    }

    case 'app-settings': {
      const { run } = require('../lib/app/app-settings');
      await run(args);
      break;
    }

    case 'app-entry': {
      const { run } = require('../lib/app/app-entry');
      await run(args);
      break;
    }

    case 'app-list': {
      const { run } = require('../lib/app/app-list');
      await run(args);
      break;
    }

    case 'solution-template': {
      const { run } = require('../lib/solution-template/solution-template');
      await run(args);
      break;
    }

    case 'corp-efficiency': {
      const { run } = require('../lib/corp-efficiency/corp-efficiency');
      await run(args);
      break;
    }

    case 'create-app': {
      const { run } = require('../lib/app/create-app');
      await run(args);
      break;
    }

    case 'design-plan': {
      const { run } = require('../lib/design-plan/design-plan');
      await run(args);
      break;
    }

    case 'create-page': {
      const { run } = require('../lib/app/create-page');
      await run(args);
      break;
    }

    case 'create-portal': {
      const { runPortal } = require('../lib/app/create-page');
      await runPortal(args);
      break;
    }

    case 'datav': {
      const { run } = require('../lib/app/datav');
      await run(args);
      break;
    }

    case 'portal': {
      const { run } = require('../lib/app/portal');
      await run(args);
      break;
    }

    case 'create-form': {
      const { run } = require('../lib/app/create-form');
      await run(args);
      break;
    }

    case 'add-validation': {
      const { run } = require('../lib/app/create-form');
      await run(['validation', ...args]);
      break;
    }

    case 'list-forms': {
      const { run } = require('../lib/app/list-forms');
      await run(args);
      break;
    }

    case 'form-detail': {
      const { run } = require('../lib/app/form-detail');
      await run(args);
      break;
    }
    case 'custom-button': {
      const { run } = require('../lib/app/custom-button');
      await run(args);
      break;
    }
    case 'comment': {
      await require('../lib/app/comment').run(args);
      break;
    }
    case 'form-message': {
      const { run } = require('../lib/app/form-message');
      await run(args);
      break;
    }
    case 'print-template': {
      const { run } = require('../lib/print-template/print-template');
      await run(args);
      break;
    }
    case 'form-view': {
      const { run } = require('../lib/app/form-view');
      await run(args, { onResult: commandReceipt.recordResult });
      break;
    }
    case 'aggregate-table': {
      const { run } = require('../lib/aggregate-table/aggregate-table');
      await run(args);
      break;
    }

    case 'get-schema': {
      const { run } = require('../lib/app/get-schema');
      await run(args);
      break;
    }

    case 'check-prd-completeness': {
      const { run } = require('../lib/app/check-prd-completeness');
      await run(args);
      break;
    }

    case 'check-design': {
      const { run } = require('../lib/design/check-design');
      await run(args);
      break;
    }

    case 'er': {
      const { run } = require('../lib/app/er');
      await run(args);
      break;
    }

    case 'formula': {
      const subCommand = args[0];
      const subArgs = args.slice(1);
      if (subCommand === 'evaluate' || subCommand === 'check') {
        const { run } = require('../lib/formula/evaluate');
        await run(subArgs);
      } else if (['contracts', 'functions', 'types', 'inspect', 'test'].includes(subCommand)) {
        await require('../lib/formula/commands').run(subCommand, subArgs);
      } else {
        throwCliUsage(t('cli.formula_usage'), t('cli.formula_example'));
      }
      break;
    }

    case 'build-page': {
      const { run } = require('../lib/app/build-page');
      await run(args);
      break;
    }

    case 'check-page': {
      const { run } = require('../lib/app/check-page');
      await run(args);
      break;
    }

    case 'compile': {
      if (args.length < 1) {
        throwCliUsage(t('cli.compile_usage'), t('cli.compile_example'));
      }
      const { run } = require('../lib/app/compile');
      await run(args);
      break;
    }

    case 'publish': {
      if (args.includes('--help') || args.includes('-h')) {
        const publishMain = require('../lib/app/publish');
        await publishMain(args);
        break;
      }
      const passThroughFlags = new Set(['--skip-lint', '--health-check', '--check', '--open', '--no-open', '--compat', '--modern', '--force', '--canvas']);
      const filteredArgs = args.filter(arg => !passThroughFlags.has(arg));
      if (filteredArgs.length < 3) {
        throwCliUsage(t('cli.publish_usage'), t('cli.publish_example'));
      }
      const publishMain = require('../lib/app/publish');
      await publishMain(args);
      break;
    }

    case 'verify-short-url': {
      const { run } = require('../lib/page-config/verify-short-url');
      await run(args);
      break;
    }

    case 'save-share-config': {
      const { run } = require('../lib/page-config/save-share-config');
      await run(args);
      break;
    }

    case 'get-page-config': {
      const { run } = require('../lib/page-config/get-page-config');
      await run(args);
      break;
    }

    case 'externalize-form': {
      const { run } = require('../lib/app/externalize-form');
      await run(args);
      break;
    }

    case 'update-form-config': {
      if (args.length < 4) {
        throwCliUsage(t('cli.form_config_usage'), t('cli.form_config_example'));
      }
      const { run: runUpdateFormConfig } = require('../lib/app/update-form-config');
      await runUpdateFormConfig(args);
      break;
    }

    case 'get-form-config': {
      const { run: runGetFormConfig } = require('../lib/app/get-form-config');
      await runGetFormConfig(args);
      break;
    }

    case 'update-app': {
      if (args.length < 2 && !hasHelpFlag(args)) {
        throwCliUsage(t('cli.update_app_usage'), t('cli.update_app_example'));
      }
      const { run: runUpdateApp } = require('../lib/app/update-app');
      await runUpdateApp(args);
      break;
    }

    case 'data-manage-style': {
      await require('../lib/style/data-manage-style').run(args);
      break;
    }

    case 'app-theme': {
      await require('../lib/app/app-theme').run(args);
      break;
    }

    case 'upgrade-app-theme': {
      await require('../lib/app/upgrade-app-theme').run(args);
      break;
    }

    case 'form-layout-upgrade': {
      await require('../lib/app/form-layout-upgrade').run(args);
      break;
    }

    case 'app-online':
    case 'app-offline': {
      const { run: runAppLifecycle } = require('../lib/app/app-lifecycle');
      await runAppLifecycle(command === 'app-online' ? 'online' : 'offline', args);
      break;
    }

    case 'app-version': {
      const { run: runAppVersion } = require('../lib/app/app-version');
      await runAppVersion(args[0], args.slice(1));
      break;
    }

    case 'nav-group':
    case 'group': {
      const { run: runNavGroup } = require('../lib/app/nav-group');
      await runNavGroup(args);
      break;
    }

    case 'app-permission': {
      const { run: runAppPermission } = require('../lib/app-permission/app-permission');
      await runAppPermission(args);
      break;
    }

    case 'i18n': {
      const { run: runI18nManagement } = require('../lib/i18n-management/i18n-management');
      await runI18nManagement(args);
      break;
    }

    case 'data': {
      if (args.length < 2) {
        throwCliUsage(
          '用法: openyida data <action> <resource> [args] [options]',
          '示例: openyida data query form APP_XXX FORM_XXX --page 1 --size 20'
        );
      }
      const { run: runDataManagement } = require('../lib/core/query-data');
      await runDataManagement(args);
      break;
    }

    case 'basic-info': {
      const { run: runBasicInfo } = require('../lib/basic-info/basic-info');
      await runBasicInfo(args);
      break;
    }

    case 'read-dingtalk-doc': {
      const { run } = require('../lib/document/document-markdown');
      await run(args);
      break;
    }

    case 'read-dingtalk-tingji': {
      const { run } = require('../lib/document/tingji');
      await run(args);
      break;
    }

    case 'doctor': {
      const { run } = require('../lib/core/doctor');
      await run(args);
      break;
    }

    case 'export': {
      if (args.length < 1) {
        throwCliUsage(t('cli.export_usage'), t('cli.export_example1'), t('cli.export_example2'));
      }
      const { run: runExport } = require('../lib/app/export-app');
      await runExport(args);
      break;
    }

    case 'import': {
      if (args.length < 1) {
        throwCliUsage(t('cli.import_usage'), t('cli.import_example1'), t('cli.import_example2'));
      }
      const { run: runImport } = require('../lib/app/import-app');
      await runImport(args);
      break;
    }

    case 'get-permission': {
      if (args.length < 2) {
        throwCliUsage(t('cli.get_permission_usage'), t('cli.get_permission_example'));
      }
      const { run: runGetPermission } = require('../lib/permission/get-permission');
      await runGetPermission(args);
      break;
    }

    case 'save-permission': {
      if (args.length < 2) {
        throwCliUsage(t('cli.save_permission_usage'), t('cli.save_permission_example'));
      }
      const { run: runSavePermission } = require('../lib/permission/save-permission');
      await runSavePermission(args);
      break;
    }

    case 'configure-process': {
      if (args.length < 3) {
        throwCliUsage(t('cli.configure_process_usage'), t('cli.configure_process_example'));
      }
      const { run: runConfigureProcess } = require('../lib/process/configure-process');
      await runConfigureProcess(args);
      break;
    }

    case 'create-process': {
      const { run: runCreateProcess } = require('../lib/process/create-process');
      await runCreateProcess(args);
      break;
    }

    case 'ai-form-setting':
    case 'ai-approve':
    case 'aiFormSetting': {
      const { run: runAIFormSetting } = require('../lib/process/ai-form-setting');
      await runAIFormSetting(args);
      break;
    }

    case 'process': {
      const subCommand = args[0];
      const subArgs = args.slice(1);

      if (subCommand === 'action') {
        await require('../lib/process/runtime-action').run(subArgs);
      } else if (subCommand === 'fields') {
        await require('../lib/process/process-fields').run(subArgs);
      } else if (subCommand === 'edit') {
        await require('../lib/process/edit').run(subArgs);
      } else if (subCommand === 'change-approver') {
        await require('../lib/process/change-approver').run(subArgs);
      } else if (subCommand === 'preview') {
        if (subArgs.length < 2) {
          throwCliUsage(t('cli.process_preview_usage'), t('cli.process_preview_example'));
        }
        const { run: runPreviewProcess } = require('../lib/process/preview-process');
        await runPreviewProcess(subArgs);
      } else {
        throwCliUsage(t('cli.process_usage'));
      }
      break;
    }

    case 'create-report': {
      const { run } = require('../lib/report/create-report');
      await run(args);
      break;
    }

    case 'append-chart': {
      const { run } = require('../lib/report/append');
      await run(args);
      break;
    }

    case 'report': {
      const subCommand = args[0];
      if (!['inspect', 'configure', 'edit'].includes(subCommand)) {
        throwCliUsage('用法: openyida report <inspect|configure|edit> ... --json');
      }
      const { run } = subCommand === 'inspect'
        ? require('../lib/report/inspect')
        : subCommand === 'edit' ? require('../lib/report/edit') : require('../lib/report/configure');
      await run(args.slice(1));
      break;
    }

    case 'cdn-config': {
      const { run: runCdnConfig } = require('../lib/cdn/cdn-config-cmd');
      await runCdnConfig(args);
      break;
    }

    case 'cdn-upload': {
      const { run: runCdnUpload } = require('../lib/cdn/cdn-upload');
      await runCdnUpload(args);
      break;
    }

    case 'cdn-refresh': {
      const { run: runCdnRefresh } = require('../lib/cdn/cdn-refresh');
      await runCdnRefresh(args);
      break;
    }

    case 'asset': {
      const { run: runAsset } = require('../lib/asset/asset-cmd');
      await runAsset(args);
      break;
    }

    case 'connector': {
      const subCommand = args[0];
      const subArgs = args.slice(1);

      const connectorSubCommands = {
        'list':              '../lib/connector/connector-list',
        'create':            '../lib/connector/connector-create',
        'detail':            '../lib/connector/connector-detail',
        'delete':            '../lib/connector/connector-delete',
        'add-action':        '../lib/connector/connector-add-action',
        'update-action':     '../lib/connector/connector-update-action',
        'list-actions':      '../lib/connector/connector-list-actions',
        'delete-action':     '../lib/connector/connector-delete-action',
        'test':              '../lib/connector/connector-test',
        'list-connections':  '../lib/connector/connector-list-connections',
        'create-connection': '../lib/connector/connector-create-connection',
        'connection':        '../lib/connector/connector-create-connection',
        'smart-create':      '../lib/connector/connector-smart-create',
        'parse-api':         '../lib/connector/connector-parse-api',
        'gen-template':      '../lib/connector/connector-gen-template',
      };

      if (!subCommand || subCommand === '--help' || subCommand === '-h') {
        console.log(`
用法: openyida connector <子命令> [参数]

子命令:
  list                                         列出 HTTP 连接器
  create "名称" "域名" --operations <file>      创建连接器
  detail <connector-id>                        查看连接器详情
  delete <connector-id> [--force]              ${t('help.cmd_connector_delete')}
  add-action --operations <file> --connector-id <id>  添加执行动作
  update-action --connector-id <id> --action <id> --query-json <JSON> --confirm  安全更新动作 Query 默认值
  list-actions <connector-id>                  列出执行动作
  delete-action <connector-id> <operation-id>  删除执行动作
  test --connector-id <id> --action <actionId> [结构化 JSON 参数] 测试执行动作
  list-connections <connector-id>              列出鉴权账号
  connection <detail|update> <connector-id> <account-id> [--confirm --interactive] 鉴权账号维护
  create-connection <connector-id> <name> [--interactive] 创建鉴权账号；钉钉凭据可在本机隐藏输入
  smart-create --curl "curl命令"               生成脱敏连接器动作草稿（不创建远端资源）
  parse-api [选项]                             解析接口信息
  gen-template [输出路径]                       生成接口文档模板

使用 openyida connector <子命令> --help 查看详细帮助
`);
        break;
      }

      const modulePath = connectorSubCommands[subCommand];
      if (!modulePath) {
        throwCliUsage(`未知的 connector 子命令: ${subCommand}`, '使用 openyida connector --help 查看可用子命令');
      }

      const connectorCommand = require(modulePath);
      const runConnector = subCommand === 'connection' ? connectorCommand.runConnection : connectorCommand.run;
      await runConnector(subArgs);
      break;
    }

    case 'corp-manager': {
      const { run: runCorpManager } = require('../lib/corp-manager/corp-manager');
      await runCorpManager(args);
      break;
    }

    case 'agent-center': {
      const { run: runAgentCenter } = require('../lib/agent-center/agent-center');
      await runAgentCenter(args);
      break;
    }

    case 'ai': {
      const { run: runAI } = require('../lib/ai/ai');
      await runAI(args);
      break;
    }

    case 'permission-verify': {
      await require('../lib/permission/permission-verify').run(args);
      break;
    }
    case 'permission-manage': {
      await require('../lib/permission/permission-manage').run(args);
      break;
    }
    case 'matrix': {
      await require('../lib/permission/matrix-manage').run(args);
      break;
    }
    case 'integration': {
      const subCommand = args[0];
      const subArgs = args.slice(1);  // 路由层消费 subCommand，传递剩余参数

      if (!subCommand || subCommand === '--help' || subCommand === '-h') {
        warn(t('cli.integration_help'));
        break;
      }

      if (subCommand === 'create') {
        const { run: runIntegration } = require('../lib/integration/integration-create');
        await runIntegration(subArgs);
      } else if (subCommand === 'update') {
        const { run: runIntegrationUpdate } = require('../lib/integration/integration-update');
        await runIntegrationUpdate(subArgs);
      } else if (['monitor', 'copy', 'rename', 'delete'].includes(subCommand)) {
        await require('../lib/integration/integration-manage').run(subCommand, subArgs);
      } else if (subCommand === 'list') {
        const { runList } = require('../lib/integration/integration-list');
        await runList(subArgs);
      } else if (subCommand === 'enable') {
        const { runEnable } = require('../lib/integration/integration-list');
        await runEnable(subArgs);
      } else if (subCommand === 'disable') {
        const { runDisable } = require('../lib/integration/integration-list');
        await runDisable(subArgs);
      } else if (subCommand === 'check') {
        const { run: runIntegrationCheck } = require('../lib/integration/integration-check');
        await runIntegrationCheck(subArgs);
      } else if (subCommand === 'verify' || subCommand === 'recover') {
        await require('../lib/integration/integration-execution').run(subCommand, subArgs);
      } else if (subCommand === 'detail-log') {
        const { run: runIntegrationDetailLog } = require('../lib/integration/integration-detail-log');
        await runIntegrationDetailLog(subArgs);
      } else if (subCommand === 'diagnose' || subCommand === 'doctor') {
        const { run: runIntegrationDiagnose } = require('../lib/integration/integration-diagnose');
        await runIntegrationDiagnose(subArgs);
      } else {
        throwCliUsage(t('cli.integration_unknown', subCommand), t('cli.integration_help_hint'));
      }
      break;
    }

    case 'dingtalk-link': {
      const { run: runDingTalkLink } = require('../lib/dingtalk/dingtalk-link');
      await runDingTalkLink(args);
      break;
    }

    case 'export-conversation': {
      const { exportConversation } = require('../lib/conversation/export-conversation');
      // 解析选项
      const options = {};
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--output' || args[i] === '-o') {
          options.output = args[++i];
        } else if (args[i] === '--input' || args[i] === '-i') {
          options.input = args[++i];
        } else if (args[i] === '--latest') {
          options.latest = true;
        } else if (args[i] === '--list') {
          options.list = true;
        }
      }
      await exportConversation(options);
      break;
    }

    case 'feedback': {
      if (args[0] === 'github') {
        await require('../lib/feedback/github').run(args.slice(1));
        break;
      }
      const { run: runFeedback } = require('../lib/feedback/feedback');
      await runFeedback(args);
      break;
    }

    case 'task-center': {
      const { run: runTaskCenter } = require('../lib/core/task-center');
      await runTaskCenter(args);
      break;
    }

    case 'batch': {
      const { run: runBatch } = require('../lib/core/batch');
      const summary = await runBatch(args);
      if (summary?.success === false) { process.exitCode = 1; }
      break;
    }

    case 'db-seq-fix': {
      const { run: runDbSeqFix } = require('../lib/db/db-seq-fix');
      await runDbSeqFix(args);
      break;
    }

    case 'update': {
      if (external.hasAuthProvider()) {
        external.rejectAuthProviderOperation();
      }
      const { runUpdate } = require('../lib/core/update');
      await runUpdate(currentVersion);
      break;
    }

    default: {
      throwUnknownCommand(command, args);
    }
  }
}

// Storage diagnostics must not create command-history files while observing a
// failing filesystem. Ordinary doctor and all other commands keep their logs.
const authDiagnostics = command === 'doctor' && (rawArgs.includes('--auth') || rawArgs.includes('--probe-auth-store'));
(authDiagnostics ? main() : require('../lib/core/command-context').trackCommand(command, main))
  .then(() => { commandReceipt.finish(process.exitCode || 0); })
  .catch((err) => {
    try {commandReceipt?.finish(err && err.exitCode ? err.exitCode : 1);} catch { /* Intent remains recoverable. */ }
    if (shouldUseStructuredErrorOutput(err, args) || String(err?.code || '').startsWith('EXTERNAL_AUTH_')) {
      console.error(JSON.stringify(toErrorPayload(err), null, 2));
    } else if (isCliError(err)) {
      warn(t('cli.exec_failed', err.message));
      if (err.usage) {
        warn(err.usage);
      }
    } else {
      warn(t('cli.exec_failed', err.message));
    }
    // Let pending stdout/stderr writes drain, especially large JSON diagnostics
    // sent through pipes on macOS/Linux. process.exit() can truncate them.
    process.exitCode = err && err.exitCode ? err.exitCode : 1;
  });
