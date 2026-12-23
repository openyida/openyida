'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('../lib/core/query-data');
const { acquireSeedReceiptLock } = require('../lib/core/seed-receipt-lock');
const { assertManagedInvocation } = require('../lib/agent/managed-run');
const { classifyManagedMutation } = require('../lib/agent/managed-command-map');
const { createAuthRef, createYidaClient } = require('../lib/core/yida-client');

jest.mock('../lib/core/yida-client', () => ({
  buildCommonParams: (_ref, extra) => extra, createAuthRef: jest.fn(), isAuthRefReady: () => true, createYidaClient: jest.fn(),
}));
jest.mock('../lib/app/services/form-mode-service', () => ({ readFormMode: async () => ({ mode: 'receipt' }) }));
jest.mock('../lib/app/form-navigation', () => ({
  fetchFormPageList: async () => [{ formUuid: 'FORM-Test', formName: 'Customers', formType: 'receipt' }],
}));

const appType = 'APP_Test';
const formUuid = 'FORM-Test';
const ok = content => ({ success: true, content });
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const create = { records: ['A', 'B', 'C'].map(name => ({ name })), businessKey: 'name' };
const update = { records: ['A', 'B', 'C'].map(key =>
  ({ formInstId: 'FINST-' + key, data: { name: key + '2' } })) };
const remove = { ids: ['FINST-A', 'FINST-B'] };
const filter = { search: [{ key: 'due', componentName: 'DateField', type: 'DOUBLE', operator: 'lt', value: 100 }],
  data: { name: 'late' }, timezone: '+08:00', limit: 120 };
const id = num => 'FINST-' + num;
const record = (key, due = 99) => ({ formInstId: id(key), modelUuid: formUuid, version: 1,
  gmtModified: 12345, formData: { name: key, due }, instValue: [
    { fieldId: 'name', componentName: 'TextField', fieldData: { value: key } },
    { fieldId: 'due', componentName: 'DateField', fieldData: { value: due } },
  ] });

let dir, file, log, db, grants, schema, query, post, get;
jest.mock('../lib/core/utils', () => ({
  ...jest.requireActual('../lib/core/utils'), httpPostMultipart: jest.fn(),
}));
const { httpPostMultipart } = require('../lib/core/utils');
const args = (action, extra) => ['batch-' + action, 'form', appType, formUuid, '--batch-file', file,
  '--expect-form-name', 'Customers', '--expect-form-type', 'receipt', '--json',
  ...(action === 'update' && !extra.includes('--execution') ? ['--execution', 'per-record'] : []), ...extra];
