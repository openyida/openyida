/**
 * utils.js - 宜搭 CLI 公共工具函数
 *
 * 导出函数：
 *   findProjectRoot()         - 查找项目根目录
 *   loadCookieData()          - 已废弃：默认登录态不再读取 Cookie 缓存
 *   getAuthStatus()           - 读取当前鉴权模式的安全状态摘要
 *   triggerLogin()            - 触发登录
 *   resolveBaseUrl()          - 从 authData 中解析 base_url
 *   isLoginExpired()          - 检测响应体是否表示登录过期
 *   isCsrfTokenExpired()      - 检测响应体是否表示 csrf_token 过期
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { t } = require('./i18n');
const { warn } = require('./chalk');
const { getCommandContextHeaders, observeCommandResponse, observeCommandNetworkError } = require('./command-context');
const { getTraceHeaders } = require('./trace-context');
const external = require('../auth/auth-provider');
const authChallenges = new WeakMap();
const authRefreshFailures = new WeakMap();

// ── 项目根目录查找 ────────────────────────────────────

const AGENT_BROWSER_TOOLS = new Set(['codex', 'qwenwork', 'qoderwork', 'qoder']);

function isTruthyEnvValue(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function normalizeSignal(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizePathSignal(value) {
  return normalizeSignal(value).replace(/\\/g, '/');
}

function includesAnySignal(value, signals) {
  const normalized = normalizeSignal(value);
  return signals.some(signal => normalized.includes(signal));
}

function includesAnyPathSignal(value, signals) {
  const normalized = normalizePathSignal(value);
  return signals.some(signal => normalized.includes(signal));
}

function resolveEnvWorkspaceRoot(rawPath, source) {
  if (!rawPath) {
    return null;
  }

  const candidates = [
    rawPath,
    path.join(rawPath, 'project'),
    path.join(rawPath, 'workspace'),
    path.join(rawPath, 'workspace', 'project'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'config.json'))) {
      return { workspaceRoot: candidate, workspaceRootSource: source };
    }
  }

  return { workspaceRoot: rawPath, workspaceRootSource: source };
}

function defaultWorkspaceRoot(cwd) {
  return {
    workspaceRoot: path.join(cwd, 'project'),
    workspaceRootSource: 'cwd_project',
  };
}

function firstWorkspaceRoot(candidates, fallback) {
  for (const candidate of candidates) {
    const resolved = resolveEnvWorkspaceRoot(candidate.path, candidate.source);
    if (resolved) {
      return resolved;
    }
  }
  return fallback;
}

function hasQwenWorkWebSignal(env) {
  // Sandbox-specific signals describe where the command runs, even if a
  // desktop shell's product markers were inherited by the remote process.
  if (env.QWENWORK_SANDBOX_ID || env.QWENWORK_PREVIEW_URL || env.QWENWORK_VNC_URL) {
    return true;
  }
  if (hasQwenWorkDesktopSignal(env)) { return false; }
  // ACP is a transport shared by desktop and web. A workspace path alone
  // likewise says nothing about the execution environment.
  return !!(
    isTruthyEnvValue(env.QWENWORK) ||
    includesAnySignal(env.AGENT_PLATFORM, ['qwenwork'])
  );
}

function hasQwenWorkDesktopSignal(env) {
  const bundleId = env.__CFBundleIdentifier;
  const product = env.QODER_WORK_INTEGRATION_PRODUCT;
  const qoderConfigDir = `${env.QODERCN_CONFIG_DIR || ''} ${env.QODER_CONFIG_DIR || ''}`;
  const qoderWorkerCwd = env.QODER_WORKER_CWD;
  return !!(
    ['desktop', 'qwen_work'].includes(normalizeSignal(env.QWENWORK_INTEGRATION_MODE)) ||
    ['desktop', 'qwen_work'].includes(normalizeSignal(env.QWENWORKCN_INTEGRATION_MODE)) ||
    isTruthyEnvValue(env.QWENWORK_INTEGRATION_MODE) ||
    isTruthyEnvValue(env.QWENWORKCN_INTEGRATION_MODE) ||
    includesAnySignal(product, ['qwenwork', 'qwen-work', 'qwenworkcn']) ||
    includesAnySignal(bundleId, ['qwenwork', 'qwen-work']) ||
    includesAnyPathSignal(qoderConfigDir, ['.qwenworkcn']) ||
    includesAnyPathSignal(qoderWorkerCwd, ['.qwenworkcn/workspace', '/.qwenworkcn/'])
  );
}

function qoderBundleId(env) {
  return normalizeSignal(env.__CFBundleIdentifier);
}

function hasNewQoderAppSignal(env) {
  return qoderBundleId(env) === 'com.qoder.app' || (
    normalizeSignal(env.QODER_PRODUCT_ID) === 'qoder' &&
    normalizeSignal(env.QODER_SESSION_TYPE) === 'app'
  );
}

function hasQoderIdeSignal(env) {
  return qoderBundleId(env) === 'com.qoder.ide';
}

function hasQoderWorkSignal(env) {
  return normalizeSignal(env.QODERCLI_INTEGRATION_MODE) === 'qoder_work' ||
    qoderBundleId(env) === 'com.qoder.work';
}

function buildRuntimeTool(info, options) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const runtime = info.runtime || (hasDesktopEnvironment(env, platform) ? 'desktop_shell' : 'agent_cli');
  const desktopShell = info.desktopShell !== undefined
    ? !!info.desktopShell
    : runtime === 'desktop_shell';
  const agentBrowser = info.agentBrowser !== undefined
    ? !!info.agentBrowser
    : AGENT_BROWSER_TOOLS.has(info.tool);

  return {
    tool: info.tool,
    displayName: info.displayName,
    dirName: info.dirName,
    workspaceRoot: info.workspaceRoot,
    workspaceRootSource: info.workspaceRootSource,
    runtime,
    subtype: info.subtype || info.tool,
    capabilities: {
      desktop_shell: desktopShell,
      agent_browser: agentBrowser,
      browser_auto_open: desktopShell,
      playwright_required: false,
    },
  };
}

function detectRuntimeCapabilities(options = {}) {
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const platform = options.platform || process.platform;
  const fallbackWorkspace = defaultWorkspaceRoot(cwd);

  // QwenWork web may retain MuleRun variables; identify the execution
  // environment before considering generic MuleRun/Qoder compatibility vars.
  if (hasQwenWorkWebSignal(env)) {
    const workspace = firstWorkspaceRoot([
      { path: env.QWENWORK_WORKSPACE_DIR, source: 'QWENWORK_WORKSPACE_DIR' },
      { path: env.MULE_WORKSPACE_DIR, source: 'MULE_WORKSPACE_DIR' },
    ], fallbackWorkspace);
    return buildRuntimeTool({
      tool: 'qwenwork',
      displayName: 'QwenWork（千问办公）',
      dirName: '.qwenworkcn',
      workspaceRoot: workspace.workspaceRoot,
      workspaceRootSource: workspace.workspaceRootSource,
      runtime: 'web_sandbox',
      subtype: 'qwenwork_web',
      desktopShell: false,
      agentBrowser: true,
    }, { env, platform });
  }

  // QwenWork desktop inherits several QODER_* variables from the QoderWork
  // upgrade path, so qwenwork/qwenworkcn product markers are stronger than
  // generic Qoder or QoderWork detection.
  if (hasQwenWorkDesktopSignal(env)) {
    const workspace = firstWorkspaceRoot([
      { path: env.QODER_WORKER_CWD, source: 'QODER_WORKER_CWD' },
      { path: env.QWENWORK_WORKSPACE_DIR, source: 'QWENWORK_WORKSPACE_DIR' },
    ], fallbackWorkspace);
    return buildRuntimeTool({
      tool: 'qwenwork',
      displayName: 'QwenWork（千问办公）',
      dirName: '.qwenworkcn',
      workspaceRoot: workspace.workspaceRoot,
      workspaceRootSource: workspace.workspaceRootSource,
      runtime: 'desktop_shell',
      subtype: 'qwenwork_desktop',
      desktopShell: true,
      agentBrowser: true,
    }, { env, platform });
  }

  // 新 Qoder 桌面应用。产品 ID + session type 是 Windows/Linux 的跨平台信号，
  // macOS Bundle ID 作为宿主进程的强信号。
  if (hasNewQoderAppSignal(env)) {
    return buildRuntimeTool({
      tool: 'qoder',
      displayName: 'Qoder',
      dirName: '.qoder',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      runtime: 'desktop_shell',
      subtype: 'qoder_app',
      desktopShell: true,
    }, { env, platform });
  }

  // 原 Qoder 桌面开发产品已更名为 Qoder IDE。精确 Bundle ID 必须优先于
  // QoderWork 的旧兼容变量，避免真实 IDE 环境被归入 .qoderwork。
  if (hasQoderIdeSignal(env)) {
    return buildRuntimeTool({
      tool: 'qoder',
      displayName: 'Qoder IDE',
      dirName: '.qoder',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'qoder_ide',
    }, { env, platform });
  }

  // QoderWork 是独立产品，必须使用精确信号。它可能继承 QODER_IDE / CLAUDE_CODE
  // 兼容变量，因此在这些通用信号之前检测。
  if (hasQoderWorkSignal(env)) {
    return buildRuntimeTool({
      tool: 'qoderwork',
      displayName: 'QoderWork',
      dirName: '.qoderwork',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      runtime: 'desktop_shell',
      subtype: 'qoderwork_desktop',
      desktopShell: true,
    }, { env, platform });
  }

  // Qoder IDE / Qoder Agent（无宿主 Bundle ID 的 CLI 集成模式）
  if (env.QODER_IDE || env.QODER_AGENT) {
    return buildRuntimeTool({
      tool: 'qoder',
      displayName: 'Qoder IDE',
      dirName: '.qoder',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'qoder_ide',
    }, { env, platform });
  }

  // OpenAI Codex
  if (
    env.CODEX_SHELL ||
    env.CODEX_CI ||
    env.CODEX_THREAD_ID ||
    env.CODEX_HOME ||
    (env.__CFBundleIdentifier || '').toLowerCase().includes('codex')
  ) {
    return buildRuntimeTool({
      tool: 'codex',
      displayName: 'Codex',
      dirName: '.codex',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'codex',
    }, { env, platform });
  }

  // MuleRun（内部基于 Claude Code SDK，会同时设置 CLAUDE_CODE 变量，需先于 Claude Code 检测）
  if (env.MULERUN_CHAT_ID || env.MULE_DATA_DIR) {
    return buildRuntimeTool({
      tool: 'mulerun',
      displayName: 'MuleRun',
      dirName: '.mulerun',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'mulerun',
      agentBrowser: false,
    }, { env, platform });
  }

  // Claude Code
  if (env.CLAUDE_CODE_ENTRYPOINT || env.CLAUDE_CODE) {
    return buildRuntimeTool({
      tool: 'claude-code',
      displayName: 'Claude Code',
      dirName: '.claude',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'claude-code',
      agentBrowser: false,
    }, { env, platform });
  }

  // OpenCode
  // Windows 上配置目录为 ~/.config/opencode，macOS/Linux 为 ~/.opencode。
  // OpenCode 当前运行时会暴露 OPENCODE_CLIENT；保留 OPENCODE 兼容旧检测。
  if (env.OPENCODE || env.OPENCODE_CLIENT) {
    const opencodeDirName = platform === 'win32'
      ? path.join('.config', 'opencode')
      : '.opencode';
    return buildRuntimeTool({
      tool: 'opencode',
      displayName: 'OpenCode',
      dirName: opencodeDirName,
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'opencode',
      agentBrowser: false,
    }, { env, platform });
  }

  // Cursor
  if (env.CURSOR_TRACE_ID || (env.VSCODE_GIT_ASKPASS_NODE || '').includes('Cursor')) {
    return buildRuntimeTool({
      tool: 'cursor',
      displayName: 'Cursor',
      dirName: '.cursor',
      workspaceRoot: fallbackWorkspace.workspaceRoot,
      workspaceRootSource: fallbackWorkspace.workspaceRootSource,
      subtype: 'cursor',
      agentBrowser: false,
    }, { env, platform });
  }

  return {
    tool: null,
    displayName: null,
    dirName: null,
    workspaceRoot: fallbackWorkspace.workspaceRoot,
    workspaceRootSource: fallbackWorkspace.workspaceRootSource,
    runtime: hasDesktopEnvironment(env, platform) ? 'desktop_shell' : 'unknown',
    subtype: null,
    capabilities: {
      desktop_shell: hasDesktopEnvironment(env, platform),
      agent_browser: false,
      browser_auto_open: hasDesktopEnvironment(env, platform),
      playwright_required: false,
    },
  };
}

/**
 * 检测当前活跃的 AI 工具。
 * 优先级：环境变量 > 兜底检测
 *
 * 注意：只返回当前"活跃"的工具，不返回已安装但未使用的工具。
 *
 * @returns {{ tool: string, displayName: string, dirName: string, workspaceRoot: string }|null}
 */
