'use strict';

const fs = require('fs');
const { collectFiles, readRecipe, readState, verify, safePath, fail } = require('./files');
const { contract, runtimeModules } = require('./build');
const { diagnoseWorkspace } = require('./authoring');

/** Aggregate read-only identities. Unavailable sections stay explicit and never enter a test environment. */
async function inspectWorkspace(options, api) {
  const report = { appType: options.appType, remoteWritten: false, runtimeVerified: false, sections: {}, issues: [] };
  const read = async (name, request) => {
    try { const value = await request(); report.sections[name] = { available: true, value }; return value; }
    catch (error) { report.sections[name] = { available: false, code: error.code || 'UNAVAILABLE', message: error.message }; return undefined; }
  };
  const [head, catalog] = await Promise.all([
    read('source', () => api.get('current')), read('onlineModules', () => api.get('listModules')),
    read('limits', () => api.get('limits')), read('testVersion', () => api.version('getWorkspaceDraft')),
    read('publishStatus', () => api.version('getPublishStatus')),
    read('applicationContext', () => api.migrationContext()),
  ]);
  if (options['form-uuid']) {
    await read('pageBindings', async () => {
      const page = await api.readPage(options['form-uuid']);
      return { formUuid: options['form-uuid'], bindings: require('../app/workspace-page-guard').workspaceBindings(page.schema) };
    });
  }
  if (catalog?.appVersion && catalog.sourceSnapshotId) {
    await read('onlineSource', () => api.get('snapshot', { appVersion: catalog.appVersion, targetSnapshotId: catalog.sourceSnapshotId }));
  }
  report.sourceDiffersFromOnline = !!head?.sourceSnapshotId && !!catalog?.sourceSnapshotId && head.sourceSnapshotId !== catalog.sourceSnapshotId;
  if (options.directory) {
    await read('local', async () => {
      const files = collectFiles(options.directory), recipe = readRecipe(options.directory, files);
      const state = readState(options.directory, options.appType);
      const dirty = !state || Object.keys(files).length !== Object.keys(state.files).length ||
        Object.entries(files).some(([name, bytes]) => { try { verify(bytes, state.files[name]); return false; } catch { return true; } });
      return { recipe, dirty, revisionMatches: !!state && state.revision === head?.revision,
        sourceMatches: !!state && state.sourceSnapshotId === head?.sourceSnapshotId,
        compilerCompatible: recipe.runtimeAbi === contract.runtimeAbi &&
          [`openyida/esbuild@${contract.compilerVersion}/iife-v1`, `openyida/esbuild@${contract.compilerVersion}/shared-iife-v1`].includes(recipe.toolchainRef),
        diagnostics: diagnoseWorkspace(files) };
    });
  }
  report.hostRuntimeVerified = false;
  if (options['host-report']) {
    const host = JSON.parse(fs.readFileSync(options['host-report'], 'utf8'));
    if (host.formatVersion !== 1 || host.runtimeAbi !== contract.runtimeAbi || !host.modules || typeof host.modules !== 'object') {
      fail('Invalid host capability report');
    }
    report.host = host;
    report.hostRuntimeVerified = false; // User-supplied diagnostics are observations, not authenticated runtime proof.
    report.hostReportObserved = true;
    if (!host.analysisCard || !host.analysisApi) { report.issues.push('ANALYSIS_HOST_UNAVAILABLE'); }
  }
  if (Object.values(report.sections).some(section => !section.available)) { report.issues.push('READBACK_INCOMPLETE'); }
  if (report.sections.local?.value?.compilerCompatible === false) { report.issues.push('COMPILER_MISMATCH'); }
  return report;
}

/** Validate only the current page's approved runtime bytes; never execute code, recover builds or publish. */
async function verifyWorkspace(options, api) {
  const nodeField = options['component-node-id'] ? 'componentNodeId' : 'canvasNodeId';
  const nodeId = options['component-node-id'] || options['canvas-node-id'];
  const runtime = await api.get(options['component-node-id'] ? 'resolveComponent' : 'resolveEntry',
    { formUuid: options['form-uuid'], [nodeField]: nodeId });
  const bundle = runtime?.codeBundle;
  if (runtime?.mode !== 'workspace' || runtime.managed !== true || runtime.availability !== 'READY' ||
      runtime.runtimeAbi !== contract.runtimeAbi || runtime.formUuid !== options['form-uuid'] ||
      runtime[nodeField] !== nodeId || bundle?.version !== '2' ||
      bundle.workspaceId !== runtime.workspaceId || bundle.sourceSnapshotId !== runtime.sourceSnapshotId || bundle.buildId !== runtime.buildId ||
      !Array.isArray(bundle.runtimeFiles) || !bundle.runtimeFiles.length || !Array.isArray(bundle.cssFiles) ||
      !Array.isArray(bundle.assetFiles) || bundle.assetFiles.length || !Array.isArray(runtime.importedModules)) {
    fail('Approved runtime context is unavailable or mismatched');
  }
  runtimeModules(runtime.importedModules);
  const files = [...bundle.runtimeFiles, ...bundle.cssFiles];
  if (files.length > 100 || files.reduce((total, file) => total + file.size, 0) > 20 * 1024 * 1024) { fail('Runtime resources exceed supported limits'); }
  const seen = new Set();
  for (const [index, file] of files.entries()) {
    safePath(file.path);
    const mime = file.mediaType?.split(';')[0];
    if (!Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256) ||
        file.audience !== 'runtime' || seen.has(file.path) ||
        (index < bundle.runtimeFiles.length ? !['application/javascript', 'text/javascript', 'application/x-javascript'].includes(mime) : mime !== 'text/css')) {
      fail('Invalid approved resource descriptor');
    }
    seen.add(file.path);
    verify(await api.downloadRuntime(runtime, file), file);
  }
  return { appType: options.appType, workspaceId: runtime.workspaceId, sourceSnapshotId: runtime.sourceSnapshotId,
    buildId: runtime.buildId, formUuid: runtime.formUuid, entryId: bundle.entryId, fileCount: files.length,
    resourcesVerified: true, runtimeVerified: false, remoteWritten: false };
}
module.exports = { inspectWorkspace, verifyWorkspace };
