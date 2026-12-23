/* eslint-env browser */
'use strict';
const { projectRequire } = require('./helpers/code-app');

const path = require('path');
const React = projectRequire('react');
const { act } = React;
const { createRoot } = projectRequire('react-dom/client');
const { JSDOM } = require('jsdom');
let lib, dom, root, latest;
const config = { version: 2, cubeCode: 'REAL_CUBE', dimensions: [{ field: 'channel', as: 'channel' }],
  metrics: [{ field: 'amount', as: 'amount', aggregation: 'SUM' }], limit: 2,
  filters: [{ logicalOperator: 'OR', children: [{ field: 'channel', op: 'eq', values: [false] }, { field: 'channel', op: 'eq', values: [0] }] }] };
const source = (appType = 'APP_SOURCEA', extra = {}) => ({ appType, config: { ...config }, ...extra });
const result = (value = 'fresh', totalCount = 5) => ({ rows: [{ channel: value, amount: 0 }], offset: 0, limit: 2, totalCount });
const caps = { supportedVersions: [2], nativeQuery: { taskTtlSeconds: 300 }, export: { path: 'bounded-export' } };
function fixture(overrides = {}) {
  const report = { capabilities: jest.fn(async () => caps), queryResult: jest.fn(async () => result()),
    startQuery: jest.fn(async () => ({ continuePolling: true, taskId: 'real-task', retryAfterMs: 1000 })),
    poll: jest.fn(async () => result('completed')), export: jest.fn(), ...overrides };
  return { report, runtime: { version: 1, context: { codeAppType: 'APP_CODE', organization: { id: 'org' }, user: { id: 'viewer' }, locale: 'zh_CN', environment: 'test', buildId: 'build' }, platform: { report } } };
}
function Harness({ value, name = 'first' }) { latest[name] = lib.useAnalysisQuery(value); return React.createElement('span', null, latest[name].status); }
async function render(runtime, value, second) {
  await act(async () => { root.render(React.createElement(lib.CodeAppProvider, { runtime },
    React.createElement(Harness, { key: 'first', value }), second ? React.createElement(Harness, { key: 'second', name: 'second', value: second }) : null)); });
}
beforeAll(async () => {
  const scaffold = path.resolve(__dirname, '../lib/code-workspace/scaffold/src');
  const code = await projectRequire('esbuild-wasm').build({ stdin: { resolveDir: scaffold, loader: 'tsx', contents: `
    export { CodeAppProvider } from './code-app/provider'; export * from './code-app/report';
    export * from './code-app/report/client'; export { createCodeApp } from './code-app/utils';
    export { createLifetime } from './code-app/lifecycle'; export { AnalysisCard, AnalysisChart, AnalysisMetric } from './components/analysis';
  ` }, alias: { '@': scaffold }, bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'] });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code.outputFiles[0].text)(module, module.exports, projectRequire);
  lib = module.exports;
});
beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><head></head><body><div id="test"></div></body></html>', { url: 'https://test.local/', pretendToBeVisual: true });
  global.window = dom.window; global.document = dom.window.document;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.ResizeObserver = class { observe() {} disconnect() {} };
  dom.window.ResizeObserver = global.ResizeObserver;
  global.MutationObserver = dom.window.MutationObserver;
  global.requestAnimationFrame = callback => setTimeout(callback, 0);
  global.cancelAnimationFrame = clearTimeout;
  latest = {}; root = createRoot(document.getElementById('test'));
});
afterEach(async () => {
  await act(async () => root.unmount()); dom.window.close();
  delete global.window; delete global.document; delete global.ResizeObserver; delete global.MutationObserver;
  delete global.requestAnimationFrame; delete global.cancelAnimationFrame; delete global.IS_REACT_ACT_ENVIRONMENT;
});

