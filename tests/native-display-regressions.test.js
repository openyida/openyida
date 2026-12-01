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
    const states = ['East', true, '', true, ''];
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
      states.push(true, '', true, '');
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
