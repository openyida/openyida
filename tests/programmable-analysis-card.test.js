'use strict';
const fs = require('fs');
const path = require('path');
const React = { createElement: (type, props, ...children) => ({ type, props, children }), useState: () => [true, () => {}] };
const find = (node, type) => Array.isArray(node) ? node.flatMap(child => find(child, type)) :
  !node || typeof node !== 'object' ? [] : [...(node.type === type ? [node] : []), ...find(node.children || [], type)];
const { compileCanvasLocal } = require('../lib/app/canvas-compile');
const { buildChartNode } = require('../lib/report/chart-builder');
const { validateChartConfigDetailed } = require('../lib/report/validation');

test('metric component distinguishes zero, unknown, failure and a real target', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/yida-custom-chart-comp/analysis-metric.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const Metric = new Function('window', runtimeCode + '; return YidaComp;')({ React });
  const value = tree => find(tree, 'div').find(node => node.props?.className === 'mc-value').children[0];
  expect(value(Metric({ value: 0 }))).toBe('0');
  expect(value(Metric({}))).toBe('—');
  expect(find(Metric({ value: 20, target: 0 }), 'progress')).toHaveLength(0);
  expect(find(Metric({ value: 120, target: 100 }), 'progress')[0].props.value).toBe(100);
  expect(find(Metric({ value: 20, error: 'denied' }), 'div')).toHaveLength(0);
});

test('metric comparisons distinguish direction from whether the change is favorable', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/yida-custom-chart-comp/analysis-metric.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const Metric = new Function('window', runtimeCode + '; return YidaComp;')({ React });
  const badge = tree => find(tree, 'span').find(node => node.props?.className?.startsWith('mc-badge'));
  expect(badge(Metric({ value: 8, baseline: 10, higherIsBetter: false })).props).toMatchObject({
    className: 'mc-badge positive', 'aria-label': '较上期下降 20.0%',
  });
  expect(badge(Metric({ value: 12, baseline: 10 })).props.className).toBe('mc-badge neutral');
  expect(badge(Metric({ value: 10.001, baseline: 10 })).props['aria-label']).toBe('较上期持平 0.0%');
  expect(badge(Metric({ value: 12, baseline: 0, delta: 0.25 }))).toBeUndefined();
  expect(badge(Metric({ delta: 0.25 }))).toBeUndefined();
  const svg = find(Metric({ value: 12, series: [0, 4, 12], emphasis: true }), 'svg');
  expect(svg.map(node => node.props.className)).toEqual(['mc-spark', 'mc-decoration']);
});

test('chart component exposes original rows for range and selection without modifying source data', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/yida-custom-chart-comp/analysis-chart.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const Brush = () => null; const Bar = () => null;
  const react = { ...React, useEffect() {}, useMemo: fn => fn(), useState: initial => [initial, () => {}] };
  const Chart = new Function('window', runtimeCode + '; return YidaComp;')({ React: react, Recharts: { Brush, Bar } });
  const rows = Object.freeze([Object.freeze({ label: 'Jan', value: 10 }), Object.freeze({ label: 'Feb', value: 20 })]);
  const onRangeChange = jest.fn(); const onSelect = jest.fn();
  const tree = Chart({ rows, onRangeChange, range: { startIndex: 0, endIndex: 1 } });
  find(tree, Brush)[0].props.onChange({ startIndex: 1, endIndex: 99 });
  expect(onRangeChange).toHaveBeenCalledWith({ startIndex: 1, endIndex: 1 }, [rows[1]]);
  find(tree, 'button').find(node => node.children.includes('重置区间')).props.onClick();
  expect(onRangeChange).toHaveBeenLastCalledWith(null, rows);
  find(Chart({ rows, kind: 'ranking', onSelect }), Bar)[0].props.onClick({ payload: { raw: rows[0] } });
  expect(onSelect).toHaveBeenCalledWith(rows[0]);
});

