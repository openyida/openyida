'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseArgs, execute } = require('../lib/app/analysis');
const { flattenCommandManifest } = require('../lib/core/command-manifest');
const { assertManagedInvocation } = require('../lib/agent/managed-run');

const TASK = 'abcdef01-2345-6789-abcd-ef0123456789';
const config = { version: 2, cubeCode: 'FORM_ORDERS', dimensions: [{ field: 'selectField_region_value', as: 'region' }],
  metrics: [{ field: 'numberField_amount', aggregation: 'SUM', as: 'amount' }],
  filters: [{ logicalOperator: 'OR', children: [{ field: 'numberField_amount', op: 'eq', values: [0] },
    { field: 'selectField_valid', op: 'eq', values: [false] }] }],
  orderBy: [{ by: 'region', direction: 'ASC' }], offset: 0, limit: 100, enabledCache: false };
const page = { continuePolling: false, rows: [{ region: null, amount: 0, valid: false }],
  columns: ['region', 'amount'], offset: 0, limit: 100, totalCount: 1 };
const pending = { continuePolling: true, taskId: TASK, retryAfterMs: 1000 };
const envelope = content => ({ success: true, content });
let dir, file;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-analysis-'));
  file = path.join(dir, 'query.json');
  fs.writeFileSync(file, JSON.stringify(config));
});
afterEach(() => {jest.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true });});
const args = (action, ...extra) => parseArgs([action, 'APP_TEST',
  ...(['validate', 'query', 'start', 'export'].includes(action) ? ['--config', file] : []), ...extra]);

function transport(handler) {
  const auth = { baseUrl: 'https://test.aliwork.com', corpId: 'corp-test', userId: 'user-test' };
  const calls = [];
  const invoke = method => jest.fn(async (endpoint, build, options) => {
    const params = build(auth);
    calls.push({ method, endpoint, params, options });
    return handler({ method, endpoint, params, options }, calls.length, auth);
  });
  return { client: { get: invoke('GET'), postForm: invoke('POST'), getAuthRef: () => auth }, calls, auth };
}

test.each([
  [], ['query', 'APP_TEST'], ['query', 'APP_TEST', '--config', 'a', '--config', 'b'],
  ['query', 'APP_TEST', '--config', 'a', '--wait'], ['query', 'APP_TEST', '--config', 'a', '--corp-id', 'other'],
  ['query', 'APP_TEST/other', '--config', 'a'], ['unknown', 'APP_TEST'],
  ['fields', 'APP_TEST'], ['fields', 'APP_TEST', '--cube-code', 'A,B'],
  ['sources', 'APP_TEST', '--size', '101'], ['sources', 'APP_TEST', '--page', '0'],
  ['start', 'APP_TEST', '--config', 'a', '--timeout', '1'],
  ['start', 'APP_TEST', '--config', 'a', '--wait', '--timeout', '301'],
  ['poll', 'APP_TEST', 'bad-id'], ['export', 'APP_TEST', '--config', 'a'],
].map(argv => [argv]))('rejects invalid or out-of-scope arguments: %j', argv => {
  expect(() => parseArgs(argv)).toThrow(expect.objectContaining({ code: 'ANALYSIS_ARGUMENT_INVALID' }));
});

test.each([
  null, [], { ...config, version: 1 }, { ...config, metrics: [] },
  { ...config, appType: 'APP_OTHER' }, { ...config, corpId: 'other' }, { ...config, namespaceCode: 'APP_OTHER' },
])('invalid configs fail before a request: %j', value => {
  fs.writeFileSync(file, JSON.stringify(value));
  const t = transport(() => envelope(page));
  return expect(execute(args('query'), t)).rejects.toMatchObject({ code: 'ANALYSIS_CONFIG_INVALID' })
    .then(() => {expect(t.calls).toEqual([]);});
});

test('capabilities returns the server contract, not local assumed capabilities', async () => {
  const content = { supportedVersions: [2], nativeQuery: { taskTtlSeconds: 300 } };
  const t = transport(() => envelope(content));
  expect(await execute(args('capabilities'), t)).toMatchObject({ success: true, result: content });
  expect(t.calls[0]).toMatchObject({ method: 'GET', endpoint: '/APP_TEST/query/programmableDataCard/capabilities.json' });
});

