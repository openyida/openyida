'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const babel = require('@babel/core');
const { run } = require('../lib/core/sample');

let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-analysis-')); });
afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); jest.restoreAllMocks(); });

/** Exercise CLI-emitted modules with relative import resolution and a single host React instance. */
async function load(host) {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  for (const [sample, filename] of [['analysis-card', 'analysis-card.jsx'], ['analysis-content', 'analysis-content.jsx'], ['analysis-style', 'analysis-card.css']]) {
    await run(['yida-code-workspace', sample, '--output', path.join(directory, filename)]);
  }
  const react = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(value => value !== false && value !== null && value !== undefined) }) };
  const modules = new Map();
  const styles = [];
  const loadModule = file => {
    if (modules.has(file)) { return modules.get(file).exports; }
    if (file.endsWith('.css')) { styles.push(fs.readFileSync(file, 'utf8')); return {}; }
    const source = fs.readFileSync(file, 'utf8');
    const code = babel.transformSync(source, { configFile: false, babelrc: false,
      presets: [['@babel/preset-react', { runtime: 'classic' }]], plugins: ['@babel/plugin-transform-modules-commonjs'] }).code;
    const module = { exports: {} };
    modules.set(file, module);
    const requireModule = name => {
      if (name === 'react') { return react; }
      if (!name.startsWith('./')) { throw new Error('Unsupported workspace dependency: ' + name); }
      const target = path.resolve(path.dirname(file), name);
      return loadModule(fs.existsSync(target) ? target : target + '.jsx');
    };
    vm.runInNewContext(code, { module, exports: module.exports, require: requireModule,
      window: { __VcDeepYidaUtils__: host ? { YidaAnalysisCard: host } : {} } });
    return module.exports;
  };
  const Card = loadModule(path.join(directory, 'analysis-card.jsx')).default;
  return { Card, styles };
}
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...(tree.children || []).flatMap(nodes)] : [];
const text = tree => typeof tree === 'string' ? tree : tree && typeof tree === 'object' ? (tree.children || []).map(text).join('') : '';

test('CLI emits an importable card/content/CSS graph; each card retains its own host query', async () => {
  const Host = () => null;
  const { Card, styles } = await load(Host);
  const firstQuery = { version: 2, cubeCode: 'FORM_A', metrics: [{ field: 'amount', as: 'amount' }] };
  const secondQuery = { ...firstQuery, cubeCode: 'FORM_B' };
  const first = Card({ query: firstQuery, title: 'A' });
  const second = Card({ query: secondQuery, title: 'B' });
  expect(first.type).toBe(Host);
  expect(first.props.query).toBe(firstQuery);
  expect(second.props.query).toBe(secondQuery);
  expect(first.props.renderContent({ rows: [] }).type).toBe(second.props.renderContent({ rows: [] }).type);
  expect(styles).toHaveLength(1);
  expect(styles[0]).toContain('var(--pod-common-level1-base-color');
  expect(styles[0]).not.toContain(':root');
});
test('native CARD references and missing/ambiguous configuration remain explicit', async () => {
  const { Card } = await load(() => null);
  expect(Card({ nativeCardCode: 'CARD-A' }).props.cardCode).toBe('CARD-A');
  expect(Card({}).props.role).toBe('alert');
  expect(Card({ nativeCardCode: 'CARD-A', query: {} }).props.role).toBe('alert');
  const missing = await load();
  expect(text(missing.Card({ query: {} }))).toContain('分析卡片组件不可用');
});
test('content preserves raw-row drill events, formatted labels and host refresh/back actions', async () => {
  const { Card } = await load(() => null);
  const row = { region: 'r1', amount: 0 };
  const select = jest.fn(), refresh = jest.fn(), back = jest.fn();
  const analysis = { title: 'Actual', rows: [row], displayRows: [{ region: '区域一', amount: '0.00' }],
    columns: [{ key: 'region', title: '区域' }, { key: 'amount', title: '金额', numeric: true }],
    canDrill: true, select, refresh, back, drillPath: ['region', 'city'] };
  const child = Card({ query: {} }).props.renderContent(analysis);
  const result = child.type(child.props);
  expect(text(result)).toContain('区域一0.00');
  const buttons = nodes(result).filter(node => node.type === 'button');
  buttons.find(node => node.props['aria-label']?.startsWith('下钻')).props.onClick();
  buttons.find(node => text(node) === '刷新').props.onClick();
  buttons.find(node => text(node) === '返回上层').props.onClick();
  expect(select).toHaveBeenCalledWith(row);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledTimes(1);
  expect(back).toHaveBeenCalledWith(1);
});
test.each([
  [{ configured: false }, '请先配置'], [{ loading: true }, '正在读取数据'], [{ error: 'Denied' }, 'Denied'],
])('non-data state %j never presents stale rows as current results', async (state, expected) => {
  const { Card } = await load(() => null);
  const child = Card({ query: {} }).props.renderContent({ rows: [{ amount: 'stale' }], columns: [{ key: 'amount' }], ...state });
  const tree = child.type(child.props);
  expect(text(tree)).toContain(expected);
  expect(text(tree)).not.toContain('stale');
  expect(nodes(tree).some(node => node.type === 'table')).toBe(false);
});
