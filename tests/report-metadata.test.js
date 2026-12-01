'use strict';

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(), triggerLogin: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://metadata.example.test'), httpGet: jest.fn(),
  requestWithAutoLogin: jest.fn((request, auth) => request(auth)),
}));

const utils = require('../lib/core/utils');
const datasets = require('../lib/report/datasets');
const fields = require('../lib/report/fields');
const { assertManagedInvocation } = require('../lib/agent/managed-run');
const { classifyManagedMutation } = require('../lib/agent/managed-command-map');

const cubeCode = 'FORM_VISITS';
function model() {
  return [{ id: cubeCode, text: '拜访记录', children: [
    { id: 'select_channel', text: '渠道', children: [
      { id: 'ui-value-node', text: '渠道_值', fieldCode: 'select_channel_value', cubeCode,
        dataType: 'STRING', classifiedCode: cubeCode, isVisible: 'y' },
    ] },
    { id: 'date_group', text: '拜访日期', children: [
      { id: 'date_0', text: '年', fieldCode: 'date_visit', cubeCode, dataType: 'DATE', timeGranularityType: 'YEAR' },
      { id: 'date_5', text: '日', fieldCode: 'date_visit', cubeCode, dataType: 'DATE', timeGranularityType: 'DAY' },
    ] },
    { id: 'amount', text: '金额', fieldCode: 'number_amount', cubeCode, dataType: 'NUMBER', measureType: 'MEASURE_VALUE' },
  ] }];
}

