'use strict';

// 设计器本地草稿模式：宿主通过环境变量声明当前未保存画布，
// CLI 只允许读取类命令和离线草稿命令，拒绝一切会修改线上宜搭资源的命令。

const fs = require('node:fs');
const path = require('node:path');
const { CliError } = require('./cli-error');

const DRAFT_FILE_ENV = 'OPENYIDA_DESIGNER_DRAFT_FILE';
const KIND_ENV = 'OPENYIDA_DESIGNER_KIND';
const APP_TYPE_ENV = 'OPENYIDA_DESIGNER_APP_TYPE';
const SELECTED_ENV = 'OPENYIDA_DESIGNER_SELECTED';

const DESIGNER_KINDS = new Set(['form', 'approval_flow', 'logic_flow']);
const APP_TYPE_PATTERN = /^APP_[A-Za-z0-9_-]{1,200}$/;
// 身份、环境与自更新类命令即使不写线上资源，也不应在受限草稿轮次中改变运行环境。
const BLOCKED_ROOTS = new Set(['login', 'login-qwenwork', 'logout', 'auth', 'org', 'update', 'agent', 'env']);
const HELP_FLAGS = new Set(['--help', '-h']);

function blocked(message, details = {}) {
  return new CliError(message, { code: 'DESIGNER_DRAFT_COMMAND_BLOCKED', details });
}

function resolveDraftFile(value, resolveRoot) {
  if (path.isAbsolute(value)) {
    return value;
  }
  const root = resolveRoot ? resolveRoot() : process.cwd();
  return path.resolve(root, value);
}

function defaultProjectRoot() {
  return require('./utils').findProjectRoot();
}

/**
 * 读取宿主声明的设计器草稿上下文；未声明时返回 null（普通搭建模式）。
 * 相对草稿路径按 OpenYida 项目根目录解析，与 .cache/openyida 下的其他宿主文件一致。
 */
function readDesignerDraftContext(env = process.env, { resolveRoot = defaultProjectRoot } = {}) {
  const rawFile = typeof env[DRAFT_FILE_ENV] === 'string' ? env[DRAFT_FILE_ENV].trim() : '';
  if (!rawFile) {
    return null;
  }
  const kind = String(env[KIND_ENV] || '').trim();
  const appType = String(env[APP_TYPE_ENV] || '').trim();
  if (!DESIGNER_KINDS.has(kind) || !APP_TYPE_PATTERN.test(appType)) {
    throw blocked('Designer draft mode requires a valid designer kind and appType.', {
      kind: kind || null,
      appType: appType || null,
    });
  }
  const selectedNodeIds = String(env[SELECTED_ENV] || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  return {
    draftFile: resolveDraftFile(rawFile, resolveRoot),
    kind,
    appType,
    selectedNodeIds,
  };
}

function resolveCommandEntry(command, args, entries) {
  const argv = [command, ...args];
  const matches = entries.flatMap(entry => [entry.path, ...(entry.aliases || []).map(alias => alias.split(/\s+/))]
    .filter(candidate => Array.isArray(candidate) && candidate.length && candidate.every((token, index) => token === argv[index]))
    .map(candidate => ({ entry, length: candidate.length })));
  matches.sort((a, b) => b.length - a.length);
  return matches[0]?.entry || null;
}

function referencedAppTypes(args) {
  return args.flatMap(token => {
    const value = String(token);
    const candidate = value.includes('=') ? value.slice(value.indexOf('=') + 1) : value;
    return APP_TYPE_PATTERN.test(candidate) ? [candidate] : [];
  });
}

/**
 * 草稿模式下只放行声明为不修改线上宜搭（mutates_yida === false）的命令，
 * 并限制命令只能引用当前绑定应用。未声明草稿模式时不做任何限制。
 */
function assertDesignerDraftInvocation(command, args = [], options = {}) {
  const env = options.env || process.env;
  if (typeof env[DRAFT_FILE_ENV] !== 'string' || !env[DRAFT_FILE_ENV].trim()) {
    return null;
  }
  const context = readDesignerDraftContext(env, options);
  if (!command || HELP_FLAGS.has(command) || command === '--version' || command === '-v'
      || args.some(arg => HELP_FLAGS.has(arg))) {
    return context;
  }
  if (BLOCKED_ROOTS.has(command)) {
    throw blocked(`Designer draft mode does not allow "${command}".`, { command });
  }
  const entries = options.entries || require('./command-manifest').flattenCommandManifest();
  const entry = resolveCommandEntry(command, args, entries);
  if (!entry) {
    throw blocked(`Designer draft mode does not allow unknown command "${command}".`, { command });
  }
  const effect = entry.sideEffect || {};
  if (effect.mutates_yida !== false || effect.kind === 'mixed') {
    throw blocked(
      `Designer draft mode only edits the local canvas draft; "${entry.path.join(' ')}" can modify online Yida resources. ` +
      'Use the draft commands instead, and let the user save or publish in the designer.',
      { command: entry.id },
    );
  }
  const foreignApp = referencedAppTypes(args).find(appType => appType !== context.appType);
  if (foreignApp) {
    throw blocked(`Designer draft mode is bound to ${context.appType}; "${foreignApp}" is out of scope.`, {
      command: entry.id,
      appType: foreignApp,
    });
  }
  return context;
}

/** 原子写入候选草稿，避免中断时留下半个 JSON。 */
function writeDraftFile(file, draft) {
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(draft, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, target);
  return target;
}

module.exports = {
  APP_TYPE_ENV,
  DRAFT_FILE_ENV,
  KIND_ENV,
  SELECTED_ENV,
  assertDesignerDraftInvocation,
  readDesignerDraftContext,
  writeDraftFile,
};
