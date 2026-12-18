'use strict';

jest.mock('../lib/core/yida-client', () => ({ createAuthRef: () => ({ baseUrl: 'https://test.aliwork.com' }), isAuthRefReady: () => true }));
jest.mock('../lib/report/http', () => ({ getReportSchema: jest.fn(), saveReportSchema: jest.fn() }));
jest.mock('../lib/report/runtime-probe', () => ({
  ...jest.requireActual('../lib/report/runtime-probe'), probeReportSchema: jest.fn(),
}));

const { getReportSchema, saveReportSchema } = require('../lib/report/http');
const { probeReportSchema, buildReportProbeTargets } = require('../lib/report/runtime-probe');
const { summarizeReportSchema } = require('../lib/report/inspect');
const { planEdit } = require('../lib/report/edit-plan');
const { edit, parseArgs } = require('../lib/report/edit');

const target = { appType: 'APP_1', reportId: 'REPORT_1' };
const request = changes => ({ target, input: { ...target, expectedRevision: 14, changes }, confirmed: [] });
const chart = (cid, type) => ({
  id: 'id_' + cid, componentName: type,
  props: {
    cid, fieldId: 'field_' + cid, componentTitle: { type: 'i18n', zh_CN: '销售', en_US: 'Sales' },
    showComponentTitle: true, settings: { container: { height: 260 } }, afterFetch: 'user hook',
    dataSetModelMap: { chartData: { filterList: [{ filterKey: 'filter_' + cid, paramId: 'shared' }] } },
  },
});
function fixture() {
  return {
    id: target.reportId, gmtModified: 14, config: {}, pages: [
      { id: 'P1', prdId: 'first', componentsTree: [{ componentName: 'Page' }] },
      { id: 'P2', prdId: 'second', componentsTree: [{
        componentName: 'RootContent', id: 'root', props: { layout: [
          { i: 'field_right', x: 3, y: 0, w: 3, h: 30 }, { i: 'field_left', x: 0, y: 0, w: 3, h: 30 },
        ] },
        children: [chart('left', 'YoushuGroupedBarChart'), chart('right', 'YoushuLineChart')],
      }] },
    ],
  };
}
const root = schema => schema.pages[1].componentsTree[0];
const remove = request([{ cid: 'left', remove: true }]);
const rename = request([{ cid: 'left', title: { zh_CN: '成交额' } }]);
const approved = { ...remove, confirmed: ['left'] };
beforeEach(() => {
  jest.resetAllMocks();
  getReportSchema.mockResolvedValueOnce(fixture());
  saveReportSchema.mockImplementation(async (_auth, _app, _report, schema) => {
    getReportSchema.mockResolvedValueOnce({ ...schema, gmtModified: 15 });
    return { success: true };
  });
  probeReportSchema.mockImplementation(async (_auth, _app, _report, _schema, { probeIds }) => ({
    runtimeQueryVerified: true, probes: probeIds.map(cid => ({ cid, success: true })),
  }));
});

test('swap is validated as one grid edit, preserving other languages and designer hooks', async () => {
  const args = request([{ cid: 'left', title: { zh_CN: '新名称' }, layout: { x: 3, h: 32 } },
    { cid: 'right', showComponentTitle: false, layout: { x: 0 } }]);
  const result = await edit(args);
  expect(result).toMatchObject({ revision: 15, readbackVerified: true, runtimeQueryVerified: true });
  expect(saveReportSchema).toHaveBeenCalledTimes(1);
  const [, , , saved, version] = saveReportSchema.mock.calls[0];
  expect(version).toBe(14);
  expect(root(saved).children.map(item => item.props.cid)).toEqual(['right', 'left']);
  expect(root(saved).children[1].props).toMatchObject({ componentTitle: { zh_CN: '新名称', en_US: 'Sales' },
    afterFetch: 'user hook', fieldId: 'field_left', settings: { container: { height: 284 } } });
  expect(root(saved).props.layout[1]).toMatchObject({ i: 'field_left', x: 3, h: 32 });
  expect(buildReportProbeTargets(saved).map(item => item.prdId)).toEqual(['second', 'second']);
  expect(summarizeReportSchema(saved).components[0]).toMatchObject({ showComponentTitle: false, pageId: 'P2', containerId: 'root' });
});

test('delete only the selected chart and its slot, probing the remaining chart', async () => {
  expect(await edit(approved)).toMatchObject({ removed: ['left'], probeIds: ['right'], readbackVerified: true });
  const saved = root(saveReportSchema.mock.calls[0][3]);
  expect(saved.children).toEqual([root(fixture()).children[1]]);
  expect(saved.props.layout.map(slot => slot.i)).toEqual(['field_right']);
});

