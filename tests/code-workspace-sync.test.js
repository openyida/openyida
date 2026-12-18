'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const { initWorkspace } = require('../lib/code-workspace/local');
const { collectFiles, describe, sha256, writeState, readState } = require('../lib/code-workspace/files');
const { execute, parseArgs } = require('../lib/code-workspace');

let root, directory, base, head, files, recipe, api;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-sync-'))); directory = path.join(root, 'source');
  ({ recipe } = initWorkspace({ appType: 'APP_A', directory }));
  files = collectFiles(directory);
  const { entries, ...frozen } = recipe;
  base = { workspaceId: 'W1', sourceSnapshotId: 'S1', revision: 1, files: describe(files), modules: [],
    sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: sha256(Buffer.from(JSON.stringify(frozen))) };
  writeState(directory, { ...base, appType: 'APP_A', recipe });
  head = { ...base, sourceSnapshotId: 'S2', revision: 2 };
  api = { get: jest.fn(async () => head), downloadArchive: jest.fn(async () => zipSync({
    'workspace.json': Buffer.from(JSON.stringify({ ...head, formatVersion: 1, buildRecipe: frozen, entries })),
    ...Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['files/' + name, bytes])),
  })), multipart: jest.fn(), post: jest.fn() };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
function edit(name, value) { fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true }); fs.writeFileSync(path.join(directory, name), value); }
const options = action => ({ action, appType: 'APP_A', directory });

test('diff identifies disjoint additions, deletions and changes without writing either side', async () => {
  edit('src/pages/home.jsx', 'export default()=> "local";');
  edit('src/local.ts', 'export const local=1;');
  delete files['src/pages/home.css'];
  files['src/remote.ts'] = Buffer.from('export const remote=1;'); head.files = describe(files);
  const before = describe(collectFiles(directory));
  const result = await execute(options('diff'), api);
  expect(result).toMatchObject({ canSync: true, conflicts: [], remoteWritten: false });
  expect(result.changes.map(item => item.path)).toEqual(['src/local.ts', 'src/pages/home.css', 'src/pages/home.jsx', 'src/remote.ts']);
  expect(describe(collectFiles(directory))).toEqual(before);
  expect(api.multipart).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
});

test('sync writes a new directory with both disjoint edits and remote receipt, preserving original files', async () => {
  edit('src/pages/home.jsx', 'export default()=> "local";');
  files['src/remote.ts'] = Buffer.from('export const remote=1;'); head.files = describe(files);
  const before = describe(collectFiles(directory));
  const output = path.join(root, 'merged');
  expect(await execute({ ...options('sync'), output }, api)).toMatchObject({ directory: output, originalFilesPreserved: true, remoteWritten: false });
  expect(collectFiles(output)['src/remote.ts']).toEqual(files['src/remote.ts']);
  expect(collectFiles(output)['src/pages/home.jsx'].toString()).toContain('local');
  expect(readState(output, 'APP_A')).toMatchObject({ sourceSnapshotId: 'S2', revision: 2, files: head.files });
  expect(describe(collectFiles(directory))).toEqual(before);
});

test.each(['different edits', 'remote delete', 'local delete'])('overlapping %s stop before creating output', async kind => {
  if (kind === 'local delete') { fs.unlinkSync(path.join(directory, 'src/pages/home.jsx')); }
  else { edit('src/pages/home.jsx', 'local'); }
  if (kind === 'remote delete') { delete files['src/pages/home.jsx']; }
  else { files['src/pages/home.jsx'] = Buffer.from('remote'); }
  head.files = describe(files);
  const output = path.join(root, 'conflict');
  await expect(execute({ ...options('sync'), output }, api)).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SYNC_CONFLICT',
    details: { conflicts: ['src/pages/home.jsx'] } });
  expect(fs.existsSync(output)).toBe(false);
});

test('identical changes on both sides are accepted, including empty files', async () => {
  edit('src/empty.ts', ''); files['src/empty.ts'] = Buffer.alloc(0); head.files = describe(files);
  expect(await execute(options('diff'), api)).toMatchObject({ canSync: true });
  await execute({ ...options('sync'), output: path.join(root, 'merged') }, api);
  expect(fs.readFileSync(path.join(root, 'merged/src/empty.ts'))).toEqual(Buffer.alloc(0));
});

test('sync stops if remote or local source changes during comparison', async () => {
  api.get.mockResolvedValueOnce(head).mockResolvedValueOnce({ ...head, revision: 3 });
  const output = path.join(root, 'race');
  await expect(execute({ ...options('sync'), output }, api)).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DRAFT_CONFLICT' });
  expect(fs.existsSync(output)).toBe(false);
});

test('sync refuses source descendants and existing directories', async () => {
  await expect(execute({ ...options('sync'), output: path.join(directory, 'new') }, api)).rejects.toThrow('new directory');
  await expect(execute({ ...options('sync'), output: directory }, api)).rejects.toThrow('new directory');
});

test('CLI requires explicit comparison inputs and rejects unrelated flags', () => {
  expect(parseArgs(['sync', 'APP_A', directory, '--output', path.join(root, 'new')])).toMatchObject({ action: 'sync' });
  expect(() => parseArgs(['sync', 'APP_A', directory])).toThrow('--output');
  expect(() => parseArgs(['diff', 'APP_A', directory, '--expected-revision', '0'])).toThrow('Unsupported');
  expect(() => parseArgs(['resolve-selection', 'APP_A', directory])).toThrow('--reference-file');
});

test('pending local module edits do not silently override a changed server catalog', async () => {
  fs.writeFileSync(path.join(directory, '.openyida/module-changes.json'), JSON.stringify([{ op: 'CREATE', clientRef: 'new', name: 'New', entryPath: 'src/pages/home.jsx' }]));
  head.modules = [{ moduleId: 'remote', name: 'Remote', entryPath: 'src/pages/home.jsx' }];
  const output = path.join(root, 'merged');
  await expect(execute({ ...options('sync'), output }, api)).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SYNC_CONFLICT', details: { conflicts: ['@modules'] } });
  expect(fs.existsSync(output)).toBe(false);
});

test('disjoint files that collide by case are rejected before creating output', async () => {
  edit('src/Util.ts', 'local'); files['src/util.ts'] = Buffer.from('remote'); head.files = describe(files);
  const output = path.join(root, 'merged');
  await expect(execute({ ...options('sync'), output }, api)).rejects.toThrow('collide');
  expect(fs.existsSync(output)).toBe(false);
});
