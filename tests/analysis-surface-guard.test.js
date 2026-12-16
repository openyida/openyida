'use strict';

const fs = require('fs');
const path = require('path');
const { findAnalysisSurfaceIssues } = require('../lib/app/responsive-layout-guard');
const { lintYidaSource } = require('../lib/app/page-linter');
const { compileCanvasLocal } = require('../lib/app/canvas-compile');

const binding = 'const Host = window.__VcDeepYidaUtils__?.YidaAnalysisCard;';
const panel = '<section style={{background:"#eff0fc",borderRadius:17}}>内容</section>';
const source = (content = panel, appearance = '') => `${binding}
  export default function Page() { return <Host query={{}} ${appearance} renderContent={a => ${content}} />; }`;

test('warns for an opaque host with a rounded content root in both checking paths', () => {
  const text = source();
  expect(findAnalysisSurfaceIssues(text)).toEqual([{ line: 2, rule: 'analysis-card-double-surface',
    messageKey: 'publish.lint_analysis_card_double_surface' }]);
  const lint = lintYidaSource(text, '/tmp/panel.canvas.jsx');
  const compiled = compileCanvasLocal(text);
  expect(lint.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'analysis-card-double-surface' })]));
  expect(compiled.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'analysis-card-double-surface' })]));
});

test.each([
  ['transparent query host', panel, 'appearance={{background:"transparent",borderRadius:0}}'],
  ['content only', '<section style={{padding:20}}>内容</section>', ''],
  ['local decoration', '<section><div style={{background:"pink",borderRadius:8}}>指标</div></section>', ''],
  ['flat content', '<section style={{background:"#fff",borderRadius:0}}>内容</section>', ''],
  ['unknown appearance', panel, 'appearance={pageAppearance}'],
  ['unknown spread', panel, '{...hostProps}'],
  ['unknown content style', '<section style={panelStyle}>内容</section>', ''],
  ['unknown root spread', '<section {...panelProps} style={{background:"pink",borderRadius:17}}>内容</section>', ''],
])('preserves %s', (_name, content, appearance) => {
  expect(findAnalysisSurfaceIssues(source(content, appearance))).toEqual([]);
});

test('resolves constant host aliases, a render callback and a local panel CSS root', () => {
  const text = `${binding} const Card = Host;
    function Panel() { return <section className="panel"><style>{'.panel{background:linear-gradient(red,blue);border-radius:17px}'}</style></section>; }
    const render = a => <Panel analysis={a} />;
    export default function Page() { return <Card query={{}} renderContent={render} />; }`;
  expect(findAnalysisSurfaceIssues(text)).toHaveLength(1);
  expect(findAnalysisSurfaceIssues(text.replace('border-radius:17px', 'border-radius:0'))).toEqual([]);
  expect(findAnalysisSurfaceIssues(text.replace('const Card = Host;', 'const Card = OtherCard;'))).toEqual([]);
});

test.each([
  'const Host = OtherCard;',
  'const Host = anotherObject.YidaAnalysisCard;',
  'let Host = window.__VcDeepYidaUtils__.YidaAnalysisCard; Host = OtherCard;',
])('does not infer a platform host from names or mutable bindings: %s', declaration => {
  expect(findAnalysisSurfaceIssues(source().replace(binding, declaration))).toEqual([]);
});

test('ignores CSS-looking strings, dynamic CSS and multiple matching cascade rules', () => {
  const root = '<section className="panel">内容</section>';
  const css = '.panel{background:white;border-radius:17px}';
  expect(findAnalysisSurfaceIssues(`const example = '${css}'; ${source(root)}`)).toEqual([]);
  expect(findAnalysisSurfaceIssues(source(root.replace('内容', `<style>{'/* ${css} */'}</style>`)))).toEqual([]);
  expect(findAnalysisSurfaceIssues(source(root.replace('内容', `<style>{\`${css} .panel{background:transparent}\`}</style>`)))).toEqual([]);
  expect(findAnalysisSurfaceIssues(source(root.replace('内容', '<style>{`.panel{background:${color};border-radius:17px}`}</style>')))).toEqual([]);
  expect(findAnalysisSurfaceIssues('export default <')).toEqual([]);
});

function component(file) {
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => [initial, () => {}], useMemo: fn => fn(),
    useRef: () => ({ current: null }), useEffect() {},
  };
  const window = { React, antd: {}, Recharts: {}, __VcDeepYidaUtils__: { YidaAnalysisCard: () => null } };
  const text = fs.readFileSync(path.join(__dirname, '../lib/samples/openyida-scaffold', file + '.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(text);
  return { Component: new Function('window', runtimeCode + ';return YidaComp;')(window), Host: window.__VcDeepYidaUtils__.YidaAnalysisCard };
}

test.each([
  { rows: [{ category: '零售', sales: 120 }], columns: [{ key: 'category' }, { key: 'sales', numeric: true }] },
  { loading: true }, { error: '加载失败' }, { rows: [], columns: [{ key: 'sales', numeric: true }] },
])('hosted template keeps its root content-only for state %j', state => {
  const { Component, Host } = component('canvas-analysis-card');
  const query = { version: 2, cubeCode: 'FORM_TEST' };
  for (const props of [{ query }, { nativeCardCode: 'CARD_TEST' }]) {
    const host = Component(props);
    expect(host.type).toBe(Host);
    // Resource/default host appearance must keep working; no unconditional transparent override.
    expect(host.props.appearance).toBeUndefined();
    const content = host.props.renderContent(state);
    expect(content.type(content.props).props.className).toBe('oy-programmable-analysis');
  }
  const content = Component({ analysis: state });
  expect(content.type(content.props).props.className).toBe('oy-programmable-analysis');
});

test('hostless demo and aggregate results retain their standalone surface', () => {
  const { Component } = component('canvas-analysis-card');
  for (const props of [{}, { aggregatedRows: [], fields: { dimension: 'category', metric: 'sales' } }]) {
    const content = Component(props);
    expect(content.type(content.props).props.className).toBe('oy-programmable-analysis is-standalone');
  }
});

test('explorer content defaults to embedded, with an explicit standalone option', () => {
  const { Component } = component('analysis-card-explorer');
  expect(Component({}).props.className).toContain('is-embedded');
  expect(Component({ embedded: false }).props.className).not.toContain('is-embedded');
});
