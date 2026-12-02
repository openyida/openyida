'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPortalReadbackMismatches: mismatches } = require('../lib/app/portal-readback');
const { applyPortalConfig, inspectPortal } = require('../lib/app/portal-schema');
const { findFormDetailLinkIssues } = require('../lib/app/form-detail-link-guard');
const { execute, schedule } = require('../lib/app/create-form/batch');
const { readReportConfig } = require('../lib/report');
const { validateReportConfig } = require('../lib/report/validation');
const { run } = require('../lib/core/sample');
const { compileCanvasLocal } = require('../lib/app/canvas-compile');
const { flattenCommandManifest } = require('../lib/core/command-manifest');
const { parseArgs: parsePluginArgs } = require('../lib/plugin/plugin-lifecycle');
const { parseArgs: parseAssetArgs } = require('../lib/asset/asset-cmd');

test('theme inheritance accepts omitted nulls, rejects retained custom values and preserves unrelated properties', () => {
  const target = { appType: 'APP_TEST', formUuid: 'FORM-TEST' };
  const custom = applyPortalConfig({ pages: [{}] }, { theme: { themeCardRadius: 18, themeCardPadding: 12 } }, target);
  const result = applyPortalConfig(custom.schema, { theme: { themeCardRadius: null } }, target);
  expect(mismatches(result, inspectPortal(custom.schema))).toEqual([{ path: 'theme.themeCardRadius' }]);
  const saved = structuredClone(result.schema);
  delete saved.pages[0].componentsTree[0].props.themeCardRadius;
  expect(mismatches(result, inspectPortal(saved))).toEqual([]);
  expect(inspectPortal(saved).theme.themeCardPadding).toBe(12);
  for (const [theme, actual] of [
    [{ themeCardRadius: 0 }, {}], [{ follow: null }, {}],
    [{ topPcImg: {} }, { topPcImg: { value: 'https://example.com/image.png' } }],
    [{ topPcImg: null }, { topPcImg: {} }], [{ themeCardRadius: null }, { themeCardRadius: 18 }],
  ]) { expect(mismatches({ tiles: [], theme }, { tiles: [], theme: actual })).not.toEqual([]); }
});

test('batch preserves real child field diagnostics through scheduling', async () => {
  const child = { success: false, diagnostics: [{ code: 'INVALID_DIVIDER_TYPE', path: 'fields[0].dividerType', message: 'unsupported divider type' }] };
  const worker = () => execute(['create-form', 'validate-fields', '[]'], {
    execFile(_node, _args, _options, done) { done(new Error('exit 1'), JSON.stringify(child), ''); },
  });
  const results = await schedule([{ key: 'orders', dependsOn: [] }], 1, {}, worker, () => {});
  expect(results.orders).toMatchObject({ status: 'failed', errorCode: 'INVALID_DIVIDER_TYPE', diagnostics: child.diagnostics });
  expect(results.orders.error).toContain('fields[0].dividerType');
});

test('nested credential text in child diagnostics is redacted before returning it', async () => {
  const child = { success: false, diagnostics: [{ code: 'INVALID_FIELD', message: 'invalid {"access_token":"private-value"}' }] };
  await execute(['create-form', 'validate-fields', '[]'], {
    execFile(_node, _args, _options, done) { done(new Error('exit 1'), JSON.stringify(child), ''); },
  }).catch(error => {
    expect(JSON.stringify(error.output)).not.toContain('private-value');
    expect(error.output.diagnostics[0].message).toContain('[REDACTED]');
  });
});

test('detail guard resolves the actual helper implementation and rejects task-only helpers', () => {
  const body = id => `function getYidaFormInstId(row) { return row && (${id}); }
    function detail(row) { if (!getYidaFormInstId(row)) return;
      openForm({ type: 'detail', formInstId: getYidaFormInstId(row) }); }`;
  expect(findFormDetailLinkIssues(body('row.formInstId || row.id'))).toEqual([]);
  expect(findFormDetailLinkIssues(body('row.taskId || row.id'))).not.toEqual([]);
  expect(findFormDetailLinkIssues("openForm({type:'detail',formInstId:getYidaFormInstId(row)})")).not.toEqual([]);
});

