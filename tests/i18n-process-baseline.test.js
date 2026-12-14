'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
jest.mock('../lib/process/services/process-service', () => ({ queryProcessVersions: jest.fn(), getProcessById: jest.fn(),
  newDraftProcess: jest.fn(), saveProcessById: jest.fn(), publishProcessById: jest.fn() }));
const service = require('../lib/process/services/process-service');
const baseline = require('../lib/i18n-management/process-baseline');
let dir, cwd, view, versions;
const auth = { baseUrl: 'https://example.test', corpId: 'corp' };
const target = { appType: 'APP_TEST', formUuid: 'FORM_TEST', processCode: 'TPROC_TEST' };
beforeEach(() => {
  jest.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'process-i18n-'));
  cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
  view = { schema: { componentName: 'CanvasEngine', children: [{ id: 'node', componentName: 'ApprovalNode', props: { name: { zh_CN: '审批' } } }] } };
  versions = [{ id: 10, version: '1', status: 'PUBLISHED', modifiedTime: 100 }];
  service.queryProcessVersions.mockImplementation(async () => ({ success: true, content: { data: JSON.parse(JSON.stringify(versions)) } }));
  service.getProcessById.mockImplementation(async () => ({ success: true, content: view }));
  service.newDraftProcess.mockImplementation(async () => {
    versions.push({ id: 11, version: '2', status: 'SAVED', modifiedTime: 101 });
    return { success: true, content: { processId: 11, processVersion: 2 } };
  });
  service.saveProcessById.mockImplementation(async (...args) => { view = JSON.parse(args[7]); return { success: true }; });
});
afterEach(() => { cwd.mockRestore(); fs.rmSync(dir, { recursive: true, force: true }); });

test('missing or changed process source is rejected before draft creation', async () => {
  await expect(baseline.read(auth, target)).rejects.toMatchObject({ code: 'I18N_PROCESS_SOURCE_REQUIRED' });
  baseline.record(auth, target, 10, 1, { nodes: [] }, view, 100);
  versions[0].modifiedTime = 102;
  await expect(baseline.read(auth, target)).rejects.toMatchObject({ code: 'I18N_PROCESS_SOURCE_CHANGED' });
  expect(service.newDraftProcess).not.toHaveBeenCalled();
});

test('translation saves a new draft and retains the published version without invoking publish', async () => {
  baseline.record(auth, target, 10, 1, { nodes: [{ nodeId: 'node', props: { approver: 'owner' } }] }, view, 100);
  const expected = await baseline.read(auth, target);
  expected.viewJson = JSON.parse(JSON.stringify(expected.viewJson));
  expected.viewJson.schema.children[0].props.name.en_US = 'Review';
  await baseline.save(auth, target, expected);
  const result = await baseline.read(auth, target);
  expect(result).toMatchObject({ processId: 11, processVersion: 2 });
  expect(result.processJson.nodes[0].props.approver).toBe('owner');
  expect(versions[0]).toMatchObject({ id: 10, status: 'PUBLISHED' });
  expect(service.saveProcessById).toHaveBeenCalledWith(auth, 'APP_TEST', 'FORM_TEST', 'TPROC_TEST', 11, 2,
    expect.any(String), expect.any(String), { oneShot: true });
  expect(service.publishProcessById).not.toHaveBeenCalled();
});

test('a newer draft from another editor invalidates an otherwise matching source', async () => {
  baseline.record(auth, target, 10, 1, { nodes: [] }, view, 100);
  versions.push({ id: 20, version: '3', status: 'SAVED', modifiedTime: 103 });
  await expect(baseline.read(auth, target)).rejects.toMatchObject({ code: 'I18N_PROCESS_SOURCE_CHANGED' });
});

test.each([11, '11', true])('native draft receipt %s is resolved without repeating creation', async receipt => {
  baseline.record(auth, target, 10, 1, { nodes: [] }, view, 100);
  const expected = await baseline.read(auth, target);
  service.newDraftProcess.mockImplementation(async () => {
    versions.push({ id: 11, version: '2', status: 'SAVED', modifiedTime: 101 });
    return { success: true, content: receipt };
  });
  await baseline.save(auth, target, expected);
  expect(service.newDraftProcess).toHaveBeenCalledTimes(1);
  expect(await baseline.read(auth, target)).toMatchObject({ processVersion: 2 });
});

test('an existing verified draft is updated without creating another version', async () => {
  versions[0].status = 'SAVED';
  baseline.record(auth, target, 10, 1, { nodes: [] }, view, 100);
  await baseline.save(auth, target, await baseline.read(auth, target));
  expect(service.newDraftProcess).not.toHaveBeenCalled();
  expect(service.saveProcessById).toHaveBeenCalledTimes(1);
  expect(service.publishProcessById).not.toHaveBeenCalled();
});