test('sources keeps native paging and uses application-scoped YIDA_FORM sources', async () => {
  const content = { data: [{ code: 'FORM_ORDERS', name: '订单', cubeSource: 'YIDA_FORM' }], totalCount: 7, currentPage: 2 };
  for (const response of [content, envelope(content)]) {
    const t = transport(() => response);
    const result = await execute(args('sources', '--search', '订单', '--page', '2', '--size', '3'), t);
    expect(result.result).toEqual(content);
    expect(result.sources).toEqual([{ cubeCode: 'FORM_ORDERS', name: '订单', cubeSource: 'YIDA_FORM' }]);
    expect(t.calls[0]).toMatchObject({ method: 'GET', endpoint: '/alibaba/web/APP_TEST/visual/datasetRpc/searchCubeList.json',
      params: { keywords: '订单', pageIndex: 2, pageSize: 3, cubeSource: 'YIDA_FORM' } });
  }
});

test('fields preserves the tree and finds nested physical fields without inventing codes', async () => {
  const tree = [{ cubeCode: 'FORM_ORDERS', children: [
    { label: '日期', children: [{ fieldCode: 'dateField_time', timeGrain: 'MONTH' }, { fieldCode: 'dateField_time', timeGrain: 'DAY' }] },
    { fieldCode: 'selectField_region_value', dataType: 'STRING', isDimension: false },
    { isDimension: true, children: [{ fieldCode: 'linkedSecret' }] },
    { cubeCode: 'FORM_OTHER', children: [{ fieldCode: 'foreign' }] },
  ] }];
  const t = transport(() => envelope(tree));
  const result = await execute(args('fields', '--cube-code', 'FORM_ORDERS'), t);
  expect(result.result).toEqual(tree);
  expect(result.fields.map(field => field.fieldCode)).toEqual(['dateField_time', 'dateField_time', 'selectField_region_value']);
  expect(result.fields[0].timeGrain).toBe('MONTH');
  expect(t.calls[0]).toMatchObject({ endpoint: '/alibaba/web/APP_TEST/visual/datasetRpc/getSimpleCubeModelList.json',
    params: { cubeCodes: 'FORM_ORDERS', cubeTenantId: 'corp-test', combinedMode: false } });
});

test.each(['validate', 'query'])('%s preserves filters, booleans, zeroes and native output', async action => {
  const t = transport(() => envelope(action === 'validate' ? { version: 2, columns: page.columns } : page));
  const result = await execute(args(action), t);
  expect(t.calls).toHaveLength(1);
  expect(t.calls[0].endpoint).toBe(`/APP_TEST/query/programmableDataCard/${action}.json`);
  expect(JSON.parse(t.calls[0].params.config)).toEqual(config);
  if (action === 'query') {expect(result.result).toEqual(page);}
});

test('an omitted total remains unknown instead of being inferred from one page', async () => {
  const withoutTotal = { ...page };
  delete withoutTotal.totalCount;
  const t = transport(() => envelope(withoutTotal));
  expect((await execute(args('query'), t)).result).toMatchObject({ rows: page.rows, totalCount: null });
});

test.each(['query', 'validate', 'start', 'poll', 'export'])('%s preserves platform failures without retries or output', async action => {
  const t = transport(() => ({ success: false, errorCode: 'NO_PERMISSION', errorMsg: 'field denied' }));
  const output = path.join(dir, 'output.csv');
  await expect(execute(args(action, ...(action === 'poll' ? [TASK] : action === 'export' ? ['--output', output] : [])), t))
    .rejects.toMatchObject({ code: 'ANALYSIS_API_ERROR', details: { platformErrorCode: 'NO_PERMISSION' } });
  expect(t.calls).toHaveLength(1);
  expect(fs.existsSync(output)).toBe(false);
});