test('rows and nested filter/drill semantics preserve zero, false and null', () => {
  expect(lib.normalizeAnalysisRows([[0, null]], ['channel', 'amount'])).toEqual([{ channel: 0, amount: null }]);
  expect(() => lib.normalizeAnalysisRows([[1]], ['a', 'b'])).toThrow();
  expect(() => lib.normalizeAnalysisRows([{ wrong: 1 }], ['required'])).toThrow();
  for (const value of [0, false]) {expect(lib.buildAnalysisSelectionFilters({ dimension: config.dimensions[0], value })).toEqual([{ field: 'channel', op: 'eq', values: [value] }]);}
  expect(lib.buildAnalysisSelectionFilters({ dimension: config.dimensions[0], value: null })).toEqual([{ field: 'channel', op: 'isNull', values: [] }]);
  const next = lib.buildAnalysisDrillQuery({ ...config, offset: 20, orderBy: [{ by: 'channel', direction: 'DESC' }] },
    [config.dimensions[0], { field: 'region', as: 'region' }], [{ dimension: config.dimensions[0], value: false }]);
  expect(next.filters).toEqual([...config.filters, { field: 'channel', op: 'eq', values: [false] }]);
  expect(next.offset).toBe(0); expect(next.orderBy).toEqual([]);
});

test('UTC date groups produce exact half-open boundaries and reject normalized invalid dates', () => {
  const filter = (value, timeGrain) => lib.buildAnalysisSelectionFilters({ dimension: { field: 'created', as: 'month', timeGrain }, value });
  expect(filter('202402', 'MONTH').map(f => f.values[0])).toEqual(['2024-02-01 00:00:00', '2024-03-01 00:00:00']);
  expect(filter('2024-02-29', 'DAY').map(f => f.values[0])).toEqual(['2024-02-29 00:00:00', '2024-03-01 00:00:00']);
  expect(filter('20241103 01', 'HOUR').map(f => f.values[0])).toEqual(['2024-11-03 01:00:00', '2024-11-03 02:00:00']);
  expect(() => filter('20230229', 'DAY')).toThrow(); expect(() => filter('202413', 'MONTH')).toThrow();
});

test('query results keep real pagination; changed page and drill send server conditions', async () => {
  const f = fixture(); const value = source('APP_SOURCEA', { drillDimensions: [{ field: 'region', as: 'region' }] });
  await render(f.runtime, value);
  expect(latest.first.result.totalCount).toBe(5); expect(latest.first.rows[0].amount).toBe(0);
  await act(async () => latest.first.setPage(2));
  expect(f.report.queryResult.mock.calls.at(-1)[0]).toMatchObject({ appType: 'APP_SOURCEA', config: { offset: 2, orderBy: [{ by: 'channel', direction: 'ASC' }] } });
  await act(async () => latest.first.select({ channel: false, amount: 0 }));
  expect(f.report.queryResult.mock.calls.at(-1)[0].config).toMatchObject({ offset: 0, dimensions: [{ field: 'region', as: 'region' }], filters: [...config.filters, { field: 'channel', op: 'eq', values: [false] }] });
  await act(async () => latest.first.back(0)); expect(latest.first.path).toEqual([]);
  await act(async () => latest.first.refresh()); expect(f.report.queryResult.mock.calls.at(-1)[0].config.enabledCache).toBe(false);
});

test('source app and filters identify each request; stale completions cannot overwrite a new source', async () => {
  let finish;
  const f = fixture({ queryResult: jest.fn(p => p.appType === 'APP_SOURCEA' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(result('new-app'))) });
  await render(f.runtime, source()); const oldSignal = f.report.queryResult.mock.calls[0][0].signal;
  await render(f.runtime, source('APP_SOURCEB'));
  expect(oldSignal.aborted).toBe(true); expect(latest.first.rows[0].channel).toBe('new-app');
  await act(async () => finish(result('old-app'))); expect(latest.first.rows[0].channel).toBe('new-app');
  expect(latest.first.path).toEqual([]);
});

