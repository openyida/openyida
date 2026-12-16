'use strict';

const { run } = require('../lib/app/app-list');

// ── 工具函数 mock ─────────────────────────────────────────────────────

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(),
  triggerLogin: jest.fn(),
  requestWithAutoLogin: jest.fn(),
}));

jest.mock('../lib/core/i18n', () => ({
  t: jest.fn((key, ...args) => [key, ...args].join(':')),
}));

const utils = require('../lib/core/utils');

const mockAuthData = {
  base_url: 'https://www.aliwork.com',
  auth_mode: 'token',
  auth_source: 'token',
  corp_id: 'corp-1',
  user_id: 'user-1',
};

const makeApp = (overrides = {}) => ({
  appName: { zh_CN: '测试应用', en_US: 'Test App' },
  appType: 'APP_TEST001',
  systemLink: 'https://www.aliwork.com/APP_TEST001/workbench',
  ...overrides,
});

const mockAuth = {
  baseUrl: 'https://www.aliwork.com',
  userId: 'user001',
};

let stderrSpy;

beforeEach(() => {
  jest.clearAllMocks();
  stderrSpy = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  utils.loadAuthData.mockReturnValue(mockAuthData);
  utils.resolveBaseUrl.mockReturnValue('https://www.aliwork.com');
  // requestWithAutoLogin 默认透传执行 requestFn
  utils.requestWithAutoLogin.mockImplementation((requestFn) => requestFn(mockAuth));
});

afterEach(() => {
  stderrSpy.mockRestore();
});

// ── 正常查询：单页 ────────────────────────────────────────────────────

describe('run() 正常查询', () => {
  test('--help 只输出用法，不读取登录态', async () => {
    await run(['--help']);

    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('app_list.usage'));
  });

  test('单页结果：正确输出 JSON 到 stdout', async () => {
    const apps = [
      makeApp(),
      makeApp({ appName: { zh_CN: '应用B' }, appType: 'APP_B', systemLink: 'https://www.aliwork.com/APP_B/workbench' }),
    ];

    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: apps, totalCount: 2 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([]);

    const output = JSON.parse(mockLog.mock.calls[0][0]);
    expect(output).toHaveLength(2);
    expect(output[0]).toEqual({
      appName: '测试应用',
      appType: 'APP_TEST001',
      systemLink: 'https://www.aliwork.com/APP_TEST001/workbench',
      appUrl: 'https://www.aliwork.com/APP_TEST001/workbench',
      workbenchUrl: 'https://www.aliwork.com/APP_TEST001/workbench',
      adminUrl: 'https://www.aliwork.com/APP_TEST001/admin',
    });
    expect(output[1].appName).toBe('应用B');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('已登记的访问入口与主干的工作台、开发后台地址同时保留', async () => {
    const accessEntries = {
      frontend: { url: 'https://www.aliwork.com/o/public-home' },
      management: { url: 'https://www.aliwork.com/APP_TEST001/workbench/FORM-TASKS?viewUuid=VIEW' },
    };
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp({ accessEntries })], totalCount: 1 },
    });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run([]);
      expect(JSON.parse(mockLog.mock.calls[0][0])[0]).toEqual(expect.objectContaining({
        accessEntries,
        appUrl: 'https://www.aliwork.com/APP_TEST001/workbench',
        workbenchUrl: 'https://www.aliwork.com/APP_TEST001/workbench',
        adminUrl: 'https://www.aliwork.com/APP_TEST001/admin',
      }));
    } finally {
      mockLog.mockRestore();
    }
  });

  test('结果超过一页时仅返回当前页并提示下一页命令', async () => {
    const page1Apps = [makeApp({ appType: 'APP_P1A' }), makeApp({ appType: 'APP_P1B' })];

    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: page1Apps, totalCount: 3 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['--size', '2']);

    const output = JSON.parse(mockLog.mock.calls[0][0]);
    expect(output).toHaveLength(2);
    expect(output.map((a) => a.appType)).toEqual(['APP_P1A', 'APP_P1B']);
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(mockError).toHaveBeenCalledWith(expect.stringContaining(
      'openyida app-list --type managed --page 2 --size 2'
    ));

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('appName 为 null 时降级为空字符串', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp({ appName: null })], totalCount: 1 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([]);

    const output = JSON.parse(mockLog.mock.calls[0][0]);
    expect(output[0].appName).toBe('');

    mockLog.mockRestore();
    mockError.mockRestore();
  });
});