async function invoke(action, extra = []) {
  await run(args(action, extra));
  return JSON.parse(log.mock.calls.at(-1)[0]);
}
function preview(action, input) {
  fs.writeFileSync(file, JSON.stringify(input));
  return invoke(action);
}
function execute(p, extra = []) {
  return invoke(p.action.slice(6), ['--plan', p.plan, '--confirm-count', String(p.total),
    ...p.action === 'batch-delete' ? ['--confirm-batch-delete', '--confirm-delete-count', String(read(p.receiptFile).rows.filter(r => r.state === 'ready').length)] : [],
    ...p.action === 'batch-update' ? ['--confirm-batch-update', String(read(p.receiptFile).rows.filter(r => r.state === 'ready').length)] : [], ...extra]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-batch-'));
  file = path.join(dir, 'input.json');
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(os, 'homedir').mockReturnValue(dir);
  createAuthRef.mockReturnValue({ baseUrl: 'https://example.invalid', corpId: 'C', userId: 'U', accessToken: 'private-token' });
  db = new Map(['A', 'B', 'C'].map(key => [id(key), record(key)]));
  grants = { OPERATE_CREATE: 'y', OPERATE_EDIT: 'y', OPERATE_DELETE: 'y',
    OPERATE_BATCH_CREATE: 'y', OPERATE_BATCH_EDIT: 'y', OPERATE_BATCH_DELETE: 'y' };
  const fields = [['key', 'TextField'], ['name', 'TextField'], ['due', 'DateField'], ['lines', 'TableField']];
  schema = { version: 1, pages: [{ id: formUuid, componentsTree: fields.map(([fieldId, componentName]) => ({
    componentName, props: { fieldId, validation: fieldId === 'name' ? [{ type: 'required' }] : [] },
  })) }], instanceData: { id: formUuid, flowData: { behaviors: fields.map(([fieldId, componentName]) =>
    ({ fieldId, componentName, fieldBehavior: 'NORMAL' })) } } };
  query = jest.fn(() => ({ currentPage: 1, totalCount: 1, data: [id('A')] }));
  get = jest.fn(async (url, input) => {
    const params = typeof input === 'function' ? input({}) : input;
    if (url.endsWith('/queryOperatePermission.json')) { return ok(grants); }
    if (url.endsWith('/getFormSchema.json') || url.endsWith('/getFormEditSchema.json')) { return ok(schema); }
    if (url.endsWith('/getFormDataById.json')) { return ok(JSON.parse(JSON.stringify(db.get(params.formInstId) || null))); }
    if (url.endsWith('/searchFormDataIds.json')) { return ok(query(params)); }
    throw new Error('Unexpected read ' + url);
  });
  post = jest.fn(async (url, input) => {
    const params = input({});
    if (url.endsWith('/saveFormData.json')) {
      const key = JSON.parse(params.formDataJson).name;
      db.set(id('new' + key), { ...record(key), formInstId: id('new' + key) });
      return ok(id('new' + key));
    }
    const row = db.get(params.formInstId);
    if (url.endsWith('/batchDelete.json')) {
      expect(params.formUuid).toBe(formUuid);
      expect(params.manageUuid).toBe(formUuid);
      for (const key of params.formInstIds.split(',')) { db.delete(key); }
      return ok(null);
    }
    expect(params).toMatchObject({ formUuid, version: '1', gmtModified: '12345' });
    if (url.endsWith('/editFormDataByDataMap.json')) {
      Object.assign(row.formData, JSON.parse(params.dataMap));
    } else if (url.endsWith('/editFormData.json')) {
      row.formData.due = null;
      row.instValue[1] = JSON.parse(params.value)[0];
    } else { throw new Error('Unexpected post ' + url); }
    return ok(null);
  });
  httpPostMultipart.mockReset();
  createYidaClient.mockReturnValue({ get, getOnce: get, postFormOnce: post });
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('create binds preview, input, count and private durable IDs even after moving input', async () => {
  const p = await preview('create', create);
  expect(p).toMatchObject({ total: 3, counts: { ready: 3 }, mutationPerformed: false });
  expect(post).not.toHaveBeenCalled();
  expect(JSON.stringify(read(p.planFile))).not.toContain('private-token');
  expect(JSON.stringify(p)).not.toContain('"A"');
  if (process.platform !== 'win32') { expect(fs.statSync(p.planFile).mode & 0o777).toBe(0o600); }
  await expect(execute({ ...p, total: 1 })).rejects.toMatchObject({ code: 'DATA_BATCH_COUNT_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
  expect(await execute(p)).toMatchObject({ complete: true, counts: { verified: 3 }, sentNow: 3 });
  const receipt = read(p.receiptFile);
  expect(receipt.rows.map(row => row.formInstId)).toEqual(['FINST-newA', 'FINST-newB', 'FINST-newC']);
  const previous = file;
  file = path.join(dir, 'moved.json');
  fs.renameSync(previous, file);
  expect((await invoke('create')).plan).toBe(p.plan);
  expect(await execute(p, ['--resume'])).toMatchObject({ sentNow: 0, complete: true });
  get.mockClear();
  const status = await invoke('create', ['--plan', p.plan, '--status']);
  expect(status).toMatchObject({ dispatched: 3, sentNow: 0 });
  expect(status.sample).toMatchObject(read(p.receiptFile).rows.map(({ formInstId }) =>
    ({ formInstId, state: 'verified', fields: expect.any(Array) })));
  expect(get).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(3);
});

test('strict date boundary freezes only selected IDs and does not expand after confirmation', async () => {
  db.set(id('B'), record('B', 100));
  db.set(id('C'), record('C', null));
  const p = await preview('update', filter);
  expect(p.selection).toEqual({ conditions: filter.search, limit: 120, timezone: '+08:00' });
  db.set(id('D'), record('D'));
  await execute(p);
  expect(query).toHaveBeenCalledTimes(2);
  expect([...db.values()].map(row => row.formData.name)).toEqual(['late', 'B', 'C', 'D']);
});

test('per-ID patches, unchanged and controls are distinct', async () => {
  const p = await preview('update', { records: [update.records[0], { formInstId: id('B'), data: { name: 'B' } }] });
  expect(read(p.planFile).rows[0].before).toEqual({ name: 'A' });
  expect(await execute(p)).toMatchObject({ sentNow: 1, counts: { unchanged: 1, verified: 1 } });
  expect(db.get(id('C')).formData.name).toBe('C');
});

test('delete requires explicit confirmation, preserves control, distinguishes absent, never repeats', async () => {
  const p = await preview('delete', { ids: [...remove.ids, id('missing')] });
  await expect(invoke('delete', ['--plan', p.plan, '--confirm-count', '3'])).rejects
    .toMatchObject({ code: 'DATA_BATCH_DELETE_CONFIRMATION_REQUIRED' });
  await expect(execute({ ...p, total: 2 })).rejects.toMatchObject({ code: 'DATA_BATCH_COUNT_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
  expect(await execute(p)).toMatchObject({ counts: { absent: 1, verified: 2 } });
  expect(await execute(p)).toMatchObject({ sentNow: 0 });
  expect([...db.keys()]).toEqual([id('C')]);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][1]({}).formInstIds).toBe('FINST-A,FINST-B');
});

test('101 rows require two declared, consistent pages and 101 unique IDs', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => id(String(i)));
  ids.forEach((key, index) => db.set(key, record(String(index))));
  query.mockImplementation(({ currentPage }) => ({ currentPage, totalCount: 101,
    data: currentPage === '1' ? ids.slice(0, 100) : ids.slice(100) }));
  expect(await preview('update', filter)).toMatchObject({ total: 101 });
  expect(post).not.toHaveBeenCalled();
});

test.each([
  { totalCount: 0, data: [], currentPage: 2 },
  { totalCount: 2, data: [id('A'), id('A')], currentPage: 1 },
  { data: [id('A')], currentPage: 1 },
  { totalCount: 2, data: [id('A')], currentPage: 1 },
  { totalCount: 121, data: [id('A')], currentPage: 1 },
])('rejects incomplete or over-limit selection %p', async result => {
  query.mockReturnValue(result);
  await expect(preview('update', filter)).rejects.toMatchObject({ code: 'DATA_BATCH_INCOMPLETE_SELECTION' });
  expect(post).not.toHaveBeenCalled();
});

test('zero results succeeds without pretending to execute, no empty filter or ignored condition', async () => {
  query.mockReturnValueOnce({ totalCount: 0, currentPage: 1, data: [] });
  expect(await preview('update', filter)).toMatchObject({ total: 0, complete: true, sentNow: 0 });
  await expect(preview('update', { ...filter, search: [] })).rejects.toMatchObject({ code: 'DATA_BATCH_INVALID_FILTER' });
  db.get(id('A')).formData.due = 100;
  await expect(preview('update', filter)).rejects.toMatchObject({ code: 'DATA_BATCH_FILTER_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
});

test.each([
  ['create', { records: [{ name: 'A' }, { name: 'B', due: 'bad' }] }, 'DATA_WRITE_PREFLIGHT_FAILED'],
  ['create', { records: [{ name: 'A' }, { due: 2 }] }, 'DATA_BATCH_REQUIRED_FIELD'],
  ['create', { records: [{ name: 'A' }, { name: 'A' }], businessKey: 'name' }, 'DATA_BATCH_BUSINESS_KEY_CONFLICT'],
  ['update', { records: [update.records[0], { formInstId: id('B'), data: { lines: [] } }] }, 'DATA_BATCH_TABLE_REPLACEMENT'],
  ['update', { records: [update.records[0], { formInstId: id('B'), data: { name: 'B', due: null } }] }, 'DATA_DATE_CLEAR_PREFLIGHT_FAILED'],
])('last invalid row rejects the whole %s batch', async (action, input, code) => {
  await expect(preview(action, input)).rejects.toMatchObject({ code, details: { recordIndex: 1 } });
  expect(post).not.toHaveBeenCalled();
});

test('date clears preflight without posting, then verify the original version and untouched fields', async () => {
  const p = await preview('update', { records: [{ formInstId: id('A'), data: { due: null } }] });
  expect(post).not.toHaveBeenCalled();
  expect(await execute(p)).toMatchObject({ counts: { verified: 1 } });
});

test.each([['create', create, 'CREATE'], ['update', update, 'EDIT'], ['delete', remove, 'DELETE']])(
  '%s single-item grant alone cannot authorize batch', async (action, input, op) => {
    grants['OPERATE_BATCH_' + op] = 'n';
    await expect(preview(action, input)).rejects.toMatchObject({ code: 'DATA_BATCH_PERMISSION_REQUIRED' });
    expect(post).not.toHaveBeenCalled();
  });

test('hidden and cross-form targets stop before writes', async () => {
  schema.instanceData.flowData.behaviors.find(f => f.fieldId === 'name').fieldBehavior = 'HIDDEN';
  await expect(preview('create', create)).rejects.toMatchObject({ code: 'DATA_FORM_FIELDS_NOT_EDITABLE' });
  db.get(id('B')).appType = 'APP_OTHER';
  await expect(preview('delete', remove)).rejects.toMatchObject({ code: 'DATA_BATCH_TARGET_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
});

test.each(['edit', 'permission', 'removed', 'transfer'])('rechecks every outstanding row before first write after %s', async change => {
  const p = await preview('update', update);
  const last = db.get(id('C'));
  if (change === 'edit') { last.gmtModified++; }
  if (change === 'permission') { grants.OPERATE_BATCH_EDIT = 'n'; }
  if (change === 'removed') { db.delete(id('C')); }
  if (change === 'transfer') { last.modelUuid = 'FORM-Other'; }
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_STOPPED', details: { sentNow: 0 } });
  expect(post).not.toHaveBeenCalled();
});

test('pending accepted update with lost response is read-only reconciled before continuing to row 3', async () => {
  const p = await preview('update', update);
  const send = post.getMockImplementation();
  post.mockImplementation(async (...params) => {
    const result = await send(...params);
    if (post.mock.calls.length === 2) { throw new Error('timeout'); }
    return result;
  });
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_STOPPED', details: {
    counts: { verified: 1, pending: 1, ready: 1 }, sentNow: 2, unknown: 1, sideEffectState: 'unknown' } });
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_RESUME_REQUIRED' });
  expect(await execute(p, ['--resume'])).toMatchObject({ counts: { verified: 2, reconciled: 1 }, sentNow: 1 });
  expect(post.mock.calls.map(([, input]) => input({}).formInstId)).toEqual(['FINST-A', 'FINST-B', 'FINST-C']);
});

test.each([ok(null), { ...ok('FINST-newA'), formInstId: 'FINST-other' }])(
  'a missing or conflicting create ID blocks retries and further records', async response => {
    const p = await preview('create', create);
    post.mockResolvedValueOnce(response);
    await expect(execute(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_ID_UNVERIFIED', unknown: 1 } });
    await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { sentNow: 0, unknown: 1 } });
    expect(post).toHaveBeenCalledTimes(1);
  });

test('durably records a new ID before a failed read and reconciles on resume', async () => {
  const p = await preview('create', create);
  const fetch = get.getMockImplementation();
  get.mockImplementation(async (...params) => {
    if (params[0].endsWith('/getFormDataById.json')) {
      expect(read(p.receiptFile).rows[0]).toMatchObject({ state: 'pending', sent: true, formInstId: 'FINST-newA' });
      throw new Error('read interrupted');
    }
    return fetch(...params);
  });
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 1, unknown: 1 } });
  get.mockImplementation(fetch);
  expect(await execute(p, ['--resume'])).toMatchObject({ counts: { verified: 3 }, sentNow: 2 });
  expect(post).toHaveBeenCalledTimes(3);
});

