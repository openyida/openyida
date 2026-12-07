'use strict';

const path = require('path');
const { unzipSync } = require('fflate');
const { buildWorkspace, writeWorkspaceBuild, validateBuildRecipe } = require('./build');
const { buildIdentity, runtimeBuildId } = require('./build-identity');
const { inspectBuildEnvironment } = require('./build-environment');
const { readCachedBuild } = require('./build-cache');
const { readDependencies } = require('./build-dependencies');
const { collectFiles, readRecipe, describe, safePath, verify, fail } = require('./files');

/** Server output is untrusted until the manifest and each file match this exact build input. */
function acceptServerBuild(options, identity, archive) {
  let size = 0, count = 0;
  const files = unzipSync(archive, { filter: file => {
    if ((size += file.originalSize) > 64 * 1024 * 1024 || ++count > 1001) { fail('Server build exceeds the size limit'); }
    return true;
  } });
  let metadata;
  try { metadata = JSON.parse(Buffer.from(files['build.json']).toString('utf8')); }
  catch { fail('Server build metadata is unavailable', 'CODE_WORKSPACE_INVALID_RESPONSE'); }
  const manifest = metadata.manifest;
  if (metadata.inputDigest !== identity.inputDigest || metadata.builderDigest !== identity.builderDigest ||
      metadata.sourceDigest !== identity.sourceDigest || metadata.registerable !== false || manifest?.formatVersion !== 2 ||
      !/^[a-f0-9]{32}$/.test(manifest.buildId) || !Array.isArray(manifest.files) || !manifest.files.length || !manifest.entries) {
    fail('Server build does not match the requested input', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
  if (manifest.workspaceId || manifest.sourceSnapshotId || manifest.buildId !==
      runtimeBuildId(identity.inputDigest, null, manifest.runtimeAbi, manifest.files, manifest.entries)) {
    fail('Server build identity does not match its manifest', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
  const allowed = new Set(['build.json']);
  const artifacts = {};
  for (const descriptor of manifest.files) {
    safePath(descriptor.path);
    if (!/^(shared|entries)\/[A-Za-z0-9_-]+\.(js|css)$/.test(descriptor.path) || artifacts[descriptor.path]) {
      fail('Invalid server build file', 'CODE_WORKSPACE_INVALID_RESPONSE');
    }
    const name = 'files/' + descriptor.path;
    const bytes = Buffer.from(files[name] || []);
    verify(bytes, descriptor);
    allowed.add(name); artifacts[descriptor.path] = bytes;
  }
  for (const entry of Object.values(manifest.entries)) {
    if (![entry.runtimeFiles, entry.cssFiles, entry.assetFiles].every(Array.isArray) || !entry.runtimeFiles.length ||
        [...entry.runtimeFiles, ...entry.cssFiles, ...entry.assetFiles].some(name => !artifacts[name])) {
      fail('Invalid server build entry', 'CODE_WORKSPACE_INVALID_RESPONSE');
    }
  }
  if (Object.keys(files).some(name => !allowed.has(name))) { fail('Unexpected server build file', 'CODE_WORKSPACE_INVALID_RESPONSE'); }
  const sourceFiles = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, sourceFiles);
  if (buildIdentity(sourceFiles, recipe).inputDigest !== identity.inputDigest || manifest.runtimeAbi !== recipe.runtimeAbi ||
      JSON.stringify(Object.keys(manifest.entries).sort()) !== JSON.stringify(Object.keys(recipe.entries).sort())) {
    fail('Source changed while building; build the current files again', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
  return writeWorkspaceBuild(options, { files: sourceFiles, recipe, identity, artifacts, entries: manifest.entries });
}

async function buildWithFallback(options, apiFactory, implementation = {}) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  validateBuildRecipe(recipe);
  const identity = buildIdentity(files, recipe);
  const dependency = readDependencies(files, recipe);
  const location = options['build-location'] || 'auto';
  const cached = readCachedBuild(options, identity);
  if (cached) { return { ...cached, buildLocation: 'cache' }; }
  const inspect = implementation.inspect || inspectBuildEnvironment;
  const compile = implementation.compile || buildWorkspace;
  const environment = await inspect(options.directory, !!dependency);
  let fallbackReason;
  if (location !== 'server' && environment.available) {
    try { return { ...await compile(options), cacheHit: false, buildLocation: 'agent', environment }; }
    catch (error) {
      if (error.code !== 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE' || location === 'local') { throw error; }
      fallbackReason = error.code;
    }
  } else { fallbackReason = 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE'; }
  if (location === 'local') { fail('Local build environment is unavailable', fallbackReason); }
  const api = apiFactory();
  const capability = await api.get('buildCapabilities');
  if (capability?.available !== true || capability.protocolVersion !== 1 || capability.builderDigest !== identity.builderDigest ||
      capability.compilerVersion !== identity.compilerVersion || capability.runtimeAbi !== recipe.runtimeAbi) {
    fail('A matching server builder is unavailable; prepare the local environment or ask an administrator to enable it',
      'CODE_WORKSPACE_SERVER_BUILD_UNAVAILABLE');
  }
  const receipt = await api.multipart('buildTemporary', { inputDigest: identity.inputDigest, builderDigest: identity.builderDigest,
    sourceDigest: identity.sourceDigest, recipe: JSON.stringify(recipe), path: Object.keys(files) }, {
    files: Object.entries(files).map(([name, content]) => ({ fileName: path.basename(name), content })),
  });
  if (receipt?.inputDigest !== identity.inputDigest || !/^[a-f0-9]{32}$/.test(receipt.buildRequestId || '')) {
    fail('Server build receipt does not match the requested input', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
  const archive = Buffer.from(await api.downloadTemporaryBuild(receipt.buildRequestId));
  verify(archive, { size: receipt.archiveSize, sha256: receipt.archiveSha256 });
  const result = acceptServerBuild(options, identity, archive);
  return { ...result, cacheHit: false, buildLocation: 'server', environment, fallbackReason,
    sourceFiles: describe(files), buildRequestId: receipt.buildRequestId };
}

module.exports = { buildWithFallback, acceptServerBuild };
