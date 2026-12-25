'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
jest.mock('../lib/core/yida-client', () => ({ createYidaClient: jest.fn() }));
jest.mock('../lib/integration/integration-api', () => ({
  listLogicflowLogs: jest.fn(), readPublishedAutomation: jest.fn(), listLogicflowDetailLogs: jest.fn(),
}));
jest.mock('../lib/integration/integration-manage', () => ({
  ...jest.requireActual('../lib/integration/integration-manage'), binding: jest.fn(),
}));

const api = require('../lib/integration/integration-api');
const { createYidaClient } = require('../lib/core/yida-client');
const { binding } = require('../lib/integration/integration-manage');
const { parseRequest, execute } = require('../lib/integration/integration-execution');
const { buildCommandManifest } = require('../lib/core/command-manifest');
const auth = { userId: 'u', corpId: 'corp', baseUrl: 'https://example.invalid' };
const appType = 'APP_TEST', formUuid = 'FORM-S', source = 'FINST-S', processCode = 'LPROC-A';
const target = 'FORM-T', parent = 'FINST-P', table = 'tableField_lines';
const key = { textField_key: 'K' }, values = { numberField_qty: 19 };
const req = { appType, formUuid, source, processCode, expect: { formUuid: target, key, values, tableFieldId: table } };
const plan = () => execute(auth, { ...req, recovery: true });
const apply = (fingerprint, who = auth) => execute(who, { ...req, recovery: true, apply: fingerprint });
const verify = (patch = {}) => execute(auth, { ...req, ...patch });
const ok = content => ({ success: true, content });
const root = process.cwd();
let dir, client, logs, nodes, graph, page, rows, trigger, version;

function setRows(data) {
  rows = { currentPage: 1, totalCount: data.length, ...(data.length ? { data } : {}) };
}

function succeed() {
  logs[0].status = 3;
  nodes[3] = { activityKey: 'DATA_CREATE', status: 'running', uuid: 'c', outputParams: { success: true },
    inputParams: { innerBatchInsertParam: { formUuid: target + '_' + table, instanceDatas: [
      { pid: 'row0', parent_pid: parent, app_type: appType, model_uuid: target + '_' + table, ...values },
    ] } } };
  nodes.push({ status: 'finished', uuid: 'end' });
  setRows([values]);
}

beforeEach(() => {
  jest.resetAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oy-exec-'));
  process.chdir(dir);
  logs = [{ status: 2, procInstId: 'run', formInstId: source, createDate: 7 }];
  trigger = { processCode, procInstId: 'run', __masterdata_form_uuid: formUuid, __masterdata_form_inst_id: source,
    numberField_src: '19', systemToken: 'private-token' };
  nodes = [{ uuid: 'a', status: 'running' },
    { uuid: 'start', activityKey: 'START', status: 'running', inputParams: trigger },
    { uuid: 'read', activityKey: 'DATA_RETRIEVE', status: 'running', outputParams: ok({ total: 0 }) },
    { uuid: 'fail', activityKey: 'DATA_CREATE', status: 'failed', others: '对应的主表数据为空' }];
  graph = [
    { componentName: 'StartNode', props: { start: { triggerType: 'FormEvent', dataFilterType: 'all', formUuid,
      formEventType: ['insert'], triggerFormEventRecursively: false } } },
    { componentName: 'GetSingleDataNode', id: 'read', props: { getData: { appType, sourceId: target,
      originalType: 'form', filterType: 'condition', condition: { rules: [
        { id: 'textField_key', opCode: 'Equal', componentType: 'TextField', value: 'K', valueType: 'literal' },
      ] } } } },
    { componentName: 'AddDataNode', props: { addDataRules: { appType, formUuid: 'read', type: 'single',
      insertType: 'sub_table', subFormUuid: table,
      assignments: [{ name: 'numberField_qty', value: 'numberField_src', valueType: 'processVar' }] } } },
    { componentName: 'EndNode' },
  ];
  page = { currentPage: 1, totalCount: 1, data: [{ formUuid: target, formInstId: parent, formData: key }] };
  setRows([]);
  client = {
    get: jest.fn(async (url, p) => {
      if (url.endsWith('searchFormDatas.json')) { return ok(page); }
      if (url.endsWith('listTableDataByFormInstIdAndTableId.json')) { return ok(rows); }
      if (!url.endsWith('getFormDataById.json')) { throw Error(url); }
      const cells = (rows.data || []).map((data, index) => [{ fieldId: 'numberField_qty',
        rowId: 'row' + index, fieldData: { value: String(data.numberField_qty) } }]);
      return ok({ modelUuid: p.formUuid, gmtModified: 7, formInstId: p.formInstId,
        instValue: JSON.stringify([{ fieldId: table, fieldData: { value: cells } }]),
        formData: p.formUuid === target ? { ...key, ...values } : { numberField_src: 19 } });
    }),
    getOnce: jest.fn().mockResolvedValue(ok(true)), postFormOnce: jest.fn().mockResolvedValue(ok(true)),
  };
  createYidaClient.mockReturnValue(client);
  binding.mockResolvedValue({ status: 'y' });
  version = { id: 1, version: 1, modifiedTime: 5, code: processCode, status: 'PUBLISHED' };
  api.readPublishedAutomation.mockResolvedValue({ view: { schema: { children: graph } }, version });
  api.listLogicflowLogs.mockImplementation(async () => ({ data: logs, totalCount: logs.length, currentPage: 1 }));
  api.listLogicflowDetailLogs.mockImplementation(async () => ({ data: nodes, totalCount: nodes.length }));
});