test('cards own their requests and unmount cancellation independently', async () => {
  const f = fixture({ queryResult: jest.fn(() => new Promise(() => {})) });
  await render(f.runtime, source(), source('APP_SOURCEB'));
  const signals = f.report.queryResult.mock.calls.map(([p]) => p.signal);
  await render(f.runtime, source()); expect(signals[1].aborted).toBe(true); expect(signals[0].aborted).toBe(false);
  await act(async () => root.unmount()); root = createRoot(document.getElementById('test'));
  expect(signals[0].aborted).toBe(true);
});

test('async mode never polls itself; explicit task checks retain ownership and normalize completion', async () => {
  const f = fixture(); await render(f.runtime, source('APP_SOURCEA', { mode: 'async' }));
  expect(latest.first.status).toBe('pending'); expect(f.report.poll).not.toHaveBeenCalled();
  await act(async () => latest.first.checkTask());
  expect(f.report.poll.mock.calls[0][0]).toMatchObject({ appType: 'APP_SOURCEA', taskId: 'real-task' });
  expect(latest.first.status).toBe('success'); expect(latest.first.rows[0].channel).toBe('completed');
  expect(f.report.startQuery).toHaveBeenCalledTimes(1);
});

test('missing host ability and real query failures stay errors, never empty successes', async () => {
  const f = fixture({ capabilities: undefined }); await render(f.runtime, source());
  expect(latest.first.error.code).toBe('CODE_APP_CAPABILITY_UNAVAILABLE'); expect(f.report.queryResult).not.toHaveBeenCalled();
  const denied = Object.assign(new Error('权限不足'), { code: 'HTTP_403' });
  const second = fixture({ queryResult: jest.fn(async () => { throw denied; }) });
  await render(second.runtime, source()); expect(latest.first.status).toBe('error'); expect(latest.first.error).toBe(denied);
  expect(latest.first.result).toBeUndefined();
});

test('current-page CSV preserves values and has a separate scope from server export', () => {
  const file = lib.currentResultCsv({ ...result(), rows: [{ channel: '=danger', amount: 0 }, { channel: false, amount: null }] }, config);
  expect(file.scope).toBe('current-page'); expect(file.content).toContain('"\'=danger","0"'); expect(file.content).toContain('"false",""');
  expect(() => lib.normalizeReportResult({ ...result(), totalCount: NaN }, config)).toThrow('分页');
});

test('fixed CDN loader deduplicates, rejects network failures and can retry the failed URL', async () => {
  const a = lib.loadAnalysisCharts(false, dom.window), b = lib.loadAnalysisCharts(false, dom.window);
  expect(document.querySelectorAll('script')).toHaveLength(1);
  const failure = Promise.allSettled([a, b]); document.querySelector('script').dispatchEvent(new dom.window.Event('error'));
  expect((await failure).every(r => r.status === 'rejected')).toBe(true); expect(document.querySelectorAll('script')).toHaveLength(0);
  const retry = lib.loadAnalysisCharts(false, dom.window);
  dom.window.echarts = { version: '5.6.0', init: jest.fn() };
  document.querySelector('script').dispatchEvent(new dom.window.Event('load'));
  expect(await retry).toBe(dom.window.echarts);
  expect([...document.querySelectorAll('script')].every(s => !s.src.includes('react'))).toBe(true);
});

test('chart consumes the instance theme, resizes and disposes on unmount', async () => {
  const chart = { setOption: jest.fn(), resize: jest.fn(), dispose: jest.fn(), on: jest.fn(), off: jest.fn() };
  dom.window.echarts = { version: '5.6.0', init: jest.fn(() => chart) };
  const f = fixture();
  await act(async () => root.render(React.createElement(lib.CodeAppProvider, { runtime: f.runtime, tokens: { primary: '#2563eb' } },
    React.createElement(lib.AnalysisChart, { option: { series: [] } }))));
  expect(chart.setOption).toHaveBeenCalled(); expect(dom.window.echarts.init).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount()); root = createRoot(document.getElementById('test'));
  expect(chart.dispose).toHaveBeenCalledTimes(1); expect(chart.off).toHaveBeenCalledWith('click');
});