function detectActiveTool() {
  const runtime = detectRuntimeCapabilities();
  return runtime.tool ? runtime : null;
}

function hasDesktopEnvironment(env = process.env, platform = process.platform) {
  if (env.OPENYIDA_ASSUME_DESKTOP === '1') {
    return true;
  }
  if (env.CI || env.CODEX_CI) {
    return false;
  }
  if (platform === 'darwin' || platform === 'win32') {
    return true;
  }
  if (platform === 'linux') {
    return !!(
      env.DISPLAY ||
      env.WAYLAND_DISPLAY ||
      env.MIR_SOCKET ||
      ['x11', 'wayland'].includes(String(env.XDG_SESSION_TYPE || '').toLowerCase())
    );
  }
  return false;
}

/**
 * 获取当前环境应使用的 npm 可执行文件路径
 * @returns {string} npm 可执行文件路径或命令名
 */
function getNpmExecutable() {
  return 'npm';
}

/**
 * 获取当前环境应使用的 node 可执行文件路径
 * @returns {string} node 可执行文件路径或命令名
 */
function getNodeExecutable() {
  return 'node';
}

function isEnvAuthMode(env = process.env) {
  const { isEnvTokenAuthMode } = require('../auth/token-store');
  return isEnvTokenAuthMode(env);
}

function isTokenAuthMode(_env = process.env) {
  return true;
}

