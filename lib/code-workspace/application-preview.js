'use strict';

const fs = require('fs');
const path = require('path');
const { collectFiles, readState, writeState, fail, verify } = require('./files');
const { buildIdentity } = require('./build-identity');
const { readRecipe } = require('./files');
const { readCachedBuild } = require('./build-cache');

/** Reuse server routing; enter testing only when that enabled environment requires its authorization context. */
async function inSaveContext(api, action) {
  try { return await action(); }
  catch (error) {
    if (error.code !== 'CODE_WORKSPACE_TEST_CONTEXT_REQUIRED') { throw error; }
    await api.enterTest();
    return action();
  }
}

function assertSaveContext(context) {
  if (!context || !['TEST', 'APP_DRAFT'].includes(context.mode) || typeof context.appVersion !== 'string' || !context.appVersion) {
    fail('Invalid application save context', 'CODE_WORKSPACE_INVALID_RESPONSE');
  }
}

function assertApplicationReceipt(value) {
  assertSaveContext(value);
  if ((value.effective !== undefined && typeof value.effective !== 'boolean') ||
      (value.effective === true && (value.mode !== 'APP_DRAFT' || typeof value.onlineVersion !== 'string' || !value.onlineVersion)) ||
      value.codeWorkspaceDraftVersion !== value.appVersion ||
      value.status !== (value.mode === 'TEST' ? 'TEST_SAVED' : 'APP_DRAFT_SAVED') ||
      ['workspaceId', 'sourceSnapshotId', 'codeWorkspaceBuildId', 'codeWorkspacePublishId'].some(key => typeof value[key] !== 'string' || !value[key])) {
    fail('Invalid application save receipt', 'CODE_WORKSPACE_INVALID_RESPONSE');
  }
}

