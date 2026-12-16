'use strict';

const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const guide = read('yida-skills/skills/yida-report-to-custom-page/references/query-api.md');
const code = guide.match(/<!-- native-report-reader:start -->\s*```js\n([\s\S]*?)\n```/)[1];
const readNativeReport = new Function(code + '\nreturn readNativeReport;')();
const binding = { appType: 'APP_CURRENT', reportId: 'REPORT-CURRENT', prdId: 135,
  cid: 'node_actual', componentClassName: 'YoushuTable', dataSetKey: 'table',
  cname: '按区域统计', timezone: 'GMT+8' };
const context = { filterValueMap: { 'filter-source': ['东区'] }, paging: { start: 0, limit: 100 }, orderByList: [] };

afterEach(() => { jest.useRealTimers(); });

test('native reader keeps the actual binding, query context and zero/false/null values', async () => {
  const content = { data: [[0, false, null]], meta: [{ alias: 'actual-output' }] };
  const request = jest.fn().mockResolvedValue({ success: true, content });
  expect(await readNativeReport(binding, context, request)).toBe(content);
  const call = request.mock.calls[0][0];
  expect(call.url).toBe('/alibaba/web/APP_CURRENT/visual/visualizationDataRpc/getDataAsync.json');
  expect(call.method).toBe('POST');
  expect(call.data).toMatchObject({ pageName: 'report', pageId: binding.reportId, prdId: 135,
    cid: binding.cid, componentClassName: 'YoushuTable', dataSetKey: 'table', enabledCache: 'false' });
  expect(JSON.parse(call.data.queryContext)).toEqual(context);
  expect(request).toHaveBeenCalledTimes(1);
});

test('each component keeps its own dataset and native filter keys', async () => {
  const request = jest.fn().mockResolvedValue({ content: { data: [] } });
  await readNativeReport(binding, context, request);
  await readNativeReport({ ...binding, cid: 'node_indicator', dataSetKey: 'youshuData', componentClassName: 'YoushuSimpleIndicatorCard' },
    { ...context, filterValueMap: { 'other-filter': ['北区'] } }, request, { enabledCache: true });
  expect(request.mock.calls[1][0].data).toMatchObject({ cid: 'node_indicator', dataSetKey: 'youshuData', enabledCache: 'true' });
  expect(JSON.parse(request.mock.calls[1][0].data.queryContext).filterValueMap).toEqual({ 'other-filter': ['北区'] });
  expect(context.filterValueMap).toEqual({ 'filter-source': ['东区'] });
});

test('polls serially with native traceId until complete', async () => {
  jest.useFakeTimers();
  const request = jest.fn()
    .mockResolvedValueOnce({ content: { continuePolling: true, traceId: 'trace-native' } })
    .mockResolvedValueOnce({ content: { continuePolling: true, traceId: 'trace-native' } })
    .mockResolvedValueOnce({ content: { data: [[42]] } });
  const result = readNativeReport(binding, context, request, { pollingDelayMs: 30, timeoutMs: 300 });
  await jest.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(30);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0]).toEqual({
    url: '/alibaba/web/APP_CURRENT/visual/visualizationDataRpc/getCacheData.json',
    method: 'POST', data: { traceId: 'trace-native' },
  });
  await jest.advanceTimersByTimeAsync(30);
  expect(await result).toEqual({ data: [[42]] });
  expect(request).toHaveBeenCalledTimes(3);
  expect(jest.getTimerCount()).toBe(0);
});

test('does not overlap cache requests when a poll is still pending', async () => {
  jest.useFakeTimers();
  let finish;
  const request = jest.fn().mockResolvedValueOnce({ content: { continuePolling: true, traceId: 'trace' } })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const result = readNativeReport(binding, context, request, { pollingDelayMs: 10, timeoutMs: 300 });
  await jest.advanceTimersByTimeAsync(50);
  expect(request).toHaveBeenCalledTimes(2);
  finish({ content: { data: [] } });
  expect(await result).toEqual({ data: [] });
});

test.each([
  { success: false, errorMsg: '没有源报表访问权限' },
  { __needLogin: true }, { __csrfExpired: true }, null,
])('surfaces native envelope failures instead of returning empty data: %j', async response => {
  const request = jest.fn().mockResolvedValue(response);
  await expect(readNativeReport(binding, context, request)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
});

test('surfaces request failures without silently restarting the query', async () => {
  const request = jest.fn().mockRejectedValue(new Error('network failed'));
  await expect(readNativeReport(binding, context, request)).rejects.toThrow('network failed');
  expect(request).toHaveBeenCalledTimes(1);
});

test('pending response without traceId fails before polling', async () => {
  const request = jest.fn().mockResolvedValue({ content: { continuePolling: true } });
  await expect(readNativeReport(binding, context, request)).rejects.toThrow('缺少轮询标识');
  expect(request).toHaveBeenCalledTimes(1);
});

test('deadline covers an in-flight request and cleans up the timer', async () => {
  jest.useFakeTimers();
  const request = jest.fn().mockImplementation(() => new Promise(() => {}));
  const assertion = expect(readNativeReport(binding, context, request, { timeoutMs: 20 })).rejects.toThrow('等待超时');
  await jest.advanceTimersByTimeAsync(20);
  await assertion;
  expect(jest.getTimerCount()).toBe(0);
});

test('deadline stops a pending poll without starting another query', async () => {
  jest.useFakeTimers();
  const request = jest.fn().mockResolvedValue({ content: { continuePolling: true, traceId: 'trace' } });
  const assertion = expect(readNativeReport(binding, context, request, { timeoutMs: 20, pollingDelayMs: 30 })).rejects.toThrow('等待超时');
  await jest.advanceTimersByTimeAsync(20);
  await assertion;
  expect(request).toHaveBeenCalledTimes(1);
});

test('ignores a response after the effect has become stale', async () => {
  let current = true, finish;
  const request = jest.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const result = readNativeReport(binding, context, request, { isCurrent: () => current });
  await Promise.resolve();
  current = false;
  finish({ content: { data: [[999]] } });
  await expect(result).rejects.toThrow('查询条件已变化');
});

test('does not send a request for an already invalidated effect', async () => {
  const request = jest.fn();
  await expect(readNativeReport(binding, context, request, { isCurrent: () => false })).rejects.toThrow('查询条件已变化');
  expect(request).not.toHaveBeenCalled();
});

test.each([{ timeoutMs: 0 }, { timeoutMs: Infinity }, { pollingDelayMs: -1 }])('rejects invalid waiting settings: %j', async options => {
  await expect(readNativeReport(binding, context, jest.fn(), options)).rejects.toThrow('等待时间必须是正数');
});

test('route metadata separates reusing source report data from card queries and report creation', () => {
  const scenarios = JSON.parse(read('scripts/eval/scenarios/routing-report-to-custom-page.json'));
  const registry = JSON.parse(read('yida-skills/skills-index.json'));
  for (const scenario of scenarios) {
    expect(registry.skills.some(skill => skill.name === scenario.expectedSkill)).toBe(true);
  }
  const skill = registry.skills.find(item => item.name === 'yida-report-to-custom-page');
  expect(skill.category).toBe('yida-skills/analytics');
  expect(skill.command_ids).not.toContain('create-report');
  for (const consumer of ['yida-report', 'yida-chart', 'yida-rechart', 'yida-canvas-custom-page', 'yida-dashboard', 'yida-app', 'yida-programmable-card']) {
    expect(read(`yida-skills/skills/${consumer}/SKILL.md`)).toContain('yida-report-to-custom-page');
  }
});