function normalizeEnvBaseUrl(baseUrl, fallbackBaseUrl) {
  const raw = String(baseUrl || fallbackBaseUrl || 'https://www.aliwork.com').trim();
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

// Project root and skills directory helpers.
const YIDA_SKILLS_DIR_NAME = 'yida-skills';
const RUNTIME_WORKSPACE_SOURCES = new Set([
  'QWENWORK_WORKSPACE_DIR',
  'MULE_WORKSPACE_DIR',
  'QODER_WORKER_CWD',
]);

function pathFromEnv(value, homeDir = os.homedir()) {
  const raw = String(value || '').trim();
  if (!raw) {
    return null;
  }
  if (raw === '~') {
    return homeDir;
  }
  if (raw.startsWith(`~${path.sep}`) || raw.startsWith('~/')) {
    return path.join(homeDir, raw.slice(2));
  }
  return path.resolve(raw);
}

function projectRootCandidate(projectRoot, source, reason, authoritative = false) {
  return {
    projectRoot,
    source,
    reason,
    authoritative,
    exists: fs.existsSync(projectRoot),
    hasConfig: fs.existsSync(path.join(projectRoot, 'config.json')),
  };
}

function runtimeWorkspaceReason(runtime) {
  const subtype = runtime && (runtime.subtype || runtime.tool);
  return subtype
    ? `${subtype}_runtime_workspace_root`
    : 'runtime_workspace_root';
}

function isRuntimeWorkspaceSource(source) {
  const normalized = String(source || '').trim();
  return normalized.startsWith('env:') || RUNTIME_WORKSPACE_SOURCES.has(normalized);
}

function detectRuntimeCapabilitiesCompat(options = {}) {
  const runtimeDetector = module.exports && module.exports.detectRuntimeCapabilities;
  if (typeof runtimeDetector === 'function') {
    return runtimeDetector(options);
  }

  const cwd = path.resolve(options.cwd || process.cwd());
  const activeTool = Object.prototype.hasOwnProperty.call(options, 'activeTool')
    ? options.activeTool
    : detectActiveTool();

  if (activeTool) {
    return {
      ...activeTool,
      workspaceRootSource: activeTool.workspaceRootSource || 'legacy_active_tool',
      runtime: activeTool.runtime || null,
      subtype: activeTool.subtype || activeTool.tool,
      capabilities: activeTool.capabilities || null,
    };
  }

  return {
    tool: null,
    displayName: null,
    dirName: null,
    workspaceRoot: path.join(cwd, 'project'),
    workspaceRootSource: 'cwd_project',
    runtime: null,
    subtype: null,
    capabilities: null,
  };
}

function resolveProjectRoot(options = {}) {
  const env = options.env || process.env;
  const cwd = path.resolve(options.cwd || process.cwd());
  const runtimeOptions = {
    env,
    cwd,
    home: options.home || options.homeDir,
    platform: options.platform,
  };
  if (Object.prototype.hasOwnProperty.call(options, 'activeTool')) {
    runtimeOptions.activeTool = options.activeTool;
  }
  const runtime = options.runtime || detectRuntimeCapabilitiesCompat(runtimeOptions);
  const activeTool = Object.prototype.hasOwnProperty.call(options, 'activeTool')
    ? options.activeTool
    : (runtime && runtime.tool ? runtime : detectActiveTool());
  const candidates = [];

  const addCandidate = (candidate) => {
    if (!candidate || !candidate.projectRoot) {
      return null;
    }
    candidates.push(candidate);
    return candidate;
  };

  if (runtime && runtime.workspaceRoot) {
    addCandidate(projectRootCandidate(
      runtime.workspaceRoot,
      runtime.workspaceRootSource || 'runtime.workspaceRoot',
      runtimeWorkspaceReason(runtime),
      isRuntimeWorkspaceSource(runtime.workspaceRootSource)
    ));
  }

  const authoritativeCandidate = candidates.find((candidate) => candidate.authoritative);
  if (authoritativeCandidate) {
    return {
      ...authoritativeCandidate,
      candidates,
    };
  }

  const cwdConfigCandidate = projectRootCandidate(cwd, 'cwd:config.json', 'current_directory_has_config');
  if (cwdConfigCandidate.hasConfig) {
    addCandidate(cwdConfigCandidate);
    return {
      ...cwdConfigCandidate,
      candidates,
    };
  }

  const nestedProjectRoot = path.join(cwd, 'project');
  const nestedConfigCandidate = projectRootCandidate(
    nestedProjectRoot,
    'cwd:project/config.json',
    'nested_project_directory_has_config'
  );
  if (nestedConfigCandidate.hasConfig) {
    addCandidate(nestedConfigCandidate);
    return {
      ...nestedConfigCandidate,
      candidates,
    };
  }

  if (activeTool && activeTool.workspaceRoot && fs.existsSync(activeTool.workspaceRoot)) {
    const activeCandidate = projectRootCandidate(
      activeTool.workspaceRoot,
      activeTool.workspaceRootSource || 'active_tool:workspaceRoot',
      activeTool.workspaceRootReason || 'active_tool_workspace_exists'
    );
    addCandidate(activeCandidate);
    return {
      ...activeCandidate,
      candidates,
    };
  }

  const fallbackCandidate = projectRootCandidate(cwd, 'cwd:fallback', 'fallback_to_current_directory');
  addCandidate(fallbackCandidate);
  return {
    ...fallbackCandidate,
    candidates,
  };
}

/**
 * 查找项目根目录（project 工作区）。
 *
 * @returns {string} 项目根目录的绝对路径
 */
function findProjectRoot() {
  return resolveProjectRoot().projectRoot;
}

function normalizeCandidateKey(filePath) {
  const normalized = path.resolve(filePath);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function nearestExistingAncestor(dirPath) {
  let current = path.resolve(dirPath);
  while (current) {
    try {
      const stat = fs.statSync(current);
      if (stat.isDirectory()) {
        return current;
      }
    } catch (error) {
      // 沙箱拒绝访问的候选不可用，不能继续向上探测并将父目录误判为可写。
      if (['EACCES', 'EPERM'].includes(error.code)) { return null; }
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) { throw error; }
    }
    const parent = path.dirname(current);
    if (parent === current) { return null; }
    current = parent;
  }
  return null;
}

function canWritePath(destPath) {
  const parentDir = path.dirname(destPath);
  const nearest = nearestExistingAncestor(parentDir);
  if (!nearest) {
    return false;
  }
  try {
    fs.accessSync(nearest, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function appendYidaSkillsDir(skillsRoot) {
  const resolved = path.resolve(skillsRoot);
  if (path.basename(resolved) === YIDA_SKILLS_DIR_NAME) {
    return resolved;
  }
  return path.join(resolved, YIDA_SKILLS_DIR_NAME);
}

function parseQwenWorkConfigSkillPaths(env = process.env) {
  const raw = String(env.QWENWORK_CONFIG_CONTENT || '').trim();
  if (!raw) {
    return { paths: [], error: null };
  }
  try {
    const config = JSON.parse(raw);
    const paths = config &&
      config.skills &&
      Array.isArray(config.skills.paths)
      ? config.skills.paths
      : [];
    return {
      paths: paths.filter((entry) => String(entry || '').trim()),
      error: null,
    };
  } catch (error) {
    return {
      paths: [],
      error: error.message,
    };
  }
}

function buildSkillsCandidate(destPath, source, scope, reason) {
  const parentDir = path.dirname(destPath);
  const nearestWritableBase = nearestExistingAncestor(parentDir);
  const writable = canWritePath(destPath);
  return {
    path: destPath,
    source,
    scope,
    reason,
    exists: fs.existsSync(destPath),
    parent: parentDir,
    parent_exists: fs.existsSync(parentDir),
    nearest_existing_parent: nearestWritableBase,
    writable,
    usable: writable,
    workspace_only: scope === 'workspace',
  };
}

function buildSkillsDiagnostics(options = {}) {
  const env = options.env || process.env;
  const cwd = path.resolve(options.cwd || process.cwd());
  const homeDir = options.homeDir || os.homedir();
  const runtimeOptions = {
    env,
    cwd,
    home: homeDir,
    platform: options.platform,
  };
  if (Object.prototype.hasOwnProperty.call(options, 'activeTool')) {
    runtimeOptions.activeTool = options.activeTool;
  }
  const runtime = options.runtime || detectRuntimeCapabilitiesCompat(runtimeOptions);
  const activeTool = Object.prototype.hasOwnProperty.call(options, 'activeTool')
    ? options.activeTool
    : (runtime && runtime.tool ? runtime : detectActiveTool());
  const projectResolution = options.projectResolution || resolveProjectRoot({
    env,
    cwd,
    homeDir,
    runtime,
    activeTool,
  });
  const projectRoot = options.projectRoot || projectResolution.projectRoot;
  const candidates = [];
  const seen = new Set();
  const qwenWorkSubtype = activeTool && activeTool.tool === 'qwenwork'
    ? (activeTool.subtype || runtime.subtype || null)
    : null;
  const configSkillPaths = parseQwenWorkConfigSkillPaths(env);

  const addCandidate = (destPath, source, scope, reason) => {
    if (!destPath) {
      return;
    }
    const normalizedDest = path.resolve(destPath);
    const key = normalizeCandidateKey(normalizedDest);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    candidates.push(buildSkillsCandidate(normalizedDest, source, scope, reason));
  };

  if (qwenWorkSubtype === 'qwenwork_web') {
    for (const skillPath of configSkillPaths.paths) {
      const expanded = pathFromEnv(skillPath, homeDir);
      addCandidate(
        appendYidaSkillsDir(expanded),
        'env:QWENWORK_CONFIG_CONTENT.skills.paths',
        'host-config',
        'qwenwork_web_configured_skills_path'
      );
    }
    addCandidate(
      path.join(projectRoot, '.qwenwork', 'market-skills', YIDA_SKILLS_DIR_NAME),
      'workspace:.qwenwork/market-skills',
      'workspace',
      'qwenwork_web_workspace_market_skills'
    );
  }

  if (qwenWorkSubtype === 'qwenwork_desktop') {
    addCandidate(
      path.join(homeDir, '.qwenworkcn', 'skills', YIDA_SKILLS_DIR_NAME),
      'home:.qwenworkcn/skills',
      'user',
      'qwenwork_desktop_user_skills_dir'
    );
    addCandidate(
      path.join(projectRoot, '.qwenwork', 'market-skills', YIDA_SKILLS_DIR_NAME),
      'workspace:.qwenwork/market-skills',
      'workspace',
      'qwenwork_desktop_workspace_market_skills_fallback'
    );
  }

  if (activeTool && activeTool.dirName) {
    addCandidate(
      path.join(homeDir, activeTool.dirName, 'skills', YIDA_SKILLS_DIR_NAME),
      `home:${activeTool.dirName}/skills`,
      'user',
      `${activeTool.tool}_user_skills_dir`
    );
    addCandidate(
      path.join(projectRoot, YIDA_SKILLS_DIR_NAME),
      'workspace:yida-skills',
      'workspace',
      `${activeTool.tool}_workspace_skills_fallback`
    );
  }

  if (!activeTool) {
    addCandidate(
      path.join(projectRoot, YIDA_SKILLS_DIR_NAME),
      'workspace:yida-skills',
      'workspace',
      'no_active_tool_workspace_fallback'
    );
  }

  const selected = candidates.find((candidate) => candidate.usable) || candidates[0] || null;
  const diagnostics = {
    config_content_error: configSkillPaths.error,
    fallback: selected && selected.workspace_only
      ? 'workspace_only_current_workspace_effect'
      : null,
    install_note: null,
  };

  return {
    schema_version: 1,
    active_tool: activeTool
      ? {
        tool: activeTool.tool,
        displayName: activeTool.displayName,
        dirName: activeTool.dirName,
        runtime: activeTool.runtime || runtime.runtime || null,
        subtype: activeTool.subtype || runtime.subtype || null,
      }
      : null,
    selected,
    candidates,
    diagnostics,
  };
}

function resolveTokenBaseUrl(root, fallbackBaseUrl, session) {
  if (session && session.base_url) {
    return normalizeEnvBaseUrl(session.base_url, fallbackBaseUrl);
  }
  try {
    const { getCurrentEnvConfig } = require('./env-manager');
    const { config } = getCurrentEnvConfig(root);
    return normalizeEnvBaseUrl(process.env.OPENYIDA_ENDPOINT || config.baseUrl, fallbackBaseUrl);
  } catch {
    return fallbackBaseUrl;
  }
}

function loadTokenAuthData(projectRoot, defaultBaseUrl) {
  try {
    const { loadTokenSession } = require('../auth/token-store');
    const { sessionIdentity } = require('../auth/session-identity');
    const session = loadTokenSession({ projectRoot });
    if (!session || (!session.access_token && !session.refresh_token)) {
      return null;
    }
    return {
      ...sessionIdentity(session),
      corp_id: session.corp_id,
      corp_name: session.corp_name,
      user_id: session.user_id,
      base_url: resolveTokenBaseUrl(projectRoot, defaultBaseUrl, session),
      client_id: session.client_id,
      auth_source: session.auth_source || 'token',
      auth_store: session.auth_store,
      auth_profile: session.auth_profile,
      persistence_scope: session.persistence_scope,
      user_auth_store_writable: session.user_auth_store_writable,
      warning: session.warning,
      auth_mode: 'token',
    };
  } catch {
    return null;
  }
}

async function resolveBearerAuthHeaders(options = {}) {
  const { readManagedContext } = require('../agent/managed-context');
  const managed = readManagedContext(options.env || process.env);
  if (managed) {
    const headers = {
      Authorization: `Bearer ${managed.taskGrant}`,
      'X-OpenYida-Local-Run-Id': managed.runId,
      'X-OpenYida-Local-Attempt-Id': managed.attemptId,
      'X-OpenYida-Local-App-Type': managed.appType,
    };
    return { tokenAuth: true, headers };
  }
  if (external.hasAuthProvider()) {
    return { tokenAuth: false, headers: await external.getRequestAuthHeaders(options) };
  }
  if (!isTokenAuthMode()) {
    return { tokenAuth: false, headers: {} };
  }
  const { getAccessToken } = require('../auth/token-auth');
  const accessToken = await getAccessToken({
    projectRoot: options.projectRoot,
    onCredentialVersion: options.onCredentialVersion,
  });
  return {
    tokenAuth: true,
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  };
}

// ── 登录态缓存读取 ────────────────────────────────────

/**
 * 已废弃：默认登录态不再读取 Cookie。
 * 保留函数名用于断言 legacy 缓存不生效；实际登录态只从 token session 读取。
 * @param {string} [projectRoot]
 * @param {string} [defaultBaseUrl]
 * @returns {object|null}
 */
function loadCookieData(projectRoot, defaultBaseUrl) {
  void projectRoot;
  void defaultBaseUrl;
  return null;
}

/**
 * 读取当前默认登录态。
 * 默认使用 OAuth token session；env token mode 时仅使用项目缓存或运行环境注入 token。
 * @param {string} [projectRoot]
 * @param {string} [defaultBaseUrl]
 * @returns {object|null}
 */
function loadAuthData(projectRoot, defaultBaseUrl) {
  const { readManagedContext } = require('../agent/managed-context');
  const managed = readManagedContext(process.env);
  if (managed) {
    return {
      corp_id: managed.corpId,
      user_id: managed.userId,
      base_url: managed.baseUrl,
      auth_source: 'task_grant',
      auth_store: 'runtime_memory',
      auth_profile: '',
      persistence_scope: 'attempt',
      user_auth_store_writable: false,
      auth_mode: 'token',
    };
  }
  if (external.hasAuthProvider()) { return external.getAuthContext(); }
  const root = projectRoot || findProjectRoot();
  const fallbackBaseUrl = defaultBaseUrl || 'https://www.aliwork.com';
  return loadTokenAuthData(root, fallbackBaseUrl);
}

function getAuthStatus(options = {}) {
  if (external.hasAuthProvider()) {
    return external.getAuthContext(options) || {
      ok: false, status: 'not_logged_in', can_auto_use: false,
      auth_mode: 'external', user_auth_store_writable: false,
    };
  }
  const { tokenStatus } = require('../auth/token-auth');
  return tokenStatus(options);
}

// ── 登录触发 ──────────────────────────────────────────

/**
 * 校验默认登录态；env token mode 下不会触发 OAuth，本地模式提示用户执行 openyida login。
 * @param {object} [options]
 * @param {boolean} [options.force=false] - 是否跳过本地缓存，强制重新登录
 * @returns {object} loginResult
 */
function triggerLogin(options = {}) {
  if (external.hasAuthProvider()) {
    const context = external.getAuthContext();
    if (context) { return context; }
    external.rejectAuthProviderOperation();
  }
  if (isEnvAuthMode()) {
    const status = getAuthStatus({ projectRoot: options.projectRoot || findProjectRoot() });
    if (status && status.ok) {
      return loadTokenAuthData(options.projectRoot || findProjectRoot(), status.base_url || 'https://www.aliwork.com');
    }
    const reason = status && status.failure_reason
      ? status.failure_reason
      : 'env_token_missing';
    const { CliError } = require('./cli-error');
    throw new CliError(
      `not_logged_in: env token bootstrap is unavailable (${reason}). Ask the runtime to inject OPENYIDA_ACCESS_TOKEN or OPENYIDA_REFRESH_TOKEN.`,
      {
        code: 'ENV_TOKEN_AUTH_REQUIRED',
        details: {
          authMode: 'token',
          authSource: 'env',
          failure_reason: reason,
        },
      }
    );
  }

  const tokenAuthData = loadTokenAuthData(options.projectRoot || findProjectRoot(), 'https://www.aliwork.com');
  if (tokenAuthData) {
    return tokenAuthData;
  }
  const { createAuthProfileSelectionError, createTokenAuthRequiredError } = require('../auth/token-auth');
  const status = getAuthStatus({
    ...options, projectRoot: options.projectRoot || findProjectRoot(),
  });
  const selectionError = createAuthProfileSelectionError(status);
  if (selectionError) {throw selectionError;}
  throw createTokenAuthRequiredError(undefined, undefined, undefined, status);
}

// ── 响应检测 ──────────────────────────────────────────

/**
 * 检测响应体是否表示登录过期。
 * @param {object} responseJson
 * @returns {boolean}
 */
function isLoginExpired(responseJson) {
  if (!responseJson) {return false;}
  const content = responseJson && responseJson.content && typeof responseJson.content === 'object' && !Array.isArray(responseJson.content)
    ? responseJson.content
    : {};
  const status = String(responseJson.status || content.status || '').toLowerCase();
  const errorCode = String(
    responseJson.errorCode || responseJson.code || content.errorCode || content.code || ''
  ).toLowerCase();
  const errorMsg = String(
    responseJson.errorMsg || responseJson.message || content.errorMsg || content.message || ''
  ).toLowerCase();
  const loginExpiredCodes = new Set([
    'not_logged_in',
    'invalid_access_token',
    'expired_access_token',
    'access_token_expired',
    'missing_access_token',
  ]);
  if (
    loginExpiredCodes.has(status) ||
    loginExpiredCodes.has(errorCode) ||
    errorMsg.includes('not_logged_in') ||
    errorMsg.includes('invalid_access_token') ||
    errorMsg.includes('expired_access_token') ||
    errorMsg.includes('access_token_expired') ||
    errorMsg.includes('access token is invalid or expired')
  ) {
    return true;
  }
  return (
    responseJson.success === false &&
    ['307', '302', '401', '403'].includes(errorCode)
  );
}

/**
 * 检测响应体是否表示 csrf_token 过期。
 * @param {object} responseJson
 * @returns {boolean}
 */
function isCsrfTokenExpired(responseJson) {
  return (
    responseJson &&
    responseJson.success === false &&
    responseJson.errorCode === 'TIANSHU_000030'
  );
}

function isHttpRedirectStatus(statusCode) {
  return [301, 302, 303, 307, 308].includes(Number(statusCode));
}

function requestPermissionError(response, options) {
  const { createPermissionError } = require('./permission-guidance');
  return createPermissionError(response, { ...options, tool: detectActiveTool()?.tool });
}

function isHttpAuthStatus(statusCode) {
  return [401, 403].includes(Number(statusCode));
}

// ── base_url 解析 ─────────────────────────────────────

/**
 * 从 authData 中解析 base_url，支持多环境配置优先级。
 *
 * 优先级（高 → 低）：
 *   1. OPENYIDA_ENDPOINT 环境变量（仅受管运行态生效的显式覆盖）
 *   2. authData.base_url（鉴权服务返回的企业业务域名）
 *   3. 当前激活的私有化环境配置
 *   4. 当前激活的环境配置（公有云默认）
 *   5. defaultBaseUrl 参数 / 公有云兜底
 *
 * 注意 1 的适用范围：只在受管运行态（QwenWork 云端沙箱、CI 等宿主注入环境，
 * 判定见 lib/core/env-manager.js 的 isManagedRuntime）下，OPENYIDA_ENDPOINT
 * 才作为所有业务请求的目标域名覆盖缓存 base_url——与 resolveEndpoint 对齐，
 * `openyida auth status` 回显的域名与此处生效的域名一致。裸用户终端设置该
 * 变量不影响业务域名（仍走优先级 2）；只想覆盖鉴权端点的私有化环境同样
 * 不受影响，改用环境配置（优先级 3）。
 *
 * @param {object} authData
 * @param {string} [defaultBaseUrl]
 * @returns {string}
 */
function resolveBaseUrl(authData, defaultBaseUrl) {
  if (external.hasAuthProvider()) {
    const context = external.getAuthContext();
    if (context) { return context.base_url; }
  }
  const { normalizeBaseUrl, resolveEndpoint, isManagedRuntime } = require('./env-manager');

  // 受管运行态（QwenWork 云端沙箱、CI 等宿主注入环境）下，宿主注入的
  // OPENYIDA_ENDPOINT 是本次运行的目标环境，端点覆盖允许生效；裸用户终端
  // 不生效，业务请求仍走 authData.base_url，避免把该变量当鉴权端点用的
  // 私有化环境被静默改道。
  const endpointBaseUrl = normalizeBaseUrl(process.env.OPENYIDA_ENDPOINT, null);
  if (endpointBaseUrl && isManagedRuntime()) {
    return endpointBaseUrl;
  }

  const businessBaseUrl = normalizeBaseUrl(
    authData && authData.base_url,
    null
  );
  if (businessBaseUrl) {
    return businessBaseUrl;
  }
  const resolved = resolveEndpoint(null, undefined);
  if (defaultBaseUrl && resolved === 'https://www.aliwork.com' && (!authData || !authData.base_url)) {
    return defaultBaseUrl.replace(/\/+$/, '');
  }
  return resolved;
}

// ── HTTP 请求工具 ─────────────────────────────────────

function collectResponseText(res, onEnd) {
  const chunks = [];
  res.on('data', (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on('end', () => {
    onEnd(Buffer.concat(chunks).toString('utf8'));
  });
}

function resolveRequestOptions(optionsOrLegacyCookies, maybeOptions) {
  if (maybeOptions !== undefined) {
    return maybeOptions || {};
  }
  if (Array.isArray(optionsOrLegacyCookies)) {
    return {};
  }
  return optionsOrLegacyCookies || {};
}

// Node's request API sends the raw path, including its original query encoding.
function transportUrl(baseUrl, requestPath) {
  const base = new URL(baseUrl);
  if (external.hasAuthProvider() && (base.username || base.password ||
      !requestPath.startsWith('/') || requestPath.startsWith('//') || requestPath.includes('\\'))) {
    external.rejectAuthProviderOperation();
  }
  return base.origin + requestPath;
}

async function resolveRequestAuth(options, url, method) {
  let credentialVersion;
  const projectRoot = options.projectRoot || (isEnvAuthMode() ? findProjectRoot() : undefined);
  const { headers } = await resolveBearerAuthHeaders({
    ...options,
    url: url && String(url),
    method,
    projectRoot,
    onCredentialVersion: version => { credentialVersion = version; },
  });
  return { headers, credentialVersion, projectRoot };
}

function authChallengeResult(requestPath, httpStatus, requestAuth, fields) {
  const result = { __needLogin: true, ...fields };
  // Tie the rejection to what this request sent, even if another read has
  // already updated the shared auth reference or the on-disk session.
  if (requestAuth.credentialVersion) {
    authChallenges.set(result, {
      requestPath: requestPath.split(/[?#]/, 1)[0],
      httpStatus,
      credentialVersion: requestAuth.credentialVersion,
      projectRoot: requestAuth.projectRoot,
    });
  }
  return result;
}

function createNonJsonResponseResult(statusCode, data) {
  const responseText = data === null || data === undefined ? '' : String(data);
  return {
    success: false,
    errorMsg: `HTTP ${statusCode}: ` + t('common.response_not_json'),
    __httpStatus: statusCode,
    __nonJsonResponse: true,
    __emptyBody: responseText.trim().length === 0,
  };
}

function buildRequestUrl(baseUrl, requestPath, queryParams) {
  const normalizedBaseUrl = String(baseUrl || '').replace(/\/+$/, '') + '/';
  const requestUrl = new URL(requestPath, normalizedBaseUrl);
  if (queryParams) {
    Object.entries(queryParams).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        requestUrl.searchParams.set(key, String(value));
      }
    });
  }
  return requestUrl;
}

async function fetchWithTimeout(requestUrl, requestOptions, timeout, readResponse) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout || 30000);
  let response;
  try {
    response = await fetch(requestUrl, {
      ...requestOptions,
      signal: controller.signal,
    });
    observeCommandResponse(requestUrl, response.headers.get('eagleeye-traceid'), response.status);
    return readResponse ? await readResponse(response) : response;
  } catch (error) {
    if (!response || error?.name === 'AbortError') {observeCommandNetworkError(requestUrl, error);}
    if (error && error.name === 'AbortError') {
      throw new Error(t('common.request_timeout'));
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonFetchResponse(response, options = {}) {
  const data = await response.text();
  if (!options.silentStatus) {
    warn(t('common.http_status', response.status));
  }
  const permissionError = requestPermissionError(data, {
    baseUrl: options.baseUrl, requestPath: options.requestPath,
    httpStatus: response.status, location: response.headers.get('location'),
  });
  if (permissionError) { throw permissionError; }
  const requestUrl = buildRequestUrl(options.baseUrl, options.requestPath);
  const metadata = buildCodeBundleResponseMetadata(requestUrl, response);
  delete metadata.context;
  metadata.path = requestUrl.pathname;
  if (isHttpRedirectStatus(response.status) || isHttpAuthStatus(response.status)) {
    return {
      __needLogin: true,
      __httpStatus: response.status,
      __location: response.headers.get('location') || '',
      __responseMetadata: metadata,
    };
  }
  try {
    const parsed = JSON.parse(data);
    observeCommandResponse(requestUrl, response.headers.get('eagleeye-traceid'), response.status, parsed);
    if (isLoginExpired(parsed)) {
      return { __needLogin: true };
    }
    if (isCsrfTokenExpired(parsed)) {
      return { __csrfExpired: true };
    }
    return parsed && parsed.success === false ? { ...parsed, __responseMetadata: metadata } : parsed;
  } catch {
    const result = createNonJsonResponseResult(response.status, data);
    result.__responseMetadata = metadata;
    // Keep only explicit response markers, never HTML, cookies or signed URLs.
    if (/\bRGV587\b/i.test(data)) { result.__securityMarker = 'RGV587'; }
    else if (/_____tmd_____/i.test(data)) { result.__securityMarker = '_____tmd_____'; }
    return result;
  }
}

function appendMultipartFile(form, fieldName, file) {
  if (!file || file.content === undefined || file.content === null) {
    throw new TypeError(`multipart file ${fieldName} is required`);
  }
  const content = Buffer.isBuffer(file.content)
    ? file.content
    : Buffer.from(String(file.content), 'utf8');
  form.append(
    fieldName,
    new Blob([content], { type: file.contentType || 'application/octet-stream' }),
    file.fileName || fieldName
  );
}

/**
 * 发送 multipart/form-data POST。Content-Type boundary 由 Node.js FormData 生成。
 */
async function httpPostMultipart(baseUrl, requestPath, fields, files, optionsOrLegacyCookies, maybeOptions) {
  if (typeof fetch !== 'function' || typeof FormData !== 'function' || typeof Blob !== 'function') {
    throw new Error('当前 Node.js 环境缺少 fetch/FormData/Blob，请使用 Node.js 18+');
  }
  const optionsOverride = resolveRequestOptions(optionsOrLegacyCookies, maybeOptions);
  const requestUrl = buildRequestUrl(baseUrl, requestPath);
  const { headers } = await resolveRequestAuth(optionsOverride, requestUrl, 'POST');
  const form = new FormData();
  Object.entries(fields || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      form.append(key, String(value));
    }
  });
  Object.entries(files || {}).forEach(([key, file]) => appendMultipartFile(form, key, file));

  return fetchWithTimeout(requestUrl, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Accept: 'application/json, text/plain, */*',
      Origin: requestUrl.origin,
      Referer: optionsOverride.referer || requestUrl.origin + '/',
      'x-requested-with': 'XMLHttpRequest',
      ...headers,
      ...getCommandContextHeaders(requestUrl),
    },
    body: form,
  }, optionsOverride.timeout, response => parseJsonFetchResponse(response, {
    ...optionsOverride, baseUrl, requestPath,
  }));
}

async function readFetchResponseBuffer(response, maxBytes, timeout) {
  const limit = Number(maxBytes);
  const timeoutMs = Number(timeout) || 30000;
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(limit) && limit > 0 && contentLength > limit) {
    const error = new Error(`响应内容超过允许大小 ${limit} bytes`);
    error.code = 'HTTP_RESPONSE_TOO_LARGE';
    throw error;
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    let timer;
    const arrayBuffer = await Promise.race([
      response.arrayBuffer(),
      new Promise((resolve, reject) => {
        void resolve;
        timer = setTimeout(() => reject(new Error(t('common.request_timeout'))), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
    const buffer = Buffer.from(arrayBuffer);
    if (Number.isFinite(limit) && limit > 0 && buffer.length > limit) {
      const error = new Error(`响应内容超过允许大小 ${limit} bytes`);
      error.code = 'HTTP_RESPONSE_TOO_LARGE';
      throw error;
    }
    return buffer;
  }

  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel();
  }, timeoutMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const chunk = Buffer.from(value);
      size += chunk.length;
      if (Number.isFinite(limit) && limit > 0 && size > limit) {
        await reader.cancel();
        const error = new Error(`响应内容超过允许大小 ${limit} bytes`);
        error.code = 'HTTP_RESPONSE_TOO_LARGE';
        throw error;
      }
      chunks.push(chunk);
    }
    if (timedOut) {
      throw new Error(t('common.request_timeout'));
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

function normalizeResponseContentType(value) {
  return String(value || '').split(';')[0].trim().toLowerCase();
}

function responseRequestId(response) {
  return response.headers.get('x-request-id') || '';
}

function buildCodeBundleResponseMetadata(requestUrl, response) {
  const metadata = {
    baseUrl: requestUrl.origin,
    finalHost: requestUrl.host,
    status: response.status,
    contentType: normalizeResponseContentType(response.headers.get('content-type')),
    eagleeyeTraceId: response.headers.get('eagleeye-traceid') || '',
    requestId: responseRequestId(response),
  };
  metadata.context = [
    `baseUrl=${metadata.baseUrl}`,
    `finalHost=${metadata.finalHost}`,
    `status=${metadata.status}`,
    `contentType=${metadata.contentType || 'missing'}`,
    metadata.eagleeyeTraceId ? `eagleeyeTraceId=${metadata.eagleeyeTraceId}` : '',
    metadata.requestId ? `requestId=${metadata.requestId}` : '',
  ].filter(Boolean).join(', ');
  return metadata;
}

function createCodeBundleDownloadError(code, reason, metadata, responsePreview) {
  const suffix = responsePreview ? `; response=${responsePreview}` : '';
  const error = new Error(t('common.code_bundle_download_failed', reason, metadata.context) + suffix);
  error.code = code;
  error.details = {
    ...metadata,
    responsePreview: responsePreview || undefined,
  };
  return error;
}

function compactResponsePreview(buffer) {
  return buffer.toString('utf8').replace(/\s+/g, ' ').trim().substring(0, 500);
}

async function readErrorResponsePreview(response, timeout) {
  try {
    return compactResponsePreview(await readFetchResponseBuffer(response, 4096, timeout));
  } catch {
    return '';
  }
}

function looksLikeHtml(buffer) {
  const prefix = buffer.toString('utf8', 0, Math.min(buffer.length, 256)).trimStart().toLowerCase();
  return prefix.startsWith('<!doctype html')
    || prefix.startsWith('<html')
    || prefix.startsWith('<head')
    || prefix.startsWith('<body');
}

function expectedContentTypeMatches(actualContentType, expectedContentTypes) {
  if (!Array.isArray(expectedContentTypes) || expectedContentTypes.length === 0) {
    return true;
  }
  return expectedContentTypes.some(value => normalizeResponseContentType(value) === actualContentType);
}

function jsonResponseReason(preview) {
  if (!preview) {
    return t('common.code_bundle_json_response', t('common.unknown_error'));
  }
  try {
    const payload = JSON.parse(preview);
    const message = payload && (payload.errorMsg || payload.message || payload.throwable || payload.errorCode);
    return t('common.code_bundle_json_response', message || t('common.unknown_error'));
  } catch {
    return t('common.code_bundle_json_response', t('common.unknown_error'));
  }
}

/**
 * 从宜搭首方接口直接获取 CodeBundle 文本。
 */
async function httpGetCodeBundleText(baseUrl, requestPath, queryParams, optionsOrLegacyCookies, maybeOptions) {
  if (typeof fetch !== 'function') {
    throw new Error('当前 Node.js 环境缺少 fetch，请使用 Node.js 18+');
  }
  const optionsOverride = resolveRequestOptions(optionsOrLegacyCookies, maybeOptions);
  const requestUrl = buildRequestUrl(baseUrl, requestPath, queryParams);
  const requestAuth = await resolveRequestAuth(optionsOverride, requestUrl, 'GET');
  const maxBytes = Number(optionsOverride.maxBytes) || 5 * 1024 * 1024;
  const response = await fetchWithTimeout(requestUrl, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Accept: 'text/plain, application/javascript, */*',
      Origin: requestUrl.origin,
      Referer: requestUrl.origin + '/',
      'x-requested-with': 'XMLHttpRequest',
      ...requestAuth.headers,
      ...getCommandContextHeaders(requestUrl),
    },
  }, optionsOverride.timeout);
  const metadata = buildCodeBundleResponseMetadata(requestUrl, response);

  if (response.status === 401) {
    return authChallengeResult(requestUrl.pathname, response.status, requestAuth, { __httpStatus: response.status });
  }
  if (response.status < 200 || response.status >= 300) {
    const preview = await readErrorResponsePreview(response, optionsOverride.timeout);
    if (response.status === 403) {
      throw createCodeBundleDownloadError(
        'CODE_BUNDLE_DOWNLOAD_FORBIDDEN',
        t('common.code_bundle_forbidden'),
        metadata,
        preview
      );
    }
    if (response.status === 404) {
      throw createCodeBundleDownloadError(
        'CODE_BUNDLE_DOWNLOAD_NOT_FOUND',
        t('common.code_bundle_not_found'),
        metadata,
        preview
      );
    }
    throw createCodeBundleDownloadError(
      'CODE_BUNDLE_DOWNLOAD_HTTP_ERROR',
      t('common.code_bundle_http_error', response.status),
      metadata,
      preview
    );
  }

  const contentType = metadata.contentType;
  const htmlResponse = contentType === 'text/html' || contentType === 'application/xhtml+xml';
  const jsonResponse = contentType === 'application/json' || contentType.endsWith('+json');
  if (htmlResponse || jsonResponse
    || !expectedContentTypeMatches(contentType, optionsOverride.expectedContentTypes)) {
    const preview = await readErrorResponsePreview(response, optionsOverride.timeout);
    if (htmlResponse) {
      throw createCodeBundleDownloadError(
        'CODE_BUNDLE_DOWNLOAD_HTML_RESPONSE',
        t('common.code_bundle_html_response'),
        metadata,
        preview
      );
    }
    if (jsonResponse) {
      throw createCodeBundleDownloadError(
        'CODE_BUNDLE_DOWNLOAD_JSON_RESPONSE',
        jsonResponseReason(preview),
        metadata,
        preview
      );
    }
    throw createCodeBundleDownloadError(
      'CODE_BUNDLE_DOWNLOAD_UNEXPECTED_CONTENT_TYPE',
      t('common.code_bundle_unexpected_content_type', contentType || 'missing'),
      metadata,
      preview
    );
  }

  const buffer = await readFetchResponseBuffer(response, maxBytes, optionsOverride.timeout);
  if (looksLikeHtml(buffer)) {
    throw createCodeBundleDownloadError(
      'CODE_BUNDLE_DOWNLOAD_HTML_RESPONSE',
      t('common.code_bundle_html_response'),
      metadata,
      compactResponsePreview(buffer)
    );
  }
  let value;
  try {
    value = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw createCodeBundleDownloadError(
      'CODE_BUNDLE_DOWNLOAD_INVALID_UTF8',
      t('common.code_bundle_invalid_utf8'),
      metadata
    );
  }
  if (typeof optionsOverride.onResponseMetadata === 'function') {
    optionsOverride.onResponseMetadata(metadata);
  }
  return value;
}

/**
 * 发送 HTTP POST 请求（application/x-www-form-urlencoded）
 * @param {string} baseUrl
 * @param {string} requestPath
 * @param {string} postData - querystring 格式
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function httpPost(baseUrl, requestPath, postData, optionsOrLegacyCookies, maybeOptions) {
  const https = require('https');
  const http = require('http');
  const optionsOverride = resolveRequestOptions(optionsOrLegacyCookies, maybeOptions);
  const requestAuth = await resolveRequestAuth(optionsOverride, transportUrl(baseUrl, requestPath), 'POST');
  const bodyData = postData === null || postData === undefined ? '' : String(postData);

  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(baseUrl);
    const isHttps = parsedUrl.protocol === 'https:';
    const requestModule = isHttps ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: requestPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(bodyData),
        Accept: 'application/json, text/plain, */*',
        Origin: baseUrl,
        Referer: optionsOverride.referer || baseUrl + '/',
        'x-requested-with': 'XMLHttpRequest',
        ...requestAuth.headers,
        ...getCommandContextHeaders(parsedUrl),
        ...getTraceHeaders(requestPath),
      },
      timeout: optionsOverride.timeout || 30000,
    };

    const req = requestModule.request(options, (res) => {
      observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode);
      collectResponseText(res, (data) => {
        if (!optionsOverride.silentStatus) {
          warn(t('common.http_status', res.statusCode));
        }
        const permissionError = requestPermissionError(data, {
          baseUrl, requestPath, httpStatus: res.statusCode, location: res.headers.location,
        });
        if (permissionError) { reject(permissionError); return; }
        if (isHttpRedirectStatus(res.statusCode) || isHttpAuthStatus(res.statusCode)) {
          resolve(authChallengeResult(requestPath, res.statusCode, requestAuth, {
            __httpStatus: res.statusCode,
            __location: res.headers.location || '',
          }));
          return;
        }
        try {
          const parsed = JSON.parse(data);
          observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode, parsed);
          if (isLoginExpired(parsed)) {
            resolve(authChallengeResult(requestPath, res.statusCode, requestAuth));
            return;
          }
          if (isCsrfTokenExpired(parsed)) {
            resolve({ __csrfExpired: true });
            return;
          }
          resolve(parsed);
        } catch {
          if (!optionsOverride.silentStatus) {
            warn(t('common.http_response', data.substring(0, 500)));
          }
          resolve(createNonJsonResponseResult(res.statusCode, data));
        }
      });
    });

    // 用标志位防止 timeout 后 req.destroy() 触发 error 事件导致双重 reject
    let hasRejected = false;
    req.on('timeout', () => {
      hasRejected = true;
      req.destroy();
      reject(new Error(t('common.request_timeout')));
    });
    req.on('error', (err) => {
      if (!hasRejected) {observeCommandNetworkError(parsedUrl, err); reject(err);}
    });
    req.write(bodyData);
    req.end();
  });
}

