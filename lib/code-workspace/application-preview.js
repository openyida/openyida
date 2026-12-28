'use strict';

const fs = require('fs');
const { collectFiles, readRecipe, readState, writeState, fail } = require('./files');
const { buildIdentity } = require('./build-identity');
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

// Read both inputs once before preparing a draft, pushing source or uploading a build.
function readPreviewMap(file, option, valid) {
  if (file === undefined) { return undefined; }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { fail(`--${option}: expected a readable JSON file`); }
  const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isMap(data) || Object.entries(data).some(([page, item]) => !page.trim() || !isMap(item) || !valid(page, item))) {
    fail(`--${option}: invalid page mapping; check page IDs and values`);
  }
  return data;
}

/** Stage a preview for this operator without applying the pending page changes. */
async function createApplicationPreview(options, api, execute) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const state = readState(options.directory, options.appType);
  if (!state) {fail('Prepare an existing workspace first. For a new workspace, push with --expected-revision 0, then build again.');}
  const identity = buildIdentity(files, recipe);
  const built = readCachedBuild(options, identity);
  if (!built) {fail('Build the current source before creating an application preview');}
  const bindings = readPreviewMap(options.bindings, 'bindings', (_, nodes) =>
    Object.entries(nodes).every(([id, entry]) => id.trim() && typeof entry === 'string' && Object.hasOwn(built.entries, entry)));
  const temporaryPages = readPreviewMap(options['schema-patches'], 'schema-patches', (page, schema) =>
    /^FORM-PREVIEW-[A-Za-z0-9_-]{1,64}$/.test(page) && Array.isArray(schema.pages));
  const saveContext = await inSaveContext(api, () => api.version('prepareWorkspaceSave'));
  assertSaveContext(saveContext);
  if (options['base-version'] && options['base-version'] !== saveContext.appVersion) {
    fail('Preview baseline differs from the current application save environment', 'CODE_WORKSPACE_SAVE_CONTEXT_CHANGED');
  }
  const saved = await execute({ appType: options.appType, directory: options.directory, action: 'push' }, api);
  const bound = require('./build').writeWorkspaceBuild({ appType: options.appType, directory: options.directory },
    { files, recipe, identity, artifacts: built.artifacts, entries: built.entries });
  const registered = await execute({ appType: options.appType, directory: options.directory,
    action: 'register', 'build-dir': bound.buildDirectory }, api);
  const context = await api.post('createPreview', {
    metadata: JSON.stringify({ workspaceId: saved.workspaceId, sourceSnapshotId: saved.sourceSnapshotId,
      buildId: registered.buildId, saveContext, bindings, temporaryPages }),
  });
  if (!context || context.previewId !== saveContext.appVersion || context.sourceDigest !== identity.sourceDigest ||
      context.sourceSnapshotId !== saved.sourceSnapshotId || context.buildId !== registered.buildId) {
    fail('Preview receipt mismatch');
  }
  const attempt = { previewId: context.previewId, sourceDigest: identity.sourceDigest, saveContext, saved, registered };
  writeState(options.directory, { ...readState(options.directory, options.appType), applicationSave: attempt });
  const root = `${api.baseUrl.replace(/\/$/, '')}/${options.appType}/code-preview/${context.previewId}`;
  const links = Object.fromEntries(Object.entries(context.pageEntries).filter(([, bindings]) => Object.keys(bindings).length)
    .map(([page]) => [page, `${root}/${page}`]));
  return { appType: options.appType, previewId: context.previewId, sourceDigest: identity.sourceDigest,
    sourceSnapshotId: saved.sourceSnapshotId, buildId: registered.buildId,
    url: root, pageUrls: links, sourceDraftSaved: true, applicationSaved: false, published: false };
}
/** Save confirmed bytes; ordinary applications become effective immediately, enabled testing keeps a draft. */
async function saveApplicationPreview(options, api) {
  const files = collectFiles(options.directory);
  const recipe = readRecipe(options.directory, files);
  const identity = buildIdentity(files, recipe);
  if (options['source-digest'] !== identity.sourceDigest) {fail('Source changed; create and verify a new preview');}
  const state = readState(options.directory, options.appType);
  const attempt = state?.applicationSave;
  if (!attempt || attempt.previewId !== options['preview-id'] || attempt.sourceDigest !== identity.sourceDigest) {
    fail('Create an application preview for the current source before saving');
  }
  const current = await api.get('current');
  if (current?.sourceSnapshotId !== attempt.saved.sourceSnapshotId) {
    fail('Workspace changed after preview; read it before previewing again', 'CODE_WORKSPACE_DRAFT_CONFLICT');
  }
  const record = await api.get('previewContext', { previewId: attempt.previewId });
  if (record.sourceSnapshotId !== attempt.saved.sourceSnapshotId || record.buildId !== attempt.registered.buildId) {
    fail('Application draft changed; preview it again', 'CODE_WORKSPACE_SAVE_CONTEXT_CHANGED');
  }
  const registered = attempt.registered;
  const selection = { previewId: attempt.previewId, sourceSnapshotId: registered.sourceSnapshotId,
    codeWorkspaceBuildId: registered.buildId, saveMode: attempt.saveContext.mode };
  const matches = value => value?.workspaceId === registered.workspaceId &&
    value.sourceSnapshotId === selection.sourceSnapshotId && value.codeWorkspaceBuildId === selection.codeWorkspaceBuildId &&
    value.appVersion === attempt.saveContext.appVersion && value.mode === attempt.saveContext.mode;
  const read = () => inSaveContext(api, () => api.version('getApplicationCodeDraft'));
  let committed;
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
  // Match the shared SDK: a later valid readback must not conceal a save
  // response for another mode, application version, workspace or build.
  if (!matches(committed)) {
    fail('Application save receipt does not match its input', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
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
