'use strict';

const fs = require('fs');
const path = require('path');
const { collectFiles, readState, fail, verify } = require('./files');
const { buildIdentity } = require('./build-identity');
const { readRecipe } = require('./files');
const { readCachedBuild } = require('./build-cache');

/** Upload immutable compiled bytes and create a private application preview without advancing the source draft. */
async function createApplicationPreview(options, api) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const state = readState(options.directory, options.appType);
  if (!state) {fail('Read the application workspace before creating a preview');}
  const identity = buildIdentity(files, recipe);
  const built = readCachedBuild(options, identity);
  if (!built) {fail('Build the current source before creating an application preview');}
  const manifest = { ...built.manifest, workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId };
  const runtime = manifest.files.map(file => {
    const bytes = fs.readFileSync(path.join(built.buildDirectory, 'files', file.path));
    verify(bytes, file);
    return { fileName: 'file', contentType: file.mediaType, content: bytes };
  });
  const context = await api.multipart('createPreview', {
    metadata: JSON.stringify({ workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId,
      expectedRevision: state.revision, sourceDigest: identity.sourceDigest, baseVersion: options['base-version'], manifest,
      ...(options.bindings ? { bindings: JSON.parse(fs.readFileSync(options.bindings, 'utf8')) } : {}),
      ...(options['schema-patches'] ? { temporaryPages: JSON.parse(fs.readFileSync(options['schema-patches'], 'utf8')) } : {}) }),
    path: manifest.files.map(file => file.path),
    sourcePath: Object.keys(files),
  }, { files: runtime, sources: Object.values(files).map(content => ({ fileName: 'source', content })) });
  if (!context || !/^[a-f0-9]{32}$/.test(context.previewId) || context.sourceDigest !== identity.sourceDigest ||
      context.manifest?.buildId !== manifest.buildId || context.expiresAt <= Date.now()) {fail('Preview receipt mismatch');}
  const root = `${api.baseUrl.replace(/\/$/, '')}/${options.appType}/code-preview/${context.previewId}`;
  const links = Object.fromEntries(Object.entries(context.pageEntries).filter(([, bindings]) => Object.keys(bindings).length)
    .map(([page]) => [page, `${root}/${page}`]));
  return { appType: options.appType, previewId: context.previewId, sourceDigest: identity.sourceDigest,
    buildId: manifest.buildId, expiresAt: context.expiresAt, url: root, pageUrls: links, sourceDraftSaved: false, published: false };
}
/** Save confirmed source and rebind the exact previewed bytes to its new snapshot, without compiling again. */
async function saveApplicationPreview(options, api, execute) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const identity = buildIdentity(files, recipe);
  if (options['source-digest'] !== identity.sourceDigest) {fail('Source changed; create and verify a new preview');}
  const built = readCachedBuild(options, identity);
  if (!built) {fail('The previewed build is missing or changed');}
  const record = await api.get('previewContext', { previewId: options['preview-id'] });
  if (record.sourceDigest !== identity.sourceDigest || record.manifest.buildId !== built.buildId) {fail('Preview does not match the current build');}
  await api.post('confirmPreview', { previewId: options['preview-id'], sourceDigest: identity.sourceDigest });
  const saved = await execute({ appType: options.appType, directory: options.directory, action: 'push' }, api);
  const bound = require('./build').writeWorkspaceBuild({ appType: options.appType, directory: options.directory },
    { files, recipe, identity, artifacts: built.artifacts, entries: built.entries });
  const registered = await execute({ appType: options.appType, directory: options.directory, action: 'register', 'build-dir': bound.buildDirectory }, api);
  return { ...saved, build: registered, previewId: options['preview-id'], sourceDraftSaved: true, published: false };
}
module.exports = { createApplicationPreview, saveApplicationPreview };