async function httpPostJson(baseUrl, requestPath, payload, optionsOrLegacyCookies, maybeOptions) {
  const https = require('https');
  const http = require('http');
  const optionsOverride = resolveRequestOptions(optionsOrLegacyCookies, maybeOptions);
  const requestAuth = await resolveRequestAuth(optionsOverride, transportUrl(baseUrl, requestPath), 'POST');

  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(baseUrl);
    const isHttps = parsedUrl.protocol === 'https:';
    const requestModule = isHttps ? https : http;
    const body = JSON.stringify(payload === undefined ? {} : payload);

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: requestPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Accept: 'application/json, text/plain, */*',
        Origin: baseUrl,
        Referer: optionsOverride.referer || baseUrl + '/',
        'x-requested-with': 'XMLHttpRequest',
        ...requestAuth.headers,
        ...getCommandContextHeaders(parsedUrl),
        ...getTraceHeaders(requestPath),
      },
      timeout: optionsOverride.timeout || 30000,
    };

    const req = requestModule.request(options, (res) => {
      observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode);
      collectResponseText(res, (data) => {
        if (!optionsOverride.silentStatus) {
          warn(t('common.http_status', res.statusCode));
        }
        const permissionError = requestPermissionError(data, {
          baseUrl, requestPath, httpStatus: res.statusCode, location: res.headers.location,
        });
        if (permissionError) { reject(permissionError); return; }
        if (isHttpRedirectStatus(res.statusCode) || isHttpAuthStatus(res.statusCode)) {
          resolve(authChallengeResult(requestPath, res.statusCode, requestAuth, {
            __httpStatus: res.statusCode,
            __location: res.headers.location || '',
          }));
          return;
        }
        try {
          const parsed = JSON.parse(data);
          observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode, parsed);
          if (isLoginExpired(parsed)) {
            resolve(authChallengeResult(requestPath, res.statusCode, requestAuth));
            return;
          }
          if (isCsrfTokenExpired(parsed)) {
            resolve({ __csrfExpired: true });
            return;
          }
          resolve(parsed);
        } catch {
          if (!optionsOverride.silentStatus) {
            warn(t('common.http_response', data.substring(0, 500)));
          }
          resolve(createNonJsonResponseResult(res.statusCode, data));
        }
      });
    });

    let hasRejected = false;
    req.on('timeout', () => {
      hasRejected = true;
      req.destroy();
      reject(new Error(t('common.request_timeout')));
    });
    req.on('error', (err) => {
      if (!hasRejected) {observeCommandNetworkError(parsedUrl, err); reject(err);}
    });
    req.write(body);
    req.end();
  });
}