describe('按名称定位应用的结构化结果', () => {
  async function query(apps, totalCount, args = []) {
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { data: apps, totalCount } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run(['--keyword', '进销存', '--json', ...args]);
      expect(log).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      return JSON.parse(log.mock.calls[0][0]);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  }

  test('多个候选立即返回选择状态，不为消歧继续翻页或读取业务数据', async () => {
    const a = makeApp({ appName: { zh_CN: '进销存' }, appType: 'APP_A' });
    const b = makeApp({ appName: { zh_CN: '进销存-测试' }, appType: 'APP_B' });
    const output = await query([a, a, b, makeApp()], 8, ['--size', '4']);
    expect(output.items.map(app => app.appType)).toEqual(['APP_A', 'APP_B']);
    expect(output.selection).toEqual({ status: 'needs_selection' });
    expect(output.pagination).toEqual({
      pageIndex: 1, pageSize: 4, scannedCount: 4, returnedCount: 2,
      totalCount: 8, totalPages: 2, hasMore: true, nextPage: 2,
    });
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/query/app/getAppList.json');
  });

  test('完整范围中的唯一精确名称可解析，唯一近似名称仍需确认', async () => {
    const exact = await query([makeApp({ appName: { zh_CN: '进销存' } }), makeApp()], 2);
    expect(exact.selection).toEqual({ status: 'resolved', appType: 'APP_TEST001' });
    const approximate = await query([makeApp({ appName: { zh_CN: '进销存管理' } })], 1);
    expect(approximate.selection).toEqual({ status: 'needs_selection' });
  });

  test.each([
    { args: ['--size', '1'], total: 2 },
    { args: ['--size', '1', '--page', '2'], total: 2 },
    { args: ['--size', '100'], total: 2 },
    { args: [], total: undefined },
    { args: [], total: null },
    { args: [], total: true },
    { args: [], total: '' },
    { args: [], total: ' ' },
    { args: [], total: -1 },
    { args: [], total: 'invalid' },
  ])('不将缺页或缺失总数当作唯一应用：$args / $total', async ({ args, total }) => {
    const output = await query([makeApp({ appName: { zh_CN: '进销存' } })], total, args);
    expect(output.selection.status).toBe('incomplete');
    expect(output.selection).not.toHaveProperty('appType');
  });

  test('区分完整范围无匹配与当前页无匹配', async () => {
    const complete = await query([makeApp()], 1);
    expect(complete.items).toEqual([]);
    expect(complete.selection.status).toBe('not_found');
    const partial = await query([makeApp()], 2, ['--size', '1']);
    expect(partial.items).toEqual([]);
    expect(partial.selection.status).toBe('incomplete');
    expect(partial.pagination).toMatchObject({ totalCount: 2, scannedCount: 1, nextPage: 2 });
  });

  test('缺少有效 appType 的匹配不能自动解析', async () => {
    const output = await query([makeApp({ appName: { zh_CN: '进销存' }, appType: '' })], 1);
    expect(output.selection.status).toBe('incomplete');
  });

  test('--json 不加关键词时保留所有应用和查询范围', async () => {
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { data: [makeApp()], totalCount: '1' } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['--type', 'created', '--json']);
      const output = JSON.parse(log.mock.calls[0][0]);
      expect(output).toMatchObject({ scope: 'created', keyword: null, items: [{ appType: 'APP_TEST001' }] });
      expect(output).not.toHaveProperty('selection');
      expect(output.pagination).toMatchObject({ totalCount: 1, hasMore: false, nextPage: null });
      expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ creator: 'user001' });
    } finally { log.mockRestore(); }
  });

  test.each([['--keyword'], ['--keyword', '--json'], ['--keyword', '  ']])(
    '缺少名称时在读取登录态前报参数错误：%j', async (...args) => {
      await expect(run(args)).rejects.toThrow('app_list.invalid_argument');
      expect(utils.loadAuthData).not.toHaveBeenCalled();
      expect(utils.httpGet).not.toHaveBeenCalled();
    });
});

// ── 空列表 ────────────────────────────────────────────────────────────

describe('run() 空列表', () => {
  test('返回空数组时 stdout 仍输出 JSON 数组', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [], totalCount: 0 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([]);

    expect(JSON.parse(mockLog.mock.calls[0][0])).toEqual([]);

    mockLog.mockRestore();
    mockError.mockRestore();
  });
});

