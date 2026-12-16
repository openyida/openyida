'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { zipSync } = require('fflate');
const { startPreparation, readJob, prepareWorkspace } = require('../lib/code-workspace/prepare');
const { sha256, describe, collectFiles, writeState, readState } = require('../lib/code-workspace/files');
let parent, directory, options;
beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-prepare-'));
  directory = path.join(parent, 'workspace-APP_A');
  options = { appType: 'APP_A', directory };
});
afterEach(() => fs.rmSync(parent, { recursive: true, force: true }));
test('preparation returns immediately, deduplicates workers and has a bounded deadline', () => {
  const child = new EventEmitter(); child.unref = jest.fn();
  const spawn = jest.fn(() => child);
  const job = startPreparation(options, spawn);
  expect(job.status).toBe('RUNNING');
  expect(job.deadline - job.startedAt).toBeLessThanOrEqual(180001);
  expect(spawn.mock.calls[0][2]).toMatchObject({ detached: true, stdio: 'ignore' });
  expect(child.unref).toHaveBeenCalled();
  expect(startPreparation(options, spawn).jobId).toBe(job.jobId);
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(directory)).toBe(false);
  expect(readJob(options).status).toBe('RUNNING');
});
test('a failed worker start is visible without blocking other agent work', () => {
  const child = new EventEmitter(); child.unref = jest.fn();
  startPreparation(options, () => child);
  child.emit('error', new Error('spawn failed'));
  expect(readJob(options)).toMatchObject({ status: 'FAILED', errorCode: 'CODE_WORKSPACE_PREPARE_START_FAILED' });
});
function staged() {
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, 'App.tsx'), 'server source');
  fs.writeFileSync(path.join(directory, 'lock.json'), '{}');
  const recipe = { toolchainRef: 'frozen', lockfilePath: 'lock.json', lockfileHash: sha256(Buffer.from('{}')), runtimeAbi: 'v2', entries: { app: 'App.tsx' } };
  const frozen = { ...recipe }; delete frozen.entries;
  const head = { workspaceId: 'W1', sourceSnapshotId: 's1', revision: 2, sourceManifestSha256: 'a'.repeat(64),
    buildRecipeSha256: sha256(Buffer.from(JSON.stringify(frozen))), files: describe(collectFiles(directory)), modules: [] };
  return { head, recipe, frozen };
}
test('cloud-staged sources hydrate missing recipe and modules while retaining local edits', async () => {
  const { head, recipe, frozen } = staged();
  writeState(directory, { ...head, appType: 'APP_A' });
  const zip = zipSync({ 'workspace.json': Buffer.from(JSON.stringify({ ...head, formatVersion: 1, buildRecipe: frozen, entries: recipe.entries })),
    'files/App.tsx': Buffer.from('server source'), 'files/lock.json': Buffer.from('{}') });
  fs.writeFileSync(path.join(directory, 'App.tsx'), 'local unsaved edits');
  const api = { get: jest.fn().mockResolvedValue(head), downloadArchive: jest.fn().mockResolvedValue(zip) };
  expect(await prepareWorkspace(options, api)).toMatchObject({ status: 'READY', origin: 'existing', localFilesPreserved: true });
  expect(fs.readFileSync(path.join(directory, 'App.tsx'), 'utf8')).toBe('local unsaved edits');
  expect(readState(directory, 'APP_A').recipe).toEqual(recipe);
});
test('complete prewarmed metadata skips downloading source and stale receipt is never overwritten', async () => {
  const { head, recipe } = staged();
  writeState(directory, { ...head, appType: 'APP_A', recipe });
  const api = { get: jest.fn().mockResolvedValue(head), downloadArchive: jest.fn() };
  expect(await prepareWorkspace(options, api)).toMatchObject({ status: 'READY', sourceDownloadSkipped: true });
  expect(api.downloadArchive).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ ...head, sourceSnapshotId: 's2', revision: 3 });
  expect(await prepareWorkspace(options, api)).toMatchObject({ status: 'STALE', localFilesPreserved: true });
  expect(readState(directory, 'APP_A').sourceSnapshotId).toBe('s1');
});
test('concurrent receipt writes are detected instead of replacing a newer push receipt', async () => {
  const { head, recipe } = staged();
  const original = { ...head, appType: 'APP_A', recipe };
  writeState(directory, original);
  writeState(directory, { ...original, revision: 3 });
  expect(() => writeState(directory, { ...original, modules: [] }, original)).toThrow(expect.objectContaining({ code: 'CODE_WORKSPACE_LOCAL_CONFLICT' }));
  expect(readState(directory, 'APP_A').revision).toBe(3);
});
test('missing source is a terminal empty state and creates no workspace directory', async () => {
  expect(await prepareWorkspace(options, { get: jest.fn().mockResolvedValue(null) })).toEqual({ status: 'EMPTY' });
  expect(fs.existsSync(directory)).toBe(false);
});
test('a malformed current response is not interpreted as no code', async () => {
  await expect(prepareWorkspace(options, { get: jest.fn().mockResolvedValue({}) }))
    .rejects.toMatchObject({ code: 'CODE_WORKSPACE_PREPARE_FAILED' });
  expect(fs.existsSync(directory)).toBe(false);
});

