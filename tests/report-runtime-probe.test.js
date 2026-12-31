'use strict';

const querystring = require('querystring');

jest.mock('../lib/core/utils', () => ({
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
}));

const utils = require('../lib/core/utils');
const {
  buildReportProbeTargets,
  probeReportSchema,
  repairMetadataFieldCodes,
} = require('../lib/report/runtime-probe');

const authRef = {
  baseUrl: 'https://demo.aliwork.com',
  authMode: 'token',
  authSource: 'token',
  authData: { auth_mode: 'token', auth_source: 'token' },
};

function reportSchema(fieldCode = 'selectField_status_value') {
  return {
    id: 'REPORT_1',
    gmtModified: 101,
    config: { prdId: 'PRD_1' },
    pages: [{
      componentsTree: [{
        componentName: 'Page',
        children: [{
          componentName: 'RootContent',
          children: [{
            componentName: 'YoushuPieChart',
            id: 'cid_status',
            props: {
              cid: 'cid_status',
              title: '状态分布',
              dataSetModelMap: {
                chartData: {
                  xField: {
                    cubeCode: 'FORM_CONTRACT',
                    fieldCode,
                    aggregateType: 'NONE',
                  },
                },
              },
            },
          }],
        }],
      }],
    }],
  };
}

describe('report runtime query probe', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('extracts real component bindings and sends a read-only runtime query', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: { data: [] } });

    const targets = buildReportProbeTargets(reportSchema(), { reportId: 'REPORT_1' });
    expect(targets).toEqual([expect.objectContaining({
      reportId: 'REPORT_1',
      prdId: 'PRD_1',
      cid: 'cid_status',
      className: 'YoushuPieChart',
      dataSetKey: 'chartData',
      fields: [expect.objectContaining({ fieldCode: 'selectField_status_value' })],
    })]);

    await expect(probeReportSchema(authRef, 'APP_1', 'REPORT_1', reportSchema()))
      .resolves.toMatchObject({ runtimeQueryVerified: true });
    const [baseUrl, requestPath, body] = utils.httpPost.mock.calls[0];
    expect(baseUrl).toBe('https://demo.aliwork.com');
    expect(requestPath).toContain('/APP_1/visual/visualizationDataRpc/getDataAsync.json');
    expect(querystring.parse(body)).toMatchObject({
      prdId: 'PRD_1',
      pageId: 'REPORT_1',
      cid: 'cid_status',
      componentClassName: 'YoushuPieChart',
      dataSetKey: 'chartData',
      enabledCache: 'false',
    });
  });

  test('classifies metadata errors and narrowly repairs only the failed component', async () => {
    utils.httpPost.mockResolvedValue({
      success: false,
      errorMsg: '元数据没有找到 cubeCode: FORM_CONTRACT, fieldCode: selectField_status_value',
    });
    const probe = await probeReportSchema(authRef, 'APP_1', 'REPORT_1', reportSchema());

    expect(probe).toMatchObject({
      runtimeQueryVerified: false,
      probes: [expect.objectContaining({ errorCode: 'REPORT_METADATA_FIELD_NOT_FOUND' })],
    });
    const repair = repairMetadataFieldCodes(reportSchema(), probe.probes);
    expect(repair).toMatchObject({
      changed: 1,
      replacements: [{
        cid: 'cid_status',
        from: 'selectField_status_value',
        to: 'selectField_status',
      }],
    });
    expect(JSON.stringify(repair.schema)).toContain('selectField_status');
    expect(JSON.stringify(repair.schema)).not.toContain('selectField_status_value');
  });

  test('resolves missing prdId from the current report navigation topicId', async () => {
    const schema = reportSchema();
    delete schema.config.prdId;
    utils.httpGet.mockResolvedValue({
      success: true,
      content: [{ formUuid: 'REPORT_1', topicId: 'TOPIC_1' }],
    });
    utils.httpPost.mockResolvedValue({ success: true, content: { data: [] } });

    const result = await probeReportSchema(authRef, 'APP_1', 'REPORT_1', schema);

    expect(result).toMatchObject({
      runtimeQueryVerified: true,
      probes: [expect.objectContaining({ prdId: 'TOPIC_1' })],
    });
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][1]).toContain('getFormNavigationListByOrder.json');
  });

  test('does not rewrite non-metadata failures', () => {
    const repair = repairMetadataFieldCodes(reportSchema(), [{
      cid: 'cid_status',
      errorCode: 'REPORT_RATE_LIMITED',
      fields: [{ fieldCode: 'selectField_status_value' }],
    }]);
    expect(repair.changed).toBe(0);
    expect(JSON.stringify(repair.schema)).toContain('selectField_status_value');
  });

  test.each([
    ['selectField_status_value', 'selectField_status'],
    ['radioField_status_value', 'radioField_status'],
    ['checkboxField_tags_value', 'checkboxField_tags'],
    ['employeeField_owner_value', 'employeeField_owner'],
  ])('repairs the supported runtime metadata candidate %s', (from, to) => {
    const repair = repairMetadataFieldCodes(reportSchema(from), [{
      cid: 'cid_status',
      errorCode: 'REPORT_METADATA_FIELD_NOT_FOUND',
      fields: [{ fieldCode: from }],
    }]);
    expect(repair).toMatchObject({ changed: 1, replacements: [{ cid: 'cid_status', from, to }] });
  });
});

