'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { sha256, safePath, verify, describe, readRecipe, writeState } = require('./files');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { canonical, applyModuleChanges } = require('./modules');
const { readSourceArchive } = require('./archive');
const { workspaceBindings } = require('../app/workspace-page-guard');

const FORMAT = 'openyida.workspace-package@1';
function fail(reason, code = 'IMPORT_INVALID_PACKAGE') {
  throw new CliError(t('code_workspace.portable_failed'), { code, details: { reason } });
}
const schemaOf = form => {
  let schema = form.schema?.content || form.schema;
  if (typeof schema === 'string') { schema = JSON.parse(schema); }
  return schema;
};
const moduleFields = ['name', 'entryPath', 'description', 'defaultInstall', 'defaultPosition', 'sortOrder', 'extConfig'];
const moduleChanges = modules => modules.map((module, index) => ({ op: 'CREATE', clientRef: 'import-' + index,
  ...Object.fromEntries(moduleFields.filter(key => Object.hasOwn(module, key)).map(key => [key, module[key]])) }));
const digest = value => sha256(Buffer.from(JSON.stringify(canonical(value))));

function sourcePath(name) {
  safePath(name);
  if (name.split('/').some(part => ['.git', '.openyida', '.cache', 'node_modules', 'dist', '.env', '.npmrc', '.yarnrc', '.DS_Store'].includes(part) || part.startsWith('.env.'))) {
    fail('Portable source contains a reserved path');
  }
}

/** Export editable draft bytes and metadata. Runtime/build/publication identities are never portable. */
async function exportWorkspace(appType, forms, api, includeUnbound = false) {
  const bindings = forms.flatMap(form => workspaceBindings(schemaOf(form)));
  if (!bindings.length && !includeUnbound) { return null; }
  const head = await api.get('current');
  if (!head || bindings.some(binding => binding.workspaceId !== head.workspaceId)) { fail('Page workspace does not match the exported draft'); }
  const archive = readSourceArchive(await api.downloadArchive(head.sourceSnapshotId), head);
  const payload = { format: FORMAT, sourceKind: 'draft', workspaceId: head.workspaceId, sourceSnapshotId: head.sourceSnapshotId,
    recipe: archive.recipe, modules: head.modules || [],
    files: Object.fromEntries(Object.entries(archive.files).map(([name, bytes]) => [name, { size: bytes.length, sha256: sha256(bytes), content: bytes.toString('base64') }])) };
  const portable = { ...payload, sha256: digest(payload) };
  validateWorkspace(portable, forms);
  const latest = await api.get('current');
  if (latest?.workspaceId !== head.workspaceId || latest.sourceSnapshotId !== head.sourceSnapshotId || latest.revision !== head.revision) {
    fail('Source changed during export; export again', 'CODE_WORKSPACE_DRAFT_CONFLICT');
  }
  return portable;
}