test('delete denied readback is unknown, successful response and explicit null are both required', async () => {
  const p = await preview('delete', remove);
  const fetch = get.getMockImplementation();
  get.mockImplementation(async (...params) => params[0].endsWith('/getFormDataById.json') && params[1]({}).formInstId === id('A') && !db.has(id('A'))
    ? { success: false, errorCode: 403 } : fetch(...params));
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 1, unknown: 1 } });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { sentNow: 0, unknown: 1 } });
  get.mockImplementation(fetch);
  expect(await execute(p, ['--resume'])).toMatchObject({ counts: { verified: 2 }, sentNow: 0 });
  expect(post).toHaveBeenCalledTimes(1);
});

test('ambiguous delete reconciles absence without attributing it to a successful request', async () => {
  const p = await preview('delete', remove);
  post.mockImplementationOnce(async () => { db.delete(id('A')); throw new Error('timeout'); });
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_STOPPED' });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_DELETE_UNVERIFIED', counts: { reconciled: 1, pending: 1 }, verified: 0 } });
  expect(post).toHaveBeenCalledTimes(1);
});

test.each(['plan', 'receipt', 'lost', 'account', 'schema', 'input'])('detects changed %s without writes', async change => {
  const p = await preview('create', create);
  if (change === 'plan') { fs.writeFileSync(p.planFile, '{}'); }
  if (change === 'receipt') {
    const value = read(p.receiptFile);
    value.rows[0].state = 'verified';
    fs.writeFileSync(p.receiptFile, JSON.stringify(value));
  }
  if (change === 'lost') { fs.unlinkSync(p.receiptFile); }
  if (change === 'account') { createAuthRef.mockReturnValue({ baseUrl: 'https://example.invalid', corpId: 'C', userId: 'V' }); }
  if (change === 'schema') { schema.version++; }
  if (change === 'input') { fs.writeFileSync(file, JSON.stringify({ records: [{ name: 'Other' }] })); }
  await expect(execute(p)).rejects.toMatchObject({ code: expect.stringMatching(/^DATA_BATCH_/) });
  expect(post).not.toHaveBeenCalled();
});

