'use strict';

const querystring = require('querystring');

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  triggerLogin: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://demo.aliwork.com'),
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
  detectActiveTool: jest.fn(() => null),
}));

jest.mock('../lib/core/chalk', () => ({
  warn: jest.fn(),
}));
jest.mock('../lib/app/analysis', () => ({
  execute: jest.fn(),
}));
jest.mock('../lib/report/runtime-probe', () => ({
  ...jest.requireActual('../lib/report/runtime-probe'),
  probeReportSchema: jest.fn(),
  repairMetadataFieldCodes: jest.fn(),
}));

const utils = require('../lib/core/utils');
const { warn } = require('../lib/core/chalk');
const { createBlankReport, saveReportSchema } = require('../lib/report/http');
const createReport = require('../lib/report/index');
const appendReport = require('../lib/report/append');
const { STALE_SCHEMA_MESSAGE } = require('../lib/core/server-revision');
const { execute: executeAnalysis } = require('../lib/app/analysis');
const { probeReportSchema, repairMetadataFieldCodes } = require('../lib/report/runtime-probe');

const authRef = {
  baseUrl: 'https://demo.aliwork.com',
  authMode: 'token',
  authSource: 'token',
  corpId: 'corp-1',
  userId: 'user-1',
  authData: {
    base_url: 'https://demo.aliwork.com',
    auth_mode: 'token',
    auth_source: 'token',
    corp_id: 'corp-1',
    user_id: 'user-1',
  },
};

const chartConfig = [{
  type: 'bar',
  title: '销售额',
  cubeCode: 'FORM_SALES',
  xField: { fieldCode: 'textField_name', aliasName: '名称', dataType: 'STRING' },
  yField: [{ fieldCode: 'numberField_amount', aliasName: '金额', dataType: 'NUMBER' }],
}];

function makeReportSchema() {
  return {
    gmtModified: 100,
    pages: [{
      componentsMap: [],
      componentsTree: [{
        children: [{
          componentName: 'RootContent',
          props: { layout: [] },
          children: [],
        }],
      }],
    }],
  };
}

