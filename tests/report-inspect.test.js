'use strict';

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://demo.aliwork.com'),
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
  detectActiveTool: jest.fn(() => null),
}));

const utils = require('../lib/core/utils');
const { run, summarizeReportSchema } = require('../lib/report/inspect');

function schemaFixture() {
  return {
    id: 'REPORT_1',
    gmtModified: 42,
    config: { prdId: 'PRD_1' },
    pages: [{
      id: 'PAGE_1',
      componentsTree: [{
        componentName: 'Page',
        children: [{
          componentName: 'RootContent',
          props: {
            layout: [{ i: 'field_1', x: 0, y: 0, w: 3, h: 22, moved: false, static: false }],
          },
          children: [{
            componentName: 'YoushuGroupedBarChart',
            id: 'node_1',
            props: {
              cid: 'cid_1',
              fieldId: 'field_1',
              dataSetModelMap: {
                chartData: {
                  dataViewQueryModel: {
                    cubeCode: 'FORM_1',
                    filterList: [{ filterKey: 'filter-1' }],
                  },
                  filterList: [{ filterKey: 'filter-1' }],
                },
              },
            },
          }],
        }],
      }],
    }],
  };
}

describe('report inspect', () => {
  let logSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    utils.loadAuthData.mockReturnValue({
      base_url: 'https://demo.aliwork.com',
      auth_mode: 'token',
      auth_source: 'token',
      corp_id: 'corp-1',
    });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => logSpy.mockRestore());

  test('summarizes revision and stable runtime binding identifiers', () => {
    expect(summarizeReportSchema(schemaFixture(), {
      appType: 'APP_1',
      reportId: 'REPORT_1',
      baseUrl: 'https://demo.aliwork.com/',
    })).toEqual({
      success: true,
      operation: 'report.inspect',
      appType: 'APP_1',
      reportId: 'REPORT_1',
      url: 'https://demo.aliwork.com/APP_1/workbench/REPORT_1',
      workbenchUrl: 'https://demo.aliwork.com/APP_1/workbench/REPORT_1',
      schemaVersion: 'V5',
      domainCode: 'tEXDRG',
      revision: 42,
      prdId: 'PRD_1',
      pageId: 'PAGE_1',
      componentCount: 1,
      components: [{
        componentName: 'YoushuGroupedBarChart',
        cid: 'cid_1',
        fieldId: 'field_1',
        pageId: 'PAGE_1',
        containerId: null,
        title: null,
        showComponentTitle: null,
        layout: { x: 0, y: 0, w: 3, h: 22 },
        dataSetKeys: ['chartData'],
        filterKeys: ['filter-1'],
        linkedFilters: [],
        cubeCodes: ['FORM_1'],
        fields: [],
        hideZeroValues: false,
        hideZeroCategories: false,
        hideZeroLegends: false,
      }],
      layout: [{ i: 'field_1', x: 0, y: 0, w: 3, h: 22, moved: false, static: false }],
    });
  });

  test('runs a V5+tEXDRG read-only fetch and emits parseable JSON', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: schemaFixture() });
    utils.httpPost.mockResolvedValue({ success: true, content: { data: [] } });

    const result = await run(['APP_1', 'REPORT_1', '--json']);

    expect(result).toMatchObject({
      operation: 'report.inspect',
      revision: 42,
      url: 'https://demo.aliwork.com/APP_1/workbench/REPORT_1',
      workbenchUrl: 'https://demo.aliwork.com/APP_1/workbench/REPORT_1',
      runtimeQueryVerified: true,
      components: [expect.objectContaining({
        cid: 'cid_1',
        queryProbe: { status: 'QUERY_OK', success: true, errorCode: null, errorMsg: null },
      })],
    });
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({
      formUuid: 'REPORT_1',
      schemaVersion: 'V5',
      domainCode: 'tEXDRG',
    });
    expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(result);
  });

  test('config-only exposes design bindings without querying data or looking up a missing prdId', async () => {
    const schema = schemaFixture();
    delete schema.config.prdId;
    const props = schema.pages[0].componentsTree[0].children[0].children[0].props;
    props.componentTitle = { type: 'i18n', zh_CN: '金额', meta: 'SENSITIVE_METADATA' };
    props.showComponentTitle = { type: 'js', source: 'SENSITIVE_CODE' };
    props.dataSetModelMap.chartData.measure = { cubeCode: 'FORM_1', fieldCode: 'amount', aggregateType: 'SUM' };
    props.dataSetModelMap.chartData.filterList = [{
      filterKey: 'region', filterType: 'relate', paramId: 'cid_region',
      fieldInfo: { fieldCode: 'region' }, value: 'SENSITIVE_FILTER',
    }];
    props.afterFetch = { type: 'js', source: 'SENSITIVE_SOURCE' };
    utils.httpGet.mockResolvedValue({ success: true, content: schema });
    const result = await run(['APP_1', 'REPORT_1', '--config-only', '--json']);
    expect(result).toMatchObject({
      configOnly: true, runtimeQueryVerified: false, revision: 42, prdId: null, components: [{
        cid: 'cid_1', title: '金额', showComponentTitle: null,
        linkedFilters: [{ dataSet: 'chartData', paramId: 'cid_region', fieldCode: 'region' }],
        fields: expect.arrayContaining([expect.objectContaining({
          cubeCode: 'FORM_1', fieldCode: 'amount', aggregateType: 'SUM', path: '$.chartData.measure',
        })]),
      }],
    });
    expect(result.components[0]).not.toHaveProperty('queryProbe');
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ formUuid: 'REPORT_1', domainCode: 'tEXDRG' });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(logSpy.mock.calls[0][0]).not.toContain('SENSITIVE');
  });

  test('fails closed for misspelled configuration flags', async () => {
    await expect(run(['APP_1', 'REPORT_1', '--config-onyl'])).rejects
      .toMatchObject({ code: 'REPORT_INSPECT_INVALID_ARGUMENTS' });
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('does not expose failed configuration payloads', async () => {
    utils.httpGet.mockResolvedValue({ success: false, content: 'SENSITIVE_SOURCE', errorMsg: 'SENSITIVE_FILTER' });
    await expect(run(['APP_1', 'REPORT_1', '--config-only'])).rejects.toMatchObject({
      code: 'REPORT_INSPECT_READ_FAILED', details: { reportId: 'REPORT_1', success: false },
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  test('custom return-data code has unknown zero-hiding state rather than a false claim', () => {
    const schema = schemaFixture();
    schema.pages[0].componentsTree[0].children[0].children[0].props.afterFetch = {
      type: 'js', source: 'function custom(data) { return data; }',
    };
    expect(summarizeReportSchema(schema).components[0].hideZeroValues).toBeNull();
  });
});