test.each([
  'function resolveInstance(row) { return row && (row.formInstId || row.id); }',
  'const resolveInstance = row => row?.formInstId || row.id;',
  'const resolveInstance = function(row) { return row.formInstId || row.id; };',
])('detail guard accepts renamed local helpers: %s', definition => {
  expect(findFormDetailLinkIssues(`${definition}
    function detail(row) { if (!resolveInstance(row)) return;
      openForm({ type: 'detail', formInstId: resolveInstance(row) }); }`)).toEqual([]);
});

test.each([
  'function resolveFormInstId(row) { return row.taskId || row.id; }',
  'const resolveFormInstId = row => row.taskId || row.formInstId;',
  'let resolveFormInstId = row => row.formInstId; resolveFormInstId = row => row.taskId;',
  'async function resolveFormInstId(row) { return row.formInstId; }',
  'function resolveFormInstId(row) { return row[formInstId]; }',
  'function resolveFormInstId(row) { return row.formInstId; } function wrap(resolveFormInstId) { openForm({ type: "detail", formInstId: resolveFormInstId(row) }); }',
])('detail guard rejects unverified helper bindings: %s', definition => {
  expect(findFormDetailLinkIssues(`${definition}
    openForm({ type: 'detail', formInstId: resolveFormInstId(row) });`)).not.toEqual([]);
});

test('report respects empty filters and disambiguates automatic filters across data sources', () => {
  const chart = { type: 'bar', title: 'Orders', cubeCode: 'FORM_ORDERS', xField: { fieldCode: 'selectField_region', aliasName: 'Region', dataType: 'STRING' }, yField: [{ fieldCode: 'numberField_amount', dataType: 'DOUBLE', aggregateType: 'SUM' }] };
  expect(readReportConfig(JSON.stringify({ charts: [chart], filters: [] })).filters).toEqual([]);
  const result = readReportConfig(JSON.stringify({ charts: [chart, { ...chart, title: 'Payments', cubeCode: 'FORM_PAYMENTS' }] }));
  expect(result.filters).toHaveLength(2);
  expect(new Set(result.filters.map(filter => filter.title || filter.label)).size).toBe(2);
  expect(result.filters.map(filter => filter.linkTo)).toEqual([[0], [1]]);
});

test('automatic filter labels remain unique when chart titles or generated labels collide', () => {
  const chart = { type: 'bar', title: '统计', xField: { fieldCode: 'selectField_region', aliasName: '所属区域' } };
  const charts = ['ORDERS', 'PAYMENTS', 'REFUNDS'].map(cubeCode => ({ ...chart, cubeCode }));
  charts[2].xField = { ...chart.xField, aliasName: '所属区域 (统计)' };
  const config = JSON.stringify({ charts: [...charts, { ...charts[0] }] });
  const result = readReportConfig(config).filters;
  expect(new Set(result.map(filter => filter.title)).size).toBe(3);
  expect(result.map(filter => filter.linkTo)).toEqual([[0, 3], [1], [2]]);
  expect(result.map(filter => filter.valueField.aliasName)).toEqual(result.map(filter => filter.title));
  expect(readReportConfig(config).filters).toEqual(result);
});

test.each([null, false, 0, '', '[]', {}])('report rejects non-array filters: %p', filters => {
  expect(() => readReportConfig(JSON.stringify({ charts: [], filters }))).toThrow(expect.objectContaining({
    code: 'CREATE_REPORT_FILTERS_INVALID', details: { path: 'filters', expected: 'array' },
  }));
});

test.each([null, 'region', []])('report points to an invalid filter item: %p', filter => {
  expect(() => readReportConfig(JSON.stringify({ charts: [], filters: [filter] }))).toThrow(expect.objectContaining({
    code: 'CREATE_REPORT_FILTERS_INVALID', details: { path: 'filters[0]', expected: 'object' },
  }));
});

