/**
 * env.js - 宜搭 CLI 环境检测
 *
 * 通过环境变量 + 文件特征检测当前运行环境，并输出环境信息。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  detectActiveTool,
  findProjectRoot,
  getAuthStatus,
} = require('./utils');
const { t } = require('./i18n');
const { getSessionId } = require('./trace-context');

const home = os.homedir();

/**
 * 获取所有已安装的 AI 工具列表（用于展示）。
 * 不判断当前是否活跃，只判断是否安装过。
 * 使用 path.join 拼接路径，兼容 Windows 和 macOS/Linux。
 *
 * @returns {Array} 已安装工具列表
 */
function getInstalledTools() {
  const tools = [
    { dirName: '.codex', displayName: 'Codex' },
    // Windows 上配置目录为 ~/.config/opencode，macOS/Linux 为 ~/.opencode
    {
      dirName: process.platform === 'win32' ? path.join('.config', 'opencode') : '.opencode',
      displayName: 'OpenCode',
    },
    { dirName: '.claude', displayName: 'Claude Code' },
    { dirName: '.mulerun', displayName: 'MuleRun' },
    { dirName: '.cursor', displayName: 'Cursor' },
    { dirName: '.qwenworkcn', displayName: 'QwenWork（千问办公）' },
    { dirName: '.qoderwork', displayName: 'QoderWork' },
    { dirName: '.qoder', displayName: 'Qoder / Qoder IDE' },
  ];

  return tools.filter(({ dirName }) => {
    return fs.existsSync(path.join(home, dirName));
  });
}

/**
 * 检测当前 AI 工具环境。
 * 返回当前活跃工具信息和所有已安装工具列表。
 */
function detectEnvironment() {
  const activeTool = detectActiveTool();
  const installedTools = getInstalledTools();
  const cwdProject = path.join(process.cwd(), 'project');

  // 构建结果列表
  const results = installedTools.map(({ dirName, displayName }) => {
    const isActive = activeTool && activeTool.dirName === dirName;
    const workspaceRoot = cwdProject;
    const hasProject = fs.existsSync(workspaceRoot);

    return {
      displayName,
      dirName,
      isActive: !!isActive,
      hasProject,
      workspaceRoot,
    };
  });

  // 当前生效环境
  const activeToolName = activeTool ? activeTool.displayName : null;
  const activeProjectRoot = activeTool ? activeTool.workspaceRoot : null;

  return { activeTool, activeToolName, activeProjectRoot, results };
}
function getTokenDiagnostics(projectRoot) {
  const { getCurrentEnvConfig } = require('./env-manager');
  const {
    getAuthProfilePointerFilePath,
    getTokenFilePath,
    getUserAuthStoreWritable,
    resolveUserAuthDir,
  } = require('../auth/token-store');
  const currentEnv = getCurrentEnvConfig(projectRoot);
  const tokenFile = getTokenFilePath({ projectRoot });
  const authProfilePointerFile = getAuthProfilePointerFilePath({ projectRoot });

  return {
    currentEnv: currentEnv.name,
    tokenFile,
    tokenFileFound: fs.existsSync(tokenFile),
    authProfilePointerFile,
    authProfilePointerFileFound: fs.existsSync(authProfilePointerFile),
    userAuthDir: resolveUserAuthDir(),
    userAuthStoreWritable: getUserAuthStoreWritable(),
  };
}

/**
 * 检测登录态信息。
 */
function detectLoginStatus(projectRoot) {
  const status = getAuthStatus({ projectRoot });
  const loggedIn = status.status === 'ok';

  if (status.auth_mode === 'external') {
    return {
      loggedIn, canAutoUse: status.can_auto_use === true,
      corpId: status.corp_id || null, corpName: status.corp_name || null,
      userId: status.user_id || null, baseUrl: status.base_url || null,
      authSource: status.auth_source || null, authMode: 'external',
      authStore: 'runtime_memory', persistenceScope: 'process',
      userAuthStoreWritable: false,
      diagnostics: { authMode: 'external', authSource: status.auth_source || null, tokenFound: false },
    };
  }

  const tokenDiagnostics = getTokenDiagnostics(projectRoot);
  return {
    loggedIn,
    canAutoUse: !!status.can_auto_use,
    corpId: status.corp_id || null,
    corpName: status.corp_name || null,
    userId: status.user_id || null,
    baseUrl: status.base_url || null,
    authSource: status.auth_source || 'token',
    authStore: status.auth_store || null,
    authProfile: status.auth_profile || null,
    persistenceScope: status.persistence_scope || null,
    userAuthStoreWritable: status.user_auth_store_writable,
    warning: status.warning || null,
    authMode: 'token',
    tokenFile: status.token_file || tokenDiagnostics.tokenFile,
    diagnostics: {
      ...tokenDiagnostics,
      authSource: status.auth_source || 'token',
      authStore: status.auth_store || null,
      authProfile: status.auth_profile || null,
      persistenceScope: status.persistence_scope || null,
      userAuthStoreWritable: status.user_auth_store_writable,
      warning: status.warning || null,
      authMode: 'token',
      cacheReadable: tokenDiagnostics.tokenFileFound,
      tokenFound: loggedIn,
      corpIdFound: !!status.corp_id,
      corpNameFound: !!status.corp_name,
      userIdFound: !!status.user_id,
      baseUrlFound: !!status.base_url,
      failureReason: loggedIn ? null : (status.failure_reason || status.status),
    },
  };
}

/**
 * 构建适合 AI agent 读取的环境快照。
 */
