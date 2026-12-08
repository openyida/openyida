'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { sha256, readState, writeState, collectFiles, readRecipe } = require('./files');
const { readSourceArchive } = require('./archive');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

function fail(reason) {
  throw new CliError(t('code_workspace.prepare_failed'), { code: 'CODE_WORKSPACE_PREPARE_FAILED', details: { reason } });
}

const TIMEOUT = 180000;
function jobFile(options, create = false) {
  const parent = path.dirname(options.directory);
  if (!fs.statSync(parent).isDirectory()) { fail('Preparation requires an existing parent directory'); }
  const folder = path.join(parent, '.openyida');
  if (create) { fs.mkdirSync(folder, { recursive: true }); }
  if (fs.existsSync(folder) && fs.lstatSync(folder).isSymbolicLink()) { fail('Preparation state cannot be a symbolic link'); }
  return path.join(folder, 'prepare-' + sha256(Buffer.from(options.appType + ':' + options.directory)) + '.json');
}
function readJob(options) {
  const file = jobFile(options);
  if (!fs.existsSync(file)) { return { status: 'NOT_STARTED', appType: options.appType, directory: options.directory }; }
  if (fs.lstatSync(file).isSymbolicLink()) { fail('Preparation state cannot be a symbolic link'); }
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (job.appType !== options.appType || job.directory !== options.directory) { fail('Preparation identity mismatch'); }
  if (job.status === 'RUNNING' && Date.now() > job.deadline) {
    return { ...job, status: 'FAILED', errorCode: 'CODE_WORKSPACE_PREPARE_TIMEOUT' };
  }
  return job;
}
function writeJob(file, job) {
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) { fail('Preparation state cannot be a symbolic link'); }
  const temporary = file + '.' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(job) + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporary, file);
}
function startPreparation(options, spawnWorker = spawn) {
  const file = jobFile(options, true);
  // Reserve across CLI processes before spawning; a second call never starts a concurrent pull.
  const lock = file + '.lock';
  let fd;
  try { fd = fs.openSync(lock, 'wx', 0o600); } catch (error) {
    if (error.code === 'EEXIST') {
      if (Date.now() - fs.lstatSync(lock).mtimeMs > TIMEOUT) {
        fs.unlinkSync(lock);
        return startPreparation(options, spawnWorker);
      }
      return { ...readJob(options), running: true };
    }
    throw error;
  }
  try {
    const current = readJob(options);
    if (current.status === 'RUNNING') { return current; }
    const job = { appType: options.appType, directory: options.directory, jobId: crypto.randomUUID(),
      status: 'RUNNING', startedAt: Date.now(), deadline: Date.now() + TIMEOUT };
    writeJob(file, job);
    let child;
    try { child = spawnWorker(process.execPath, [__filename, file, job.jobId], {
      cwd: process.cwd(), detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1' },
    }); } catch (error) {
      writeJob(file, { ...job, status: 'FAILED', errorCode: 'CODE_WORKSPACE_PREPARE_START_FAILED' });
      throw error;
    }
    child.once('error', () => {
      if (readJob(options).jobId === job.jobId) { writeJob(file, { ...job, status: 'FAILED', errorCode: 'CODE_WORKSPACE_PREPARE_START_FAILED' }); }
    });
    child.unref();
    return job;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}
/**
 * 准备同一应用的源码，能力关闭时返回独立状态并保留本地工程。
 * @param {object} options 目标应用和本地目录。
 * @param {object} api 当前组织和环境下的工作区 API 客户端。
 * @returns {Promise<object>} 准备状态；登录、权限及网络错误继续抛出。
 */
async function prepareWorkspace(options, api) {
  try {
    return await prepareSources(options, api);
  } catch (error) {
    if (error.code !== 'CODE_WORKSPACE_DISABLED') { throw error; }
    return { status: 'DISABLED', errorCode: error.code, localFilesPreserved: true };
  }
}
async function prepareSources(options, api) {
  if (!fs.existsSync(options.directory)) {
    const head = await api.get('current');
    if (head === null) { return { status: 'EMPTY' }; }
    if (!head || typeof head.workspaceId !== 'string' || !head.workspaceId || typeof head.sourceSnapshotId !== 'string' ||
      !Number.isSafeInteger(head.revision) || head.revision < 0 || !head.files || typeof head.files !== 'object' || Array.isArray(head.files)) {
      fail('Invalid current source manifest');
    }
    if (!Object.keys(head.files).length) { return { status: 'EMPTY' }; }
    const result = await require('./index').execute({ ...options, action: 'pull' }, api);
    return { ...result, status: result.revision === null ? 'STALE' : 'READY', origin: 'downloaded' };
  }
  if (fs.lstatSync(options.directory).isSymbolicLink()) { fail('Workspace directory cannot be a symbolic link'); }
  const state = readState(options.directory, options.appType);
  if (!state) { fail('Existing directory has no workspace receipt; local files were preserved'); }
  const head = await api.get('current');
  if (!head || head.workspaceId !== state.workspaceId || head.sourceSnapshotId !== state.sourceSnapshotId || head.revision !== state.revision) {
    return { status: 'STALE', localSourceSnapshotId: state.sourceSnapshotId, currentSourceSnapshotId: head?.sourceSnapshotId,
      localFilesPreserved: true };
  }
  if (Object.keys(state.files || {}).length !== Object.keys(head.files || {}).length || Object.entries(head.files || {}).some(([name, descriptor]) =>
    state.files?.[name]?.sha256 !== descriptor.sha256 || state.files?.[name]?.size !== descriptor.size)) {
    fail('Local receipt does not match the server source inventory');
  }
  // The cloud prewarmer may stage files and receipt without an editor recipe or module catalog.
  // Hydrate metadata from the same frozen archive, never replace staged or locally edited source.
  let recipe = state.recipe;
  let sourceDownloadSkipped = false;
  if (!recipe && head.files['project.json']) {
    const files = collectFiles(options.directory);
    if (files['project.json'] && sha256(files['project.json']) === head.files['project.json'].sha256) {
      try { recipe = readRecipe(options.directory, files, { allowEmptyEntries: true }); } catch { /* Resolve the frozen recipe below. */ }
    }
  }
  const recipeHash = recipe && sha256(Buffer.from(JSON.stringify({ toolchainRef: recipe.toolchainRef,
    lockfilePath: recipe.lockfilePath, lockfileHash: recipe.lockfileHash, runtimeAbi: recipe.runtimeAbi })));
  if (recipeHash === head.buildRecipeSha256) { sourceDownloadSkipped = true; }
  else { recipe = readSourceArchive(await api.downloadArchive(head.sourceSnapshotId), head).recipe; }
  const latest = await api.get('current');
  if (latest?.workspaceId !== head.workspaceId || latest.sourceSnapshotId !== head.sourceSnapshotId || latest.revision !== head.revision) {
    return { status: 'STALE', localFilesPreserved: true };
  }
  const currentState = readState(options.directory, options.appType);
  if (currentState.sourceSnapshotId !== state.sourceSnapshotId || currentState.revision !== state.revision ||
      JSON.stringify(currentState) !== JSON.stringify(state)) {
    fail('Local workspace receipt changed during preparation; local files were preserved');
  }
  writeState(options.directory, { ...state, recipe, modules: head.modules || [] }, state);
  return { status: 'READY', origin: 'existing', sourceSnapshotId: head.sourceSnapshotId, revision: head.revision,
    sourceDownloadSkipped, localFilesPreserved: true };
}
async function worker(file, id) {
  const initial = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (initial.jobId !== id) { return; }
  const finish = result => {
    const latest = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (latest.jobId === id) { writeJob(file, { ...initial, ...result, finishedAt: Date.now() }); }
  };
  const timeout = setTimeout(() => {
    finish({ status: 'FAILED', errorCode: 'CODE_WORKSPACE_PREPARE_TIMEOUT' });
    process.exit(1);
  }, Math.max(1, initial.deadline - Date.now()));
  try {
    const api = require('./api').createWorkspaceApi(initial.appType);
    finish(await prepareWorkspace(initial, api));
  } catch (error) {
    finish({ status: error.code === 'CODE_WORKSPACE_DRAFT_CONFLICT' ? 'STALE' : 'FAILED',
      errorCode: error.code || 'CODE_WORKSPACE_PREPARE_FAILED', localFilesPreserved: true });
  } finally { clearTimeout(timeout); }
}
if (require.main === module) {
  worker(process.argv[2], process.argv[3]).catch(() => { process.exitCode = 1; });
}
module.exports = { startPreparation, readJob, prepareWorkspace };