function appendQueryParams(requestPath, queryParams) {
  if (!queryParams) {
    return requestPath;
  }

  const querystring = require('querystring');
  const serialized = querystring.stringify(queryParams);
  if (!serialized) {
    return requestPath;
  }

  if (!requestPath.includes('?')) {
    return `${requestPath}?${serialized}`;
  }
  if (requestPath.endsWith('?') || requestPath.endsWith('&')) {
    return `${requestPath}${serialized}`;
  }
  return `${requestPath}&${serialized}`;
}

/**
 * 发送 HTTP GET 请求
 * @param {string} baseUrl
 * @param {string} requestPath
 * @param {object} queryParams
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function httpGet(baseUrl, requestPath, queryParams, optionsOrLegacyCookies, maybeOptions) {
  const https = require('https');
  const http = require('http');
  const optionsOverride = resolveRequestOptions(optionsOrLegacyCookies, maybeOptions);
  const fullPath = appendQueryParams(requestPath, queryParams);
  const requestAuth = await resolveRequestAuth(optionsOverride, transportUrl(baseUrl, fullPath), 'GET');

  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(baseUrl);
    const isHttps = parsedUrl.protocol === 'https:';
    const requestModule = isHttps ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: fullPath,
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        Origin: baseUrl,
        Referer: baseUrl + '/',
        'x-requested-with': 'XMLHttpRequest',
        ...requestAuth.headers,
        ...getCommandContextHeaders(parsedUrl),
        ...getTraceHeaders(requestPath),
      },
      timeout: optionsOverride.timeout || 30000,
    };

    const req = requestModule.request(options, (res) => {
      observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode);
      collectResponseText(res, (data) => {
        if (!optionsOverride.silentStatus) {
          warn(t('common.http_status', res.statusCode));
        }
        const permissionError = requestPermissionError(data, {
          baseUrl, requestPath, httpStatus: res.statusCode, location: res.headers.location,
        });
        if (permissionError) { reject(permissionError); return; }
        if (isHttpRedirectStatus(res.statusCode) || isHttpAuthStatus(res.statusCode)) {
          resolve(authChallengeResult(requestPath, res.statusCode, requestAuth, {
            __httpStatus: res.statusCode,
            __location: res.headers.location || '',
          }));
          return;
        }
        if (optionsOverride.responseType === 'text') {
          if (Number(res.statusCode) < 200 || Number(res.statusCode) >= 300) {
            resolve({
              success: false,
              errorMsg: `HTTP ${res.statusCode}`,
              __httpStatus: res.statusCode,
            });
            return;
          }
          resolve(data);
          return;
        }
        try {
          const parsed = JSON.parse(data);
          observeCommandResponse(parsedUrl, res.headers['eagleeye-traceid'], res.statusCode, parsed);
          if (isLoginExpired(parsed)) {
            resolve(authChallengeResult(requestPath, res.statusCode, requestAuth));
            return;
          }
          if (isCsrfTokenExpired(parsed)) {
            resolve({ __csrfExpired: true });
            return;
          }
          resolve(parsed);
        } catch {
          if (!optionsOverride.silentStatus) {
            warn(t('common.http_response', data.substring(0, 500)));
          }
          resolve(createNonJsonResponseResult(res.statusCode, data));
        }
      });
    });

    // 用标志位防止 timeout 后 req.destroy() 触发 error 事件导致双重 reject
    let hasRejected = false;
    req.on('timeout', () => {
      hasRejected = true;
      req.destroy();
      reject(new Error(t('common.request_timeout')));
    });
    req.on('error', (err) => {
      if (!hasRejected) {observeCommandNetworkError(parsedUrl, err); reject(err);}
    });
    req.end();
  });
}

/**
 * 带自动重登录的请求封装。
 * @param {Function} requestFn - 接受 authRef 返回 Promise 的工厂函数
 * @param {object} authRef - { baseUrl, authData }
 * @returns {Promise<object>}
 */
