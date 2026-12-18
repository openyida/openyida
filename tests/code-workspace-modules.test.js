'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const { execute, parseArgs } = require('../lib/code-workspace');
const { sha256, describe, collectFiles, writeState, readState } = require('../lib/code-workspace/files');
const { applyModuleChanges, createdId } = require('../lib/code-workspace/modules');

let root, head, recipe;
const id = 'a'.repeat(32);
const moduleEntry = { moduleId: id, name: 'Header', entryPath: 'App.tsx', defaultInstall: true, sortOrder: 0 };
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-modules-'));
  recipe = { toolchainRef: 'frozen', lockfilePath: 'lock.json', lockfileHash: sha256(Buffer.from('{}')), runtimeAbi: 'v2' };
  fs.writeFileSync(path.join(root, 'project.json'), JSON.stringify({ ...recipe, entries: { app: 'App.tsx' } }));
  fs.writeFileSync(path.join(root, 'App.tsx'), 'export default 1');
  fs.writeFileSync(path.join(root, 'lock.json'), '{}');
  head = { workspaceId: 'W1', sourceSnapshotId: 's1', revision: 2, buildRecipeSha256: sha256(Buffer.from(JSON.stringify(recipe))),
    files: describe(collectFiles(root)), modules: [moduleEntry] };
  writeState(root, { ...head, appType: 'APP_A' });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
