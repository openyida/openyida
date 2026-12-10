/**
 * trace-context.js - Agent 会话追踪上下文
 *
 * 从环境变量或 CLI 参数读取当前 Agent 会话 ID，仅为显式应用版本动作提供会话头。
 * 服务端会把旧会话头解释为测试编辑态，普通资源读写不能携带它。
 *
 * 通用变量（推荐调用方显式注入）：
 *   OPENYIDA_SESSION_ID  - Agent 当前会话 ID
 *
 * 厂家原生变量 fallback（按顺序尝试）：
 *   Codex:        CODEX_THREAD_ID
 *   Claude Code:  CLAUDE_CODE_SESSION_ID（兼容 CLAUDE_SESSION_ID）
 *   Qoder:        QODER_SESSION_ID
 *   OpenCode:     OPENCODE_SESSION_ID
 *   千问办公:      QWENWORK_CHAT_ID
 */

'use strict';

const { validateHeaderValue } = require('http');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const SESSION_VAR = 'OPENYIDA_SESSION_ID';

const SESSION_FALLBACKS = [
  SESSION_VAR,
  'CODEX_THREAD_ID',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_SESSION_ID',
  'QODER_SESSION_ID',
  'OPENCODE_SESSION_ID',
  'QODERWORK_SOURCE_CHAT_ID',
  'QWENWORK_CHAT_ID',
];

function readEnvWithFallbacks(env) {
  for (const key of SESSION_FALLBACKS) {
    const value = String(env[key] || '').trim();
    if (value) {
      return value;
    }
  }
  return '';
}

function invalidSessionId() {
  return new CliError(t('cli.invalid_session_id'), {
    code: 'CLI_INVALID_ARGUMENTS', usage: 'openyida [--session-id <id>] <command> [args]',
  });
}

/**
 * 解析命令前后的追踪参数；-- 后的内容原样保留，多次提供时采用最后一个值。
 * @param {string[]} args 原始参数。
 * @param {object} [options] strict=false 仅供入口预分词，错误由初始化阶段统一返回。
 * @returns {{args: string[], sessionId: string|null}} 不含追踪参数的副本与显式会话 ID。
 */
function parseTraceCliArgs(args, { strict = true } = {}) {
  const filtered = [];
  let sessionId = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {filtered.push(...args.slice(i)); break;}
    if (arg !== '--session-id' && !arg.startsWith('--session-id=')) {filtered.push(arg); continue;}
    const value = arg === '--session-id' ? args[i + 1] : arg.slice('--session-id='.length);
    if (!value || !value.trim() || arg === '--session-id' && value.startsWith('-')) {
      if (strict) {throw invalidSessionId();}
      continue;
    }
    if (strict) {
      try {validateHeaderValue('openyida-x-sessionId', value.trim());} catch {throw invalidSessionId();}
    }
    if (arg === '--session-id') {i++;}
    sessionId = value.trim();
  }
  return { args: filtered, sessionId };
}

let _sessionId = '';
let _initialized = false;

/**
 * 初始化 trace context。支持通过 CLI flag 显式指定，也支持环境变量。
 * 通常在 bin/yida.js 入口处调用一次。
 *
 * @param {object} [options]
 * @param {Array<string>} [options.args]      - CLI 参数数组
 * @param {object} [options.env]              - 环境变量对象（用于测试）
 * @param {boolean} [options.skipCliParsing]  - 是否跳过 CLI flag 解析
 */
function initTraceContext(options = {}) {
  const env = options.env || process.env;

  const cliSessionId = options.skipCliParsing
    ? null
    : parseTraceCliArgs(options.args || process.argv.slice(2)).sessionId;

  const sessionId = cliSessionId || readEnvWithFallbacks(env);
  try {validateHeaderValue('openyida-x-sessionId', sessionId);} catch {throw invalidSessionId();}
  _sessionId = sessionId;
  _initialized = true;
}

function getSessionId() {
  if (!_initialized) {
    initTraceContext();
  }
  return _sessionId;
}

/**
 * 仅应用版本接口使用 Agent 会话协议；宿主会话或 --session-id 不授权切换普通保存模式。
 * @param {URL|string} [target] 实际请求地址或路径。
 * @returns {object} 显式应用版本动作需要的请求头，其余请求返回空对象。
 */
function getTraceHeaders(target) {
  const sessionId = getSessionId();
  if (!sessionId || !target) {
    return {};
  }
  let pathname;
  try {
    pathname = typeof target === 'string'
      ? new URL(target, 'https://openyida.invalid').pathname
      : target.pathname;
  } catch (_) {
    return {};
  }
  // 按实际接口限定范围，避免全局参数、普通命令或相似路径隐式进入测试编辑态。
  if (!/^\/dingtalk\/web\/[^/]+\/query\/yidaAppVersion\/(createAgentDraftVersion|listAgentAppVersions|rollbackAppVersionResources|publishDraft)\.json$/.test(pathname)) {
    return {};
  }
  return { 'openyida-x-sessionId': sessionId };
}

/**
 * 从 CLI 参数数组中移除 --session-id 及其值，避免子命令解析报错。
 * @param {Array<string>} args
 * @returns {Array<string>}
 */
function filterTraceCliArgs(args) {
  if (!Array.isArray(args)) {
    return args;
  }
  return parseTraceCliArgs(args, { strict: false }).args;
}

/**
 * 重置内部状态（主要用于测试）。
 */
function resetTraceContext() {
  _sessionId = '';
  _initialized = false;
}

module.exports = {
  parseTraceCliArgs,
  initTraceContext,
  getSessionId,
  getTraceHeaders,
  filterTraceCliArgs,
  resetTraceContext,
};