test('same plan lock rejects a second process and guards a durable pending marker', async () => {
  const p = await preview('create', create);
  const unlock = acquireSeedReceiptLock(p.receiptFile + '.lock');
  try { await expect(execute(p)).rejects.toThrow(); } finally { unlock(); }
  expect(post).not.toHaveBeenCalled();
  post.mockImplementationOnce(async () => {
    expect(read(p.receiptFile).rows[0]).toMatchObject({ state: 'pending', sent: null });
    throw new Error('lost connection');
  });
  await expect(execute(p)).rejects.toMatchObject({ details: { unknown: 1 } });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { sentNow: 0, unknown: 1 } });
  expect(post).toHaveBeenCalledTimes(1);
});

test('rejects duplicate options and orphan execution flags before auth', async () => {
  createAuthRef.mockClear();
  await expect(invoke('update', ['--batch-file', 'extra'])).rejects.toMatchObject({ code: 'DATA_INVALID_ARGUMENTS' });
  await expect(invoke('update', ['--resume'])).rejects.toMatchObject({ code: 'DATA_BATCH_INVALID_ARGUMENTS' });
  expect(createAuthRef).not.toHaveBeenCalled();
});

test.each(['create', 'update', 'delete'])('managed %s cannot access private plans or emit fabricated receipts', action => {
  const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND',
    OPENYIDA_AGENT_CORP_ID: 'corp', OPENYIDA_AGENT_USER_ID: 'user', OPENYIDA_AGENT_RUN_ID: 'run',
    OPENYIDA_AGENT_ATTEMPT_ID: 'attempt', OPENYIDA_AGENT_BASE_URL: 'https://fixture.invalid',
    OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48) };
  for (const extra of [[], ['--plan', 'a'.repeat(64), '--status'], ['--plan', 'a'.repeat(64), '--confirm-count', '1']]) {
    expect(() => assertManagedInvocation('data', args(action, extra), { env }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
    expect(classifyManagedMutation('data', args(action, extra))).toBeNull();
  }
});