test('chart uses live DPR and rebuilds its backing store after a display density change', async () => {
  const first = { setOption: jest.fn(), resize: jest.fn(), dispose: jest.fn(), on: jest.fn(), off: jest.fn() };
  const second = { setOption: jest.fn(), resize: jest.fn(), dispose: jest.fn(), on: jest.fn(), off: jest.fn() };
  const init = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  dom.window.echarts = { version: '5.6.0', init };
  Object.defineProperty(dom.window, 'devicePixelRatio', { value: 2, writable: true });
  const onSelect = jest.fn(), raw = { category: 'zero', value: 0 };
  await act(async () => root.render(React.createElement(lib.CodeAppProvider, { runtime: fixture().runtime },
    React.createElement(lib.AnalysisChart, { option: { series: [] }, onSelect }))));
  expect(init.mock.calls[0][2]).toEqual({ devicePixelRatio: 2 });
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('resize')));
  expect(init).toHaveBeenCalledTimes(1); expect(first.resize).toHaveBeenCalled();
  dom.window.devicePixelRatio = 1.5;
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('resize')));
  expect(first.dispose).toHaveBeenCalledTimes(1); expect(first.off).toHaveBeenCalledWith('click');
  expect(init.mock.calls[1][2]).toEqual({ devicePixelRatio: 1.5 });
  expect(second.setOption).toHaveBeenCalled();
  second.on.mock.calls[0][1]({ data: { raw } }); expect(onSelect).toHaveBeenCalledWith(raw);
  await act(async () => root.unmount()); root = createRoot(document.getElementById('test'));
  dom.window.devicePixelRatio = 3;
  dom.window.dispatchEvent(new dom.window.Event('resize'));
  expect(init).toHaveBeenCalledTimes(2); expect(second.dispose).toHaveBeenCalledTimes(1);
});

test('manual pending request is aborted when its card unmounts', async () => {
  const f = fixture({ poll: jest.fn(() => new Promise(() => {})) });
  await render(f.runtime, source('APP_SOURCEA', { mode: 'async' }));
  await act(async () => { void latest.first.checkTask(); });
  const signal = f.report.poll.mock.calls[0][0].signal;
  await act(async () => root.unmount()); root = createRoot(document.getElementById('test'));
  expect(signal.aborted).toBe(true);
});

test('wordcloud loads after ECharts from the company CDN and version conflicts are not overwritten', async () => {
  dom.window.echarts = { version: '5.5.0', init: jest.fn() };
  await expect(lib.loadAnalysisCharts(false, dom.window)).rejects.toThrow('版本');
  expect(document.querySelectorAll('script')).toHaveLength(0);
  delete dom.window.echarts;
  const pending = lib.loadAnalysisCharts(true, dom.window);
  expect(document.querySelectorAll('script')).toHaveLength(1);
  expect(document.querySelector('script').src).toBe('https://g.alicdn.com/code/lib/echarts/5.6.0/echarts.min.js');
  dom.window.echarts = { version: '5.6.0', init: jest.fn() };
  document.querySelector('script').dispatchEvent(new dom.window.Event('load'));
  await Promise.resolve(); await Promise.resolve();
  const scripts = [...document.querySelectorAll('script')];
  expect(scripts).toHaveLength(2);
  expect(scripts.at(-1).src).toBe('https://g.alicdn.com/code/lib/echarts-wordcloud/2.1.0/echarts-wordcloud.min.js');
  expect(scripts.every(script => new URL(script.src).hostname === 'g.alicdn.com')).toBe(true);
  dom.window['echarts-wordcloud'] = {};
  scripts.at(-1).dispatchEvent(new dom.window.Event('load'));
  await expect(pending).resolves.toBe(dom.window.echarts);
});