test('start can return immediately or return a resumable task without waiting', async () => {
  for (const result of [page, pending]) {
    const t = transport(() => envelope(result));
    expect((await execute(args('start'), t)).result).toEqual(result);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0].endpoint).toBe('/APP_TEST/query/programmableDataCard/queryAsync.json');
  }
});

test('wait uses serial polls and server intervals without restarting the query', async () => {
  let clock = 0;
  const t = transport((_request, count) => envelope(count < 3 ? pending : page));
  const sleep = jest.fn(async ms => {clock += ms;});
  const result = await execute(args('start', '--wait', '--timeout', '5'), { ...t, now: () => clock, sleep });
  expect(result.result).toEqual(page);
  expect(t.calls.map(call => call.endpoint)).toEqual([
    '/APP_TEST/query/programmableDataCard/queryAsync.json', '/APP_TEST/query/programmableDataCard/poll.json',
    '/APP_TEST/query/programmableDataCard/poll.json',
  ]);
  expect(t.calls.slice(1).map(call => call.params.taskId)).toEqual([TASK, TASK]);
  expect(sleep.mock.calls).toEqual([[1000], [1000]]);
});

test('timeout preserves the task and makes no query restart', async () => {
  let clock = 0;
  const t = transport(() => envelope(pending));
  await expect(execute(args('start', '--wait', '--timeout', '1'), { ...t, now: () => clock, sleep: async ms => {clock += ms;} }))
    .rejects.toMatchObject({ code: 'ANALYSIS_TIMEOUT', details: { taskId: TASK, appType: 'APP_TEST' } });
  expect(t.calls).toHaveLength(1);
});

test('poll resumes the supplied task and rejects a substituted task id', async () => {
  const t = transport(() => envelope({ ...pending, taskId: '11111111-1111-1111-1111-111111111111' }));
  await expect(execute(args('poll', TASK), t)).rejects.toMatchObject({ code: 'ANALYSIS_RESPONSE_INVALID' });
  expect(t.calls[0].params.taskId).toBe(TASK);
});

test('poll can finish a saved task and retains its id on a later platform failure', async () => {
  const t = transport(() => envelope(page));
  expect((await execute(args('poll', TASK), t)).result).toEqual(page);
  expect(t.calls[0]).toMatchObject({ params: { taskId: TASK }, options: { silentStatus: true } });
  let clock = 0;
  const failure = transport((_request, count) => count === 1 ? envelope(pending) : { success: false, errorCode: 'TASK_EXPIRED', errorMsg: 'expired' });
  await expect(execute(args('start', '--wait'), { ...failure, now: () => clock, sleep: async ms => {clock += ms;} }))
    .rejects.toMatchObject({ code: 'ANALYSIS_API_ERROR', details: { taskId: TASK, appType: 'APP_TEST', platformErrorCode: 'TASK_EXPIRED' } });
  expect(failure.calls).toHaveLength(2);
});

test.each([{}, { success: true, content: {} }, { success: true, content: { ...page, columns: undefined } }])(
  'query rejects incomplete server responses instead of presenting an empty success', async response => {
    await expect(execute(args('query'), transport(() => response))).rejects.toMatchObject({ isCliError: true });
  });

test('an organization or account switch stops polling before another request', async () => {
  const t = transport(() => envelope(pending));
  await expect(execute(args('start', '--wait'), { ...t, sleep: async () => {t.auth.userId = 'other';} }))
    .rejects.toMatchObject({ code: 'ANALYSIS_IDENTITY_CHANGED' });
  expect(t.calls).toHaveLength(1);
});

const csv = { fileName: 'analysis.csv', mimeType: 'text/csv;charset=utf-8', content: '\ufeff区域,金额\r\n北区,0\r\n', rowCount: 1, scope: 'filtered-result' };
test('export saves exactly the server CSV, keeps query scope and reports bytes', async () => {
  const output = path.join(dir, 'new.csv');
  const t = transport(() => envelope({ ...csv, fileName: '../../ignored.csv', appType: 'APP_OTHER' }));
  const result = await execute(args('export', '--output', output), t);
  expect(fs.readFileSync(output, 'utf8')).toBe(csv.content);
  expect(result).toMatchObject({ success: true, appType: 'APP_TEST', output, rowCount: 1, scope: 'filtered-result', bytes: Buffer.byteLength(csv.content) });
  expect(result).not.toHaveProperty('content');
  expect(JSON.parse(t.calls[0].params.config)).toEqual(config);
  expect(fs.existsSync(path.join(dir, '../../ignored.csv'))).toBe(false);
});