test('the same returned ID for two identical inputs cannot verify two creates', async () => {
  const p = await preview('create', { records: [{ name: 'A' }, { name: 'A' }] });
  await expect(execute(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_ID_UNVERIFIED',
    counts: { verified: 1, pending: 1 } } });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { sentNow: 0 } });
  expect(post).toHaveBeenCalledTimes(2);
});

test('a failed pending marker cannot cause a dispatch or a phantom unknown write', async () => {
  const p = await preview('create', create);
  jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('no disk space'); });
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 0, unknown: 0, counts: { ready: 3 } } });
  expect(post).not.toHaveBeenCalled();
  expect(read(p.receiptFile).rows[0]).toMatchObject({ state: 'ready', sent: false });
});

test('declared totals drifting between pages cannot freeze a target set', async () => {
  query.mockReturnValueOnce({ currentPage: 1, totalCount: 101, data: Array.from({ length: 100 }, (_, i) => id(i)) })
    .mockReturnValueOnce({ currentPage: 2, totalCount: 102, data: [id(100), id(101)] });
  await expect(preview('update', filter)).rejects.toMatchObject({ code: 'DATA_BATCH_INCOMPLETE_SELECTION' });
  expect(post).not.toHaveBeenCalled();
});

test('a concurrent edit to a planned unchanged row blocks all remaining writes', async () => {
  const p = await preview('update', { records: [update.records[0], { formInstId: id('B'), data: { name: 'B' } }] });
  db.get(id('B')).formData.name = 'changed';
  await expect(execute(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_TARGET_CHANGED', sentNow: 0 } });
  expect(post).not.toHaveBeenCalled();
});

test('explicit empty-date filter needs native evidence and distinguishes unchanged dates from hidden dates', async () => {
  const row = record('A', null);
  delete row.formData.due;
  db.set(id('A'), row);
  const selection = { ...filter, search: [{ ...filter.search[0], operator: 'is', value: '' }], data: { due: null } };
  expect(await preview('update', selection)).toMatchObject({ total: 1, counts: { unchanged: 1 } });
  row.instValue = [];
  await expect(preview('update', selection)).rejects.toMatchObject({ code: 'DATA_BATCH_FILTER_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
});

const nativeArgs = ['--execution', 'native'];
const nativeInput = { matchBy: 'key', records: update.records.slice(0, 2) };
const nativeInvoke = (plan, ...extra) => invoke('update', [...nativeArgs, '--plan', plan.plan, ...extra]);
const uploadPlan = plan => nativeInvoke(plan, '--confirm-upload', '2');
const applyPlan = plan => nativeInvoke(plan, '--confirm-count', '2', '--confirm-batch-update', '2');
async function nativePreview(input = nativeInput) {
  fs.writeFileSync(file, JSON.stringify(input));
  return invoke('update', nativeArgs);
}

function nativeService() {
  const service = { counts: [1, 1], fileUrl: 'https://example.invalid/fileHandle?appType=APP_Test',
    values: [['key-A', 'A2'], ['key-B', 'B2']], tasks: [], fail: [], limit: false };
  for (const row of db.values()) { row.formData.key = 'key-' + row.formData.name; }
  query.mockImplementation(params => {
    const [rule] = JSON.parse(params.searchFieldJson);
    const data = [...db.values()].filter(row => row.formData.key === rule.value).map(row => row.formInstId);
    return { totalCount: data.length, currentPage: 1, data };
  });
  httpPostMultipart.mockResolvedValue(ok({ formUuid, url: service.fileUrl }));
  const fallback = get.getMockImplementation();
  get.mockImplementation(async (url, input) => {
    const params = typeof input === 'function' ? input({}) : input;
    if (url.endsWith('/getImportLimit.json')) { return ok({ maxRowLimit: service.limit ? 1 : 1000, fileSizeLimit: 20 }); }
    if (url.endsWith('/getImportVariables.json')) {
      return ok(['key', 'name'].map(componentId => ({ componentId, componentName: 'TextField' })));
    }
    if (url.endsWith('/getInfo.json')) {
      expect(params.mode).toBe('BATCH_UPDATE_DATA');
      return ok({ sheetList: [{ sheetNum: 0, totalCount: 2 }], dataList: [{
        titleList: [{ name: 'key' }, { name: 'name' }], valueList: service.values,
      }] });
    }
    if (url.endsWith('/getSummary.json')) {
      service.summary = params;
      return ok({ totalUpdateNum: 2, updateNumOfEachCondition: service.counts });
    }
    if (url.endsWith('/listRecords.json')) {
      return ok({ currentPage: 1, totalCount: service.tasks.length, data: service.tasks });
    }
    if (url.endsWith('/listRecordDetails.json')) {
      const data = ['B', 'A'].filter(k => (service.fail.includes(k) ? 'FAIL' : 'SUCCESS') === params.status)
        .map(k => ({ status: params.status, num: params.status === 'FAIL' ? 0 : 1, conditionValues: ['key-' + k] }));
      return ok({ currentPage: 1, totalCount: data.length, data });
    }
    return fallback(url, input);
  });
  post.mockImplementation(async (url, input) => {
    expect(url).toBe('/alibaba/web/APP_Test/query/batchUpdate/saveRecord.json');
    const params = input({});
    expect(params).toEqual(service.summary);
    expect(JSON.parse(params.rule)).toEqual({ condition: { key: 0 }, update: { name: 1 }, transferRule: {} });
    expect(params.isExecuteExp).toBe('n');
    service.tasks.push({ formUuid, fileName: params.fileName, description: params.description,
      fileUrl: params.fileUrl, creator: 'U', gmtCreate: Date.now(), uuid: 'TASK-ID', status: service.status ?? 'SUCCESS' });
    for (const k of ['A', 'B']) {
      if (!service.fail.includes(k)) { db.get(id(k)).formData.name = k + '2'; }
    }
    if (service.timeout) { throw new Error('lost response'); }
    return ok('');
  });
  return service;
}

test('local preview, authorized upload and confirmed native update are separate single-shot stages', async () => {
  nativeService();
  const p = await nativePreview();
  expect(p.execution).toBe('native');
  expect(httpPostMultipart).not.toHaveBeenCalled();
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_UPLOAD_REQUIRED' } });
  await expect(nativeInvoke(p, '--confirm-upload', '1')).rejects.toMatchObject({ code: 'DATA_BATCH_ACTION_COUNT_MISMATCH' });
  await expect(nativeInvoke(p, '--confirm-upload', '2', '--confirm-batch-update', '2')).rejects.toThrow();
  expect(httpPostMultipart).not.toHaveBeenCalled();
  expect(await uploadPlan(p)).toMatchObject({ groups: [{ matches: [1, 1] }], sentNow: 0 });
  await uploadPlan(p);
  expect(httpPostMultipart).toHaveBeenCalledTimes(1);
  const bytes = httpPostMultipart.mock.calls[0][3].uploadInput.content;
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  await expect(nativeInvoke(p, '--confirm-count', '2')).rejects.toMatchObject({ code: 'DATA_BATCH_ACTION_COUNT_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
  const result = await applyPlan(p);
  expect(result).toMatchObject({ complete: true, verified: 2, sentNow: 1, dispatched: 2 });
  expect(JSON.stringify(result)).not.toContain('fileHandle');
  expect(db.get(id('C')).formData.name).toBe('C');
  expect(await nativeInvoke(p, '--status')).toMatchObject({ verified: 2, sentNow: 0 });
  expect(post).toHaveBeenCalledTimes(1);
});

test.each([[0, 2], [5], [0, 0], [1, 0]])('rejects mismatched counts %p before submission', async (...counts) => {
  const service = nativeService();
  const p = await nativePreview();
  await uploadPlan(p);
  service.counts = counts;
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_MATCH_COUNT_MISMATCH' } });
  expect(post).not.toHaveBeenCalled();
});

test('no downgrade when matching or parsed Excel values differ', async () => {
  const service = nativeService();
  await expect(nativePreview({ records: update.records })).rejects.toMatchObject({ code: 'DATA_BATCH_MATCH_FIELD_REQUIRED' });
  const p = await nativePreview();
  service.values.reverse();
  await expect(uploadPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_WORKBOOK_MISMATCH' } });
  db.get(id('C')).formData.key = 'key-A';
  await expect(uploadPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_MATCH_KEY_CONFLICT' } });
  expect(post).not.toHaveBeenCalled();
});

test('a lost native response binds one task and reads the original IDs without resubmission', async () => {
  const service = nativeService();
  service.timeout = true;
  const p = await nativePreview();
  await uploadPlan(p);
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { sentNow: 1, unknown: 2 } });
  const task = service.tasks.pop();
  await expect(nativeInvoke(p, '--status')).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_TASK_NOT_VISIBLE' } });
  service.tasks.push(task, task);
  await expect(nativeInvoke(p, '--status')).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_TASK_UNVERIFIED' } });
  service.tasks.pop();
  expect(await nativeInvoke(p, '--status')).toMatchObject({ verified: 2, sentNow: 0 });
  expect(post).toHaveBeenCalledTimes(1);
});

test('failure detail cannot be counted as verified or cause a retry', async () => {
  const service = nativeService();
  service.fail = ['A'];
  service.status = 'PART_FAIL';
  const p = await nativePreview();
  await uploadPlan(p);
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { counts: { failed: 1, verified: 1 }, complete: false } });
  await expect(nativeInvoke(p, '--status')).rejects.toMatchObject({ details: { counts: { failed: 1 } } });
  expect(post).toHaveBeenCalledTimes(1);
});

test('deletion needs the actual ready count independently of total and explicit delete flag', async () => {
  const p = await preview('delete', { ids: [...remove.ids, id('missing')] });
  const args = ['--plan', p.plan, '--confirm-count', '3', '--confirm-batch-delete'];
  await expect(invoke('delete', args)).rejects.toMatchObject({ code: 'DATA_BATCH_ACTION_COUNT_MISMATCH' });
  await expect(invoke('delete', [...args, '--confirm-delete-count', '3'])).rejects.toThrow();
  await expect(invoke('delete', [...args, '--confirm-batch-update', '2'])).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
});

test('a changed selection requires a fresh preview before any native delete', async () => {
  const p = await preview('delete', { search: filter.search, limit: filter.limit });
  query.mockReturnValue({ totalCount: 2, currentPage: 1, data: ['FINST-A', 'FINST-B'] });
  await expect(execute(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_SELECTION_CHANGED' } });
  expect(post).not.toHaveBeenCalled();
});

test('one confirmation cannot cross actions, modes or a change of session during reads', async () => {
  nativeService();
  const p = await nativePreview();
  expect(p.confirmation).toMatchObject({ step: 'upload', count: 2 });
  await expect(invoke('update', ['--plan', p.plan, '--confirm-count', '2', '--confirm-batch-update', '2']))
    .rejects.toMatchObject({ code: 'DATA_BATCH_PLAN_CHANGED' });
  await expect(nativeInvoke(p, '--status', '--confirm-upload', '2')).rejects.toThrow();
  const original = get.getMockImplementation();
  get.mockImplementation(async (url, input) => {
    const result = await original(url, input);
    if (url.endsWith('/getImportLimit.json')) { createAuthRef().userId = 'OTHER'; }
    return result;
  });
  await expect(uploadPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_IDENTITY_CHANGED' } });
  expect(httpPostMultipart).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

test('lower environment capacity and formula-like input never upload', async () => {
  const service = nativeService();
  service.limit = true;
  const p = await nativePreview();
  await expect(uploadPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_LIMIT_UNVERIFIED' } });
  await expect(nativePreview({ matchBy: 'key', records: [{ formInstId: id('A'), data: { name: '=2+3' } }] }))
    .rejects.toMatchObject({ code: 'DATA_BATCH_UNSUPPORTED_WORKBOOK_VALUE' });
  expect(httpPostMultipart).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

test('grouping preserves field sets and the 100-row boundary without implicit clears', () => {
  const { groupPlan } = require('../lib/core/data-batch-native');
  const fields = new Map(['name', 'key', 'note'].map(key => [key, { componentName: 'TextField' }]));
  const rows = Array.from({ length: 102 }, (_, index) => ({ index, state: 'ready', match: 'K' + index,
    data: index === 1 ? { note: 'only note' } : { name: 'only name' } }));
  const groups = groupPlan({ fields }, { matchBy: 'key', rows });
  expect(groups.map(g => [g.fields, g.indices.length])).toEqual([[['name'], 100], [['note'], 1], [['name'], 1]]);
  expect(groups[1].indices).toEqual([1]);
  expect(groups[2].indices).toEqual([101]);
});

test('failed durable native marker releases no delete and reports no pending request', async () => {
  const p = await preview('delete', remove);
  jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('no disk space'); });
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 0, unknown: 0, counts: { ready: 2 } } });
  expect(post).not.toHaveBeenCalled();
  expect(read(p.receiptFile).groups[0].state).toBe('ready');
});

test('a known task with wrong actor cannot verify a matching result', async () => {
  const service = nativeService();
  service.timeout = true;
  const p = await nativePreview();
  await uploadPlan(p);
  await expect(applyPlan(p)).rejects.toThrow();
  service.tasks[0].creator = 'OTHER';
  await expect(nativeInvoke(p, '--status')).rejects.toMatchObject({ details: { verified: 0, causeCode: 'DATA_BATCH_TASK_UNVERIFIED' } });
  expect(post).toHaveBeenCalledTimes(1);
});

test('a partially completed native delete only resumes the unattempted group after another confirmation', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => id(i));
  ids.forEach((value, i) => db.set(value, record(String(i))));
  const p = await preview('delete', { ids });
  const readData = get.getMockImplementation();
  get.mockImplementation(async (...params) => params[0].endsWith('/getFormDataById.json') && !db.has(id(0))
    ? { success: false, errorCode: 403 } : readData(...params));
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 1, unknown: 100, counts: { ready: 1 } } });
  get.mockImplementation(readData);
  const recovered = await invoke('delete', ['--plan', p.plan, '--status']);
  expect(recovered).toMatchObject({ verified: 100, sentNow: 0, confirmation: { step: 'delete', count: 1 } });
  expect(db.has(id(100))).toBe(true);
  await expect(invoke('delete', ['--plan', p.plan, '--confirm-count', '101', '--confirm-batch-delete',
    '--confirm-delete-count', '101', '--resume'])).rejects.toMatchObject({ code: 'DATA_BATCH_ACTION_COUNT_MISMATCH' });
  expect(await execute(p, ['--resume'])).toMatchObject({ verified: 101, sentNow: 1 });
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1][1]({}).formInstIds).toBe(id(100));
});