test.each([
  [remove], [{ ...remove, confirmed: ['right'] }], [{ ...rename, confirmed: ['left'] }],
  [{ ...rename, input: { ...rename.input, expectedRevision: 12 } }],
  [{ ...rename, input: { ...rename.input, reportId: 'REPORT_2' } }],
  [request([{ cid: 'right', layout: { x: 0 } }])],
  [request([{ cid: 'left', layout: { w: 7 } }])],
  [request([{ cid: 'left', layout: { y: -1 } }])],
  [request([{ cid: 'left', layout: { i: 'right' } }])],
  [request([{ cid: 'left', title: { type: 'untrusted' } }])],
  [request([{ cid: 'left', afterFetch: 'overwrite' }])],
  [request([{ cid: 'left', remove: true, title: {} }])],
  [request([{ cid: 'left', remove: true }, { cid: 'right', remove: true }])],
  [request([{ cid: 'left', showComponentTitle: true }, { cid: 'left', remove: true }])],
  [request([{ cid: 'missing', remove: true }])],
])('invalid edits are atomic and perform no writes %#', async args => {
  await expect(edit(args)).rejects.toThrow();
  expect(saveReportSchema).not.toHaveBeenCalled();
});

test.each([
  container => {container.children[1].props.cid = 'left';},
  container => {container.children[1].props.fieldId = 'field_left';},
  container => {container.props.layout.pop();},
  container => {container.children[1].props.link = { target: 'left' };},
  container => {container.children[1].props.dataSetModelMap.chartData.filterList = [];},
  container => {container.children[0].componentName = 'YoushuSelectFilter';},
])('ambiguous ownership and broken dependencies reject removal %#', mutate => {
  const existing = fixture();
  mutate(root(existing));
  expect(() => planEdit(existing, target, remove.input)).toThrow();
});

test('preview includes identity and before/after layout, with no mutations', async () => {
  const result = await edit({ ...remove, dryRun: true });
  expect(result.diff[0]).toMatchObject({ cid: 'left', fieldId: 'field_left', before: { layout: { x: 0 } }, after: null });
  expect(saveReportSchema).not.toHaveBeenCalled();
});

test('an identical title does not save or probe', async () => {
  expect(await edit(request([{ cid: 'left', title: { zh_CN: '销售' } }]))).toMatchObject({ changed: false, mutationPerformed: false });
  expect(saveReportSchema).not.toHaveBeenCalled();
  expect(probeReportSchema).not.toHaveBeenCalled();
});

test('uncertain save after i18n binding is never replayed', async () => {
  saveReportSchema.mockImplementationOnce(async (...args) => {args[5]('schema_after_binding'); throw new Error('timeout');});
  await expect(edit(rename)).rejects.toMatchObject({ code: 'REPORT_EDIT_SAVE_FAILED',
    details: { writePhase: 'schema_after_binding', retrySafe: false, sideEffectState: 'unknown' } });
  expect(saveReportSchema).toHaveBeenCalledTimes(1);
});

test('drift on a different chart fails strict readback', async () => {
  getReportSchema.mockResolvedValueOnce(fixture());
  await expect(edit(rename)).rejects.toMatchObject({ code: 'REPORT_EDIT_READBACK_FAILED', details: { mutationPerformed: true } });
  expect(probeReportSchema).not.toHaveBeenCalled();
  expect(saveReportSchema).toHaveBeenCalledTimes(1);
});

test('missing probes cannot pass runtime verification', async () => {
  probeReportSchema.mockResolvedValueOnce({ runtimeQueryVerified: true, probes: [] });
  await expect(edit(approved)).rejects.toMatchObject({ code: 'REPORT_EDIT_QUERY_FAILED', details: { readbackVerified: true } });
  expect(saveReportSchema).toHaveBeenCalledTimes(1);
});

test('CLI rejects repeated, invalid and missing flags', () => {
  for (const flags of [[], ['--file'], ['--dry-run', '--dry-run'], ['--file', 'x', '--unknown', 'test']]) {
    expect(() => parseArgs(['APP_1', 'REPORT_1', ...flags])).toThrow();
  }
});

test('the CLI routes invalid edit files to the edit command before authentication', () => {
  const { spawnSync } = require('child_process');
  const result = spawnSync(process.execPath, [require.resolve('../bin/yida.js'), 'report', 'edit', 'APP_1', 'REPORT_1',
    '--file', __filename, '--json'], {
    encoding: 'utf8', env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1', NODE_NO_WARNINGS: '1' },
  });
  expect(result.status).not.toBe(0);
  expect(JSON.parse(result.stderr)).toMatchObject({ errorCode: 'REPORT_EDIT_INVALID', details: { reason: 'file' } });
});

test('managed execution never applies a removal even if the file and confirmation agree', async () => {
  const managed = jest.spyOn(require('../lib/agent/managed-context'), 'readManagedContext').mockReturnValue({ appType: target.appType });
  try {
    await expect(edit(approved)).rejects.toMatchObject({ code: 'REPORT_EDIT_INVALID', details: { reason: 'managed_remove' } });
    expect(getReportSchema).not.toHaveBeenCalled();
    expect(saveReportSchema).not.toHaveBeenCalled();
  } finally {managed.mockRestore();}
});

test('retains manually configured height when resizing and rejects bound titles', () => {
  const schema = fixture();
  root(schema).children[0].props.settings.container.height = 333;
  const change = request([{ cid: 'left', layout: { h: 34 } }]);
  expect(root(planEdit(schema, target, change.input).schema).children[0].props.settings.container.height).toBe(333);
  root(schema).children[0].props.componentTitle.key = 'externalTitle';
  expect(() => planEdit(schema, target, rename.input)).toThrow();
});
