'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
jest.mock('../lib/code-workspace/api', () => ({ ...jest.requireActual('../lib/code-workspace/api'), createWorkspaceApi: jest.fn() }));
const { createWorkspaceApi, readWorkspaceCapabilities } = require('../lib/code-workspace/api');
const { execute, parseArgs, run } = require('../lib/code-workspace');
const { flattenCommandManifest } = require('../lib/core/command-manifest');
const preparation = require('../lib/code-workspace/prepare');
const limits = { maxSourceFileCount: 100, maxSourceSnapshotBytes: 1024 };
const disabled = () => Object.assign(new Error('not enabled'), { code: 'CODE_WORKSPACE_DISABLED' });

afterEach(() => jest.restoreAllMocks());

test('capabilities uses authenticated limits without requiring source to exist', async () => {
  const api = { get: jest.fn().mockResolvedValue(limits) };
  expect(await execute(parseArgs(['capabilities', 'APP_A', '--json']), api))
    .toEqual({ appType: 'APP_A', enabled: true, remoteWritten: false });
  expect(api.get.mock.calls).toEqual([['limits']]);
});

test('an explicit disabled response is a successful capability query', async () => {
  const api = { get: jest.fn().mockRejectedValue(disabled()) };
  createWorkspaceApi.mockReturnValue(api);
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const result = await run(['capabilities', 'APP_A', '--json']);
  expect(result).toEqual({ appType: 'APP_A', enabled: false, reasonCode: 'CODE_WORKSPACE_DISABLED', remoteWritten: false });
  expect(JSON.parse(log.mock.calls[0][0])).toEqual(result);
  expect(createWorkspaceApi).toHaveBeenLastCalledWith('APP_A');
});

test.each(['000006', 'AUTH_EXPIRED', 'ECONNRESET', 'CODE_WORKSPACE_INVALID_RESPONSE'])(
  '%s cannot be treated as disabled or empty', async code => {
    const error = Object.assign(new Error('read failed'), { code });
    await expect(readWorkspaceCapabilities('APP_A', { get: jest.fn().mockRejectedValue(error) })).rejects.toBe(error);
  });

test.each([null, {}, { enabled: true }, { ...limits, maxSourceFileCount: 0 }, { ...limits, maxSourceSnapshotBytes: '1024' }])(
  'malformed limits never enable application code: %j', async value => {
    await expect(readWorkspaceCapabilities('APP_A', { get: jest.fn().mockResolvedValue(value) }))
      .rejects.toMatchObject({ code: 'CODE_WORKSPACE_INVALID_RESPONSE' });
  });

test('disabled prepare creates neither a worker nor a job or source directory', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-disabled-'));
  const directory = path.join(parent, 'workspace');
  const start = jest.spyOn(preparation, 'startPreparation');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  createWorkspaceApi.mockReturnValue({ get: jest.fn().mockRejectedValue(disabled()) });
  try {
    expect(await run(['prepare', 'APP_A', directory, '--json']))
      .toMatchObject({ status: 'DISABLED', errorCode: 'CODE_WORKSPACE_DISABLED', localFilesPreserved: true });
    expect(start).not.toHaveBeenCalled();
    expect(fs.readdirSync(parent)).toEqual([]);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('enabled prepare starts normally and preparation status needs no capability query', async () => {
  const api = { get: jest.fn().mockResolvedValue(limits) };
  createWorkspaceApi.mockReturnValue(api);
  const start = jest.spyOn(preparation, 'startPreparation').mockReturnValue({ status: 'RUNNING', jobId: 'job' });
  jest.spyOn(preparation, 'readJob').mockReturnValue({ status: 'DISABLED' });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  const directory = path.resolve('workspace');
  expect(await run(['prepare', 'APP_A', directory, '--json'])).toEqual({ status: 'RUNNING', jobId: 'job' });
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ appType: 'APP_A', directory }));
  api.get.mockClear();
  expect(await run(['prepare-status', 'APP_A', directory, '--json'])).toEqual({ status: 'DISABLED' });
  expect(api.get).not.toHaveBeenCalled();
});

test('capability lookup is declared as an app-scoped read in the command contract', () => {
  const entry = flattenCommandManifest().find(item => item.id === 'code-workspace');
  expect(entry.invocations.find(item => item.path.join(' ') === 'capabilities')).toMatchObject({ requires_login: true });
  expect(entry.permission.read_actions).toContain('capabilities');
  expect(entry.sideEffect.read_actions).toContain('capabilities');
  expect(entry.sideEffect.mutating_actions).not.toContain('capabilities');
  expect(entry.managedRun.actions.capabilities).toEqual({ scope: 'app', appPosition: 1 });
});