test('existing output is rejected before any platform request', async () => {
  const output = path.join(dir, 'old.csv');
  fs.writeFileSync(output, 'old');
  const t = transport(() => envelope(csv));
  await expect(execute(args('export', '--output', output), t)).rejects.toMatchObject({ code: 'ANALYSIS_OUTPUT_EXISTS' });
  expect(t.calls).toEqual([]);
  expect(fs.readFileSync(output, 'utf8')).toBe('old');
});

test('concurrent exports never overwrite an existing result', async () => {
  const output = path.join(dir, 'race.csv');
  const t = transport(() => envelope(csv));
  const results = await Promise.allSettled([execute(args('export', '--output', output), t), execute(args('export', '--output', output), t)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(result => result.status === 'rejected').reason.code).toBe('ANALYSIS_OUTPUT_EXISTS');
  expect(fs.readFileSync(output, 'utf8')).toBe(csv.content);
});

test.each([{ ...csv, rowCount: 10001 }, { ...csv, scope: 'current-page' }, { ...csv, content: 'x'.repeat(2097153) }])(
  'invalid or oversized export leaves no output', async response => {
    const output = path.join(dir, 'invalid.csv');
    await expect(execute(args('export', '--output', output), transport(() => envelope(response))))
      .rejects.toMatchObject({ code: 'ANALYSIS_RESPONSE_INVALID' });
    expect(fs.existsSync(output)).toBe(false);
  });

test('manifest, help and managed application scope cover every implemented action', () => {
  const entries = flattenCommandManifest().filter(entry => entry.id.startsWith('analysis.'));
  expect(entries).toHaveLength(8);
  for (const entry of entries) {
    const action = entry.path[1];
    const argv = [action, 'APP_BOUND', ...(action === 'poll' ? [TASK] : []),
      ...(['validate', 'query', 'start', 'export'].includes(action) ? ['--config', file] : []),
      ...(action === 'fields' ? ['--cube-code', 'FORM_ORDERS'] : []), ...(action === 'export' ? ['--output', 'new.csv'] : [])];
    const parsed = parseArgs(argv);
    const declared = entry.args.flatMap(arg => arg.builder_options || []);
    expect(argv.filter(arg => arg.startsWith('--')).every(arg => declared.includes(arg))).toBe(true);
    const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND',
      OPENYIDA_AGENT_CORP_ID: 'test-corp', OPENYIDA_AGENT_USER_ID: 'test-user',
      OPENYIDA_AGENT_RUN_ID: 'test-run', OPENYIDA_AGENT_ATTEMPT_ID: 'test-attempt',
      OPENYIDA_AGENT_BASE_URL: 'https://platform.example.test', OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48) };
    expect(() => assertManagedInvocation('analysis', argv, { env })).not.toThrow();
    expect(() => assertManagedInvocation('analysis', argv.map(arg => arg === 'APP_BOUND' ? 'APP_OTHER' : arg), { env }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
    expect(parsed.action).toBe(action);
  }
  const help = execFileSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'analysis', '--help'], {
    encoding: 'utf8', env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1' },
  });
  for (const entry of entries) {expect(help).toContain(entry.path.join(' '));}
  const index = require('../yida-skills/skills-index.json').skills.find(skill => skill.name === 'yida-analysis-query');
  expect(new Set(index.command_ids)).toEqual(new Set(entries.map(entry => entry.id)));
  const skill = fs.readFileSync(path.join(__dirname, '../yida-skills/skills/yida-analysis-query/SKILL.md'), 'utf8');
  for (const entry of entries) {expect(skill).toContain(`openyida ${entry.path.join(' ')}`);}
});