/** Upload immutable compiled bytes and create a private application preview without advancing the source draft. */
async function createApplicationPreview(options, api) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const state = readState(options.directory, options.appType);
  if (!state) {fail('Read the application workspace before creating a preview');}
  const identity = buildIdentity(files, recipe);
  const built = readCachedBuild(options, identity);
  if (!built) {fail('Build the current source before creating an application preview');}
  const saveContext = await inSaveContext(api, () => api.version('prepareWorkspaceSave'));
  assertSaveContext(saveContext);
  if (options['base-version'] && options['base-version'] !== saveContext.appVersion) {
    fail('Preview baseline differs from the current application save environment', 'CODE_WORKSPACE_SAVE_CONTEXT_CHANGED');
  }
  const manifest = { ...built.manifest, workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId };
  const runtime = manifest.files.map(file => {
    const bytes = fs.readFileSync(path.join(built.buildDirectory, 'files', file.path));
    verify(bytes, file);
    return { fileName: 'file', contentType: file.mediaType, content: bytes };
  });
  const context = await api.multipart('createPreview', {
    metadata: JSON.stringify({ workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId,
      expectedRevision: state.revision, sourceDigest: identity.sourceDigest, baseVersion: saveContext.appVersion, manifest, recipe, saveContext,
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
/** Save confirmed bytes; ordinary applications become effective immediately, enabled testing keeps a draft. */
async function saveApplicationPreview(options, api, execute) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const identity = buildIdentity(files, recipe);
  if (options['source-digest'] !== identity.sourceDigest) {fail('Source changed; create and verify a new preview');}
  const state = readState(options.directory, options.appType);
  let attempt = state?.applicationSave;
  if (attempt && (attempt.previewId !== options['preview-id'] || attempt.sourceDigest !== identity.sourceDigest)) {
    attempt = null;
  }
  if (!attempt) {
    const built = readCachedBuild(options, identity);
    if (!built) {fail('The previewed build is missing or changed');}
    const record = await api.get('previewContext', { previewId: options['preview-id'] });
    if (record.sourceDigest !== identity.sourceDigest || record.manifest.buildId !== built.buildId) {fail('Preview does not match the current build');}
    assertSaveContext(record.saveContext);
    await api.post('confirmPreview', { previewId: options['preview-id'], sourceDigest: identity.sourceDigest });
    const saved = await execute({ appType: options.appType, directory: options.directory, action: 'push' }, api);
    const bound = require('./build').writeWorkspaceBuild({ appType: options.appType, directory: options.directory },
      { files, recipe, identity, artifacts: built.artifacts, entries: built.entries });
    attempt = { previewId: options['preview-id'], sourceDigest: identity.sourceDigest, saveContext: record.saveContext,
      saved, buildDirectory: bound.buildDirectory };
    writeState(options.directory, { ...readState(options.directory, options.appType), applicationSave: attempt });
  } else {
    const current = await api.get('current');
    if (current?.sourceSnapshotId !== attempt.saved.sourceSnapshotId) {
      fail('Workspace changed after saving source; read it before creating another preview', 'CODE_WORKSPACE_DRAFT_CONFLICT');
    }
  }
  if (!attempt.registered) {
    attempt.registered = await execute({ appType: options.appType, directory: options.directory,
      action: 'register', 'build-dir': attempt.buildDirectory }, api);
    writeState(options.directory, { ...readState(options.directory, options.appType), applicationSave: attempt });
  }
  const registered = attempt.registered;
  const selection = { previewId: attempt.previewId, sourceSnapshotId: registered.sourceSnapshotId,
    codeWorkspaceBuildId: registered.buildId };
  const matches = value => value?.workspaceId === registered.workspaceId &&
    value.sourceSnapshotId === selection.sourceSnapshotId && value.codeWorkspaceBuildId === selection.codeWorkspaceBuildId &&
    value.appVersion === attempt.saveContext.appVersion && value.mode === attempt.saveContext.mode;
  const read = () => inSaveContext(api, () => api.version('getApplicationCodeDraft'));
  let committed;
  if (state?.applicationSave === attempt) {
    try { const existing = await read(); if (matches(existing)) {committed = existing;} }
    catch (error) { if (error.code !== 'CODE_WORKSPACE_BUILD_REQUIRED') {throw error;} }
  }
  if (!committed) {
    try { committed = await api.version('saveApplicationCode', selection); }
    catch (error) {
      // A response may be lost after commit. Read matching authority before retrying any write.
      try { const existing = await read(); if (matches(existing)) {committed = existing;} }
      catch { /* Preserve the original save failure and its source/build receipt. */ }
      if (!committed) {
        error.details = { ...error.details, sourceDraftSaved: true, sourceSnapshotId: selection.sourceSnapshotId,
          buildId: selection.codeWorkspaceBuildId, applicationSaved: false };
        throw error;
      }
    }
  }
  assertApplicationReceipt(committed);
  const readback = await read();
  assertApplicationReceipt(readback);
  if (!matches(readback) || readback.codeWorkspacePublishId !== committed.codeWorkspacePublishId) {
    fail('Application-code save readback mismatch', 'CODE_WORKSPACE_READBACK_FAILED');
  }
  const effective = readback.effective === true;
  if (effective) {
    const versions = await api.version('listVersions');
    const online = Array.isArray(versions) ? versions.filter(version => version.status === 'ONLINE') : [];
    if (online.length !== 1 || online[0].version !== readback.onlineVersion) {
      fail('Application-code save is not the effective online version', 'CODE_WORKSPACE_READBACK_FAILED');
    }
  }
  return { ...attempt.saved, ...readback, build: registered, previewId: attempt.previewId,
    sourceDraftSaved: true, applicationSaved: true, effective, published: effective };
}

/** Publish the saved application reference without requiring technical version arguments or enabling testing. */
async function publishApplication(options, api) {
  const saved = await inSaveContext(api, () => api.version('getApplicationCodeDraft'));
  assertApplicationReceipt(saved);
  const appVersion = saved.effective === true ? saved.onlineVersion : await api.version('publishDraft', {
    codeWorkspaceDraftVersion: saved.codeWorkspaceDraftVersion,
    codeWorkspaceBuildId: saved.codeWorkspaceBuildId,
    codeWorkspacePublishId: saved.codeWorkspacePublishId,
  });
  const versions = await api.version('listVersions');
  const online = Array.isArray(versions) ? versions.filter(version => version.status === 'ONLINE') : [];
  if (online.length !== 1 || online[0].version !== appVersion) {
    fail('Application publication readback mismatch', 'CODE_WORKSPACE_READBACK_FAILED');
  }
  return { appType: options.appType, appVersion, sourceSnapshotId: saved.sourceSnapshotId,
    buildId: saved.codeWorkspaceBuildId, publishId: saved.codeWorkspacePublishId,
    published: true, publicationReadbackVerified: true, runtimeVerified: false };
}
module.exports = { createApplicationPreview, saveApplicationPreview, publishApplication };