test('gray removal during source preparation has its own terminal state', async () => {
  const error = Object.assign(new Error('disabled'), { code: 'CODE_WORKSPACE_DISABLED' });
  expect(await prepareWorkspace(options, { get: jest.fn().mockRejectedValue(error) }))
    .toEqual({ status: 'DISABLED', errorCode: 'CODE_WORKSPACE_DISABLED', localFilesPreserved: true });
  expect(fs.existsSync(directory)).toBe(false);
});

test('disabled preparation preserves an existing receipt and local edits', async () => {
  const { head, recipe } = staged();
  writeState(directory, { ...head, appType: 'APP_A', recipe });
  fs.writeFileSync(path.join(directory, 'App.tsx'), 'local unsaved edits');
  const before = readState(directory, 'APP_A');
  const api = { get: jest.fn().mockRejectedValue(Object.assign(new Error('disabled'), { code: 'CODE_WORKSPACE_DISABLED' })) };
  expect(await prepareWorkspace(options, api)).toMatchObject({ status: 'DISABLED' });
  expect(fs.readFileSync(path.join(directory, 'App.tsx'), 'utf8')).toBe('local unsaved edits');
  expect(readState(directory, 'APP_A')).toEqual(before);
});

test.each(['000006', 'ECONNRESET'])('preparation retains the original %s failure', async code => {
  const error = Object.assign(new Error('read failed'), { code });
  await expect(prepareWorkspace(options, { get: jest.fn().mockRejectedValue(error) })).rejects.toBe(error);
  expect(fs.existsSync(directory)).toBe(false);
});

test.each(['NEED_LOGIN', 'HTTP_403', 'ECONNRESET'])(
  'preparation preserves %s for the caller to distinguish unavailable workspaces from other failures', async code => {
    const error = Object.assign(new Error('request rejected'), { code });
    const api = { get: jest.fn().mockRejectedValue(error), downloadArchive: jest.fn() };
    await expect(prepareWorkspace(options, api)).rejects.toBe(error);
    expect(fs.existsSync(directory)).toBe(false);
    expect(api.downloadArchive).not.toHaveBeenCalled();
  }
);

test('an invalid frozen snapshot fails without replacing local page edits or its receipt', async () => {
  const { head } = staged();
  writeState(directory, { ...head, appType: 'APP_A' });
  const before = readState(directory, 'APP_A');
  fs.writeFileSync(path.join(directory, 'App.tsx'), 'local unsaved edits');
  const api = { get: jest.fn().mockResolvedValue(head), downloadArchive: jest.fn().mockResolvedValue(Buffer.from('invalid zip')) };
  await expect(prepareWorkspace(options, api)).rejects.toBeInstanceOf(Error);
  expect(readState(directory, 'APP_A')).toEqual(before);
  expect(fs.readFileSync(path.join(directory, 'App.tsx'), 'utf8')).toBe('local unsaved edits');
});