async function requestWithAutoLogin(requestFn, authRef) {
  const result = await requestFn(authRef);
  const permissionError = requestPermissionError(result, { baseUrl: authRef && authRef.baseUrl });
  if (permissionError) { throw permissionError; }

  if (result && result.__needLogin) {
    const { readManagedContext } = require('../agent/managed-context');
    if (readManagedContext(process.env)) {return tokenAuthRequiredResult();}
    if (external.hasAuthProvider()) { external.rejectAuthProviderOperation(); }
    const { tokenRefresh, isRefreshAuthRequired } = require('../auth/token-auth');
    try {
      const authChallenge = authChallenges.get(result);
      const currentAuthData = authRef && authRef.authData;
      const currentBaseUrl = authRef && authRef.baseUrl ? authRef.baseUrl : resolveBaseUrl(currentAuthData);
      const refreshResult = await tokenRefresh({
        projectRoot: authChallenge?.projectRoot || authRef?.projectRoot,
        baseUrl: currentBaseUrl,
        clientId: currentAuthData && (currentAuthData.client_id || currentAuthData.clientId),
        rejectedCredentialVersion: authChallenge?.credentialVersion,
      });
      if (!refreshResult || refreshResult.ok === false || !refreshResult.access_token) {
        return authRefreshFailureResult(result, refreshResult, isRefreshAuthRequired(refreshResult));
      }
      const refreshedTokenData = refreshResult.access_token
        ? normalizeRefreshedTokenAuthData(refreshResult, currentBaseUrl)
        : loadTokenAuthData(authRef && authRef.projectRoot, currentBaseUrl);
      if (refreshedTokenData) {
        if (!authRef) {
          authRef = {};
        }
        authRef.authData = refreshedTokenData;
        authRef.baseUrl = resolveBaseUrl(refreshedTokenData);
        authRef.authMode = refreshedTokenData.auth_mode || refreshedTokenData.authMode || '';
        authRef.authSource = refreshedTokenData.auth_source || refreshedTokenData.authSource || '';
        authRef.corpId = refreshedTokenData.corp_id || authRef.corpId || '';
        authRef.corpName = refreshedTokenData.corp_name || authRef.corpName || '';
        authRef.userId = refreshedTokenData.user_id || authRef.userId || '';
        return requestFn(authRef);
      }
      return authRefreshFailureResult(result);
    } catch (error) {
      return authRefreshFailureResult(result, error, isRefreshAuthRequired(error));
    }
  }

  return result;
}