test('explorer links selection, tabs, brush scope and safe CSV to the same raw rows', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/openyida-scaffold/analysis-card-explorer.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const states = []; const memos = []; let memoCursor = 0; let cursor = 0; let downloaded;
  const react = { ...React, useMemo(fn, deps) {
    const i = memoCursor++; const previous = memos[i];
    if (!previous || deps.some((value, index) => value !== previous.deps[index])) {memos[i] = { deps, value: fn() };}
    return memos[i].value;
  }, useEffect() {}, useRef: () => ({ current: null }), useState(initial) {
    const i = cursor++; if (!(i in states)) {states[i] = initial;}
    return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
  } };
  const Brush = () => null; const AreaChart = () => null;
  const win = { React: react, Recharts: { Brush, AreaChart }, Blob: class { constructor(parts) { downloaded = parts.join(''); } }, URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, setTimeout: fn => fn() };
  const doc = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
  const Component = new Function('window', 'document', runtimeCode + '; return YidaComp;')(win, doc);
  const raw = [{ label: '=SUM(A1)', value: 10 }, { label: 'B', value: -20 }];
  const select = jest.fn();
  const details = jest.fn();
  const analysis = { rows: raw, columns: [{ key: 'label' }, { key: 'value', numeric: true }], select, details };
  const render = () => { cursor = 0; memoCursor = 0; return Component({ analysis, temporal: true }); };
  const button = (tree, label) => {
    const native = find(tree, 'button').find(node => node.children.includes(label));
    if (native) { return native; }
    const findAction = node => {
      if (Array.isArray(node)) { return node.map(findAction).find(Boolean); }
      if (!node || typeof node !== 'object') { return undefined; }
      if (typeof node.type === 'function' && node.props?.label === label) { return node.type(node.props); }
      return findAction(node.children);
    };
    const action = findAction(tree);
    expect(action?.props?.['aria-label']).toBe(label);
    return action;
  };
  let tree = render();
  expect(button(tree, '下钻所选分组').props.disabled).toBe(true);
  button(tree, '=SUM(A1)').props.onClick();
  tree = render();
  const drill = button(tree, '下钻：=SUM(A1)');
  expect(find(tree, 'button').some(node => node.children.includes('查看明细'))).toBe(false);
  expect(details).not.toHaveBeenCalled();
  expect(drill.props.disabled).toBe(false);
  expect(find(drill, 'svg')).toHaveLength(1);
  drill.props.onClick();
  expect(select).toHaveBeenCalledWith(raw[0]);
  button(tree, '数据表').props.onClick();
  tree = render(); expect(find(tree, 'tbody')[0].children[0]).toHaveLength(1);
  button(tree, '导出当前结果 CSV').props.onClick();
  expect(downloaded).toContain("'=SUM(A1)"); expect(downloaded).not.toContain('"B"');
  button(tree, '清除选择').props.onClick(); button(tree, '图表').props.onClick();
  tree = render(); const chartData = find(tree, AreaChart)[0].props.data; find(tree, Brush)[0].props.onChange({ startIndex: 1, endIndex: 1 });
  tree = render(); expect(find(tree, AreaChart)[0].props.data).toBe(chartData); button(tree, '导出当前结果 CSV').props.onClick();
  expect(downloaded).toContain('"B"'); expect(downloaded).not.toContain('SUM(A1)');
  expect(downloaded).toContain('"-20"');
});