test('an aggregate without dimensions never invents a drill dimension', async () => {
  const f = fixture(); await render(f.runtime, source('APP_SOURCEA', { config: { ...config, dimensions: [] }, drillDimensions: [{ field: 'region', as: 'region' }, { field: 'channel', as: 'channel' }] }));
  expect(latest.first.canDrill).toBe(false);
  await act(async () => latest.first.select({ amount: 0 }));
  expect(f.report.queryResult).toHaveBeenCalledTimes(1);
});

test('a broken authored card is isolated from its sibling metric', async () => {
  const f = fixture(); const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => root.render(React.createElement(lib.CodeAppProvider, { runtime: f.runtime },
      React.createElement(lib.AnalysisCard, { title: '失败卡片', source: source(), children: () => { throw new Error('authored content failed'); } }),
      React.createElement(lib.AnalysisMetric, { title: '独立指标', value: 0 }))));
    expect(document.body.textContent).toContain('失败卡片渲染失败');
    expect(document.body.textContent).toContain('独立指标'); expect(document.querySelector('.mc-value').textContent.trim()).toBe('0');
  } finally {logged.mockRestore();}
});

test.each([5, null])('aggregate cards ignore stale detail bindings and retain data/export actions (total %s)', async total => {
  const retiredCall = jest.fn();
  const f = fixture({
    capabilities: jest.fn(async () => ({ ...caps, details: { queryPath: 'removed' } })),
    queryResult: jest.fn(async () => result('zero', total)), queryDetails: retiredCall,
  });
  dom.window.echarts = { version: '5.6.0', init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {}, off() {} }) };
  await act(async () => root.render(React.createElement(lib.CodeAppProvider, { runtime: f.runtime },
    React.createElement(lib.AnalysisCard, { title: '真实汇总', source: source(),
      detailSource: { formUuid: 'FORM-real' }, onSelect() {} }))));
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label);
  await act(async () => button('数据').click());
  expect(document.querySelector('table').textContent).toContain('zero');
  expect(document.querySelector('table').textContent).toContain('0');
  expect(button('选择')).toBeDefined();
  await act(async () => button('选择').click());
  expect(document.querySelector('[aria-label="导出当前页结果"]')).not.toBeNull();
  expect(button('导出筛选范围汇总')).toBeDefined();
  expect(document.body.textContent).not.toContain('查看明细');
  expect(lib.createReport(f.runtime, lib.createLifetime()).queryDetails).toBeUndefined();
  expect(retiredCall).not.toHaveBeenCalled();
});

test('data view exposes keyboard-operable drill actions even for a zero-valued group', async () => {
  const chart = { setOption() {}, resize() {}, dispose() {}, on() {}, off() {} };
  dom.window.echarts = { version: '5.6.0', init: () => chart };
  const f = fixture({ queryResult: jest.fn(async p => ({ ...result(), rows: p.config.dimensions[0].as === 'region' ? [{ region: '华东', amount: 0 }] : [{ channel: 'zero', amount: 0 }] })) });
  await act(async () => root.render(React.createElement(lib.CodeAppProvider, { runtime: f.runtime },
    React.createElement(lib.AnalysisCard, { title: '零值可下钻', source: source('APP_SOURCEA', { drillDimensions: [{ field: 'region', as: 'region' }] }) }))));
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label);
  await act(async () => button('数据').click());
  expect(document.querySelector('table').textContent).toContain('zero');
  expect(button('下钻')).toBeDefined();
  await act(async () => button('下钻').click());
  expect(f.report.queryResult.mock.calls.at(-1)[0].config).toMatchObject({ offset: 0, dimensions: [{ field: 'region', as: 'region' }], filters: [...config.filters, { field: 'channel', op: 'eq', values: ['zero'] }] });
  expect(document.body.textContent).toContain('华东');
});
