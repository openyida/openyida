/**
 * trace-context.js - Agent 会话追踪上下文
 *
 * 负责从环境变量或 CLI 参数中读取当前 Agent 会话 ID，并以统一格式注入到
 * 所有宜搭 HTTP 请求头中。
 *
 * 通用变量（推荐调用方显式注入）：
 *   OPENYIDA_SESSION_ID  - Agent 当前会话 ID
 *
 * 厂家原生变量 fallback（按顺序尝试）：
 *   Codex:        CODEX_THREAD_ID
 *   Claude Code:  CLAUDE_SESSION_ID
 *   Qoder:        QODER_SESSION_ID
 *   OpenCode:     OPENCODE_SESSION_ID
 *   千问办公:      QWENWORK_CHAT_ID
 */

'use strict';

const SESSION_VAR = 'OPENYIDA_SESSION_ID';

const SESSION_FALLBACKS = [
  'OPENYIDA_SESSION_ID',
  'CODEX_THREAD_ID',
  'CLAUDE_SESSION_ID',
  'QODER_SESSION_ID',
  'OPENCODE_SESSION_ID',
  'QWENWORK_CHAT_ID',
];

function readEnvWithFallbacks(primaryKey, fallbackKeys) {
  const primary = process.env[primaryKey];
  if (primary) {
    return primary;
  }
  for (const key of fallbackKeys) {
    if (key === primaryKey) {
      continue;
    }
    const value = process.env[key];
    if (value) {
      return value;
    }
  }
  return '';
}

function extractArg(args, flag) {
  const index = args.indexOf(flag);
  if (index === -1) {
    return null;
  }
  const next = args[index + 1];
  if (!next || next.startsWith('--')) {
    return null;
  }
  return next;
}

function removeArgPair(args, flag) {
  const index = args.indexOf(flag);
  if (index === -1) {
    return args;
  }
  const next = args[index + 1];
  const removeCount = next && !next.startsWith('--') ? 2 : 1;
  return args.slice(0, index).concat(args.slice(index + removeCount));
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
    : extractArg(options.args || process.argv.slice(3), '--session-id');

  _sessionId = cliSessionId || env[SESSION_VAR] || readEnvWithFallbacks(SESSION_VAR, SESSION_FALLBACKS);
  _initialized = true;
}

function getSessionId() {
  if (!_initialized) {
    initTraceContext();
  }
  return _sessionId;
}

function getTraceHeaders() {
  const sessionId = getSessionId();
  const headers = {};
  if (sessionId) {
    headers['openyida-x-sessionId'] = sessionId;
  }
  return headers;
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
  return removeArgPair(args, '--session-id');
}

/**
 * 重置内部状态（主要用于测试）。
 */
function resetTraceContext() {
  _sessionId = '';
  _initialized = false;
}

module.exports = {
  initTraceContext,
  getSessionId,
  getTraceHeaders,
  filterTraceCliArgs,
  resetTraceContext,
};