/**
 * Refresh authentication through a read-only probe, then issue one
 * non-idempotent request without replaying it after an auth challenge.
 */
async function requestNonIdempotentWithAuthPreflight(
  requestFn,
  preflightFn,
  authRef
) {
  // Validate managed context outside the best-effort probe catch. Task grants
  // never fall back to a personal profile, even when the probe is unavailable.
  const { readManagedContext } = require('../agent/managed-context');
  const managed = readManagedContext(process.env);
  let preflightResult;
  try {
    preflightResult = await requestWithAutoLogin(preflightFn, authRef);
  } catch (error) {
    const { isPermissionGuidanceError } = require('./permission-guidance');
    if (isPermissionGuidanceError(error)) { throw error; }
    if (String(error.code || '').startsWith('EXTERNAL_AUTH_')) { throw error; }
    const { CliError } = require('./cli-error');
    // Refresh-only bootstrap can fail before the read probe sends any request.
    if (error instanceof CliError && ['TOKEN_AUTH_REQUIRED', 'TOKEN_REFRESH_FAILED'].includes(error.code) &&
      error.details?.refreshFailure) {
      throw error;
    }
    // The read-only probe is only used to refresh authentication. A probe
    // outage must not become a new availability dependency for creation.
    preflightResult = null;
  }
  if (
    preflightResult &&
    (
      preflightResult.__needLogin ||
      preflightResult.__csrfExpired ||
      preflightResult.errorCode === 'TOKEN_AUTH_REQUIRED' ||
      preflightResult.errorCode === 'TOKEN_REFRESH_FAILED'
    )
  ) {
    return preflightResult;
  }
  // The probe may bootstrap a refresh-only session without an HTTP auth
  // challenge. Its token response can supply a different business origin.
  // Use that authoritative context before issuing the non-idempotent write.
  if (!managed && !external.hasAuthProvider() && authRef && (authRef.authMode || authRef.authData?.auth_mode) === 'token') {
    const current = loadTokenAuthData(authRef.projectRoot || findProjectRoot(), authRef.baseUrl);
    if (current) {
      const previous = authRef.authData || {};
      const identityChanged = [['corp_id', 'corpId'], ['user_id', 'userId']].some(([key, alias]) => {
        const expected = previous[key] || authRef[alias];
        return expected && current[key] && expected !== current[key];
      });
      if (identityChanged) {
        return { success: false, errorCode: 'AUTH_IDENTITY_CHANGED',
          errorMsg: t('common.auth_identity_changed') };
      }
      authRef.authData = current;
      authRef.baseUrl = resolveBaseUrl(current, authRef.baseUrl);
    }
  }
  const result = await requestFn(authRef);
  if (result && (result.__needLogin || result.__csrfExpired)) {
    return {
      ...result,
      success: false,
      errorCode: 'NON_IDEMPOTENT_RESULT_UNKNOWN',
      errorMsg: t('common.non_idempotent_result_unknown'),
    };
  }
  return result;
}

