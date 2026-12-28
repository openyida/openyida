'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, writeState, sha256 } = require('../lib/code-workspace/files');
const { execute } = require('../lib/code-workspace');

let root, reference, file, head, options, api;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-selection-'));
  file = 'const x=1;\r\nexport default x;\r\n';
  fs.writeFileSync(path.join(root, 'App.ts'), file);
  head = { workspaceId: 'W1', sourceSnapshotId: 'S1', revision: 1, files: describe({ 'App.ts': Buffer.from(file) }) };
  writeState(root, { ...head, appType: 'APP_A' });
  reference = { kind: 'code', source: { appType: 'APP_A' }, text: 'Rename x', code: { ...head, path: 'App.ts', text: 'const x=1;',
    startLine: 1, startColumn: 1, endLine: 1, endColumn: 11 } };
  options = { action: 'resolve-selection', appType: 'APP_A', directory: root, 'reference-file': path.join(root, '.openyida/reference.json') };
  api = { get: jest.fn(async () => head) };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
async function resolve() { fs.writeFileSync(options['reference-file'], JSON.stringify(reference)); return execute(options, api); }

test('resolves a current code reference using Monaco CRLF/UTF-16 positions without writing', async () => {
  expect(await resolve()).toMatchObject({ path: 'App.ts', instruction: 'Rename x', localModified: false,
    start: { line: 1, column: 1 }, end: { line: 1, column: 11 }, remoteWritten: false });
  expect(fs.readFileSync(path.join(root, 'App.ts'), 'utf8')).toBe(file);
});

test('preserves local edits and relocates a unique selection after inserted lines', async () => {
  fs.writeFileSync(path.join(root, 'App.ts'), '// local draft\n' + file);
  expect(await resolve()).toMatchObject({ localModified: true, relocated: true, start: { line: 2, column: 1 } });
});

test('unrelated snapshot changes permit unique file-level relocation', async () => {
  reference.code.sourceSnapshotId = 'older'; reference.code.revision = 0;
  expect(await resolve()).toMatchObject({ relocated: true });
});

test('stale or locally dirty references with duplicate source never guess a matching location', async () => {
  fs.writeFileSync(path.join(root, 'App.ts'), file + file);
  await expect(resolve()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SELECTION_CONFLICT' });
  reference.code.fileSha256 = sha256(Buffer.from(file + file));
  expect(await resolve()).toMatchObject({ start: { line: 1, column: 1 } });
});

test('unsaved selection content missing from the prepared full file is rejected', async () => {
  reference.code.text = 'const localOnly=42;';
  await expect(resolve()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SELECTION_CONFLICT' });
});

test.each(['app', 'workspace', 'stale receipt', 'path'])('rejects invalid %s references', async kind => {
  if (kind === 'app') { reference.source.appType = 'APP_OTHER'; }
  if (kind === 'workspace') { reference.code.workspaceId = 'OTHER'; }
  if (kind === 'stale receipt') { head = { ...head, revision: 2 }; }
  if (kind === 'path') { reference.code.path = '../escape'; }
  await expect(resolve()).rejects.toThrow();
});

test('checks current again before returning a usable selection', async () => {
  api.get.mockResolvedValueOnce(head).mockResolvedValueOnce({ ...head, sourceSnapshotId: 'S2', revision: 2 });
  await expect(resolve()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SELECTION_CONFLICT' });
});