afterEach(() => {
  process.chdir(root);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('joins one explicit retry to the original failure, verifies the stored row and omits inputs', async () => {
  succeed();
  logs[0].flag = 'RETRY';
  logs[0].srcProcInstId = 'old';
  logs.push({ formInstId: source, procInstId: 'old', status: 2 });
  const result = await verify();
  expect(result).toMatchObject({ runtimeVerified: true, recoveredFrom: 'old', effect: { rowId: 'row0' } });
  expect(JSON.stringify(result)).not.toContain('private-token');
  await expect(plan()).rejects.toMatchObject({ code: 'INTEGRATION_EXECUTION_RETRY_EXISTS' });
  expect(client.getOnce).not.toHaveBeenCalled();
});

test('matches a main-form create against its actual instance, not just a matching business key', async () => {
  succeed();
  const row = { app_type: appType, model_uuid: target, pid: parent, ...values };
  nodes[3].inputParams = { formUuid: target, instanceData: { [parent]: row } };
  const run = () => verify({ expect: { formUuid: target, key, values } });
  expect((await run()).runtimeVerified).toBe(true);
  row.pid = 'other';
  await expect(run()).rejects.toMatchObject({ details: { observation: { reason: 'UNRELATED_WRITE' } } });
});

test.each([
  ['no rows', () => setRows([])], ['wrong value', () => setRows([{ numberField_qty: 0 }])],
  ['duplicate', () => setRows([values, values])], ['unrelated', () => { nodes[3].inputParams = {}; }],
  ['running', () => { logs[0].status = 0; }], ['bad node', () => { nodes[3].outputParams.success = false; }],
])('rejects incomplete business evidence: %s', async (_, change) => {
  succeed();
  change();
  await expect(verify()).rejects.toMatchObject({ code: 'INTEGRATION_EXECUTION_NOT_VERIFIED' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('an explicit run can resolve an ambiguous source only for read-only verification', async () => {
  succeed();
  logs.push({ ...logs[0], procInstId: 'other' });
  await expect(verify()).rejects.toMatchObject({ code: 'INTEGRATION_EXECUTION_AMBIGUOUS' });
  expect((await verify({ runId: 'run' })).runtimeVerified).toBe(true);
  await expect(plan()).rejects.toThrow();
});

test.each([
  ['no log', () => logs.pop()], ['wrong source', () => { logs[0].formInstId = 'another'; }],
  ['wrong process', () => { trigger.processCode = 'another'; }], ['wrong trigger', () => { trigger.procInstId = 'other'; }],
  ['double log', () => logs.push(logs[0])], ['duplicate node', () => { nodes[2].uuid = 'a'; }],
  ['wrong form', () => { page.data[0].formUuid = 'another'; }], ['partial page', () => { page.totalCount = 2; }],
  ['hidden rows', () => { rows.data = []; }], ['existing data', () => setRows([values])],
  ['invalid version timestamp', () => { version.modifiedTime = '5'; }],
  ['invalid log timestamp', () => { logs[0].createDate = '7'; }],
  ['missing lookup id', () => { delete graph[1].id; delete graph[2].props.addDataRules.formUuid; }],
  ['unknown failure', () => { nodes[3].others = 'timeout'; }], ['network action', () => { graph[1].componentName = 'ConnectorNode'; }],
  ['more actions', () => graph.push(graph[2])], ['new version', () => { version.modifiedTime = 8; }],
  ['changed value', () => { trigger.numberField_src = '18'; }], ['flow disabled', () => binding.mockResolvedValue({ status: 'n' })],
])('fails closed before quota or restart: %s', async (_, change) => {
  change();
  await expect(plan()).rejects.toThrow();
  expect(client.getOnce).not.toHaveBeenCalled();
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('binds the preview to the identity, published revision and expected fields', async () => {
  const { fingerprint } = await plan();
  await expect(apply(fingerprint, { ...auth, userId: 'new' })).rejects.toMatchObject({ code: 'INTEGRATION_EXECUTION_STALE_PREVIEW' });
  version.id = 2;
  await expect(apply(fingerprint)).rejects.toThrow();
  expect(client.getOnce).not.toHaveBeenCalled();
});

test('uses the confirmed failure UUID once and never equates acceptance to success', async () => {
  const preview = await plan();
  expect(preview).toMatchObject({ dryRun: true, runtimeVerified: false, remoteWrites: 0, reason: 'PARENT_MISSING' });
  expect(client.getOnce).not.toHaveBeenCalled();
  expect(await apply(preview.fingerprint)).toMatchObject({ mutationAccepted: true, runtimeVerified: false });
  expect(client.postFormOnce).toHaveBeenCalledWith('/alibaba/web/APP_TEST/query/instance/logRetryInstance.json',
    { procInstId: 'run', uuid: 'fail', type: 0 });
  await expect(apply(preview.fingerprint)).rejects.toThrow();
  expect(client.getOnce).toHaveBeenCalledTimes(1);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('rate limit denial has no retry POST, rechecks concurrent writes before sending', async () => {
  const { fingerprint } = await plan();
  client.getOnce.mockResolvedValueOnce(ok(false));
  await expect(apply(fingerprint)).rejects.toMatchObject({ code: 'INTEGRATION_EXECUTION_LIMIT_DENIED' });
  client.getOnce.mockImplementationOnce(async () => { setRows([values]); return ok(true); });
  await expect(apply(fingerprint)).rejects.toThrow();
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('concurrent attempts and lost response leave a durable fence against duplicate requests', async () => {
  const { fingerprint } = await plan();
  client.postFormOnce.mockRejectedValue(new Error('timeout'));
  const attempts = await Promise.allSettled([apply(fingerprint), apply(fingerprint)]);
  expect(attempts.map(x => x.reason.code)).toContain('INTEGRATION_EXECUTION_UNKNOWN');
  await expect(apply(fingerprint)).rejects.toThrow();
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('separates read and recovery gates before authentication', () => {
  const args = [appType, formUuid, processCode, '--source', source, '--expect', 'plan.json'];
  fs.writeFileSync('plan.json', JSON.stringify(req.expect));
  expect(parseRequest('verify', args).expect).toEqual(req.expect);
  expect(() => parseRequest('recover', args)).toThrow();
  expect(() => parseRequest('verify', [...args, '--apply', 'x'])).toThrow();
  expect(() => parseRequest('recover', [...args, '--dry-run', '--apply', 'a'.repeat(64)])).toThrow();
  expect(() => parseRequest('recover', [...args, '--dry-run', '--run', 'run'])).toThrow();
  const commands = buildCommandManifest().commands;
  expect(commands.find(c => c.id === 'integration.verify')).toMatchObject({ permission: { effect: 'read' },
    managed_run: { scope: 'app', appPosition: 1 } });
  expect(commands.find(c => c.id === 'integration.recover')).toMatchObject({ permission: { ask_actions: ['--apply'] },
    managed_run: { scope: 'denied' } });
});