// ── 未登录场景 ────────────────────────────────────────────────────────

describe('run() 未登录场景', () => {
  test('loadAuthData 返回 null 时调用 triggerLogin', async () => {
    utils.loadAuthData.mockReturnValue(null);
    utils.triggerLogin.mockReturnValue(mockAuthData);

    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp()], totalCount: 1 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([]);

    expect(utils.triggerLogin).toHaveBeenCalledTimes(1);
    const output = JSON.parse(mockLog.mock.calls[0][0]);
    expect(output).toHaveLength(1);

    mockLog.mockRestore();
    mockError.mockRestore();
  });
});

// ── API 失败场景 ──────────────────────────────────────────────────────

describe('run() API 失败场景', () => {
  test('API 返回 success=false 时抛出 CliError', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: false,
      errorMsg: '权限不足',
    });

    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(run([])).rejects.toThrow('权限不足');
    expect(mockError).not.toHaveBeenCalled();

    mockError.mockRestore();
  });

  test('requestWithAutoLogin 抛出异常时抛出 CliError', async () => {
    utils.requestWithAutoLogin.mockRejectedValue(new Error('网络超时'));

    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(run([])).rejects.toThrow('网络超时');
    expect(mockError).not.toHaveBeenCalled();

    mockError.mockRestore();
  });

  test('API 返回登录失效内部标记时输出明确错误', async () => {
    utils.httpGet.mockResolvedValueOnce({ __needLogin: true });

    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(run([])).rejects.toThrow('app_list.auth_required');
    expect(mockError).not.toHaveBeenCalled();

    mockError.mockRestore();
  });
});

// ── --size 参数 ───────────────────────────────────────────────────────

describe('run() 查询范围与分页参数', () => {
  test.each([{ args: [] }, { args: ['--type', 'managed'] }])('查询我管理的应用不附加创建人过滤：$args', async ({ args }) => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp()], totalCount: 1 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(args);

    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({
      pageIndex: 1,
      pageSize: 16,
      isAdmin: true,
    });
    expect(utils.httpGet.mock.calls[0][2]).not.toHaveProperty('creator');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--type created 查询我的应用并按当前用户筛选创建者', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp()], totalCount: 1 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['--type', 'created']);

    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ isAdmin: true, creator: 'user001' });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('管理四个应用、只创建一个时，默认返回全部四个，created 只返回本人创建的', async () => {
    const apps = ['user001', 'user002', 'user003', 'user004'].map((creator, index) => ({
      ...makeApp({ appType: `APP_${index}` }), creator,
    }));
    const query = async (_baseUrl, _path, params) => {
      const data = params.creator ? apps.filter(app => app.creator === params.creator) : apps;
      return { success: true, content: { data, totalCount: data.length } };
    };
    utils.httpGet.mockImplementationOnce(query).mockImplementationOnce(query);
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run([]);
      expect(JSON.parse(mockLog.mock.calls[0][0]).map(app => app.appType))
        .toEqual(['APP_0', 'APP_1', 'APP_2', 'APP_3']);
      await run(['--type', 'created']);
      expect(JSON.parse(mockLog.mock.calls[1][0]).map(app => app.appType)).toEqual(['APP_0']);
    } finally {
      mockLog.mockRestore();
      mockError.mockRestore();
    }
  });

  test('--page 3 只查询第 3 页', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp()], totalCount: 40 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['--page', '3']);

    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ pageIndex: 3, pageSize: 16 });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--size 50 时以 pageSize=50 发起请求', async () => {
    utils.httpGet.mockResolvedValueOnce({
      success: true,
      content: { data: [makeApp()], totalCount: 1 },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['--size', '50']);

    const callArgs = utils.httpGet.mock.calls[0];
    expect(callArgs[2]).toMatchObject({ pageSize: 50 });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test.each([
    [['--type', 'all'], 'app_list.invalid_type'],
    [['--page', '0'], 'app_list.invalid_positive_integer'],
    [['--size', 'nope'], 'app_list.invalid_positive_integer'],
    [['--page', '9007199254740992'], 'app_list.invalid_positive_integer'],
    [['--size', '9007199254740992'], 'app_list.invalid_positive_integer'],
    [['--all'], 'app_list.invalid_argument'],
  ])('无效参数 %j 在读取登录态前失败', async (args, expectedMessage) => {
    await expect(run(args)).rejects.toThrow(expectedMessage);
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });
});
