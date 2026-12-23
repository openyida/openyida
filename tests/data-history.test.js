'use strict';

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(), resolveBaseUrl: () => 'https://fixture.invalid',
  httpGet: jest.fn(), httpPost: jest.fn(), triggerLogin: jest.fn(), requestWithAutoLogin: jest.fn(),
}));
jest.mock('../lib/app/services/form-mode-service', () => ({ readFormMode: jest.fn() }));

const { run } = require('../lib/core/query-data');
const { readFormMode } = require('../lib/app/services/form-mode-service');
const { httpGet, httpPost, loadAuthData, requestWithAutoLogin } = require('../lib/core/utils');
const history = ['query', 'form-history', 'APP_TEST', 'FORM-A', '--inst-id', 'FINST-1'];
const batches = ['query', 'modify-task', 'APP_TEST', 'FORM-A'];
const details = [...batches, '--record-uuid', 'batch-1', '--detail-status', 'SUCCESS'];
const form = { formInstId: 'FINST-1', modelUuid: 'FORM-A' };
const entry = { varKey: 'numberField_cost', operationId: 'op1', operationType: 'MODIFY',
  gmtModified: 10, name: 'Editor', fieldName: '{"zh_CN":"金额"}', preValue: 10, value: 0 };
const batch = { formUuid: 'FORM-A', uuid: 'batch-1', status: 'SUCCESS', fileUrl: 'private-url',
  creatroInfo: { displayName: 'Owner', buMail: 'private-mail' }, fileExpired: true };
const response = content => ({ success: true, content });
const page = (data, currentPage = 1) => response({ data, totalCount: data.length, currentPage });
let log;

beforeEach(() => {
  jest.resetAllMocks();
  loadAuthData.mockReturnValue({ auth_mode: 'token', corp_id: 'ding-test', user_id: 'test-user' });
  requestWithAutoLogin.mockImplementation((fn, auth) => fn(auth));
  readFormMode.mockResolvedValue({ mode: 'receipt' });
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  log.mockRestore();
  expect(httpPost).not.toHaveBeenCalled();
});

async function result(args) {
  await run(args);
  return JSON.parse(log.mock.calls[0][0]);
}

test('history verifies the instance then preserves native order, zero, explicit clears and absent values', async () => {
  httpGet.mockResolvedValueOnce(response(form)).mockResolvedValueOnce(page([
    entry, { ...entry, operationId: 'op2', value: '', combineOpLogs: [
      { varKey: 'child', preValue: false }, { fieldPermit: 'FORM_FIELD_ENCRYPT', varKey: 'pin', value: 'private' },
    ] },
    { ...entry, operationId: 'op3', fieldPermit: 'FORM_FIELD_HIDDEN', preValue: 'private', combineOpLogs: [entry] },
  ], 2));
  const output = await result([...history, '--page', '2', '--size', '3']);
  expect(output.events[0]).toMatchObject({ fieldName: '金额', before: 10, after: 0, operator: 'Editor' });
  expect(output.events[1].after).toBe('');
  expect(output.events[1].changes).toEqual([{ fieldId: 'child', before: false }, { redacted: true }]);
  expect(output.events[2]).toMatchObject({ redacted: true });
  expect(output.events[2]).not.toHaveProperty('changes');
  expect(JSON.stringify(output)).not.toContain('private');
  expect(httpGet.mock.calls[1].slice(1, 3)).toEqual(['/alibaba/web/APP_TEST/query/operationLog/listOperationLog.json',
    expect.objectContaining({ formUuid: 'FORM-A', formInstId: 'FINST-1', currentPage: 2, pageSize: 3 })]);
});

test.each([{ ...form, modelUuid: 'FORM-B' }, { ...form, formInstId: 'FINST-2' }, { ...form, appType: 'APP_OTHER' }])(
  'mismatched instance stops before the audit query', async record => {
    httpGet.mockResolvedValueOnce(response(record));
    await expect(run(history)).rejects.toMatchObject({ code: expect.stringMatching(/TARGET/) });
    expect(httpGet).toHaveBeenCalledTimes(1);
  });

test('empty history is valid and unknown totals stay unknown', async () => {
  httpGet.mockResolvedValueOnce(response(form)).mockResolvedValueOnce(response({ data: [], currentPage: 1 }));
  await expect(result(history)).resolves.toMatchObject({ events: [], totalCount: null });
});