test.each([
  ['plugin', ['create', '--name', 'Timeline', '--description', 'Timeline widget', '--logo', 'https://example.com/logo.png', '--type', 'other', '--confirm', '--json']],
  ['plugin', ['create-version', 'PLUGIN-TEST', '--version', '1.2.3', '--description', 'New version', '--confirm', '--json']],
  ['plugin', ['dev-list', '--page', '2', '--size', '10', '--search', 'Timeline', '--json']],
  ['plugin', ['installed-list', '--source', 'market', '--json']],
  ['asset', ['resolve', '--input', 'draft.json', '--manifest', 'assets.json', '--design', 'design.md', '--page-id', 'home', '--source', 'user', '--offline', '--timeout', '2500', '--json']],
  ['asset', ['resolve', '--slot', 'hero=hero.png', '--slot', 'logo=logo.png', '--build-spec', 'context.json', '--app-type', 'APP_TEST', '--upload-assets', '--deadline-at', '2026-12-01T12:00:00Z']],
])('machine parameter list covers actual %s parser options', (id, args) => {
  const entry = flattenCommandManifest().find(command => command.id === id);
  const declared = new Set(entry.args.flatMap(arg => arg.builder_options || []));
  const parsed = id === 'plugin' ? parsePluginArgs(args) : parseAssetArgs(args);
  const options = id === 'plugin' ? Object.keys(parsed.flags) : parsed.usedOptions;
  if (id === 'asset') { expect(parsed.errors).toEqual([]); }
  for (const option of options) { expect(declared.has(option)).toBe(true); }
});

test('batch manifest declares the parser inputs and their actual defaults', () => {
  const { parseArgs } = require('../lib/core/batch');
  const entry = flattenCommandManifest().find(command => command.id === 'batch');
  const argv = ['--commands', 'env ; doctor', '--concurrency', '2', '--stop-on-error', '--quiet', '--json'];
  expect(parseArgs(argv)).toEqual({ commandsFile: '', inlineCommands: ['env', 'doctor'], concurrency: 2,
    stopOnError: true, quiet: true, json: true });
  expect(parseArgs(['commands.txt']).commandsFile).toBe('commands.txt');
  const options = new Set(entry.args.flatMap(arg => arg.builder_options || []));
  for (const option of argv.filter(arg => arg.startsWith('--'))) {expect(options.has(option)).toBe(true);}
  expect(entry.args.find(arg => arg.name === 'commandsFile')).toMatchObject({ source: 'positional', position: 0 });
  expect(parseArgs([]).concurrency).toBe(1);
});

test('generated report sample validates after binding and linked Canvas composition compiles', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-display-'));
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const file = path.join(dir, 'report.json');
    await run(['openyida-page-template', 'analysis-card-config', '--output', file]);
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    config.charts[0].cubeCode = 'FORM_SALES';
    const parsed = readReportConfig(JSON.stringify(config));
    expect(validateReportConfig(parsed.charts, parsed.filters)).toMatchObject({ ok: true });
    const canvas = path.join(dir, 'linked.canvas.jsx');
    await run(['openyida-page-template', 'canvas-analysis-linked', '--output', canvas]);
    const { runtimeCode } = compileCanvasLocal(fs.readFileSync(canvas, 'utf8'));
    const states = ['East', true, '', 0, true, '', 0];
    const React = { useState: () => [states.shift(), () => {}], useMemo: fn => fn(),
      createElement: (type, props, ...children) => ({ type, props, children }) };
    const Host = () => {};
    const Page = new Function('window', runtimeCode + '; return YidaComp;')({ React, antd: {}, Recharts: {}, __VcDeepYidaUtils__: { YidaAnalysisCard: Host } });
    const datasets = ['orders', 'payments'].map(key => ({ key, title: key, regionField: `${key}_region`,
      query: { version: 2, cubeCode: key, offset: 1000, limit: 10,
        orderBy: [{ by: 'region', direction: 'ASC' }],
        filters: [{ field: 'status', op: 'eq', values: ['active'] }] }, drillDimensions: [] }));
    const tree = Page({ datasets, regions: ['East'] });
    const panels = [];
    const visit = node => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') { return; }
      if (node.props?.dataset) { panels.push(node); }
      (node.children || []).forEach(visit);
    };
    visit(tree);
    expect(panels).toHaveLength(2);
    const hosts = panels.map(panel => panel.type(panel.props));
    expect(hosts.map(host => host.props.query.filters.at(-1))).toEqual([
      { field: 'orders_region', op: 'eq', values: ['East'] }, { field: 'payments_region', op: 'eq', values: ['East'] },
    ]);
    expect(hosts.map(host => host.props.query.offset)).toEqual([0, 0]);
    // Rerender the same panels after switching and clearing the shared region.
    for (const region of ['West', '']) {
      states.push(true, '', 0, true, '', 0);
      const changed = panels.map(panel => panel.type({ ...panel.props, region }));
      changed.forEach((host, index) => {
        expect(host.props.query).toMatchObject({ offset: 0, limit: 10,
          orderBy: [{ by: 'region', direction: 'ASC' }] });
        expect(host.props.query.filters).toEqual([
          ...datasets[index].query.filters,
          ...(region ? [{ field: datasets[index].regionField, op: 'eq', values: [region] }] : []),
        ]);
      });
    }
    expect(datasets.every(dataset => dataset.query.filters.length === 1)).toBe(true);
    expect(datasets.map(dataset => dataset.query.offset)).toEqual([1000, 1000]);
  } finally { log.mockRestore(); fs.rmSync(dir, { recursive: true, force: true }); }
});