test('analysis schema retains native formula and date grain alongside editable display code', () => {
  const renderCard = 'function renderCard({ React, rows }) { return React.createElement("div", null, rows.length); }';
  const result = buildChartNode({ type: 'analysis', cubeCode: 'FORM_TEST', view: 'bar', renderCard,
    xField: { fieldCode: 'dateField_time', dataType: 'DATE', timeGranularityType: 'MONTH' },
    yField: [{ fieldCode: 'numberField_amount', dataType: 'DOUBLE', aggregateType: 'SUM', expression: 'SUM(amount)' }],
  });
  expect(result.node.componentName).toBe('YoushuAnalysisCard');
  expect(result.node.props.settings).toMatchObject({ renderCard });
  expect(result.node.props.settings.view).toBeUndefined();
  const definitions = result.node.props.dataSetModelMap.chartData.dataViewQueryModel.fieldDefinitionList;
  expect(definitions[0]).toMatchObject({ timeGranularityType: 'MONTH' });
  expect(definitions[1]).toMatchObject({ expression: 'SUM(amount)' });
  expect(result.node.props.dataSetModelMap.chartData.yField[0].expression).toBe('SUM(amount)');
  expect(result.node.props.userConfig[0].items[0].setterProps.showDrillTab).toBe(true);
});

test('live Canvas template delegates queries and native card references to the integrated host', () => {
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/openyida-scaffold/canvas-analysis-card.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const host = props => React.createElement('div', null, props.cardCode);
  const canvasWindow = { React, antd: {}, Recharts: {}, __VcDeepYidaUtils__: { YidaAnalysisCard: host } };
  const Component = new Function('window', runtimeCode + '; return YidaComp;')(canvasWindow);
  const query = { version: 2, cubeCode: 'FORM_TEST' };
  const element = Component({ nativeCardCode: 'CARD-test', query, detailSource: { formUuid: 'FORM-OLD' } });
  expect(element.type).toBe(host); expect(element.props.cardCode).toBe('CARD-test'); expect(element.props.query).toBe(query);
  expect(element.props).not.toHaveProperty('detailSource');
  canvasWindow.__VcDeepYidaUtils__ = undefined;
  expect(Component({ query }).props.role).toBe('alert');
});


