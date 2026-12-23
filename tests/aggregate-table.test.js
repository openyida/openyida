'use strict';

const querystring = require('querystring');

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  triggerLogin: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
}));

jest.mock('../lib/app/form-navigation', () => ({
  fetchFormPageList: jest.fn(),
  resolveLocalizedText: jest.fn((value, fallback = '') => {
    if (!value) { return fallback; }
    if (typeof value === 'string') { return value; }
    return value.zh_CN || value.en_US || fallback;
  }),
}));

const utils = require('../lib/core/utils');
const { fetchFormPageList } = require('../lib/app/form-navigation');
const {
  buildCreateEmptyPostData,
  buildDesignPostData,
  filterAggregateTables,
  normalizeDesignConfig,
  run,
} = require('../lib/aggregate-table/aggregate-table');

const mockAuthData = {
  base_url: 'https://www.aliwork.com',
  auth_mode: 'token',
  auth_source: 'token',
  corp_id: 'corp-1',
  user_id: 'user-1',
};

function buildPublishableDesign(overrides = {}) {
  return {
    formUuid: 'FORM-VIEW',
    relationForms: [{ formUuid: 'FORM-SOURCE' }],
    relationships: [{
      relationId: 'REL-1',
      relationshipInfos: [{ id: 'field_name', name: '名称' }],
    }],
    aggregatedFields: [{ id: 'REL-1', name: '名称' }],
    auxFields: [],
    formulaFields: [{ id: 'metric_count', name: '数量', formula: 'COUNT(field_name)' }],
    validators: [],
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  utils.loadAuthData.mockReturnValue(mockAuthData);
  process.env.YIDA_QUIET = '1';
});

afterEach(() => {
  delete process.env.YIDA_QUIET;
});

describe('aggregate-table helpers', () => {
  test('buildCreateEmptyPostData creates a virtualView placeholder payload', () => {
    const parsed = querystring.parse(buildCreateEmptyPostData('客户聚合表'));
    const title = JSON.parse(parsed.title);

    expect(parsed).toMatchObject({
      formType: 'receipt',
      isVirtualView: 'y',
    });
    expect(title).toMatchObject({
      type: 'i18n',
      zh_CN: '客户聚合表',
      en_US: '客户聚合表',
      ja_JP: '客户聚合表',
    });
  });

  test('filterAggregateTables keeps only virtualView nodes and applies keyword', () => {
    const nodes = [
      { formUuid: 'FORM-A', formName: '客户聚合表', formType: 'virtualView' },
      { formUuid: 'FORM-B', formName: '普通表单', formType: 'receipt' },
      { formUuid: 'FORM-C', formName: '合同聚合表', formType: 'virtualView' },
    ];

    expect(filterAggregateTables(nodes, '')).toHaveLength(2);
    expect(filterAggregateTables(nodes, '合同')).toEqual([
      { formUuid: 'FORM-C', formName: '合同聚合表', formType: 'virtualView' },
    ]);
  });

  test('normalizeDesignConfig unwraps designer config and fills arrays', () => {
    const normalized = normalizeDesignConfig({
      viewDesignConfig: {
        relationForms: [{ formUuid: 'FORM-SOURCE' }],
        formulaFields: [{ id: 'numberField_total' }],
      },
    }, 'FORM-VIEW');

    expect(normalized).toEqual({
      formUuid: 'FORM-VIEW',
      relationForms: [{ formUuid: 'FORM-SOURCE' }],
      relationships: [],
      aggregatedFields: [],
      auxFields: [],
      formulaFields: [{ id: 'numberField_total' }],
      validators: [],
    });
  });

  test('normalizeDesignConfig preserves an explicit invalid array value for contract rejection', () => {
    const normalized = normalizeDesignConfig({
      viewDesignConfig: {
        relationForms: [],
        relationships: [],
        aggregatedFields: [],
        auxFields: { id: 'aux-1' },
        formulaFields: [],
        validators: [],
      },
    }, 'FORM-VIEW');

    expect(normalized.auxFields).toEqual({ id: 'aux-1' });
  });

  test('buildDesignPostData preserves blank gmtModified for first draft save', () => {
    const parsed = querystring.parse(buildDesignPostData('FORM-VIEW', {
      formUuid: 'FORM-VIEW',
      relationForms: [],
      relationships: [],
      aggregatedFields: [],
      auxFields: [],
      formulaFields: [],
      validators: [],
    }, null));

    expect(parsed).toMatchObject({
      formUuid: 'FORM-VIEW',
      gmtModified: '',
    });
    expect(JSON.parse(parsed.designInfo)).toHaveProperty('formUuid', 'FORM-VIEW');
  });
});