test('legacy deletion plans are read only and cannot become native mutations', async () => {
  const { hash } = require('../lib/core/data-batch-form');
  const p = await preview('delete', remove);
  const legacy = read(p.planFile);
  delete legacy.groups;
  delete legacy.scope.execution;
  legacy.scope.version = 1;
  const oldId = hash(legacy);
  const receipt = { plan: oldId, rows: read(p.receiptFile).rows };
  fs.writeFileSync(p.planFile.replace(p.plan, oldId), JSON.stringify(legacy));
  fs.writeFileSync(p.receiptFile.replace(p.plan, oldId), JSON.stringify({ ...receipt, checksum: hash(receipt) }));
  expect(await invoke('delete', ['--plan', oldId, '--status'])).toMatchObject({ counts: { ready: 2 } });
  await expect(invoke('delete', ['--plan', oldId, '--confirm-count', '2', '--confirm-batch-delete',
    '--confirm-delete-count', '2'])).rejects.toMatchObject({ code: 'DATA_BATCH_PLAN_CHANGED' });
  expect(post).not.toHaveBeenCalled();
});

test('the plan binds native groups even when an inconsistent receipt has its own checksum', async () => {
  const { hash } = require('../lib/core/data-batch-form');
  const p = await preview('delete', remove);
  const receipt = read(p.receiptFile);
  delete receipt.checksum;
  receipt.groups[0].indices = [0, 0];
  fs.writeFileSync(p.receiptFile, JSON.stringify({ ...receipt, checksum: hash(receipt) }));
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_STATE_UNVERIFIED' });
  expect(post).not.toHaveBeenCalled();
});