let log;
beforeEach(() => {
  jest.clearAllMocks();
  utils.loadAuthData.mockReturnValue({ auth_mode: 'token', corp_id: 'corp-current', user_id: 'current' });
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

test('datasets sends explicit server paging/search within source app and emits only metadata', async () => {
  utils.httpGet.mockResolvedValue({ success: true, content: { currentPage: 2, totalCount: 7, hasMore: true,
    data: [{ code: cubeCode, name: '拜访记录', cubeSource: 'YIDA_FORM', namespaceCode: 'APP_SOURCE', owner: 'private-owner' }] } });
  const result = await datasets.run(['APP_SOURCE', '--keyword', '拜访', '--page', '2', '--page-size', '3', '--json']);
  expect(utils.httpGet).toHaveBeenCalledTimes(1);
  expect(utils.httpGet).toHaveBeenCalledWith('https://metadata.example.test',
    '/alibaba/web/APP_SOURCE/visual/datasetRpc/searchCubeList.json',
    expect.objectContaining({ cubeSource: 'YIDA_FORM', keywords: '拜访', pageIndex: 2, pageSize: 3 }));
  expect(result).toMatchObject({ operation: 'report.datasets', appType: 'APP_SOURCE', page: 2,
    totalCount: 7, hasMore: true, datasets: [{ cubeCode }] });
  expect(JSON.parse(log.mock.calls[0][0])).toEqual(result);
  expect(log.mock.calls[0][0]).not.toContain('private-owner');
});

test('real empty catalog is successful while malformed pagination is not', async () => {
  utils.httpGet.mockResolvedValue({ success: true, content: { data: [], currentPage: 1, totalCount: 0, hasMore: false } });
  await expect(datasets.run(['APP_SOURCE', '--json'])).resolves.toMatchObject({ datasets: [], totalCount: 0, hasMore: false });
  utils.httpGet.mockResolvedValue({ success: true, content: { data: [] } });
  await expect(datasets.run(['APP_SOURCE', '--json'])).rejects.toMatchObject({ code: 'REPORT_METADATA_RESPONSE_INVALID' });
});

test('catalog pagination follows the real total even when the endpoint hasMore is false', async () => {
  utils.httpGet.mockResolvedValue({ success: true, content: { currentPage: 1, totalCount: 4, hasMore: false,
    data: [{ code: 'FORM_A' }, { code: 'FORM_B' }] } });
  await expect(datasets.run(['APP_SOURCE', '--page-size', '2'])).resolves.toMatchObject({ totalCount: 4, hasMore: true });
  utils.httpGet.mockResolvedValue({ success: true, content: { currentPage: 2, totalCount: 4,
    data: [{ code: 'FORM_C' }, { code: 'FORM_D' }] } });
  await expect(datasets.run(['APP_SOURCE', '--page', '2', '--page-size', '2'])).resolves.toMatchObject({ hasMore: false });
});

test('field leaves preserve actual codes, ownership, label hierarchy and separate date grains', async () => {
  utils.httpGet.mockResolvedValue({ success: true, content: model() });
  const result = await fields.run(['APP_SOURCE', cubeCode, '--json']);
  expect(utils.httpGet).toHaveBeenCalledWith('https://metadata.example.test',
    '/alibaba/web/APP_SOURCE/visual/datasetRpc/getSimpleCubeModelList.json',
    expect.objectContaining({ cubeCodes: cubeCode, cubeTenantId: 'corp-current', combinedMode: false }));
  expect(result).toMatchObject({ operation: 'report.fields', appType: 'APP_SOURCE', cubeCode, fieldCount: 4,
    fields: [expect.objectContaining({ fieldCode: 'select_channel_value', dataType: 'STRING', cubeCode,
      path: ['拜访记录', '渠道', '渠道_值'] }),
    expect.objectContaining({ fieldCode: 'date_visit', timeGranularityType: 'YEAR' }),
    expect.objectContaining({ fieldCode: 'date_visit', timeGranularityType: 'DAY' }),
    expect.objectContaining({ fieldCode: 'number_amount', measureType: 'MEASURE_VALUE' })] });
  expect(result.fields.some(field => field.fieldCode === 'ui-value-node')).toBe(false);
  expect(JSON.parse(log.mock.calls[0][0])).toEqual(result);
});

test('related dimension models and foreign cube branches cannot masquerade as source fields', async () => {
  const tree = model();
  tree[0].children.push(
    { text: '关联模型', isDimension: 'true', children: [{ fieldCode: 'related', cubeCode }] },
    { text: '其他源', cubeCode: 'OTHER', children: [{ fieldCode: 'foreign', cubeCode }] }
  );
  utils.httpGet.mockResolvedValue({ success: true, content: tree });
  const result = await fields.run(['APP_SOURCE', cubeCode]);
  expect(result.fields).toHaveLength(4);
  expect(result.fields.every(field => field.cubeCode === cubeCode)).toBe(true);
  expect(result.fields.some(field => ['foreign', 'related'].includes(field.fieldCode))).toBe(false);
});

test.each([
  [{ success: false, errorCode: 'FORBIDDEN', errorMsg: 'denied' }, 'REPORT_METADATA_READ_FAILED'],
  [{ success: true, __needLogin: true }, 'NEED_LOGIN'],
  [{ success: true, __csrfExpired: true }, 'NEED_LOGIN'],
  [{ success: true, __httpError: true, statusCode: 401 }, 'REPORT_METADATA_READ_FAILED'],
  [{ success: true, content: '<html>not json</html>' }, 'REPORT_METADATA_RESPONSE_INVALID'],
  [{ content: [] }, 'REPORT_METADATA_READ_FAILED'],
  [{ success: true, content: [] }, 'REPORT_DATASET_NOT_FOUND'],
  [{ success: true, content: [{ id: 'OTHER', children: [] }] }, 'REPORT_METADATA_RESPONSE_INVALID'],
  [{ success: true, content: [{ id: cubeCode, children: 'bad' }] }, 'REPORT_METADATA_RESPONSE_INVALID'],
])('failed/untrusted metadata response %j never becomes an empty success', async (response, code) => {
  utils.httpGet.mockResolvedValue(response);
  await expect(fields.run(['APP_SOURCE', cubeCode, '--json'])).rejects.toMatchObject({ code });
  expect(log).not.toHaveBeenCalled();
});

test('transport failure has a stable structured error and never prints credentials', async () => {
  utils.httpGet.mockRejectedValue(Object.assign(new Error('private transport body'), { code: 'ECONNRESET' }));
  await expect(fields.run(['APP_SOURCE', cubeCode, '--json'])).rejects.toMatchObject({
    code: 'REPORT_METADATA_REQUEST_FAILED', details: { remoteCode: 'ECONNRESET' },
  });
  expect(log).not.toHaveBeenCalled();
});

test.each([
  ['datasets', ['APP_SOURCE', '--page', '0']], ['datasets', ['APP_SOURCE', '--page-size', 'x']],
  ['datasets', ['APP_SOURCE', '--page', '1.5']], ['datasets', ['APP_SOURCE', '--page', '1', '--page', '2']],
  ['datasets', ['APP_SOURCE', '--keyword']], ['datasets', ['APP_SOURCE', '--all']],
  ['fields', ['APP_SOURCE']], ['fields', ['APP_SOURCE', 'ONE,TWO']],
  ['fields', ['APP_SOURCE', cubeCode, '--corp-id', 'another']], ['fields', ['APP/OTHER', cubeCode]],
])('rejects invalid arguments %s %j before authentication/network', async (kind, args) => {
  await expect((kind === 'datasets' ? datasets : fields).run(args)).rejects.toMatchObject({ code: 'REPORT_METADATA_INVALID_ARGUMENTS' });
  expect(utils.loadAuthData).not.toHaveBeenCalled();
  expect(utils.httpGet).not.toHaveBeenCalled();
});

test('help is offline, and a missing tenant cannot produce an unscoped request', async () => {
  await datasets.run(['--help']);
  expect(utils.loadAuthData).not.toHaveBeenCalled();
  utils.loadAuthData.mockReturnValue({ auth_mode: 'token' });
  await expect(fields.run(['APP_SOURCE', cubeCode])).rejects.toMatchObject({ code: 'NEED_LOGIN' });
  expect(utils.httpGet).not.toHaveBeenCalled();
});

test.each(['datasets', 'fields'])('managed report %s is read-only and remains app-bound', kind => {
  const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND',
    OPENYIDA_AGENT_CORP_ID: 'test-corp', OPENYIDA_AGENT_USER_ID: 'test-user',
    OPENYIDA_AGENT_RUN_ID: 'test-run', OPENYIDA_AGENT_ATTEMPT_ID: 'test-attempt',
    OPENYIDA_AGENT_BASE_URL: 'https://platform.example.test', OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48) };
  const args = [kind, 'APP_BOUND', ...(kind === 'fields' ? [cubeCode] : []), '--json'];
  expect(assertManagedInvocation('report', args, { env })).toMatchObject({ appType: 'APP_BOUND' });
  expect(classifyManagedMutation('report', args)).toBeNull();
  expect(() => assertManagedInvocation('report', args.map(x => x === 'APP_BOUND' ? 'APP_OTHER' : x), { env }))
    .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
});