describe('aggregate-table run', () => {
  test('list outputs only aggregate tables', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-A', formName: '客户聚合表', formType: 'virtualView' },
      { formUuid: 'FORM-B', formName: '普通表单', formType: 'receipt' },
    ]);
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['list', 'APP_XXX', '--json']);

    expect(fetchFormPageList).toHaveBeenCalledWith('APP_XXX', expect.objectContaining({
      baseUrl: 'https://www.aliwork.com',
    }));
    expect(mockLog).toHaveBeenCalledWith(JSON.stringify([
      {
        formUuid: 'FORM-A',
        aggregateTableId: 'FORM-A',
        name: '客户聚合表',
        formType: 'virtualView',
        pathName: '',
      },
    ], null, 2));

    mockLog.mockRestore();
  });

  test('create-empty checks feature and creates receipt-backed virtualView', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: true })
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'FORM-VIEW' } });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['create-empty', 'APP_XXX', '客户聚合表', '--no-open']);

    expect(utils.httpPost).toHaveBeenNthCalledWith(
      1,
      'https://www.aliwork.com',
      '/dingtalk/web/APP_XXX/query/virtualview/show.json',
      ''
    );
    const createPostData = utils.httpPost.mock.calls[1][2];
    expect(querystring.parse(createPostData)).toMatchObject({
      formType: 'receipt',
      isVirtualView: 'y',
    });
    const payload = JSON.parse(mockLog.mock.calls[0][0]);
    expect(payload).toMatchObject({
      success: true,
      appType: 'APP_XXX',
      aggregateTableId: 'FORM-VIEW',
      formType: 'virtualView',
      designUrl: 'https://www.aliwork.com/alibaba/web/APP_XXX/design/virtualViewDesigner.html?formUuid=FORM-VIEW&fromNew=true',
    });
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);

    mockLog.mockRestore();
  });

  test('create-empty fails closed when the single write returns no form identity', async () => {
    utils.httpPost
      .mockResolvedValueOnce({ success: true, content: true })
      .mockResolvedValueOnce({ success: true, content: {} });

    await expect(run([
      'create-empty',
      'APP_XXX',
      '客户聚合表',
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_CREATE_IDENTITY_MISSING',
    });

    expect(utils.httpPost).toHaveBeenCalledTimes(2);
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
  });

  test('publish rejects an incomplete frontend contract before the remote write', async () => {
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { gmtModified: 1, stashGmtModified: 1 },
    });

    await expect(run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(buildPublishableDesign({ formulaFields: [] })),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_DESIGN_CONTRACT_INVALID',
    });

    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('publish performs one write and requires exact designer-owned readback', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 1, stashGmtModified: 1 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 2, stashGmtModified: 1, serverOnly: true },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: { gmtModified: 2 } });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ]);

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpPost.mock.calls[0][1]).toBe(
      '/alibaba/web/APP_XXX/query/virtualview/update.json'
    );
    const output = JSON.parse(mockLog.mock.calls[0][0]);
    expect(output).toMatchObject({
      success: true,
      action: 'publish',
      readbackVerified: true,
    });

    mockLog.mockRestore();
  });

  test('publish fails closed when the platform readback differs', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 1, stashGmtModified: 1 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: {
          ...design,
          aggregatedFields: [{ id: 'REL-1', name: '平台返回了不同列名' }],
          gmtModified: 2,
        },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: { gmtModified: 2 } });

    await expect(run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_DESIGN_READBACK_MISMATCH',
    });

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
  });

  test('publish accepts a success response without a response revision when exact readback advances', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 1, stashGmtModified: 1 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 2, stashGmtModified: 1 },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: {} });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ]);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mockLog.mock.calls[0][0])).toMatchObject({
      success: true,
      readbackVerified: true,
    });
    mockLog.mockRestore();
  });

  test('publish rejects a revision-less response when readback did not advance', async () => {
    const design = buildPublishableDesign();
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { ...design, gmtModified: 1, stashGmtModified: 1 },
    });
    utils.httpPost.mockResolvedValue({ success: true, content: {} });

    await expect(run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_READBACK_REVISION_UNCHANGED',
    });

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
  });

  test('save accepts a revision-less response only when the stash revision advances', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 7, stashGmtModified: 11 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 7, stashGmtModified: 12 },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: {} });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run([
      'save',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ]);

    const postBody = querystring.parse(utils.httpPost.mock.calls[0][2]);
    expect(postBody.gmtModified).toBe('11');
    expect(JSON.parse(mockLog.mock.calls[0][0])).toMatchObject({
      action: 'save',
      revisionAxis: 'stashGmtModified',
      readbackRevision: 12,
    });
    mockLog.mockRestore();
  });

  test('save rejects a revision-less response when only the live revision advances', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 7, stashGmtModified: 11 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 8, stashGmtModified: 11 },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: {} });

    await expect(run([
      'save',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_READBACK_REVISION_UNCHANGED',
    });
  });

  test('save rejects a response revision when the stash readback axis did not advance', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 7, stashGmtModified: 11 },
      })
      .mockResolvedValueOnce({
        success: true,
        content: { ...design, gmtModified: 7, stashGmtModified: 11 },
      });
    utils.httpPost.mockResolvedValue({ success: true, content: { gmtModified: 12 } });
    await expect(run([
      'save',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_READBACK_REVISION_UNCHANGED',
    });
  });

  test('publish rejects a response revision when the live readback axis did not advance', async () => {
    const design = buildPublishableDesign();
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { ...design, gmtModified: 7, stashGmtModified: 11 },
    });
    utils.httpPost.mockResolvedValue({ success: true, content: { gmtModified: 8 } });

    await expect(run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_READBACK_REVISION_UNCHANGED',
    });
  });

  test.each([
    ['save', 'stashGmtModified', { gmtModified: 7, stashGmtModified: 11 }, { gmtModified: 7, stashGmtModified: 13 }, 12],
    ['publish', 'gmtModified', { gmtModified: 7, stashGmtModified: 11 }, { gmtModified: 9, stashGmtModified: 11 }, 8],
  ])('%s rejects response/readback disagreement on the %s axis', async (action, _axis, before, after, responseRevision) => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { ...design, ...before } })
      .mockResolvedValueOnce({ success: true, content: { ...design, ...after } });
    utils.httpPost.mockResolvedValue({ success: true, content: { gmtModified: responseRevision } });

    await expect(run([
      action,
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_RESPONSE_READBACK_REVISION_MISMATCH',
    });
  });

  test('publish expected revision precondition fails before the restore write', async () => {
    const design = buildPublishableDesign();
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { ...design, gmtModified: 9, stashGmtModified: 11 },
    });

    await expect(run([
      'publish',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--expected-revision',
      '8',
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_PRECONDITION_FAILED',
      details: {
        revisionAxis: 'gmtModified',
        expectedRevision: '8',
        observedRevision: 9,
      },
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('save expected stash revision precondition fails before the initial write', async () => {
    const design = buildPublishableDesign();
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { ...design, gmtModified: 9, stashGmtModified: 21 },
    });

    await expect(run([
      'save',
      'APP_XXX',
      'FORM-VIEW',
      JSON.stringify(design),
      '--expected-revision',
      '20',
      '--no-open',
    ])).rejects.toMatchObject({
      code: 'AGGREGATE_WRITE_PRECONDITION_FAILED',
      details: {
        revisionAxis: 'stashGmtModified',
        expectedRevision: '20',
        observedRevision: 21,
      },
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('inspect, preview, and status expose their command contracts', async () => {
    const design = buildPublishableDesign();
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { ...design, gmtModified: 1 } })
      .mockResolvedValueOnce({ success: true, content: { status: 'SUCCESS' } });
    utils.httpPost.mockResolvedValueOnce({ success: true, content: [{ metric_count: 1 }] });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['inspect', 'APP_XXX', 'FORM-VIEW', '--json']);
    await run(['preview', 'APP_XXX', 'FORM-VIEW', JSON.stringify(design), '--json']);
    await run(['status', 'APP_XXX', 'FORM-VIEW', '--json']);

    const outputs = mockLog.mock.calls.map((call) => JSON.parse(call[0]));
    expect(outputs[0]).toMatchObject({ success: true, aggregateTableId: 'FORM-VIEW' });
    expect(outputs[1]).toMatchObject({ success: true, rowCount: 1 });
    expect(outputs[2]).toMatchObject({ success: true, status: 'SUCCESS' });
    mockLog.mockRestore();
  });
});