function buildEnvironmentSnapshot() {
  const environment = detectEnvironment();
  const activeTool = environment.activeTool || null;
  const projectRoot = (environment.activeProjectRoot && fs.existsSync(environment.activeProjectRoot))
    ? environment.activeProjectRoot
    : findProjectRoot();
  const loginStatus = detectLoginStatus(projectRoot);

  return {
    ok: true,
    system: {
      platform: process.platform,
      arch: os.arch(),
      node: process.version,
      home: os.homedir(),
      cwd: process.cwd(),
    },
    active: {
      tool: environment.activeToolName,
      toolId: activeTool ? activeTool.tool : null,
      toolKey: environment.results.find((item) => item.isActive)?.dirName || null,
      runtime: activeTool ? activeTool.runtime : null,
      subtype: activeTool ? activeTool.subtype : null,
      workspaceRootSource: activeTool ? activeTool.workspaceRootSource : null,
      capabilities: activeTool ? activeTool.capabilities : null,
      projectRoot,
      projectRootExists: fs.existsSync(projectRoot),
      hasConfig: fs.existsSync(path.join(projectRoot, 'config.json')),
    },
    tools: environment.results,
    login: {
      loggedIn: loginStatus.loggedIn,
      canAutoUse: loginStatus.canAutoUse,
      baseUrl: loginStatus.baseUrl,
      authSource: loginStatus.authSource || null,
      authStore: loginStatus.authStore || null,
      authProfile: loginStatus.authProfile || null,
      persistenceScope: loginStatus.persistenceScope || null,
      userAuthStoreWritable: loginStatus.userAuthStoreWritable,
      warning: loginStatus.warning || null,
      authMode: loginStatus.authMode || null,
      corpId: loginStatus.corpId,
      corpName: loginStatus.corpName,
      userId: loginStatus.userId,
      tokenFile: loginStatus.tokenFile,
      diagnostics: loginStatus.diagnostics,
    },
    trace: {
      sessionId: getSessionId() || null,
    },
  };
}

/**
 * 执行环境检测并打印结果。
 */
function run(args = []) {
  if (args.includes('--json')) {
    console.log(JSON.stringify(buildEnvironmentSnapshot(), null, 2));
    return;
  }

  const { c, sep, banner, success, warn, label } = require('./chalk');

  banner(t('env.title'), { stderr: false });

  // ── 系统信息 ──────────────────────────────────────
  console.log(`\n  ${c.bold}${c.cyan}${t('env.system_info').replace(/^[\s─=]+/, '').replace(/[\s─=]+$/, '')}${c.reset}`);
  label('OS', `${process.platform} ${os.arch()}`, { stderr: false });
  label('Node', process.version, { stderr: false });
  label('Home', os.homedir(), { stderr: false });
  label('CWD', process.cwd(), { stderr: false });

  // ── AI 工具检测 ────────────────────────────────────
  console.log(`\n  ${c.bold}${c.cyan}${t('env.ai_tools').replace(/^[\s─=]+/, '').replace(/[\s─=]+$/, '')}${c.reset}`);
  const { activeToolName, activeProjectRoot, results } = detectEnvironment();

  if (results.length === 0) {
    warn(t('env.no_tools'), false);
  } else {
    for (const { displayName, isActive, hasProject } of results) {
      let statusIcon, note;
      if (isActive && hasProject) {
        statusIcon = `${c.green}✔${c.reset}`;
        note = `${c.green}${t('env.tool_active_ready')}${c.reset}`;
      } else if (isActive && !hasProject) {
        statusIcon = `${c.yellow}●${c.reset}`;
        note = `${c.yellow}${t('env.tool_active_no_project')}${c.reset}`;
      } else if (!isActive && hasProject) {
        statusIcon = `${c.dim}○${c.reset}`;
        note = `${c.dim}${t('env.tool_installed_has_project')}${c.reset}`;
      } else {
        statusIcon = `${c.dim}○${c.reset}`;
        note = `${c.dim}${t('env.tool_installed')}${c.reset}`;
      }
      console.log(`      ${statusIcon} ${displayName.padEnd(18)} ${note}`);
    }
  }

  // ── 当前生效环境 ───────────────────────────────────
  console.log(`\n  ${c.bold}${c.cyan}${t('env.active_env').replace(/^[\s─=]+/, '').replace(/[\s─=]+$/, '')}${c.reset}`);
  if (activeToolName && activeProjectRoot) {
    label('AI Tool', `${c.green}${activeToolName}${c.reset}`, { stderr: false });
    label('Project', activeProjectRoot, { stderr: false });
  } else {
    const activeOnly = results.filter((r) => r.isActive);
    if (activeOnly.length > 0) {
      warn(t('env.active_no_project', activeOnly.map((r) => r.displayName).join(', ')), false);
    } else {
      warn(t('env.no_active_tool'), false);
    }
    label('Fallback', process.cwd(), { stderr: false });
  }

  // ── 登录态检测 ─────────────────────────────────────
  console.log(`\n  ${c.bold}${c.cyan}${t('env.login_status').replace(/^[\s─=]+/, '').replace(/[\s─=]+$/, '')}${c.reset}`);
  const projectRoot = (activeProjectRoot && fs.existsSync(activeProjectRoot))
    ? activeProjectRoot
    : findProjectRoot();
  const loginStatus = detectLoginStatus(projectRoot);

  if (loginStatus.loggedIn) {
    success(t('env.logged_in'), false);
    label('Base URL', loginStatus.baseUrl, { stderr: false });
    label('Corp ID', loginStatus.corpId || t('env.unknown'), { stderr: false });
    label('User ID', loginStatus.userId || t('env.unknown'), { stderr: false });
  } else {
    warn(t('env.not_logged_in'), false);
  }

  console.log(`\n  ${sep()}\n`);
}

module.exports = { run, detectEnvironment, detectLoginStatus, buildEnvironmentSnapshot };
