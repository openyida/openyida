'use strict';

const fs = require('fs');
const path = require('path');
const { collectFiles, describe, readState, validateRecipe, writeState, fail } = require('./files');
const { canonical, applyModuleChanges, readModuleChanges } = require('./modules');
const { readSourceArchive } = require('./archive');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

const equal = (left, right) => JSON.stringify(canonical(left ?? null)) === JSON.stringify(canonical(right ?? null));
const identity = value => ({ workspaceId: value.workspaceId, sourceSnapshotId: value.sourceSnapshotId, revision: value.revision });

/** Compare file inventories against the receipt; no historical download is required. */
async function compareWorkspace(options, api) {
  const state = readState(options.directory, options.appType);
  if (!state?.files || !state.recipe) { fail('Pull or prepare the workspace before comparing'); }
  const files = collectFiles(options.directory);
  const local = describe(files);
  const head = await api.get('current');
  if (!head || head.workspaceId !== state.workspaceId || !head.files) { fail('Workspace identity changed', 'CODE_WORKSPACE_DRAFT_CONFLICT'); }
  const changes = [...new Set([...Object.keys(state.files), ...Object.keys(local), ...Object.keys(head.files)])].sort().flatMap(name => {
    const base = state.files[name], mine = local[name], remote = head.files[name];
    const localChanged = !equal(base, mine), remoteChanged = !equal(base, remote);
    if (!localChanged && !remoteChanged) { return []; }
    return [{ path: name, base: base || null, local: mine || null, remote: remote || null, localChanged, remoteChanged,
      conflict: localChanged && remoteChanged && !equal(mine, remote) }];
  });
  const config = files['project.json'] ? JSON.parse(files['project.json'].toString('utf8')) : state.recipe;
  const recipe = Object.fromEntries(['toolchainRef', 'lockfilePath', 'lockfileHash', 'runtimeAbi', 'entries'].map(key => [key, config[key]]));
  const remote = readSourceArchive(await api.downloadArchive(head.sourceSnapshotId), head);
  const recipeConflict = !equal(recipe, state.recipe) && !equal(remote.recipe, state.recipe) && !equal(recipe, remote.recipe);
  const mergedRecipe = equal(recipe, state.recipe) ? remote.recipe : recipe;
  const moduleFile = path.join(options.directory, '.openyida', 'module-changes.json');
  const modulesPending = fs.existsSync(moduleFile);
  const pendingBytes = modulesPending ? (() => {
    if (fs.lstatSync(moduleFile).isSymbolicLink()) { fail('Module changes cannot be a symbolic link'); }
    return fs.readFileSync(moduleFile);
  })() : null;
  // Source/module edits share one receipt. Do not silently carry pending catalog changes to a new base.
  const moduleConflict = modulesPending && !equal(state.modules || [], head.modules || []);
  const conflicts = changes.filter(item => item.conflict).map(item => item.path);
  if (recipeConflict) { conflicts.push('@buildRecipe'); }
  if (moduleConflict) { conflicts.push('@modules'); }
  const result = { appType: options.appType, base: identity(state), current: identity(head), changes, conflicts,
    recipeChanged: !equal(recipe, remote.recipe), moduleChangesPending: modulesPending, canSync: conflicts.length === 0,
    // Static entry impact is conservative: a shared module or stylesheet can affect every entry.
    affectedEntries: Object.keys({ ...remote.recipe.entries, ...recipe.entries }), impactScope: 'conservative-all-entries',
    remoteWritten: false };
  return { result, state, files, head, remote, mergedRecipe, moduleFile, pendingBytes };
}

async function diffWorkspace(options, api) { return (await compareWorkspace(options, api)).result; }

/** Materialize disjoint changes into a new directory; never alter the caller's editing directory. */
async function syncWorkspace(options, api) {
  const requested = path.resolve(options.output);
  const output = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
  const source = fs.realpathSync(options.directory);
  const relative = path.relative(source, output);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) || fs.existsSync(output)) {
    fail('Sync requires a new directory outside the original workspace');
  }
  const compared = await compareWorkspace(options, api);
  const { result, state, files, head, remote, mergedRecipe, moduleFile, pendingBytes } = compared;
  if (!result.canSync) {
    throw new CliError(t('code_workspace.sync_conflict'), { code: 'CODE_WORKSPACE_SYNC_CONFLICT', details: result });
  }
  const merged = { ...remote.files };
  for (const change of result.changes.filter(item => item.localChanged)) {
    if (files[change.path]) { merged[change.path] = files[change.path]; }
    else { delete merged[change.path]; }
  }
  // Validate paths/recipe and file-directory collisions before writing any output.
  const normalizedPaths = new Set();
  for (const name of Object.keys(merged)) {
    const normalized = name.normalize('NFC').toLowerCase();
    if (normalizedPaths.has(normalized)) { fail('Sync source paths collide on a case-insensitive filesystem'); }
    normalizedPaths.add(normalized);
    const parts = name.split('/');
    while (parts.length > 1) { parts.pop(); if (Object.hasOwn(merged, parts.join('/'))) { fail('Conflicting sync source paths'); } }
  }
  for (const name of normalizedPaths) {
    const parts = name.split('/');
    while (parts.length > 1) { parts.pop(); if (normalizedPaths.has(parts.join('/'))) { fail('Conflicting sync source paths'); } }
  }
  validateRecipe(mergedRecipe, merged, { allowEmptyEntries: true, updateLockHash: !merged['project.json'] });
  applyModuleChanges(head.modules || [], pendingBytes ? readModuleChanges(moduleFile) : [], head.workspaceId, head.revision, merged);
  const latest = await api.get('current');
  if (!equal(identity(head), identity(latest || {})) || !equal(readState(options.directory, options.appType), state) ||
      !equal(describe(collectFiles(options.directory)), describe(files)) ||
      (pendingBytes && !fs.readFileSync(moduleFile).equals(pendingBytes))) {
    fail('Workspace changed during comparison; compare again', 'CODE_WORKSPACE_DRAFT_CONFLICT');
  }
  fs.mkdirSync(output, { recursive: false });
  for (const [name, bytes] of Object.entries(merged)) {
    const target = path.join(output, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes, { flag: 'wx' });
  }
  writeState(output, { ...head, appType: options.appType, recipe: remote.recipe });
  if (result.moduleChangesPending) {
    fs.writeFileSync(path.join(output, '.openyida', 'module-changes.json'), pendingBytes, { flag: 'wx' });
  }
  return { ...result, directory: output, originalFilesPreserved: true, published: false };
}

module.exports = { diffWorkspace, syncWorkspace, compareWorkspace };