async function linkedPanelHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linked-recovery-'));
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  let runtimeCode;
  try {
    const output = path.join(dir, 'linked.canvas.jsx');
    await run(['openyida-page-template', 'canvas-analysis-linked', '--output', output]);
    ({ runtimeCode } = compileCanvasLocal(fs.readFileSync(output, 'utf8')));
  } finally { log.mockRestore(); fs.rmSync(dir, { recursive: true, force: true }); }
  const states = [], effects = [];
  let cursor = 0, previousDeps, cleanup;
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useMemo: fn => fn(),
    useState(initial) {
      const i = cursor++;
      if (!states[i]) { states[i] = { value: initial, set: value => {
        states[i].value = typeof value === 'function' ? value(states[i].value) : value;
      } }; }
      return [states[i].value, states[i].set];
    },
    useEffect(effect, deps) {
      if (previousDeps && deps.every((value, index) => value === previousDeps[index])) { return; }
      if (cleanup) { cleanup(); }
      previousDeps = deps;
      effects.push(() => { cleanup = effect(); });
    },
  };
  const { LinkedPanel, LinkedCapability } = new Function('window', runtimeCode + '; return { LinkedPanel, LinkedCapability };')({ React, antd: {}, Recharts: {} });
  const find = (node, predicate) => {
    if (Array.isArray(node)) { return node.flatMap(child => find(child, predicate)); }
    if (!node || typeof node !== 'object') { return []; }
    return [...(predicate(node) ? [node] : []), ...find(node.children, predicate)];
  };
  return {
    render(api) {
      cursor = 0;
      const host = LinkedPanel({ Host: () => {}, dataset: { title: '订单', query: { version: 2 } }, region: '' });
      const tree = host.props.renderContent({ api, rows: [], columns: [] });
      const capability = find(tree, node => node.type === LinkedCapability)[0];
      LinkedCapability(capability.props);
      effects.splice(0).forEach(effect => effect());
      return { host, tree, find: predicate => find(tree, predicate) };
    },
  };
}

test('linked card retries capability checks and clears an earlier error after success', async () => {
  const h = await linkedPanelHarness();
  const api = { capabilities: jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ supportedVersions: [2] }) };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  h.render(api); await flush();
  let result = h.render(api);
  expect(result.host.props.query).toBeUndefined();
  expect(result.find(node => node.props?.role === 'alert')).toHaveLength(1);
  result.find(node => node.type === 'button' && node.children.includes('重新检查'))[0].props.onClick();
  h.render(api); await flush();
  result = h.render(api);
  expect(api.capabilities).toHaveBeenCalledTimes(2);
  expect(result.host.props.query).toMatchObject({ version: 2, offset: 0 });
  expect(result.find(node => node.props?.role === 'alert')).toEqual([]);
});

test('linked card ignores stale capability failures and gates queries after a later failure', async () => {
  const h = await linkedPanelHarness();
  let rejectOld;
  const old = { capabilities: () => new Promise((_resolve, reject) => { rejectOld = reject; }) };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  h.render(old); await flush();
  const current = { capabilities: async () => ({ supportedVersions: [2] }) };
  h.render(current); await flush();
  rejectOld(new Error('stale')); await flush();
  expect(h.render(current).find(node => node.props?.role === 'alert')).toEqual([]);
  const unavailable = { capabilities: async () => ({ supportedVersions: [1] }) };
  h.render(unavailable); await flush();
  const result = h.render(unavailable);
  expect(result.host.props.query).toBeUndefined();
  expect(result.find(node => node.props?.role === 'alert')).toHaveLength(1);
});