test.each([
  [{ success: false, errorCode: '000006', errorMsg: 'private' }, 'FORBIDDEN'],
  [response({ data: null }), 'REQUEST_FAILED'], [page([{}]), 'REQUEST_FAILED'],
  [page([], 2), 'REQUEST_FAILED'], [{ success: true, __needLogin: true }, 'REQUEST_FAILED'],
])('unreadable history never becomes an empty page', async (raw, code) => {
  httpGet.mockResolvedValueOnce(response(form)).mockResolvedValueOnce(raw);
  await expect(run(history)).rejects.toMatchObject({ code: 'DATA_HISTORY_' + code });
  expect(log).not.toHaveBeenCalled();
});

test('a receipt is mandatory for both new queries', async () => {
  readFormMode.mockResolvedValue({ mode: 'process', processCode: 'P' });
  for (const args of [history, batches]) {
    await expect(run(args)).rejects.toMatchObject({ code: 'DATA_HISTORY_TARGET_UNVERIFIED' });
  }
  expect(httpGet).not.toHaveBeenCalled();
});

test('returns native batch state without URLs or directory details', async () => {
  httpGet.mockResolvedValueOnce(page([batch]));
  const output = await result(batches);
  expect(output.tasks[0]).toMatchObject({ recordUuid: 'batch-1', operator: 'Owner', fileExpired: true });
  expect(JSON.stringify(output)).not.toContain('private');
  expect(httpGet).toHaveBeenCalledTimes(1);
});

test('detail requests bind to the original list page and use separate detail pagination', async () => {
  httpGet.mockResolvedValueOnce(page([batch], 3))
    .mockResolvedValueOnce(page([{ status: 'SUCCESS', conditionValues: ['A'], num: 1 }], 2));
  const output = await result([...details, '--page', '3', '--detail-page', '2']);
  expect(output.details).toMatchObject({ page: 2, items: [{ conditionValues: ['A'], count: 1 }] });
  expect(httpGet.mock.calls[1][2]).toMatchObject({ recordUuid: 'batch-1', status: 'SUCCESS', currentPage: 2 });
});

test('native empty failure details use zero as the page number', async () => {
  httpGet.mockResolvedValueOnce(page([batch])).mockResolvedValueOnce(page([], 0));
  await expect(result([...details.slice(0, -1), 'FAIL'])).resolves.toMatchObject({ details: { totalCount: 0, items: [] } });
});

test.each([[], [batch, batch], [{ ...batch, formUuid: 'FORM-B' }], [{ ...batch, uuid: 'other' }]].map(rows => [rows]))(
  'unverified batch cannot request details', async rows => {
    httpGet.mockResolvedValueOnce(page(rows));
    await expect(run(details)).rejects.toMatchObject({ code: 'DATA_HISTORY_TARGET_UNVERIFIED' });
    expect(httpGet).toHaveBeenCalledTimes(1);
  });

test.each([history.slice(0, -2), [...history, '--inst-id', 'FINST-2'], [...history, '--page', '0'],
  [...batches, '--size', '101'], [...batches, '--detail-page', '1'], [...batches, '--record-uuid', 'batch-1'],
  [...details, '--output', 'file'], [...details.slice(0, -1), 'ALL'], [...batches, '--inst-id', 'FINST-1'],
].map(args => [args]))('invalid history invocation is rejected before login', async args => {
  await expect(run(args)).rejects.toMatchObject({ code: expect.stringContaining('INVALID_ARGUMENTS') });
  expect(loadAuthData).not.toHaveBeenCalled();
});

test('a failed task row reports its condition and reason without pretending the task succeeded', async () => {
  httpGet.mockResolvedValueOnce(page([{ ...batch, status: 'PART_FAIL' }]))
    .mockResolvedValueOnce(page([{ status: 'FAIL', num: 0, conditionValues: ['B'], errorMsg: 'invalid value' }]));
  const actual = await result([...details.slice(0, -1), 'FAIL']);
  expect(actual.task.status).toBe('PART_FAIL');
  expect(actual.details.items).toEqual([{ status: 'FAIL', count: 0, conditionValues: ['B'], reason: 'invalid value' }]);
});

test('the CLI never replays an unconfirmed detail read or exposes a raw exception', async () => {
  httpGet.mockResolvedValueOnce(page([batch])).mockRejectedValueOnce(new Error('private token'));
  await expect(run(details)).rejects.toMatchObject({ code: 'DATA_HISTORY_REQUEST_FAILED',
    details: { stage: 'batchUpdate/listRecordDetails', sideEffectState: 'none' } });
  expect(httpGet).toHaveBeenCalledTimes(2);
  expect(log).not.toHaveBeenCalled();
});

test('newly accepted batch with empty status stays visible without implying success', async () => {
  httpGet.mockResolvedValueOnce(page([{ ...batch, status: '' }]));
  const output = await result(batches);
  expect(output.tasks[0]).toMatchObject({ recordUuid: 'batch-1', status: 'PENDING' });
  expect(JSON.stringify(output)).not.toContain('private-url');
});