/** Deterministic preflight runs before application creation or any remote write. */
function validateWorkspace(portable, forms) {
  if (!portable || portable.format !== FORMAT || portable.sourceKind !== 'draft' || !portable.workspaceId || !portable.sourceSnapshotId ||
      !portable.files || typeof portable.files !== 'object' || Array.isArray(portable.files) || !Array.isArray(portable.modules)) {
    fail('Invalid portable workspace package', 'IMPORT_INVALID_PACKAGE');
  }
  const { sha256: checksum, ...payload } = portable;
  if (digest(payload) !== checksum) { fail('Portable workspace checksum mismatch', 'IMPORT_INVALID_PACKAGE'); }
  const files = Object.create(null);
  let total = 0;
  const paths = Object.keys(portable.files);
  if (!paths.length || paths.length > 1000) { fail('Invalid portable source count', 'IMPORT_INVALID_PACKAGE'); }
  const normalizedPaths = new Set();
  for (const name of paths) {
    sourcePath(name);
    const normalized = name.normalize('NFC').toLowerCase();
    if (normalizedPaths.has(normalized)) { fail('Portable source paths collide on a case-insensitive filesystem'); }
    normalizedPaths.add(normalized);
    const descriptor = portable.files[name];
    if (!Number.isSafeInteger(descriptor?.size) || descriptor.size < 0 || descriptor.size > 64 * 1024 * 1024 ||
        typeof descriptor.content !== 'string' || descriptor.content.length !== Math.ceil(descriptor.size / 3) * 4) {
      fail('Invalid portable source encoding', 'IMPORT_INVALID_PACKAGE');
    }
    total += descriptor.size;
    if (total > 64 * 1024 * 1024) { fail('Portable source exceeds capacity', 'IMPORT_INVALID_PACKAGE'); }
    const bytes = Buffer.from(descriptor.content, 'base64');
    if (bytes.toString('base64') !== descriptor.content) { fail('Invalid portable source encoding'); }
    verify(bytes, descriptor);
    files[name] = bytes;
    const parts = name.split('/');
    while (parts.length > 1) { parts.pop(); if (Object.hasOwn(portable.files, parts.join('/'))) { fail('Conflicting portable source paths'); } }
  }
  const ids = new Set();
  for (const module of portable.modules) {
    if (typeof module.moduleId !== 'string' || ids.has(module.moduleId)) { fail('Invalid portable module identity'); }
    ids.add(module.moduleId);
  }
  for (const name of normalizedPaths) {
    const parts = name.split('/');
    while (parts.length > 1) { parts.pop(); if (normalizedPaths.has(parts.join('/'))) { fail('Conflicting portable source paths'); } }
  }
  applyModuleChanges([], moduleChanges(portable.modules), 'portable', 0, files);
  for (const form of forms) {
    for (const binding of workspaceBindings(schemaOf(form))) {
      if (binding.workspaceId !== portable.workspaceId || !Object.hasOwn(portable.recipe?.entries || {}, binding.entryId)) {
        fail('Portable page binding does not match the workspace', 'IMPORT_INVALID_PACKAGE');
      }
    }
  }
  return files;
}

function stageWorkspace(portable, forms) {
  const files = validateWorkspace(portable, forms);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-portable-'));
  try {
    for (const [name, bytes] of Object.entries(files)) {
      const target = path.join(directory, name); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes, { flag: 'wx' });
    }
    writeState(directory, { appType: 'PORTABLE', workspaceId: portable.workspaceId, sourceSnapshotId: portable.sourceSnapshotId,
      revision: 0, files: describe(files), recipe: portable.recipe });
    const recipe = readRecipe(directory, files, { allowEmptyEntries: true });
    if (digest(recipe) !== digest(portable.recipe)) { fail('Portable build recipe differs from the source configuration'); }
    return { directory, files, recipe, cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
  } catch (error) { fs.rmSync(directory, { recursive: true, force: true }); throw error; }
}

