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
  createAuthRef: jest.fn(), isAuthRefReady: () => true, createYidaClient: jest.fn(),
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
const args = (action, extra) => ['batch-' + action, 'form', appType, formUuid, '--batch-file', file,
  '--expect-form-name', 'Customers', '--expect-form-type', 'receipt', '--json', ...extra];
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
    ...p.action === 'batch-delete' ? ['--confirm-batch-delete'] : [], ...extra]);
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
  const fields = [['name', 'TextField'], ['due', 'DateField'], ['lines', 'TableField']];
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
    if (url.endsWith('/deleteFormData.json')) { db.delete(params.formInstId); return ok(null); }
    expect(params).toMatchObject({ formUuid, version: '1', gmtModified: '12345' });
    if (url.endsWith('/editFormDataByDataMap.json')) {
      Object.assign(row.formData, JSON.parse(params.dataMap));
    } else if (url.endsWith('/editFormData.json')) {
      row.formData.due = null;
      row.instValue[1] = JSON.parse(params.value)[0];
    } else { throw new Error('Unexpected post ' + url); }
    return ok(null);
  });
  createYidaClient.mockReturnValue({ get, postFormOnce: post });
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
  expect(query).toHaveBeenCalledTimes(1);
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
  expect(post).toHaveBeenCalledTimes(2);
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
  schema.instanceData.flowData.behaviors[0].fieldBehavior = 'HIDDEN';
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
  get.mockImplementation(async (...params) => params[0].endsWith('/getFormDataById.json') && !db.has(id('A'))
    ? { success: false, errorCode: 403 } : fetch(...params));
  await expect(execute(p)).rejects.toMatchObject({ details: { sentNow: 1, unknown: 1 } });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { sentNow: 0, unknown: 1 } });
  get.mockImplementation(fetch);
  expect(await execute(p, ['--resume'])).toMatchObject({ counts: { verified: 2 }, sentNow: 1 });
  expect(post).toHaveBeenCalledTimes(2);
});

test('an ambiguous delete stays pending even when a later read returns explicit null', async () => {
  const p = await preview('delete', remove);
  post.mockImplementationOnce(async () => { db.delete(id('A')); throw new Error('timeout'); });
  await expect(execute(p)).rejects.toMatchObject({ code: 'DATA_BATCH_STOPPED' });
  await expect(execute(p, ['--resume'])).rejects.toMatchObject({ details: { causeCode: 'DATA_BATCH_DELETE_UNVERIFIED' } });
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