function changes(value) {
  const file = path.join(root, '.openyida/changes.json');
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}
function apiFor(modules, options = {}) {
  const saved = { ...head, sourceSnapshotId: 's2', revision: 3, modules, ...options.saved };
  let currentRead = 0;
  return { get: jest.fn(async action => action === 'limits' ? { maxSourceFileCount: 100, maxSourceSnapshotBytes: 1000000 }
    : action === 'current' ? (currentRead++ ? saved : head) : saved),
  multipart: options.error ? jest.fn().mockRejectedValue(options.error) : jest.fn().mockResolvedValue(saved) };
}
test('metadata-only UPDATE uses savePatch with no file parts and preserves module ID', async () => {
  const updated = { ...moduleEntry, defaultInstall: false, description: 'updated' };
  const api = apiFor([updated]);
  const result = await execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, defaultInstall: false, description: 'updated' }]) }, api);
  expect(api.multipart).toHaveBeenCalledTimes(1);
  expect(api.multipart.mock.calls[0]).toEqual(['savePatch', expect.objectContaining({ expectedRevision: 2, path: [], deletedPath: [],
    moduleChanges: expect.any(String) }), { files: [] }]);
  expect(result).toMatchObject({ appliedFiles: 0, modulesReadbackVerified: true, modules: [updated] });
  expect(readState(root, 'APP_A').modules).toEqual([updated]);
});
test('module-only source can be saved before runnable page entries are declared', async () => {
  fs.writeFileSync(path.join(root, 'project.json'), JSON.stringify(recipe));
  head.files = describe(collectFiles(root));
  writeState(root, { ...head, appType: 'APP_A' });
  const api = apiFor([{ ...moduleEntry, defaultInstall: false }]);
  await execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, defaultInstall: false }]) }, api);
  expect(api.multipart.mock.calls[0][1].entries).toBeUndefined();
});
test('DELETE removes only the catalog row, never the source file or page bindings', async () => {
  const api = apiFor([]);
  await execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'DELETE', moduleId: id }]) }, api);
  expect(api.multipart.mock.calls[0][1].deletedPath).toEqual([]);
  expect(fs.readFileSync(path.join(root, 'App.tsx'), 'utf8')).toBe('export default 1');
  expect(readState(root, 'APP_A').modules).toEqual([]);
});
test('CREATE receipt uses the backend name UUID and saves returned mapping', async () => {
  head.modules = [];
  const created = { ...moduleEntry, moduleId: '26950f2c719537928169a43aa323ea3a', extConfig: { schemaVersion: 1, export: { kind: 'default' } } };
  expect(createdId('W1', 2, 'header')).toBe(created.moduleId);
  const api = apiFor([created], { saved: { createdModuleIds: { header: created.moduleId } } });
  const result = await execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'CREATE', clientRef: 'header', name: 'Header', entryPath: 'App.tsx', defaultInstall: true,
      extConfig: { export: { kind: 'default' } } }]) }, api);
  expect(result.createdModuleIds).toEqual({ header: created.moduleId });
});
test('valid client references cannot be lost through object prototype setters', () => {
  const result = applyModuleChanges([], [{ op: 'CREATE', clientRef: '__proto__', name: 'Header', entryPath: 'App.tsx' }], 'W1', 2, head.files);
  expect(Object.hasOwn(result.createdModuleIds, '__proto__')).toBe(true);
  expect(result.createdModuleIds.__proto__).toBe(result.modules[0].moduleId);
});
test('lost response recovers only the exact module catalog and never repeats the mutation', async () => {
  const error = new Error('timeout');
  const updated = { ...moduleEntry, defaultInstall: false };
  const options = { action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, defaultInstall: false }]) };
  const api = apiFor([updated], { error });
  expect(await execute(options, api)).toMatchObject({ responseRecovered: true, modules: [updated] });
  expect(api.multipart).toHaveBeenCalledTimes(1);
  writeState(root, { ...head, appType: 'APP_A' });
  const other = apiFor([{ ...updated, name: 'Someone else saved' }], { error });
  await expect(execute(options, other)).rejects.toBe(error);
  expect(other.multipart).toHaveBeenCalledTimes(1);
  expect(readState(root, 'APP_A').revision).toBe(2);
});
test('wrong module readback or invalid references leave the local receipt unchanged', async () => {
  const options = { action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, name: 'Changed' }]) };
  await expect(execute(options, apiFor([moduleEntry]))).rejects.toMatchObject({ code: 'CODE_WORKSPACE_READBACK_FAILED' });
  expect(readState(root, 'APP_A').revision).toBe(2);
  expect(() => applyModuleChanges([moduleEntry], [{ op: 'UPDATE', moduleId: id, entryPath: 'missing.ts' }], 'W1', 2, head.files))
    .toThrow(expect.objectContaining({ code: 'CODE_WORKSPACE_INVALID_MODULE' }));
});
test('a definitive module rejection never adopts a concurrent save as success', async () => {
  const error = Object.assign(new Error('invalid module'), { code: 'CODE_WORKSPACE_INVALID_MODULE' });
  const api = apiFor([{ ...moduleEntry, name: 'Changed' }], { error });
  await expect(execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, name: 'Changed' }]) }, api)).rejects.toBe(error);
  expect(api.get.mock.calls.filter(([action]) => action === 'current')).toHaveLength(1);
  expect(readState(root, 'APP_A').revision).toBe(2);
});
test('without project.json, receipt recovery also checks frozen entries before replacing local state', async () => {
  fs.unlinkSync(path.join(root, 'project.json'));
  const files = collectFiles(root);
  head.files = describe(files);
  writeState(root, { ...head, appType: 'APP_A', recipe: { ...recipe, entries: { app: 'App.tsx' } } });
  const updated = { ...moduleEntry, defaultInstall: false };
  const api = apiFor([updated], { error: new Error('timeout') });
  const saved = { ...head, sourceSnapshotId: 's2', revision: 3, modules: [updated] };
  api.downloadArchive = jest.fn().mockResolvedValue(zipSync({
    'workspace.json': Buffer.from(JSON.stringify({ ...saved, formatVersion: 1, buildRecipe: recipe, entries: { different: 'App.tsx' } })),
    ...Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['files/' + name, bytes])),
  }));
  await expect(execute({ action: 'push', appType: 'APP_A', directory: root,
    'module-changes': changes([{ op: 'UPDATE', moduleId: id, defaultInstall: false }]) }, api))
    .rejects.toMatchObject({ code: 'CODE_WORKSPACE_READBACK_FAILED' });
  expect(api.multipart).toHaveBeenCalledTimes(1);
  expect(readState(root, 'APP_A').revision).toBe(2);
});
test('published source carries the exact appVersion and sourceSnapshotId from listModules', async () => {
  const bytes = Buffer.from('export default 1');
  const catalog = { appVersion: '1.2', workspaceId: 'W1', sourceSnapshotId: 'published', total: 1, items: [moduleEntry] };
  const api = { get: jest.fn(async action => action === 'listModules' ? catalog : { ...head, sourceSnapshotId: 'published' }),
    download: jest.fn().mockResolvedValue(bytes) };
  const directory = path.join(root, 'published-module');
  await execute({ action: 'module-source', appType: 'APP_A', directory, 'module-id': id }, api);
  expect(api.get).toHaveBeenCalledWith('snapshot', { appVersion: '1.2', targetSnapshotId: 'published' });
  expect(api.download).toHaveBeenCalledWith('published', 'App.tsx', bytes.length, '1.2');
  expect(fs.readFileSync(path.join(directory, 'App.tsx'))).toEqual(bytes);
  expect(parseArgs(['modules', 'APP_A']).action).toBe('modules');
  expect(() => parseArgs(['pull', 'APP_A', root, '--module-changes', 'changes.json'])).toThrow('only supported by push');
});
