'use strict';
const fs = require('fs');
const path = require('path');
const { compileCanvasLocal } = require('../lib/app/canvas-compile');
const source = fs.readFileSync(path.join(__dirname, '../lib/samples/yida-custom-chart-comp/analysis-echarts.canvas.jsx'), 'utf8');
const { runtimeCode, importedModules } = compileCanvasLocal(source);
const option = new Function('window', runtimeCode + ';return analysisChartOption;')({ React: {}, echarts: {} });

test('boxplot requires an ordered five-number summary, never infers quantiles', () => {
  const row = { name: 'A', values: [1, 3, 4, 6, 9] };
  expect(option('boxplot', [row]).series[0].data[0]).toEqual({ value: row.values, raw: row });
  expect(() => option('boxplot', [{ name: 'A', values: [1, 3, 2, 6, 9] }])).toThrow('五数摘要');
  expect(() => option('boxplot', [{ name: 'A', values: [1, 3, 4] }])).toThrow('五数摘要');
});
test('composition, radar, funnel and heatmap reject misleading inputs', () => {
  expect(() => option('pie', [{ name: 'A', value: -1 }])).toThrow('非负');
  expect(() => option('radar', { indicators: [{ name: 'A', max: 1 }], series: [] })).toThrow('三个');
  expect(() => option('funnel', [{ name: 'A', value: 2 }, { name: 'B', value: 3 }])).toThrow('转化');
  expect(() => option('heatmap', { x: ['A'], y: ['B'], cells: [[1, 0, 3]] })).toThrow('超出范围');
  expect(() => option('gauge', { value: 110 })).toThrow('0–100');
});
test('area retains missing values and raw-row selection; stacking is explicit', () => {
  const rows = Object.freeze([{ name: 'Jan', value: 0 }, { name: 'Feb', value: null }]);
  const result = option('area', rows);
  expect(result.series[0].data.map(r => r.value)).toEqual([0, null]);
  expect(result.series[0].data[0].raw).toBe(rows[0]);
  expect(result.series[0].stack).toBeUndefined();
  expect(option('stacked-area', rows).series[0].stack).toBe('total');
});
test('all chart families produce their intended series', () => {
  const points = [{ name: 'A', value: 5 }];
  for (const kind of ['pie', 'donut', 'rose']) {expect(option(kind, points).series[0].type).toBe('pie');}
  for (const kind of ['line', 'area', 'stacked-area']) {expect(option(kind, points).series[0].type).toBe('line');}
  for (const kind of ['bar', 'stacked-bar']) {expect(option(kind, points).series[0].type).toBe('bar');}
  for (const kind of ['scatter', 'bubble']) {expect(option(kind, [{ x: 1, y: 2, size: 3 }]).series[0].type).toBe('scatter');}
  for (const kind of ['treemap', 'sunburst', 'funnel']) {expect(option(kind, points).series[0].type).toBe(kind);}
  expect(option('wordcloud', points).series[0].type).toBe('wordCloud');
  expect(option('sankey', { nodes: [{ name: 'A' }, { name: 'B' }], links: [{ source: 'A', target: 'B', value: 2 }] }).series[0].type).toBe('sankey');
});
test('ECharts and word cloud imports work in both card compilation paths', () => {
  const deps = ['echarts', 'echarts-wordcloud', 'react'];
  expect(JSON.parse(importedModules)).toEqual(deps);
  const { renderCard } = require('../lib/report/analysis-presentation').buildAnalysisPresentation({ renderCard: { source } });
  expect(renderCard.importedModules).toEqual(deps);
  const loaded = [];
  const entry = { exports: {} };
  new Function('require', 'module', 'exports', renderCard.runtimeCode)(id => {
    loaded.push(id);
    return {};
  }, entry, entry.exports);
  expect(loaded).toEqual(expect.arrayContaining(deps));
  expect(typeof entry.exports.default).toBe('function');
  expect(source).not.toMatch(/createElement\(['"]script|window\.echarts/);
});

test('existing sources can still use their own ECharts global', () => {
  const legacy = 'export default function Chart() { return window.echarts?.version || null; }';
  expect(JSON.parse(compileCanvasLocal(legacy).importedModules)).not.toContain('echarts');
  expect(JSON.parse(compileCanvasLocal(legacy, { reportAnalysis: true }).importedModules)).not.toContain('echarts');
});

test('shared legend appearance preserves interaction, layout and multiple legend groups', () => {
  const withAppearance = new Function('window', runtimeCode + ';return withAnalysisAppearance;')({ React: {}, echarts: {} });
  const appearance = { echartsLegend: { itemWidth:20, itemHeight:20, icon:'path://M0,0H20V20Z', textStyle:{fontSize:16} } };
  const original = { legend:[{ bottom:0, selected:{A:false}, textStyle:{color:'red'} }, {right:0}], series:[{name:'A'}] };
  const result = withAppearance(original, appearance);
  expect(result.legend[0].selected).toEqual({A:false});
  expect(result.legend[0].bottom).toBe(0);
  expect(result.legend[0].textStyle).toEqual({color:'red',fontSize:16});
  expect(result.legend[1].itemHeight).toBe(20);
  expect(original.legend[0].itemHeight).toBeUndefined();
  expect(withAppearance(original,undefined)).toBe(original);
  expect(withAppearance({series:[]},appearance).legend).toBeUndefined();
});

test('mounted recipes resolve canvas theme, preserving explicit colors and zero lengths', () => {
  const read = new Function('window', runtimeCode + ';return { themedAnalysisOption, analysisChartOption };')({ React: {}, echarts: {} });
  const values = { '--pod-chart-colors': 'rgb(1, 2, 3), rgba(4, 5, 6, .4)',
    '--pod-chart-label-color': '#eee', '--pod-chart-axis-label-color': '#aaa',
    '--pod-chart-grid-line-color': '#444', '--pod-chart-bar-border-radius': '0px',
    '--pod-chart-font-size': 'calc(8px + 6px)', '--pod-card-bg-color': '#222' };
  const probe = { style: {}, remove: jest.fn() };
  const view = { getComputedStyle: jest.fn(node => node === probe ? {
    color: probe.style.color, width: probe.style.width === 'calc(8px + 6px)' ? '14px' : probe.style.width,
  } : { getPropertyValue: name => values[name] || '' }) };
  const node = { ownerDocument: { defaultView: view, createElement: () => probe }, appendChild: jest.fn() };
  const themed = read.themedAnalysisOption(read.analysisChartOption('bar', [{ name: 'A', value: 0 }]), node);
  expect(themed.color).toEqual(['rgb(1, 2, 3)', 'rgba(4, 5, 6, .4)']);
  expect(themed.textStyle).toMatchObject({ color: '#eee', fontSize: 14 });
  expect(themed.yAxis).toMatchObject({ axisLabel: { color: '#aaa' }, splitLine: { lineStyle: { color: '#444' } } });
  expect(themed.series[0]).toMatchObject({ itemStyle: { borderRadius: 0 }, data: [{ value: 0 }] });
  const explicit = read.themedAnalysisOption(read.analysisChartOption('bar', [], { colors: ['red'], ink: 'gold', barRadius: 3 }), node);
  expect(explicit.color).toEqual(['red']); expect(explicit.textStyle.color).toBe('gold');
  expect(explicit.series[0].itemStyle.borderRadius).toBe(3);
  const custom = { color: ['orange'], textStyle: { color: 'purple' }, xAxis: { axisLabel: { color: 'green' } },
    series: [{ itemStyle: { color: 'red' } }] };
  expect(read.themedAnalysisOption(custom, node)).toMatchObject(custom);
  values['--pod-chart-label-color'] = '#111';
  expect(read.themedAnalysisOption(read.analysisChartOption('line', []), node).textStyle.color).toBe('#111');
  expect(probe.remove).toHaveBeenCalled();
});

test('theme observers watch canvas ancestors and stylesheet loads and clean up', () => {
  const observe = new Function('window', runtimeCode + ';return observeAnalysisTheme;')({ React: {}, echarts: {} });
  let changed, frame, loaded;
  const observer = { observe: jest.fn(), disconnect: jest.fn() };
  const tokens = {};
  const view = { MutationObserver: function (cb) { changed = cb; return observer; },
    requestAnimationFrame: jest.fn(cb => { frame = cb; return 1; }), cancelAnimationFrame: jest.fn(),
    getComputedStyle: node => node.style ? { color: node.style.color, width: node.style.width }
      : { getPropertyValue: name => tokens[name] || '' } };
  const doc = { defaultView: view, head: {}, createElement: () => ({ style: {}, remove() {} }),
    addEventListener: jest.fn((_name, cb) => { loaded = cb; }), removeEventListener: jest.fn() };
  const node = { ownerDocument: doc, parentElement: {}, appendChild() {} };
  const refresh = jest.fn(), stop = observe(node, refresh);
  changed(); frame(); expect(refresh).not.toHaveBeenCalled();
  tokens['--pod-chart-label-color'] = '#123';
  loaded({ target: { tagName: 'LINK' } }); frame(); expect(refresh).toHaveBeenCalledTimes(1);
  changed(); stop();
  expect(observer.disconnect).toHaveBeenCalledTimes(1);
  expect(view.cancelAnimationFrame).toHaveBeenCalledWith(1);
  expect(doc.removeEventListener).toHaveBeenCalledWith('load', loaded, true);
  expect(observer.observe).toHaveBeenCalledWith(node.parentElement, expect.any(Object));
});
