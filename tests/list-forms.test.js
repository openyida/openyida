'use strict';

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(),
  triggerLogin: jest.fn(),
  requestWithAutoLogin: jest.fn(),
}));

const utils = require('../lib/core/utils');
const { filterForms, parseArgs, run } = require('../lib/app/list-forms');

const mockAuthData = {
  base_url: 'https://www.aliwork.com',
  auth_mode: 'token',
  auth_source: 'token',
  corp_id: 'corp-1',
  user_id: 'user-1',
};

beforeEach(() => {
  jest.clearAllMocks();
  utils.loadAuthData.mockReturnValue(mockAuthData);
});

describe('parseArgs', () => {
  test('解析 appType 和 keyword', () => {
    expect(parseArgs(['APP_XXX', '--keyword', '客户'])).toEqual({
      appType: 'APP_XXX',
      keyword: '客户',
    });
  });
});

describe('filterForms', () => {
  test('按名称、UUID、pathName 做关键词过滤', () => {
    const forms = [
      { formName: '客户信息', formUuid: 'FORM-A', formType: 'display', pathName: 'customer-info' },
      { formName: '费用报销', formUuid: 'FORM-B', formType: 'process', pathName: 'expense' },
    ];

    expect(filterForms(forms, '客户')).toHaveLength(1);
    expect(filterForms(forms, 'FORM-B')).toHaveLength(1);
    expect(filterForms(forms, 'expense')).toHaveLength(1);
  });
});

describe('run', () => {
  test.each([
    [{ content: null }, 'FORM_NAVIGATION_INVALID_RESPONSE'],
    [{ content: {} }, 'FORM_NAVIGATION_INVALID_RESPONSE'],
    [{ content: [{ navType: 'FORM' }] }, 'FORM_NAVIGATION_INVALID_RESPONSE'],
    [{ content: [null] }, 'FORM_NAVIGATION_INVALID_RESPONSE'],
    [{ content: [{ formUuid: 'FORM-A' }, { navType: 'FORM', formUuid: ' ' }] }, 'FORM_NAVIGATION_INVALID_RESPONSE'],
    [{ content: [], hasMore: true }, 'FORM_NAVIGATION_INCOMPLETE'],
    [{ content: [{ formUuid: 'FORM-A' }], totalCount: 2 }, 'FORM_NAVIGATION_INCOMPLETE'],
  ])('does not report an invalid or partial list as complete: %p', async (response, code) => {
    utils.requestWithAutoLogin.mockResolvedValue({ success: true, ...response });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(run(['APP_XXX', '--require-complete'])).rejects.toMatchObject({ code });
      expect(log).not.toHaveBeenCalled();
    } finally { log.mockRestore(); err.mockRestore(); }
  });

  test('keeps a genuinely empty menu distinct from a failed fetch', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({ success: true, content: [] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run(['APP_XXX', '--require-complete']);
      expect(log).toHaveBeenCalledWith('[]');
    } finally { log.mockRestore(); err.mockRestore(); }
  });

  test.each([
    { hasMore: true }, { totalCount: 3 }, { extra: { navType: 'FORM' } }, { extra: null },
  ])('ordinary lookup and publish still find a known page with incomplete navigation %p', async meta => {
    const { verifyPublishTarget } = require('../lib/app/publish');
    const page = { navType: 'FORM', formUuid: 'FORM-PAGE', title: '首页', formType: 'display', hidden: 'y' };
    const { extra, ...pagination } = meta;
    const content = extra === undefined ? [page] : [page, extra];
    utils.requestWithAutoLogin.mockResolvedValue({ success: true, content, ...pagination });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run(['APP_XXX', '--keyword', '首页']);
      expect(JSON.parse(log.mock.calls[0][0])).toEqual([expect.objectContaining({ formUuid: 'FORM-PAGE' })]);
      await expect(verifyPublishTarget('APP_XXX', 'FORM-PAGE', {})).resolves.toMatchObject({ ok: true });
      await expect(verifyPublishTarget('APP_XXX', 'FORM-OTHER', {})).resolves.toMatchObject({ ok: false });
      await expect(run(['APP_XXX', '--keyword', '首页', '--require-complete'])).rejects.toMatchObject({
        code: extra === undefined ? 'FORM_NAVIGATION_INCOMPLETE' : 'FORM_NAVIGATION_INVALID_RESPONSE',
      });
      expect(log).toHaveBeenCalledTimes(1);
    } finally { log.mockRestore(); err.mockRestore(); }
  });

  test.each([false, true])('authentication failures are never an empty menu (%p)', async flag => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      utils.requestWithAutoLogin.mockResolvedValue({ __needLogin: true });
      await expect(run(['APP_XXX', ...(flag ? ['--require-complete'] : [])])).rejects.toThrow();
      expect(log).not.toHaveBeenCalled();
    } finally { log.mockRestore(); err.mockRestore(); }
  });

  test('查询成功时输出稳定 JSON 列表，并过滤系统导航项', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: [
        { navType: 'SYSTEM', formUuid: 'SYS-1', title: { zh_CN: '待我处理' }, formType: 'system' },
        { navType: 'FORM', formUuid: 'FORM-AAA', title: { zh_CN: '客户信息' }, formType: 'display', pathName: 'customer-info' },
        { navType: 'FORM', formUuid: 'FORM-BBB', title: { zh_CN: '费用报销' }, formType: 'process', pathName: 'expense' },
      ],
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['APP_XXX', '--keyword', '客户']);

    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
    expect(mockLog).toHaveBeenCalledWith(JSON.stringify([
      {
        formUuid: 'FORM-AAA',
        formName: '客户信息',
        formType: 'display',
        pathName: 'customer-info',
      },
    ], null, 2));

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('参数不足时抛出用法错误', async () => {
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(run([])).rejects.toThrow('list-forms');
    expect(mockError).not.toHaveBeenCalled();

    mockError.mockRestore();
  });
});