test('preflight prevents changed original content, replacement and stale upload authorization', async () => {
  nativeService();
  const p = await nativePreview();
  const u = await uploadPlan(p);
  expect(u.confirmation).toMatchObject({ step: 'update', count: 2 });
  db.get('FINST-A').formData.name = 'changed';
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_TARGET_CHANGED' } });
  expect(post).not.toHaveBeenCalled();
  expect(httpPostMultipart).toHaveBeenCalledTimes(1);
});

test('a failed upload bound to another application never reaches matching or submission', async () => {
  nativeService();
  const p = await nativePreview();
  httpPostMultipart.mockResolvedValueOnce(ok({ formUuid, url: 'https://example.invalid/fileHandle?appType=APP_Other' }));
  await expect(uploadPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_EXCEL_FILE_URL_UNVERIFIED' } });
  await expect(applyPlan(p)).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_UPLOAD_REQUIRED' } });
  expect(post).not.toHaveBeenCalled();
  expect(get.mock.calls.some(([path]) => path.endsWith('/getSummary.json'))).toBe(false);
});

test('accepted task with initially empty status is pending until a read-only check verifies both rows', async () => {
  const service = nativeService();
  service.status = '';
  const p = await nativePreview();
  await uploadPlan(p);
  await expect(applyPlan(p)).rejects.toMatchObject({ code: 'DATA_BATCH_PENDING', details: {
    mode: 'pending', nextStep: 'read_back_only', complete: false, sentNow: 1, retrySafe: false,
    counts: { pending: 2, failed: 0 }, groups: [{ accepted: true, recordUuid: 'TASK-ID', taskStatus: 'PENDING' }],
  } });
  expect(get.mock.calls.some(([url]) => url.endsWith('/listRecordDetails.json'))).toBe(false);
  await expect(nativeInvoke(p, '--status')).rejects.toMatchObject({ code: 'DATA_BATCH_PENDING', details: { sentNow: 0 } });
  service.tasks[0].status = 'SUCCESS';
  expect(await nativeInvoke(p, '--status')).toMatchObject({ complete: true, verified: 2, sentNow: 0 });
  expect(post).toHaveBeenCalledTimes(1);
});