describe('aggregate-table query', () => {
  const args = ['query', 'APP_TEST', 'FORM-VIEW', '--page', '2', '--size', '1', '--json'];
  const live = buildPublishableDesign({ appType: 'APP_TEST', isStashConfig: 'n', isDeleted: 'n',
    status: 'ENABLE', gmtModified: 101, auxFields: [{ id: 'source', targetFieldId: 'product', name: 'Product' }] });
  const record = { formUuid: 'FORM-VIEW', formInstId: 'FINST-1',
    formData: { 'REL-1': 'SKU', metric_count: 0, product: 'Pen', private: 'not for display' } };
  const sample = { success: true, data: [record], totalCount: 3, currentPage: 2 };
  let output;
  beforeEach(() => {
    utils.httpGet.mockReset();
    output = jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    output.mockRestore();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  function source(config = live, status = 'SUCCESS') {
    utils.httpGet.mockResolvedValueOnce({ success: true, content: config })
      .mockResolvedValueOnce({ success: true, content: { status } });
  }

  test('queries live rows using the real page, retains zero, limits output to published fields', async () => {
    source();
    utils.httpGet.mockResolvedValueOnce(sample);
    source();
    await run(args);
    expect(utils.httpGet.mock.calls[2].slice(1)).toEqual(['/dingtalk/web/APP_TEST/v1/form/searchFormDatas.json',
      { appType: 'APP_TEST', formUuid: 'FORM-VIEW', currentPage: '2', pageSize: '1' }]);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      currentPage: 2, pageSize: 1, totalCount: 3, hasMore: true, source: 'published', revision: 101,
      rows: [{ formInstId: 'FINST-1', values: { 'REL-1': 'SKU', metric_count: 0, product: 'Pen' } }],
    });
    expect(output.mock.calls[0][0]).not.toContain('private');
  });

  test('verified empty data is different from missing data', async () => {
    source();
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { dataList: [], totalCount: 0, currentPage: 1 } });
    source();
    await run(args.slice(0, 3));
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ rows: [], totalCount: 0, hasMore: false });
  });

  test.each([{ isStashConfig: 'y' }, { isDeleted: 'y' }, { formUuid: 'FORM-B' }, { appType: 'APP_OTHER' },
    { status: 'DISABLE' }, { gmtModified: null }])('blocks stale or unrelated metadata %j', async change => {
    source({ ...live, ...change });
    await expect(run(args)).rejects.toMatchObject({ code: 'AGGREGATE_LIVE_CONFIG_REQUIRED' });
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test.each(['RUNNING', 'FAIL'])('blocks build %s', async status => {
    source(live, status);
    await expect(run(args)).rejects.toMatchObject({ code: 'AGGREGATE_BUILD_NOT_READY' });
    expect(utils.httpGet).toHaveBeenCalledTimes(2);
  });

  test.each([{ gmtModified: 102 }, { formulaFields: [{ id: 'metric_count', formula: 'SUM(price)' }] }])(
    'does not present rows across a revision change %j', async change => {
      source();
      utils.httpGet.mockResolvedValueOnce(sample);
      source({ ...live, ...change });
      await expect(run(args)).rejects.toMatchObject({ code: 'AGGREGATE_REVISION_CHANGED' });
      expect(output).not.toHaveBeenCalled();
    });

  test.each([
    [{ success: false, errorCode: 'DENIED' }, 'READ_FAILED'],
    [{ currentPage: 1 }, 'INVALID_PAGE'], [{ data: [] }, 'INVALID_PAGE'],
    [{ data: [{ ...record, formUuid: 'FORM-OTHER' }] }, 'INVALID_ROW'],
    [{ data: [{ ...record, formData: {} }] }, 'INVALID_ROW'],
  ])('rejects bad response %j', async (changes, reason) => {
    source();
    utils.httpGet.mockResolvedValueOnce({ ...sample, ...changes });
    await expect(run(args)).rejects.toMatchObject({ code: 'AGGREGATE_' + reason });
  });

  test.each([['--size', '101'], ['--page', '0'], ['--size', '1.5'], ['--page', '1', '--page', '2'], ['--all']])(
    'rejects %s before reading', async (...flags) => {
      await expect(run([...args.slice(0, 3), ...flags])).rejects.toMatchObject({ code: 'AGGREGATE_INVALID_ARGUMENT' });
      expect(utils.httpGet).not.toHaveBeenCalled();
    });
});