describe('report command helpers', () => {
  test('check validates source metadata and chart configuration without creating or saving a report', async () => {
    const result = await createReport.run(['APP_XXX', '配置预检', JSON.stringify(chartConfig), '--check', '--json']);
    expect(result).toMatchObject({ success: true, checkedOnly: true, remoteWrites: 0,
      mutationPerformed: false, layoutColumns: 6, runtimeQueryVerified: false });
    expect(executeAnalysis).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });
  test.each(['--check=false', '--unknown'])('unknown report flags are rejected before any source read: %s', async flag => {
    await expect(createReport.run(['APP_XXX', '预检', JSON.stringify(chartConfig), flag])).rejects.toMatchObject({
      code: 'CREATE_REPORT_INVALID_ARGUMENTS', message: 'openyida ' + require('../lib/core/command-usages').getCommandParameters('create-report').usage });
    expect(executeAnalysis).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });
  test('invalid report guidance uses cube metadata rather than form component fields', async () => {
    await expect(createReport.run(['APP_XXX', '布局错误', JSON.stringify([{ ...chartConfig[0], w: 12 }]), '--check']))
      .rejects.toMatchObject({ code: 'CREATE_REPORT_CHART_CONFIG_INVALID' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('openyida analysis fields'));
    expect(executeAnalysis).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
    const { parseArgs } = jest.requireActual('../lib/app/analysis');
    for (const messages of Object.values(require('../lib/report/i18n-messages'))) {
      const command = messages.source_fields_hint.match(/openyida analysis fields <appType> --cube-code <cubeCode> --json/)[0];
      expect(parseArgs(command.replace('<appType>', 'APP_TEST').replace('<cubeCode>', 'FORM_TEST').split(' ').slice(2)))
        .toMatchObject({ action: 'fields', appType: 'APP_TEST', cubeCode: 'FORM_TEST' });
    }
  });
  let logSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    utils.httpGet.mockReset();
    utils.httpPost.mockReset();
    utils.loadAuthData.mockReturnValue({
      base_url: authRef.baseUrl,
      auth_mode: 'token',
      auth_source: 'token',
      corp_id: 'corp-1',
      user_id: 'user-1',
    });
    utils.requestWithAutoLogin.mockImplementation((requestFn, ref) => requestFn(ref));
    executeAnalysis.mockResolvedValue({ fields: [
      { fieldCode: 'textField_name' },
      { fieldCode: 'numberField_amount' },
      { fieldCode: 'dateField_hireDate' },
      { fieldCode: 'selectField_status_value' },
    ] });
    probeReportSchema.mockResolvedValue({
      success: true,
      runtimeQueryVerified: true,
      probes: [{
        cid: 'cid_1',
        className: 'YoushuGroupedBarChart',
        dataSetKey: 'chartData',
        fields: [],
        status: 'QUERY_OK',
        success: true,
      }],
    });
    repairMetadataFieldCodes.mockReturnValue({ schema: {}, changed: 0, replacements: [] });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  test('createBlankReport and saveReportSchema use yida-client form posts', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_1' } })
      .mockResolvedValueOnce({ success: true });

    await createBlankReport(authRef, 'APP_XXX', '销售报表');
    await saveReportSchema(authRef, 'APP_XXX', 'REPORT_1', { pages: [] }, 100);

    expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/query/formdesign/saveFormSchemaInfo.json');
    expect(querystring.parse(utils.httpPost.mock.calls[0][2])).toMatchObject({
      formType: 'report',
    });
    expect(utils.httpPost.mock.calls[1][1]).toBe('/alibaba/web/APP_XXX/_view/query/formdesign/saveFormSchema.json');
    expect(querystring.parse(utils.httpPost.mock.calls[1][2])).toMatchObject({
      formUuid: 'REPORT_1',
      schemaVersion: 'V5',
      domainCode: 'tEXDRG',
      gmtModified: '100',
    });
    expect(querystring.parse(utils.httpPost.mock.calls[1][2])).not.toHaveProperty('importSchema');
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
  });

  test.each([
    ['login expiry', { __needLogin: true }],
    ['CSRF expiry', { __csrfExpired: true }],
    ['redirect', { __needLogin: true, __httpStatus: 302 }],
    ['ordinary failure', { success: false, errorCode: 'FAILED' }],
  ])('report Schema save sends exactly once on %s', async (label, response) => {
    utils.httpPost.mockResolvedValue(response);

    await expect(saveReportSchema(
      authRef,
      'APP_XXX',
      'REPORT_1',
      { pages: [] },
      100
    )).resolves.toEqual(response);

    expect(label).toBeTruthy();
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
  });

  test.each([undefined, false, true])('create-report persists explicit hideZeroValues=%p through save/readback', async hideZeroValues => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_1' } })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        const { id: serverOwnedId, ...persisted } = JSON.parse(saveBody.content);
        expect(serverOwnedId).toBe('REPORT_1');
        return {
          success: true,
          content: { ...persisted, gmtModified: 101 },
        };
      });

    const config = [{ ...chartConfig[0], ...(hideZeroValues === undefined ? {} : { hideZeroValues }) }];
    const result = await createReport.run(['APP_XXX', '销售报表', JSON.stringify(config)]);

    expect(result).toMatchObject({
      success: true,
      reportId: 'REPORT_1',
      reportTitle: '销售报表',
      appType: 'APP_XXX',
      chartCount: 1,
      readbackVerified: true,
      runtimeQueryVerified: true,
      verificationLevel: 'strict-schema-content',
      omitted: expect.any(Array),
      url: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_1',
      workbenchUrl: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_1',
    });
    const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
    expect(JSON.parse(saveBody.content)).toMatchObject({
      id: 'REPORT_1',
      pages: expect.any(Array),
    });
    const { summarizeReportSchema } = require('../lib/report/inspect');
    const summary = summarizeReportSchema(JSON.parse(saveBody.content));
    expect(summary.components.find(component => component.componentName === 'YoushuGroupedBarChart').hideZeroValues)
      .toBe(hideZeroValues === true);
    expect(saveBody.gmtModified).toBe('100');
    expect(saveBody.domainCode).toBe('tEXDRG');
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({
      formUuid: 'REPORT_1',
      schemaVersion: 'V5',
      domainCode: 'tEXDRG',
    });
    expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(result);
    expect(warn.mock.calls.flat().join(' ')).toContain('敏感标识已隐藏');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('corp-1');
  });

  test('create-report repairs a metadata field mismatch on the same report before success', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_REPAIR' } })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        return { success: true, content: { ...JSON.parse(saveBody.content), gmtModified: 101 } };
      })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[2][2]);
        return { success: true, content: { ...JSON.parse(saveBody.content), gmtModified: 102 } };
      });
    probeReportSchema
      .mockResolvedValueOnce({
        success: false,
        runtimeQueryVerified: false,
        probes: [{
          cid: 'cid_status',
          className: 'YoushuPieChart',
          dataSetKey: 'chartData',
          fields: [{ fieldCode: 'selectField_status_value' }],
          status: 'QUERY_FAILED',
          success: false,
          errorCode: 'REPORT_METADATA_FIELD_NOT_FOUND',
          errorMsg: 'metadata missing',
        }],
      })
      .mockResolvedValueOnce({
        success: true,
        runtimeQueryVerified: true,
        probes: [{
          cid: 'cid_status',
          className: 'YoushuPieChart',
          dataSetKey: 'chartData',
          fields: [{ fieldCode: 'selectField_status' }],
          status: 'QUERY_OK',
          success: true,
        }],
      });
    repairMetadataFieldCodes.mockImplementation(schema => ({
      schema,
      changed: 1,
      replacements: [{ cid: 'cid_status', from: 'selectField_status_value', to: 'selectField_status' }],
    }));

    const result = await createReport.run(['APP_XXX', '状态报表', JSON.stringify(chartConfig)]);

    expect(result).toMatchObject({
      success: true,
      reportId: 'REPORT_REPAIR',
      runtimeQueryVerified: true,
      runtimeRepair: { attempted: true, changed: 1 },
    });
    expect(createBlankReport).toBeDefined();
    expect(utils.httpPost.mock.calls.filter(call => call[1].includes('saveFormSchemaInfo'))).toHaveLength(1);
    expect(probeReportSchema).toHaveBeenCalledTimes(2);
  });

  test('create-report returns one owned residual when runtime query still fails', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_RUNTIME_FAIL' } })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        return { success: true, content: { ...JSON.parse(saveBody.content), gmtModified: 101 } };
      });
    probeReportSchema.mockResolvedValueOnce({
      success: false,
      runtimeQueryVerified: false,
      probes: [{
        cid: 'cid_status',
        className: 'YoushuPieChart',
        dataSetKey: 'chartData',
        fields: [{ fieldCode: 'selectField_status_value' }],
        status: 'QUERY_FAILED',
        success: false,
        errorCode: 'REPORT_METADATA_FIELD_NOT_FOUND',
        errorMsg: 'metadata missing',
      }],
    });

    await expect(createReport.run([
      'APP_XXX',
      '状态报表',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'REPORT_RUNTIME_QUERY_FAILED',
      details: {
        partial: true,
        retrySafe: false,
        residual: { reportId: 'REPORT_RUNTIME_FAIL', owned: true },
        failedCharts: [expect.objectContaining({ cid: 'cid_status' })],
      },
    });
    expect(utils.httpPost.mock.calls.filter(call => call[1].includes('saveFormSchemaInfo'))).toHaveLength(1);
  });

  test('create-report accepts readback after platform strips client-only filter metadata', async () => {
    const config = {
      charts: chartConfig,
      filters: [{
        title: '状态',
        cubeCode: 'FORM_SALES',
        valueField: { fieldCode: 'selectField_status', aliasName: '状态', dataType: 'STRING' },
        labelField: { fieldCode: 'selectField_status', aliasName: '状态', dataType: 'STRING' },
        filterFieldCode: 'selectField_status',
        linkTo: [0],
      }],
    };
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_FILTER' } })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        const { id, ...persisted } = JSON.parse(saveBody.content);
        expect(id).toBe('REPORT_FILTER');
        expect(JSON.stringify(persisted)).not.toContain('__filterMeta__');
        return { success: true, content: { ...persisted, gmtModified: 101 } };
      });

    await expect(createReport.run([
      'APP_XXX',
      '筛选器报表',
      JSON.stringify(config),
    ])).resolves.toMatchObject({
      success: true,
      reportId: 'REPORT_FILTER',
      readbackVerified: true,
    });
  });

  const linkedSales = () => ({
    charts: [
      { ...chartConfig[0], type: 'pie', title: '地区', clickLinkTo: ['联动'] },
      { ...chartConfig[0], title: '联动' },
      { ...chartConfig[0], title: '全量' },
    ],
    filters: [
      { type: 'dateRange', cubeCode: 'FORM_SALES', label: '日期', fieldCode: 'dateField_hireDate', linkTo: [0, 1] },
      { type: 'select', cubeCode: 'FORM_SALES', fieldCode: 'selectField_status', linkTo: ['地区', '联动'] },
    ],
  });
  const salesFields = [
    { fieldCode: 'textField_name', dataType: 'STRING' }, { fieldCode: 'numberField_amount', dataType: 'DOUBLE' },
    { fieldCode: 'dateField_hireDate', dataType: 'DATE' }, { fieldCode: 'selectField_status_value', dataType: 'STRING' },
  ];

  test('date and select filters compose with a chart click without touching the control chart', async () => {
    executeAnalysis.mockResolvedValue({ fields: salesFields });
    utils.httpPost.mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_R' } })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => ({
        success: true, content: { ...JSON.parse(querystring.parse(utils.httpPost.mock.calls[1][2]).content), gmtModified: 101 },
      }));
    const result = await createReport.run(['APP_XXX', '销售', JSON.stringify(linkedSales())]);
    expect(result.readbackVerified).toBe(true);
    const page = JSON.parse(querystring.parse(utils.httpPost.mock.calls[1][2]).content).pages[0];
    expect(page.componentsMap.map(c => c.componentName)).toEqual(expect.arrayContaining(['YoushuTimeFilter', 'YoushuSelectFilter']));
    const root = page.componentsTree[0];
    const walk = node => [node, ...(node.children || []).flatMap(walk)];
    const container = walk(root).find(c => c.componentName === 'YoushuTopFilterContainer');
    expect(container.props).toMatchObject({ searchBtn: true, resetBtn: true });
    const [date, select] = container.children;
    expect(date.props).toMatchObject({ autoLink: false, settings: { dataConfig: { isRange: true }, styleConfig: { hasClear: true } },
      dataSetModelMap: { filterData: { valueField: [{ dataType: 'DATE', timeGranularityType: 'DAY' }] } } });
    const [source, target, control] = root.children.find(c => c.componentName === 'RootContent').children.map(n => n.props);
    expect(source.enableFilterFunction).toBe(true);
    const shared = [
      { paramId: date.props.cid + '-filterData', conditionType: 'Between', fieldInfo: { dataType: 'DATE', timeGranularityType: 'DAY' } },
      { paramId: select.props.cid + '-selectFilter', conditionType: 'EqualTo' },
    ];
    expect(source.dataSetModelMap.chartData.filterList).toMatchObject(shared);
    const ds = target.dataSetModelMap.chartData;
    expect(ds.filterList).toMatchObject([
      { paramId: source.cid + '-chartData', conditionType: 'EqualTo', fieldInfo: { fieldCode: 'textField_name' } },
      ...shared,
    ]);
    const model = ds.dataViewQueryModel;
    for (const { paramId, conditionType, filterKey, fieldInfo } of ds.filterList) {
      const link = model.filterList.find(f => f.filterKey === filterKey);
      expect(link).toMatchObject({ paramId, conditionType, alias: fieldInfo.alias });
      expect(link.value).toBeUndefined();
      const ref = model.fieldDefinitionList.find(f => f.alias === link.alias);
      expect(ref).toMatchObject({ fieldCode: fieldInfo.fieldCode, dataType: fieldInfo.dataType });
      expect(ref.timeGranularityType).toBe(fieldInfo.timeGranularityType);
    }
    const summary = require('../lib/report/inspect').summarizeReportSchema({ gmtModified: 101, pages: [page] });
    expect(summary.components.find(c => c.cid === date.props.cid)).toMatchObject({ isRange: true });
    expect(summary.components.find(c => c.cid === source.cid)).toMatchObject({ enableFilterFunction: true });
    expect(summary.components.find(c => c.cid === target.cid).linkedFilters.map(f => f.paramId))
      .toEqual(ds.filterList.map(f => f.paramId));
    expect(summary.components.find(c => c.cid === control.cid).linkedFilters).toEqual([]);
    expect(control.dataSetModelMap.chartData.filterList).toEqual([]);
    expect(control.dataSetModelMap.chartData.dataViewQueryModel.filterList).toEqual([]);
  });

  test.each([
    ['unknown filter type', c => { c.filters[0].type = 'dateTypo'; }],
    ['date type', c => { c.filters[0].dataType = 'STRING'; }],
    ['invalid target cube', c => { c.charts[1].cubeCode = {}; }],
    ['invalid date binding', c => { c.filters[0].filterFieldCode = {}; }],
    ['unresolved date target', c => { c.filters[0].linkTo = [99]; }],
    ['source without click events', c => { c.charts[0].type = 'bar'; }],
    ['non-text dimension', c => { c.charts[0].xField = { fieldCode: 'n', dataType: 'DOUBLE' }; }],
    ['cycle', c => { c.charts[0].clickLinkTo = [0]; }],
    ['ambiguous title', c => { c.charts[2].title = '联动'; }],
    ['empty scope', c => { c.charts[0].clickLinkTo = []; }],
    ['cross-cube', c => { c.filters = []; c.charts[1].cubeCode = 'FORM_OTHER'; }],
  ])('rejects invalid linkage before writing or querying: %s', async (_label, mutate) => {
    const config = linkedSales();
    mutate(config);
    await expect(createReport.run(['APP_XXX', 'bad', JSON.stringify(config)])).rejects.toMatchObject({
      code: 'CREATE_REPORT_CHART_CONFIG_INVALID',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(executeAnalysis).not.toHaveBeenCalled();
  });

  test.each([
    [2, 'CREATE_REPORT_DATE_FIELD_INVALID'], [0, 'CREATE_REPORT_CLICK_FIELD_INVALID'],
  ])('checks real cube type for binding %i before creating a report', async (index, code) => {
    executeAnalysis.mockResolvedValue({ fields: salesFields.map((f, i) => i === index ? { ...f, dataType: 'DOUBLE' } : f) });
    await expect(createReport.run(['APP_XXX', 'bad', JSON.stringify(linkedSales())]))
      .rejects.toMatchObject({ code, details: { remoteWrites: 0 } });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('click targets resolve inside the appended chart group', () => {
    const [source, target, control] = appendReport.createOwnedAppendMutation(linkedSales().charts, 'tenant').nodes;
    expect(target.props.dataSetModelMap.chartData.filterList).toMatchObject([{ paramId: source.props.cid + '-chartData' }]);
    expect(control.props.dataSetModelMap.chartData.filterList).toEqual([]);
  });

  test('create-report fails closed when the single create write returns no report identity', async () => {
    utils.httpPost.mockResolvedValueOnce({ success: true, content: {} });

    await expect(createReport.run([
      'APP_XXX',
      '销售报表',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_IDENTITY_MISSING',
      details: {
        partial: true,
        residual: {
          type: 'report',
          appType: 'APP_XXX',
          reportId: null,
          owned: 'unknown',
          deleteAttempted: false,
        },
      },
    });

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
  });

  test('create-report rejects an invalid timeGranularityType before remote writes', async () => {
    const invalidConfig = [{
      ...chartConfig[0],
      xField: {
        fieldCode: 'dateField_hireDate',
        aliasName: '入职日期',
        dataType: 'DATE',
        timeGranularityType: 'DECADE',
      },
    }];

    await expect(createReport.run([
      'APP_XXX',
      '入职报表',
      JSON.stringify(invalidConfig),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_CHART_CONFIG_INVALID',
    });

    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });

  test('create-report rejects source fields that do not exist before creating a blank report', async () => {
    const invalidConfig = [{
      type: 'bar',
      title: '错误计数',
      cubeCode: 'FORM_SALES',
      xField: 'textField_name',
      yField: 'count',
    }];

    await expect(createReport.run([
      'APP_XXX',
      '错误字段报表',
      JSON.stringify(invalidConfig),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_SOURCE_FIELD_NOT_FOUND',
      details: {
        formUuid: 'FORM-SALES',
        missingFields: ['count'],
        remoteWrites: 0,
      },
    });

    expect(executeAnalysis).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('source preflight preserves the built-in pid COUNT measure without fetching metadata', async () => {
    const configured = createReport.collectConfiguredFieldCodes([{
      type: 'indicator',
      cubeCode: 'FORM_SALES',
      kpi: { fieldCode: 'pid', aggregateType: 'COUNT' },
    }], []);

    expect(configured.has('FORM_SALES')).toBe(false);
    await createReport.preflightReportSourceFields({}, 'APP_XXX', [{
      type: 'indicator',
      cubeCode: 'FORM_SALES',
      kpi: { fieldCode: 'pid', aggregateType: 'COUNT' },
    }], []);
    expect(executeAnalysis).not.toHaveBeenCalled();
  });

  test('create-report never prints an inline chart config containing organization metadata', async () => {
    const sensitiveMarker = 'tenant-secret-marker';
    const config = JSON.stringify({
      charts: [],
      filters: [{ cubeCode: 'FORM_SALES', cubeTenantId: sensitiveMarker }],
    });

    await expect(createReport.run(['APP_XXX', '安全日志报表', config])).rejects.toBeTruthy();

    expect(warn.mock.calls.flat().join(' ')).not.toContain(sensitiveMarker);
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test.each([
    { ...chartConfig[0], type: 'radar' },
    { ...chartConfig[0], type: undefined },
    { ...chartConfig[0], type: 'combo', xField: undefined, yField: undefined, leftYFields: chartConfig[0].yField },
  ])('create-report fails closed on unsupported or incomplete capability before remote writes', async (invalidChart) => {
    await expect(createReport.run([
      'APP_XXX',
      '无效报表',
      JSON.stringify([invalidChart]),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_CHART_CONFIG_INVALID',
    });

    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });

  test.each([
    { ...chartConfig[0], hideZeroValues: 'true' },
    { ...chartConfig[0], type: 'line', hideZeroValues: true },
    { ...chartConfig[0], hideZeroValues: true, afterFetch: { source: 'function custom(data) {return data;}' } },
  ])('zero-value opt-in validation prevents create and append writes: %p', async invalidChart => {
    await expect(createReport.run(['APP_XXX', '零值报表', JSON.stringify([invalidChart])])).rejects.toThrow();
    await expect(appendReport.run(['APP_XXX', 'REPORT_1', JSON.stringify([invalidChart])])).rejects.toThrow();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('create-report validates explicit filter link/cube/field consistency before remote writes', async () => {
    const invalidConfig = {
      charts: chartConfig,
      filters: [{
        title: '状态',
        cubeCode: 'FORM_OTHER',
        valueField: { fieldCode: 'selectField_status' },
        filterFieldCode: 'selectField_other',
        linkTo: ['missing chart'],
      }],
    };

    await expect(createReport.run([
      'APP_XXX',
      '无效筛选报表',
      JSON.stringify(invalidConfig),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_CHART_CONFIG_INVALID',
      details: {
        issues: expect.arrayContaining([
          expect.objectContaining({ code: 'REPORT_FILTER_LINK_TARGET_INVALID' }),
          expect.objectContaining({ code: 'REPORT_FILTER_FIELD_MISMATCH' }),
        ]),
      },
    });

    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });

  test('create-report exposes a structured owned residual when post-create save fails', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_PARTIAL' } })
      .mockResolvedValueOnce({ success: false, errorCode: 'SAVE_FAILED', errorMsg: 'save failed' });
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } });

    await expect(createReport.run([
      'APP_XXX',
      '部分创建报表',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'CREATE_REPORT_SAVE_FAILED',
      details: {
        partial: true,
        residual: {
          type: 'report',
          appType: 'APP_XXX',
          reportId: 'REPORT_PARTIAL',
          url: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
          workbenchUrl: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
          owned: true,
          ownershipStatus: 'owned_created_by_current_invocation',
          provenance: {
            operation: 'create-report',
            source: 'create_response',
            identityConfirmed: true,
          },
          deleteAttempted: false,
        },
      },
    });
  });

  test('create-report readback mismatch exposes the created report provenance', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'REPORT_PARTIAL' } })
      .mockResolvedValueOnce({ success: true });
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { gmtModified: 100 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        const { id, ...persisted } = JSON.parse(saveBody.content);
        expect(id).toBe('REPORT_PARTIAL');
        persisted.pages[0].componentsTree[0].componentName = 'ChangedByServer';
        return { success: true, content: { ...persisted, gmtModified: 101 } };
      });

    await expect(createReport.run([
      'APP_XXX',
      '部分创建报表',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'REPORT_SCHEMA_READBACK_MISMATCH',
      details: {
        partial: true,
        residual: {
          type: 'report',
          appType: 'APP_XXX',
          reportId: 'REPORT_PARTIAL',
          url: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
          workbenchUrl: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
          owned: true,
          ownershipStatus: 'owned_created_by_current_invocation',
          provenance: {
            operation: 'create-report',
            source: 'create_response',
            identityConfirmed: true,
          },
          state: 'created_partial',
        },
        mismatch: {
          path: '$.pages[0].componentsTree[0].componentName',
          kind: 'value_mismatch',
        },
        retryable: false,
        retrySafe: false,
        sideEffectState: 'partial',
        readbackAllowed: true,
        recommendedRecovery: 'inspect_then_stop',
        url: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
        workbenchUrl: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_PARTIAL',
        nextAction: {
          type: 'report.inspect',
          commandId: 'report.inspect',
          args: {
            appType: 'APP_XXX',
            reportId: 'REPORT_PARTIAL',
          },
        },
      },
    });

    const createCalls = utils.httpPost.mock.calls.filter((call) => (
      call[1] === '/dingtalk/web/APP_XXX/query/formdesign/saveFormSchemaInfo.json'
    ));
    expect(createCalls).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('报表创建成功，ID: REPORT_PARTIAL');
  });

  test.each([false, true])('append-chart persists hideZeroValues=%p with strict readback', async hideZeroValues => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: makeReportSchema(),
    });
    utils.httpPost.mockResolvedValueOnce({ success: true });
    utils.httpGet.mockImplementationOnce(async () => {
      const saveBody = querystring.parse(utils.httpPost.mock.calls[0][2]);
      return {
        success: true,
        content: { ...JSON.parse(saveBody.content), gmtModified: 101 },
      };
    });

    const config = [{ ...chartConfig[0], hideZeroValues }];
    const result = await appendReport.run(['APP_XXX', 'REPORT_1', JSON.stringify(config)]);

    expect(result).toMatchObject({
      success: true,
      reportId: 'REPORT_1',
      appType: 'APP_XXX',
      appendedChartCount: 1,
      readbackVerified: true,
      verificationLevel: 'strict-schema-content',
      omitted: expect.any(Array),
      url: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_1',
      workbenchUrl: 'https://demo.aliwork.com/APP_XXX/workbench/REPORT_1',
    });
    expect(utils.httpGet.mock.calls[0][1]).toBe('/alibaba/web/APP_XXX/_view/query/formdesign/getFormSchema.json');
    const saveBody = querystring.parse(utils.httpPost.mock.calls[0][2]);
    expect(saveBody.gmtModified).toBe('100');
    const savedSchema = JSON.parse(saveBody.content);
    const rootContent = savedSchema.pages[0].componentsTree[0].children[0];
    expect(rootContent.children).toHaveLength(1);
    const { isZeroValueAfterFetch } = require('../lib/report/zero-values');
    expect(isZeroValueAfterFetch(rootContent.children[0].props.afterFetch)).toBe(hideZeroValues);
    expect(rootContent.props.layout).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('报表 ID: REPORT_1');
    expect(warn).toHaveBeenCalledWith('追加图表数: 1');
  });

  test('append-chart fails closed when the report schema readback differs', async () => {
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: makeReportSchema(),
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...makeReportSchema(), gmtModified: 101 },
      });
    utils.httpPost.mockResolvedValueOnce({ success: true });

    await expect(appendReport.run([
      'APP_XXX',
      'REPORT_1',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'REPORT_SCHEMA_READBACK_MISMATCH',
      details: {
        retryable: false,
        retrySafe: false,
        sideEffectState: 'partial',
        readbackAllowed: true,
        recommendedRecovery: 'inspect_then_stop',
        nextAction: {
          type: 'report.inspect',
          commandId: 'report.inspect',
          args: { appType: 'APP_XXX', reportId: 'REPORT_1' },
        },
      },
    });

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet).toHaveBeenCalledTimes(2);
  });

  test('append-chart retries a proven revision conflict once using the latest revision and the owned mutation only', async () => {
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: makeReportSchema() })
      .mockResolvedValueOnce({ success: true, content: { ...makeReportSchema(), gmtModified: 101 } })
      .mockImplementationOnce(async () => {
        const saveBody = querystring.parse(utils.httpPost.mock.calls[1][2]);
        return {
          success: true,
          content: { ...JSON.parse(saveBody.content), gmtModified: 102 },
        };
      });
    utils.httpPost
      .mockResolvedValueOnce({ success: false, errorCode: '500', errorMsg: STALE_SCHEMA_MESSAGE })
      .mockResolvedValueOnce({ success: true });

    const result = await appendReport.run(['APP_XXX', 'REPORT_1', JSON.stringify(chartConfig)]);

    expect(result).toMatchObject({
      success: true,
      recovery: {
        attempted: true,
        reason: 'revision_conflict',
        ownedMutationReapplied: true,
        latestRevision: 101,
      },
    });
    expect(utils.httpPost).toHaveBeenCalledTimes(2);
    expect(querystring.parse(utils.httpPost.mock.calls[1][2]).gmtModified).toBe('101');
  });

  test('append-chart does not replay an ordinary or unknown save failure', async () => {
    utils.httpGet.mockResolvedValueOnce({ success: true, content: makeReportSchema() });
    utils.httpPost.mockResolvedValueOnce({ success: false, errorCode: 'FAILED', errorMsg: 'unknown state' });

    await expect(appendReport.run([
      'APP_XXX',
      'REPORT_1',
      JSON.stringify(chartConfig),
    ])).rejects.toMatchObject({
      code: 'APPEND_CHART_SAVE_FAILED',
      details: {
        recovery: {
          attempted: false,
          reason: 'save_state_not_proven_safe_to_replay',
        },
      },
    });

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('usage errors reject as CliError instead of exiting', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit should not be called');
    });

    try {
      await expect(createReport.run([])).rejects.toMatchObject({
        isCliError: true,
        code: 'CREATE_REPORT_INVALID_ARGUMENTS',
      });
      await expect(appendReport.run([])).rejects.toMatchObject({
        isCliError: true,
        code: 'APPEND_CHART_INVALID_ARGUMENTS',
      });
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });
});