test.each([
  [{ '--pod-chart-colors': 'rgb(1, 2, 3), color-mix(in oklab, rgb(4, 5, 6) 50%, #fff)', '--color-group': '#fff, #000' },
    ['rgb(1, 2, 3)', 'color-mix(in oklab, rgb(4, 5, 6) 50%, #fff)']],
  [{ '--color-group': '#123456, rgba(8, 9, 10, 0.5)' }, ['#123456', 'rgba(8, 9, 10, 0.5)']],
  [{ '--color-brand1-6': '#123456' }, ['#123456', '#3471ea', '#a55bf5', '#da66c3', '#fc7d29', '#ffbc20']],
  [{ '--color-brand1-6': '#987654' }, ['#987654', '#3471ea', '#a55bf5', '#da66c3', '#fc7d29', '#ffbc20'], true],
])('CLI ECharts source follows theme palette %j, original-row actions and cleanup', async (tokens, palette, linked = false) => {
  const button = (tree, label) => find(tree, 'button').find(node => node.props?.['aria-label'] === label || node.children.includes(label));
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-analysis-card-'));
  try {
    const output = path.join(dir, 'analysis-card.json');
    await require('../lib/core/sample').run(['openyida-page-template', 'analysis-card-config', '--output', output]);
    const [chart] = JSON.parse(fs.readFileSync(output, 'utf8')).charts;
    expect(chart).toMatchObject({ type: 'analysis', cubeCode: 'FORM_REPLACE', w: 6 });
    if (linked) {
      const linkedOutput = path.join(dir, 'linked.jsx');
      await require('../lib/core/sample').run(['openyida-page-template', 'analysis-card-report-linked-bar', '--output', linkedOutput]);
      chart.renderCard.source = fs.readFileSync(linkedOutput, 'utf8');
    }
    expect(chart.view).toBeUndefined();
    expect(chart.yField[0].aggregateType).toBe('SUM');
    expect(validateChartConfigDetailed(chart)).toEqual([]);
    const { renderCard } = buildChartNode({ ...chart, cubeCode: 'FORM_TEST' }).node.props.settings;
    expect(renderCard.importedModules).toEqual(['echarts', 'react']);
    const reportModule = { exports: {} };
    const effects = [];
    const state = [];
    let cursor = 0;
    const canvasView = { getComputedStyle: () => ({ getPropertyValue: name => tokens[name] || '' }),
      addEventListener: jest.fn(), removeEventListener: jest.fn() };
    const react = { ...React, useRef: () => ({ current: { ownerDocument: { defaultView: canvasView } } }), useEffect: fn => effects.push(fn),
      useState: initial => { const i = cursor++; if (!(i in state)) { state[i] = initial; }
        return [state[i], value => { state[i] = value; }]; } };
    const instance = { setOption: jest.fn(), on: jest.fn(), resize: jest.fn(), dispose: jest.fn() };
    const echarts = { init: jest.fn(() => instance) };
    new Function('require', 'module', 'exports', renderCard.runtimeCode)(
      name => ({ react, echarts })[name], reportModule, reportModule.exports);
    const Component = reportModule.exports.default;
    const row = { label: 'raw-region', value: 30000, cost: 10000 };
    const analysis = { rows: [row], displayRows: [{ label: '华东' }],
      columns: [{ key: 'label', title: '区域' }, { key: 'value', title: '销售净额（元）', numeric: true },
        { key: 'cost', title: '成本（元）', numeric: true }],
      appearance: { echartsLegend: { itemWidth: 22 } }, canDrill: true, select: jest.fn(), details: jest.fn(), refresh: jest.fn() };
    const card = Component({ analysis });
    expect(card.props.style).toMatchObject({ height: '100%', display: 'flex', minHeight: 0 });
    expect(find(card, 'style')[0].children.join('')).toContain('.youshu-analysis-card-content > div:has(> .oy-card-content)');
    button(card, '刷新数据').props.onClick();
    expect(analysis.refresh).toHaveBeenCalledTimes(1);
    const child = card.children.find(node => typeof node?.type === 'function');
    cursor = 0;
    let content = child.type(child.props);
    const plot = find(content, 'div').find(node => node.props?.ref);
    expect(plot.props.style).toMatchObject({ flex: '1 1 0', minHeight: 0 });
    expect(plot.props.style.height).toBeUndefined();
    expect(button(content, '下钻所选分组').props.disabled).toBe(true);
    const priorStyle = global.getComputedStyle;
    const priorWindow = global.window;
    global.getComputedStyle = () => ({ getPropertyValue: name => tokens[name] || '' });
    global.window = { addEventListener: jest.fn(), removeEventListener: jest.fn() };
    try {
      const cleanup = effects[0]();
      expect(instance.setOption.mock.calls[0][0]).toMatchObject({ color: palette,
        xAxis: { data: ['华东'] }, legend: { itemWidth: 22 },
        series: [{ name: '销售净额（元）', data: [30000] }, { name: '成本（元）', data: [10000] }] });
      const handleClick = instance.on.mock.calls[0][1];
      handleClick({ componentType: 'legend', dataIndex: 0 });
      handleClick({ componentType: 'series', dataIndex: 12 });
      expect(analysis.select).not.toHaveBeenCalled();
      handleClick({ componentType: 'series', dataIndex: 0 });
      expect(analysis.select).toHaveBeenCalledTimes(linked ? 1 : 0);
      if (linked) {expect(analysis.select).toHaveBeenCalledWith(row);}
      cursor = 0;
      content = child.type(child.props);
      button(content, '下钻所选分组').props.onClick();
      button(content, '查看明细').props.onClick();
      expect(analysis.select).toHaveBeenCalledWith(row);
      expect(analysis.details).toHaveBeenCalledWith(row);
      cleanup();
      expect(instance.dispose).toHaveBeenCalledTimes(1);
      expect(canvasView.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    } finally {
      if (priorStyle === undefined) { delete global.getComputedStyle; } else { global.getComputedStyle = priorStyle; }
      if (priorWindow === undefined) { delete global.window; } else { global.window = priorWindow; }
    }
    const nativeOutput = path.join(dir, 'native-content.jsx');
    await require('../lib/core/sample').run(['openyida-page-template', 'analysis-card-report-content', '--output', nativeOutput]);
    if (!linked) {expect(chart.renderCard.source).toBe(fs.readFileSync(nativeOutput, 'utf8'));}
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test.each([
  ['analysis-card-content', false], ['analysis-card-explorer', false],
  ['analysis-card-report-content', true], ['analysis-card-report-explorer', true],
])('CLI sample %s separates native links from standalone details without drill dimensions', async (name, native) => {
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'analysis-host-links-'));
  try {
    const output = path.join(dir, 'content.jsx');
    await require('../lib/core/sample').run(['openyida-page-template', name, '--output', output]);
    const { runtimeCode } = compileCanvasLocal(fs.readFileSync(output, 'utf8'));
    const row = { region: 'A', total: 0 };
    let cursor = 0;
    const react = { ...React, useMemo: fn => fn(), useEffect() {}, useRef: () => ({ current: null }),
      useState: initial => [name.endsWith('content') ? row : cursor++ === 1 ? 0 : initial, () => {}] };
    const Component = new Function('window', runtimeCode + '; return YidaComp;')({ React: react, echarts: {}, Recharts: {} });
    const queryDetails = jest.fn(); const details = jest.fn();
    const analysis = { rows: [row], columns: [{ key: 'region' }, { key: 'total', numeric: true }],
      canDrill: false, select: jest.fn(), details, api: { queryDetails } };
    const content = () => {
      cursor = 0;
      const card = Component({ analysis });
      const chart = name.endsWith('content') && card.children.find(node => typeof node?.type === 'function');
      return chart ? chart.type(chart.props) : card;
    };
    const buttons = find(content(), 'button');
    const detail = buttons.find(node => node.props?.['aria-label'] === '查看明细' || node.children.includes('查看明细'));
    expect(!!detail).toBe(native);
    if (detail) {
      expect(detail.props.disabled).not.toBe(true);
      detail.props.onClick();
      expect(details).toHaveBeenCalledWith(row);
    } else {
      expect(details).not.toHaveBeenCalled();
    }
    expect(queryDetails).not.toHaveBeenCalled();
    expect(analysis.select).not.toHaveBeenCalled();
    analysis.details = undefined;
    expect(find(content(), 'button').some(node => node.props?.['aria-label'] === '查看明细' || node.children.includes('查看明细'))).toBe(false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('report validation rejects a Canvas dependency unavailable in the report host', () => {
  const result = validateChartConfigDetailed({
    type: 'analysis',
    view: 'donut',
    cubeCode: 'FORM_TEST',
    xField: 'selectField_region',
    yField: ['numberField_sales'],
    renderCard: { source: "import { useRequest } from 'ahooks'; export default () => useRequest;" },
  });
  expect(result).toContainEqual(expect.objectContaining({
    code: 'REPORT_ANALYSIS_CONFIG_INVALID',
    message: expect.stringContaining('ahooks'),
  }));
});

test('unauthored analysis cards do not receive a default table presentation', () => {
  const chart = buildChartNode({ type: 'analysis', cubeCode: 'FORM_TEST',
    xField: { fieldCode: 'category' }, yField: [{ fieldCode: 'amount', aggregateType: 'SUM' }] });
  expect(chart.node.props.settings).toEqual({ container: { height: 344 } });
});

test.each(['table', 'bar', 'donut', 'kpi'])('rejects the unavailable %s preset before creating a sourceless card', view => {
  const chart = { type: 'analysis', cubeCode: 'FORM_TEST', view,
    xField: { fieldCode: 'category' }, yField: [{ fieldCode: 'amount', aggregateType: 'SUM' }] };
  expect(validateChartConfigDetailed(chart)).toContainEqual(expect.objectContaining({ code: 'REPORT_ANALYSIS_CONFIG_INVALID' }));
  expect(() => buildChartNode(chart)).toThrow(expect.objectContaining({ code: 'REPORT_ANALYSIS_CONFIG_INVALID' }));
});