/** Rewrite explicit identifier literals without reformatting entire source files. */
function remapSource(files, oldAppType, newAppType, mapping) {
  const replacements = new Map([[oldAppType, newAppType], ...mapping]);
  const escaped = [...replacements.keys()].map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?<![A-Za-z0-9_-])(?:${escaped.join('|')})(?![A-Za-z0-9_-])`, 'g');
  const replace = text => text.replace(pattern, match => replacements.get(match));
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => {
    if (!/\.(?:[cm]?js|jsx|tsx?|json|css)$/.test(name) || name === 'package-lock.json') { return [name, bytes]; }
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes)) { fail('Source is not UTF-8: ' + name); }
    if (/\.(?:json|css)$/.test(name)) { return [name, Buffer.from(replace(text))]; }
    const plugins = name.endsWith('.ts') ? ['typescript'] : name.endsWith('.tsx') ? ['jsx', 'typescript'] : ['jsx'];
    const ast = require('@babel/parser').parse(text, { sourceType: 'unambiguous', plugins });
    const edits = [];
    require('@babel/traverse').default(ast, {
      StringLiteral({ node }) {
        const value = replace(node.value);
        if (value !== node.value) { edits.push({ start: node.start, end: node.end, text: JSON.stringify(value) }); }
      },
      TemplateElement({ node }) {
        const value = replace(node.value.raw);
        if (value !== node.value.raw) { edits.push({ start: node.start, end: node.end, text: value }); }
      },
    });
    let result = text;
    for (const edit of edits.sort((a, b) => b.start - a.start)) { result = result.slice(0, edit.start) + edit.text + result.slice(edit.end); }
    return [name, Buffer.from(result)];
  }));
}

/** Save a fresh target workspace, recreate catalog IDs, and register a build for the new source. */
async function importWorkspace(portable, staged, appType, sourceAppType, mapping, api, onProgress = () => {}) {
  const { execute } = require('./index');
  const remapped = remapSource(staged.files, sourceAppType, appType, mapping);
  for (const [name, bytes] of Object.entries(remapped)) { fs.writeFileSync(path.join(staged.directory, name), bytes); }
  const recipe = { ...staged.recipe };
  recipe.lockfileHash = sha256(remapped[recipe.lockfilePath]);
  if (remapped['project.json']) {
    const config = JSON.parse(remapped['project.json'].toString('utf8'));
    fs.writeFileSync(path.join(staged.directory, 'project.json'), JSON.stringify({ ...config, lockfileHash: recipe.lockfileHash }, null, 2) + '\n');
  }
  // No source application receipt or runtime identity is reused for the target.
  fs.rmSync(path.join(staged.directory, '.openyida'), { recursive: true, force: true });
  writeState(staged.directory, { appType, revision: 0, files: {}, recipe });
  const changesFile = path.join(staged.directory, '.openyida', 'module-changes.json');
  const remappedModules = JSON.parse(remapSource({ 'modules.json': Buffer.from(JSON.stringify(portable.modules)) },
    sourceAppType, appType, mapping)['modules.json'].toString('utf8'));
  fs.writeFileSync(changesFile, JSON.stringify(moduleChanges(remappedModules)));
  onProgress({ status: 'source_save_pending' });
  const saved = await execute({ action: 'push', appType, directory: staged.directory, 'expected-revision': '0', 'module-changes': changesFile }, api);
  onProgress({ status: 'source_saved', workspaceId: saved.workspaceId, sourceSnapshotId: saved.sourceSnapshotId, revision: saved.revision });
  const moduleIdMap = Object.fromEntries(portable.modules.map((module, index) => [module.moduleId, saved.createdModuleIds['import-' + index]]));
  if (!Object.keys(recipe.entries || {}).length) {
    return { status: 'source_saved', workspaceId: saved.workspaceId, sourceSnapshotId: saved.sourceSnapshotId, moduleIdMap,
      sourceReadbackVerified: true, published: false, runtimeVerified: false };
  }
  const built = await require('./build').buildWorkspace({ appType, directory: staged.directory });
  const registered = await execute({ action: 'register', appType, directory: staged.directory, 'build-dir': built.buildDirectory }, api);
  const result = { status: 'registered', workspaceId: saved.workspaceId, sourceSnapshotId: saved.sourceSnapshotId,
    buildId: registered.buildId, moduleIdMap, sourceReadbackVerified: true, published: false, runtimeVerified: false };
  onProgress(result);
  return result;
}

function remapBindings(schema, sourceWorkspaceId, targetWorkspaceId) {
  for (const binding of workspaceBindings(schema)) {
    if (binding.workspaceId !== sourceWorkspaceId) { fail('Unexpected source workspace binding'); }
    const entryId = binding.entryId;
    for (const key of Object.keys(binding)) { delete binding[key]; }
    Object.assign(binding, { version: '2', workspaceId: targetWorkspaceId, entryId });
  }
  return schema;
}

module.exports = { exportWorkspace, validateWorkspace, stageWorkspace, importWorkspace, remapSource, remapBindings, moduleChanges, digest };