describe('real report grouped filter scenario', () => {
  const { runGroupedReport } = require('../scripts/e2e-real/report/runner');
  const env = { OPENYIDA_E2E: '1', OPENYIDA_E2E_REPORT: '1', OPENYIDA_E2E_REPORT_RUNTIME: '1' };
  const config = {
    appType: 'APP_1', reportId: 'REPORT_1', cid: 'cid_status',
    groups: { before: { A: 1000, B: 500 }, filtered: { A: 1000 } },
  };
  const both = [{ group: 'B', sum: 500 }, { group: 'A', sum: 1000 }];
  function page(data) {
    return { success: true, content: { data, totalCount: data.length,
      meta: [{ alias: 'group' }, { alias: 'sum' }] } };
  }

  let schema, components;
  beforeEach(() => {
    jest.clearAllMocks();
    schema = reportSchema();
    components = schema.pages[0].componentsTree[0].children[0].children;
    const [table] = components;
    components.push({
      componentName: 'YoushuSelectFilter',
      props: { cid: 'select', dataSetModelMap: { selectFilter: { valueField: [{ fieldCode: 'contract', cubeCode: 'orders' }] } } },
    });
    table.componentName = 'YoushuTable';
    table.props.dataSetModelMap = { table: {
      columnFields: [{ fieldCode: 'contract', cubeCode: 'orders', aggregateType: 'NONE' }, { fieldCode: 'money', aggregateType: 'SUM' }],
      filterList: [{ filterType: 'relate', paramId: 'select-selectFilter', filterKey: 'filter-live', fieldInfo: { fieldCode: 'contract' } }],
    } };
    utils.httpGet.mockResolvedValue(schema);
    utils.httpPost.mockReset();
  });

  test('uses the bound filter key and clears it in a third uncached runtime query', async () => {
    utils.httpPost.mockResolvedValueOnce(page(both)).mockResolvedValueOnce(page([both[1]])).mockResolvedValueOnce(page(both));
    const result = await runGroupedReport(config, { authRef, env });
    expect(result).toEqual({ status: 'passed', groupsMatched: true, groupsRestored: true });
    const requests = utils.httpPost.mock.calls.map(([, url, body]) => {
      expect(url).toContain('/visualizationDataRpc/getDataAsync.json');
      const args = querystring.parse(body);
      expect(args).toMatchObject({ pageId: 'REPORT_1', cid: 'cid_status', enabledCache: 'false' });
      return JSON.parse(args.queryContext);
    });
    expect(requests.map(request => request.filterValueMap)).toEqual([{}, { 'filter-live': ['A'] }, {}]);
    expect(requests.every(request => request.needTotalCount && request.paging.limit > 1)).toBe(true);
  });

  test.each([
    ['missing dropdown', () => components.pop()],
    ['stale link', () => {components[0].props.dataSetModelMap.table.filterList[0].paramId = 'old-selectFilter';}],
    ['different control', () => {components[1].componentName = 'YoushuTimeFilter';}],
    ['empty dropdown', () => {components[1].props.dataSetModelMap.selectFilter.valueField = [];}],
    ['wrong dataset', () => {components[0].props.dataSetModelMap = { other: components[0].props.dataSetModelMap.table };}],
    ['wrong source field', () => {components[1].props.dataSetModelMap.selectFilter.valueField[0].fieldCode = 'region';}],
    ['wrong source cube', () => {components[1].props.dataSetModelMap.selectFilter.valueField[0].cubeCode = 'other';}],
    ['dropdown on another unnamed page', () => schema.pages.push({ componentsTree: [components.pop()] })],
    ['ambiguous dropdown', () => components.push({ ...components[1] })],
  ])('rejects %s before any chart query', async (_, invalidate) => {
    invalidate();
    await expect(runGroupedReport(config, { authRef, env })).rejects.toMatchObject({ code: 'REPORT_E2E_FILTER_LINK_INVALID' });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('requires both opt-in and the grouped expectations before a remote read', async () => {
    await expect(runGroupedReport(config, { authRef, env: {} })).rejects.toThrow();
    await expect(runGroupedReport({ ...config, groups: undefined }, { authRef, env })).rejects.toThrow();
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('a stale cid fails before any chart query', async () => {
    await expect(runGroupedReport({ ...config, cid: 'missing' }, { authRef, env }))
      .rejects.toMatchObject({ code: 'REPORT_E2E_BINDING_MISSING' });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('pending chart results never count as a complete page even if all values match', async () => {
    const pending = page(both);
    pending.content.continuePolling = true;
    utils.httpPost.mockResolvedValueOnce(pending).mockResolvedValueOnce(page([both[1]])).mockResolvedValueOnce(page(both));
    await expect(runGroupedReport(config, { authRef, env })).rejects.toMatchObject({ code: 'REPORT_E2E_RUNTIME_INVALID' });
  });

  test.each([
    ['filter ignored', [both, both, both]],
    ['not cleared', [both, [both[1]], [both[1]]]],
    ['same total, swapped groups', [both, [both[1]], [{ group: 'A', sum: 500 }, { group: 'B', sum: 1000 }]]],
  ])('fails when %s', async (_, responses) => {
    for (const rows of responses) {utils.httpPost.mockResolvedValueOnce(page(rows));}
    await expect(runGroupedReport(config, { authRef, env })).rejects.toMatchObject({ code: 'REPORT_E2E_RUNTIME_INVALID' });
  });
});