function normalizeRefreshedTokenAuthData(refreshResult, fallbackBaseUrl) {
  if (!refreshResult || !refreshResult.access_token) {
    return null;
  }
  const { sessionIdentity } = require('../auth/session-identity');
  return {
    ...sessionIdentity(refreshResult),
    corp_id: refreshResult.corp_id,
    corp_name: refreshResult.corp_name,
    user_id: refreshResult.user_id,
    base_url: resolveBaseUrl(refreshResult, fallbackBaseUrl),
    client_id: refreshResult.client_id,
    auth_source: refreshResult.auth_source || 'token',
    auth_store: refreshResult.auth_store,
    auth_profile: refreshResult.auth_profile,
    persistence_scope: refreshResult.persistence_scope,
    user_auth_store_writable: refreshResult.user_auth_store_writable,
    warning: refreshResult.warning,
    auth_mode: 'token',
  };
}

function tokenAuthRequiredResult() {
  if (isEnvAuthMode()) {
    return {
      success: false,
      __needLogin: true,
      errorCode: 'TOKEN_AUTH_REQUIRED',
      errorMsg: 'not_logged_in: env token bootstrap is unavailable. Ask the runtime to inject OPENYIDA_ACCESS_TOKEN or OPENYIDA_REFRESH_TOKEN.',
    };
  }
  return {
    success: false,
    __needLogin: true,
    errorCode: 'TOKEN_AUTH_REQUIRED',
    errorMsg: 'not_logged_in: token auth is unavailable. Run openyida login first.',
  };
}

function authRefreshFailureResult(authChallenge, failure, authRequired) {
  const result = authRequired ? tokenAuthRequiredResult() : {
    success: false,
    errorCode: 'TOKEN_REFRESH_FAILED',
    errorMsg: 'token_refresh_failed: failed to refresh access token. Please retry later.',
  };
  const challenge = authChallenges.get(authChallenge);
  if (challenge) {
    const { getRefreshFailureDetails } = require('../auth/token-auth');
    const details = {
      requestPath: challenge.requestPath,
      httpStatus: challenge.httpStatus,
      ...getRefreshFailureDetails(failure),
    };
    result.details = details;
    authRefreshFailures.set(result, details);
  }
  return result;
}

function getAuthRefreshFailureDetails(result) {
  return authRefreshFailures.get(result);
}

module.exports = {
  detectActiveTool,
  detectRuntimeCapabilities,
  hasDesktopEnvironment,
  findProjectRoot,
  resolveProjectRoot,
  buildSkillsDiagnostics,
  getAuthStatus,
  loadAuthData,
  resolveBearerAuthHeaders,
  getAuthRefreshFailureDetails,
  loadCookieData,
  triggerLogin,
  resolveBaseUrl,
  isLoginExpired,
  isCsrfTokenExpired,
  httpPost,
  httpPostMultipart,
  httpPostJson,
  httpGet,
  httpGetCodeBundleText,
  requestWithAutoLogin,
  requestNonIdempotentWithAuthPreflight,
  getNpmExecutable,
  getNodeExecutable,
  isEnvAuthMode,
  isTokenAuthMode,
};
