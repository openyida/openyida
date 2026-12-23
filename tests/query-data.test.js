'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('../lib/core/query-data');

// ── 工具函数 mock ─────────────────────────────────────────────────────

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  triggerLogin: jest.fn(),
  requestWithAutoLogin: jest.fn(),
}));

jest.mock('../lib/app/services/form-mode-service', () => ({
  readFormMode: jest.fn(),
}));

jest.mock('../lib/app/form-navigation', () => ({
  fetchFormPageList: jest.fn(),
}));

const utils = require('../lib/core/utils');
const formModeService = require('../lib/app/services/form-mode-service');
const formNavigation = require('../lib/app/form-navigation');

const FORM_EXPECTATIONS = ['--expect-form-name', '目标表单', '--expect-form-type', 'receipt'];
const PROCESS_EXPECTATIONS = ['--expect-form-name', '目标流程', '--expect-form-type', 'process'];

const mockAuthData = {
  base_url: 'https://www.aliwork.com',
  auth_mode: 'token',
  auth_source: 'token',
  corp_id: 'corp-1',
  user_id: 'user-1',
};

describe('administrator process tasks and transfer', () => {
  const transferArgs = ['transfer', 'task', 'APP_XXX', '--process-inst-id', 'PROC-1',
    '--form-uuid', 'FORM-XXX', '--to-user-id', '00042', '--remark', 'Transfer', ...PROCESS_EXPECTATIONS];
  const makeTask = (overrides = {}) => ({ id: 101, processInstanceId: 'PROC-1',
    actualActionerId: '00001', status: 'RUNNING', activityCode: 'node-A', taskGroupId: 201, ...overrides });
  let log;

  beforeEach(() => {
    utils.httpGet.mockReset();
    utils.httpPost.mockReset();
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: '目标流程', formType: 'process',
    }]);
    log = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => { log.mockRestore(); });

  function setupTransfer() {
    utils.httpGet.mockResolvedValueOnce({ success: true,
      content: { processInstanceId: 'PROC-1', formUuid: 'FORM-XXX' } });
    return jest.spyOn(require('../lib/process/runtime-action'), 'execute');
  }

  test('new task query uses the exact administrator endpoint and returns taskId', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: [makeTask()] });
    await run(['query', 'process-tasks', 'APP_XXX', '--process-inst-id', 'PROC-1', '--json']);
    expect(utils.httpGet).toHaveBeenCalledWith('https://www.aliwork.com',
      '/dingtalk/web/APP_XXX/query/formProcInstData/getInstTaskDatas.json',
      expect.objectContaining({ _api: 'DataManage.getInstTasks', procInstId: 'PROC-1' }));
    expect(getLoggedJson(log).content[0].taskId).toBe('101');
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('existing process list endpoint remains unchanged', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: { data: [] } });
    await run(['query', 'process', 'APP_XXX', 'FORM-XXX']);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/process/getInstances.json');
  });

  test.each([
    ['query', 'process-tasks', 'APP_XXX'],
    ['query', 'process-tasks', 'APP_XXX', '--process-inst-id'],
    ['query', 'process-tasks', 'APP_XXX', '--process-inst-id', 'PROC;other'],
    [...transferArgs, '--task-id', '201-invalid'],
    [...transferArgs, '--by-manager', 'false'],
    [...transferArgs, '--apply', 'a'.repeat(64)],
    [...transferArgs, '--confirm'],
    [...transferArgs, '--apply', '../escape', '--confirm'],
    [...transferArgs, '--apply', 'a'.repeat(64), '--confirm', '--dry-run'],
    [...transferArgs, '--task-id', '101', '--task-id', '102'],
    [...transferArgs, '--to-user-id', 'OTHER'],
    transferArgs.filter(value => value !== '00042'),
    [...transferArgs.filter(value => value !== 'Transfer'), '--json'],
    transferArgs.map(value => value === 'Transfer' ? '' : value),
  ].map(args => [args]))('new command invalid arguments fail before authentication %j', async args => {
    await expect(run(args)).rejects.toMatchObject({ code: 'DATA_INVALID_ARGUMENTS' });
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('legacy calls now preview using the same manager confirmation gate', async () => {
    const execute = setupTransfer().mockResolvedValue({ success: true, dryRun: true, remoteWrites: 0 });
    await run(transferArgs);
    expect(formNavigation.fetchFormPageList).toHaveBeenCalled();
    expect(utils.httpGet.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/process/getInstanceById.json');
    expect(execute).toHaveBeenCalledWith(expect.anything(), {
      appType: 'APP_XXX', formUuid: 'FORM-XXX', processInstanceId: 'PROC-1', apply: undefined,
      input: { manager: true, action: 'transfer', users: ['00042'], remark: 'Transfer', taskId: undefined },
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(getLoggedJson(log)).toMatchObject({ dryRun: true, remoteWrites: 0 });
    execute.mockRestore();
  });

  test('transfer preserves default note and explicit approval fingerprint', async () => {
    const execute = setupTransfer().mockResolvedValue({ success: true, readbackVerified: true });
    await run([...transferArgs.filter(value => value !== '--remark' && value !== 'Transfer'),
      '--apply', 'a'.repeat(64), '--confirm']);
    expect(execute).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      apply: 'a'.repeat(64), input: expect.objectContaining({ manager: true, remark: '转交' }),
    }));
    execute.mockRestore();
  });

  test('resource name mismatch prevents task lookup and submission', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: 'Other', formType: 'process',
    }]);
    await expect(run(transferArgs)).rejects.toMatchObject({ code: 'DATA_TARGET_IDENTITY_MISMATCH' });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });

  test('foreign instance prevents task lookup and submission', async () => {
    utils.httpGet.mockResolvedValue({ success: true,
      content: { processInstanceId: 'PROC-1', formUuid: 'FORM-OTHER' } });
    await expect(run(transferArgs)).rejects.toMatchObject({ code: 'DATA_INSTANCE_TARGET_MISMATCH' });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('ended process is rejected even if a stale task query might report RUNNING', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: {
      processInstanceId: 'PROC-1', formUuid: 'FORM-XXX', instanceStatus: 'COMPLETED',
    } });
    await expect(run(transferArgs)).rejects.toMatchObject({ code: 'DATA_PROCESS_TASK_NOT_RUNNING' });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('unverified readback throws without printing success', async () => {
    const execute = setupTransfer().mockRejectedValue({ code: 'PROCESS_ACTION_UNVERIFIED' });
    await expect(run(transferArgs)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
    expect(log).not.toHaveBeenCalled();
    execute.mockRestore();
  });
});

async function expectCliError(promise, message, exitCode = 1) {
  let error;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  expect(error).toBeTruthy();
  expect(error.isCliError).toBe(true);
  expect(error.exitCode).toBe(exitCode);
  if (message) {
    expect(error.message).toContain(message);
  }
  return error;
}

function getLoggedJson(mockLog) {
  const lastCall = mockLog.mock.calls[mockLog.mock.calls.length - 1];
  return JSON.parse(lastCall[0]);
}

function buildAliasSchema() {
  return {
    success: true,
    content: {
      pages: [
        {
          componentAlias: {
            items: [
              { fieldId: 'textField_phone', alias: 'phone' },
              { fieldId: 'tableField_items', alias: 'items' },
              { fieldId: 'numberField_amount', alias: 'amount' },
            ],
          },
          componentsTree: [
            {
              componentName: 'Page',
              children: [
                {
                  componentName: 'FormContainer',
                  children: [
                    {
                      componentName: 'TextField',
                      props: { fieldId: 'textField_phone' },
                    },
                    {
                      componentName: 'TableField',
                      props: { fieldId: 'tableField_items' },
                      children: [
                        {
                          componentName: 'NumberField',
                          props: { fieldId: 'numberField_amount' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  // 默认已登录
  utils.loadAuthData.mockReturnValue(mockAuthData);
  // 默认按普通表单处理（非流程表单）
  formModeService.readFormMode.mockResolvedValue({ mode: 'receipt' });
  formNavigation.fetchFormPageList.mockResolvedValue([{
    formUuid: 'FORM-XXX',
    formName: '目标表单',
    formType: 'receipt',
  }]);
});

// ── 参数校验 ──────────────────────────────────────────────────────────

describe('run() 参数校验', () => {
  test('参数不足时打印错误并以 exit code 1 退出', async () => {
    await expectCliError(run(['query']), '缺少必填参数');
  });

  test('参数为空数组时打印错误并以 exit code 1 退出', async () => {
    const error = await expectCliError(run([]), '缺少必填参数');
    expect(error.usage).toContain('--dynamic-order');
    expect(error.usage).toContain('does not guarantee a stable result order');
  });

  test('未知 action/resource 组合时打印错误并退出', async () => {
    const error = await expectCliError(run(['unknown', 'resource']));
    expect(error.code).toBe('DATA_COMMAND_UNSUPPORTED');
  });

  test.each(['FORM_XXX', 'FORM-XXX'])(
    'query 漏写 form 且 formUuid 为 %s 时在认证和网络前给出精确纠错',
    async formUuid => {
      utils.loadAuthData.mockReturnValue(null);

      const error = await expectCliError(
        run(['query', 'APP_XXX', formUuid]),
        `openyida data query form APP_XXX ${formUuid}`
      );

      expect(error.code).toBe('DATA_RESOURCE_REQUIRED');
      expect(utils.loadAuthData).not.toHaveBeenCalled();
      expect(utils.triggerLogin).not.toHaveBeenCalled();
      expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
      expect(utils.httpGet).not.toHaveBeenCalled();
      expect(utils.httpPost).not.toHaveBeenCalled();
    }
  );

  test('显式未知资源不触发漏写 form 纠错', async () => {
    const error = await expectCliError(
      run(['query', 'unknown-resource', 'APP_XXX', 'FORM_XXX'])
    );

    expect(error.code).toBe('DATA_COMMAND_UNSUPPORTED');
    expect(error.message).not.toContain('openyida data query form');
  });
});

// ── 未登录场景 ────────────────────────────────────────────────────────

describe('run() 未登录场景', () => {
  test('loadAuthData 返回 null 时尝试 triggerLogin，仍失败则打印错误并退出', async () => {
    utils.loadAuthData.mockReturnValue(null);
    utils.triggerLogin.mockReturnValue(null);

    await expectCliError(run(['query', 'form', 'APP_XXX', 'FORM-XXX']), '无法获取有效 token 登录态');
  });

  test('loadAuthData 返回不可用对象时尝试 triggerLogin，仍失败则退出', async () => {
    utils.loadAuthData.mockReturnValue({});
    utils.triggerLogin.mockReturnValue(null);

    await expectCliError(run(['query', 'form', 'APP_XXX', 'FORM-XXX']), '无法获取有效 token 登录态');
  });
});

// ── query form 场景 ───────────────────────────────────────────────────

describe('run() query form', () => {
  const guide = fs.readFileSync(path.join(__dirname, '../yida-skills/references/query-condition-guide.md'), 'utf8');
  const guideConditions = [...guide.matchAll(/```json\n([\s\S]*?)\n```/g)]
    .map(match => JSON.parse(match[1]))
    .filter(conditions => conditions.every(condition => ['TEXT', 'DOUBLE', 'STRING', 'ARRAY'].includes(condition.type)));

  test.each(guideConditions.map((conditions, index) => [index + 1, conditions]))('preserves query guide example %s and server pagination in the API request', async (index, conditions) => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { totalCount: 0, data: [] } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--page', '2', '--size', '7', '--search-json', JSON.stringify(conditions)]);
      const [, endpoint, params] = utils.httpGet.mock.calls[0];
      expect(endpoint).toBe('/dingtalk/web/APP_XXX/v1/form/searchFormDatas.json');
      expect(params).toMatchObject({ currentPage: '2', pageSize: '7' });
      expect(JSON.parse(params.searchFieldJson)).toEqual(conditions);
    } finally {
      log.mockRestore();
    }
  });
  test('查询成功时输出 JSON 结果', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { totalCount: 5, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX']);

    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
    expect(mockLog).toHaveBeenCalledWith(expect.stringContaining('"success": true'));

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('查询失败时打印错误并以 exit code 1 退出', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: false,
      errorMsg: '权限不足',
      errorCode: '403',
    });

    await expectCliError(run(['query', 'form', 'APP_XXX', 'FORM-XXX']), '权限不足');
  });

  test('传入 --page 和 --size 参数时正常执行', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { totalCount: 0, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--page', '2', '--size', '50']);
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--size 超过 100 时被截断为 100', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { totalCount: 0, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    const mockWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--size', '999']);
      expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('已自动将 999 截断为 100'));
    } finally {
      mockWarn.mockRestore();
      mockLog.mockRestore();
      mockError.mockRestore();
    }
  });

  test('传入 --search-json 参数时正常执行', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { totalCount: 1, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', '{"field_1":"value"}']);
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--resolve-aliases 会把查询条件中的组件别名转换为 fieldId', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce(buildAliasSchema())
      .mockResolvedValueOnce({
        success: true,
        content: { totalCount: 1, data: [] },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', '{"phone":"123"}', '--resolve-aliases']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/alibaba/web/APP_XXX/_view/query/formdesign/getFormSchema.json');
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      searchFieldJson: '{"textField_phone":"123"}',
    });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--resolve-aliases 支持数组式查询条件的 key 字段', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce(buildAliasSchema())
      .mockResolvedValueOnce({
        success: true,
        content: { totalCount: 1, data: [] },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', '[{"key":"phone","value":"123"}]', '--resolve-aliases']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      searchFieldJson: '[{"key":"textField_phone","value":"123"}]',
    });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--search-json 传入非法 JSON 时打印错误并退出', async () => {
    await expectCliError(
      run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', 'not-json']),
      'JSON'
    );
  });

  test('查询解析区间端点与子表父字段别名，并保留空值及零值', async () => {
    const schema = buildAliasSchema();
    const page = schema.content.pages[0];
    page.componentAlias.items.push({ fieldId: 'cascadeDateField_period', alias: 'period' });
    page.componentsTree[0].children[0].children.push({
      componentName: 'CascadeDateField', props: { fieldId: 'cascadeDateField_period' },
    });
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(schema).mockResolvedValueOnce({ success: true, content: { totalCount: 0, data: [] } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const conditions = [
        { key: 'period.start', componentName: 'DateField', type: 'DOUBLE', operator: 'is', value: '' },
        { key: 'period.end', componentName: 'DateField', type: 'DOUBLE', operator: 'is_not', value: '' },
        { key: 'amount', parentId: 'items', operator: 'eq', value: 0 },
      ];
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', JSON.stringify(conditions), '--resolve-aliases']);
      expect(JSON.parse(utils.httpGet.mock.calls[1][2].searchFieldJson)).toEqual([
        { ...conditions[0], key: 'cascadeDateField_period.start' },
        { ...conditions[1], key: 'cascadeDateField_period.end' },
        { ...conditions[2], key: 'numberField_amount', parentId: 'tableField_items' },
      ]);
    } finally {
      log.mockRestore();
    }
  });

  test('查询端点解析保留普通字段的点号与字面值', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(buildAliasSchema()).mockResolvedValueOnce({ success: true, content: { totalCount: 0, data: [] } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', '[{"key":"phone.start","value":"items"}]', '--resolve-aliases']);
      expect(JSON.parse(utils.httpGet.mock.calls[1][2].searchFieldJson)).toEqual([{ key: 'phone.start', value: 'items' }]);
    } finally {
      log.mockRestore();
    }
  });

  test('传入 --search-file 时读取文件作为查询条件', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-search-'));
    const searchPath = path.join(tmpDir, 'search.json');
    fs.writeFileSync(searchPath, JSON.stringify([{ key: 'field_1', value: 'value' }]), 'utf-8');

    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { totalCount: 1, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-file', searchPath]);
      expect(utils.httpGet).toHaveBeenCalledTimes(1);
      expect(utils.httpGet.mock.calls[0][2]).toMatchObject({
        searchFieldJson: '[{"key":"field_1","value":"value"}]',
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      mockLog.mockRestore();
      mockError.mockRestore();
    }
  });

  test('--all 自动分页拉取完整表单数据', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: {
          totalCount: 3,
          data: [{ id: 'A' }, { id: 'B' }],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        content: {
          totalCount: 3,
          data: [{ id: 'C' }],
        },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--size', '2']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ currentPage: '1', pageSize: '2' });
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({ currentPage: '2', pageSize: '2' });
    expect(mockLog.mock.calls[0][0]).toContain('"pagesFetched": 2');
    expect(mockLog.mock.calls[0][0]).toContain('"id": "C"');
    expect(getLoggedJson(mockLog)).toMatchObject({ complete: true, fetchedCount: 3, sourceTotalCount: 3 });
    expect(getLoggedJson(mockLog).incompleteReason).toBeUndefined();

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test.each([
    {
      name: 'page limit reached with only 4 of 6 records',
      pages: [
        { totalCount: 6, data: ['A', 'B'] },
        { totalCount: 6, data: ['C', 'D'] },
      ],
      maxPages: 2, fetchedCount: 4, sourceTotalCount: 6, reason: 'max_pages_reached',
    },
    {
      name: 'a duplicate page reaches the declared total',
      pages: [
        { totalCount: 4, data: [{ formInstId: 'A' }, { formInstId: 'B' }] },
        { totalCount: 4, data: [{ formInstId: 'A' }, { formInstId: 'B' }] },
      ],
      fetchedCount: 4, sourceTotalCount: 4, reason: 'duplicate_record',
    },
    {
      name: 'a short page ends before the declared total',
      pages: [
        { totalCount: 6, data: ['A', 'B'] },
        { totalCount: 6, data: ['C'] },
      ],
      fetchedCount: 3, sourceTotalCount: 6, reason: 'premature_end',
    },
    {
      name: 'the last page has no declared total',
      pages: [{ data: ['A'] }],
      fetchedCount: 1, sourceTotalCount: null, reason: 'source_total_unavailable',
    },
    {
      name: 'rows exceed the declared total',
      pages: [{ totalCount: 1, data: ['A', 'B'] }],
      fetchedCount: 2, sourceTotalCount: 1, reason: 'source_total_mismatch',
    },
    {
      name: 'the final page omits a previously declared total',
      pages: [{ totalCount: 4, data: ['A', 'B'] }, { data: ['C', 'D'] }],
      fetchedCount: 4, sourceTotalCount: 4, reason: 'source_total_unavailable',
    },
    {
      name: 'an unrecognized payload is not a verified empty page',
      pages: [{ records: [] }],
      fetchedCount: 0, sourceTotalCount: null, reason: 'invalid_page',
    },
    {
      name: 'the declared total changes while reading',
      pages: [
        { totalCount: 4, data: ['A', 'B'] },
        { totalCount: 3, data: ['C'] },
      ],
      fetchedCount: 3, sourceTotalCount: 3, reason: 'source_total_changed',
    },
    {
      name: 'a requested page is returned with a different page number',
      pages: [{ currentPage: 2, totalCount: 1, data: ['A'] }],
      fetchedCount: 0, sourceTotalCount: 1, reason: 'unexpected_page',
    },
  ])('--all reports an incomplete read when $name', async ({ pages, maxPages, fetchedCount, sourceTotalCount, reason }) => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    for (const page of pages) {
      utils.httpGet.mockResolvedValueOnce({ success: true, content: page });
    }
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const args = ['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--size', '2', '--ids-only'];
      if (maxPages) {args.push('--max-pages', String(maxPages));}
      await run(args);
      expect(utils.httpGet).toHaveBeenCalledTimes(pages.length);
      expect(getLoggedJson(log)).toMatchObject({
        success: true, complete: false, fetchedCount, sourceTotalCount, incompleteReason: reason,
      });
    } finally {
      log.mockRestore();
    }
  });

  test('nested dataList remains queryable when the data member is not an array', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce({ success: true, content: {
      data: {}, dataList: [{ formInstId: 'A' }, { formInstId: 'B' }], totalCount: 2,
    } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--size', '2']);
      expect(getLoggedJson(log)).toMatchObject({ complete: true, fetchedCount: 2, sourceTotalCount: 2,
        data: [{ formInstId: 'A' }, { formInstId: 'B' }] });
      expect(utils.httpGet).toHaveBeenCalledTimes(1);
    } finally { log.mockRestore(); }
  });

  test.each([-1, 1.5, false, 'unknown'])('an invalid declared total %s never proves a complete query', async totalCount => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce({ success: true, content: { totalCount, data: ['A'] } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--size', '2', '--ids-only']);
      expect(getLoggedJson(log)).toMatchObject({ success: true, data: ['A'], complete: false,
        sourceTotalCount: null, fetchedCount: 1, incompleteReason: 'source_total_unavailable' });
    } finally { log.mockRestore(); }
  });

  test.each([
    { startPage: '1', page: { totalCount: '0', data: [] }, fetchedCount: 0, sourceTotalCount: 0 },
    { startPage: '2', page: { totalCount: 3, data: ['C'] }, fetchedCount: 1, sourceTotalCount: 3 },
  ])('--all verifies the requested range from page $startPage', async ({
    startPage, page, fetchedCount, sourceTotalCount,
  }) => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce({ success: true, content: page });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--page', startPage, '--size', '2']);
      expect(getLoggedJson(log)).toMatchObject({
        success: true, data: page.data, totalCount: sourceTotalCount, fetchedCount, sourceTotalCount, complete: true,
      });
    } finally {
      log.mockRestore();
    }
  });

  test('--all preserves remote failures and reports rows already read', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce({ success: true, content: { totalCount: 4, data: ['A', 'B'] } })
      .mockResolvedValueOnce({ success: false, errorCode: '403', errorMsg: 'Permission denied' });
    await expect(run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--all', '--size', '2'])).rejects.toMatchObject({
      code: 'DATA_API_ERROR',
      details: { errorCode: '403', complete: false, fetchedCount: 2, sourceTotalCount: 4, incompleteReason: 'request_failed' },
    });
  });

  test('--resolve-aliases 会映射 dynamicOrder 中的别名', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce(buildAliasSchema())
      .mockResolvedValueOnce({
        success: true,
        content: { totalCount: 0, data: [] },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--dynamic-order', '{"phone":"+"}', '--resolve-aliases']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      dynamicOrder: '{"textField_phone":"+"}',
    });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('dynamicOrder 使用真实 fieldId 时先校验 Schema 再查询', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce(buildAliasSchema())
      .mockResolvedValueOnce({
        success: true,
        content: { totalCount: 0, data: [] },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--dynamic-order', '{"textField_phone":"-"}']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      dynamicOrder: '{"textField_phone":"-"}',
    });

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('dynamicOrder 未知字段在查询接口前阻断', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(buildAliasSchema());

    const error = await expectCliError(run([
      'query',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--dynamic-order',
      '{"gmtCreate":"-"}',
    ]));

    expect(error.code).toBe('DATA_FIELD_REFERENCE_UNKNOWN');
    expect(error.details).toMatchObject({
      fieldRef: 'gmtCreate',
      retrySafe: true,
      sideEffectState: 'none',
      nextStep: 'openyida get-schema APP_XXX FORM-XXX --field-map-json',
    });
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('dynamicOrder 不带 --resolve-aliases 时不接受字段别名', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(buildAliasSchema());

    const error = await expectCliError(run([
      'query',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--dynamic-order',
      '{"phone":"+"}',
    ]));

    expect(error.code).toBe('DATA_FIELD_REFERENCE_UNKNOWN');
    expect(error.details.fieldRef).toBe('phone');
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('同时传入 --search-json 和 --search-file 时打印错误并退出', async () => {
    await expectCliError(
      run(['query', 'form', 'APP_XXX', 'FORM-XXX', '--search-json', '[]', '--search-file', '.cache/openyida/search.json']),
      '不能同时使用'
    );
  });
});

// ── get form（--inst-id）场景 ─────────────────────────────────────────

describe('run() get form', () => {
  test('传入 --inst-id 时调用实例详情接口并输出结果', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-001', formData: {} },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['get', 'form', 'APP_XXX', '--inst-id', 'INST-001']);
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
    expect(mockLog).toHaveBeenCalledWith(expect.stringContaining('"success": true'));

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('传入 --form-uuid 时补全被 50 条截断的子表数据', async () => {
    const truncatedRows = Array.from({ length: 50 }, (_, index) => ({ rowId: `old-${index}` }));
    const hydratedRows = Array.from({ length: 60 }, (_, index) => ({ rowId: `new-${index}` }));
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: {
          formInstId: 'INST-001',
          formData: {
            textField_1: 'ok',
            tableField_1: truncatedRows,
          },
        },
      })
      .mockResolvedValueOnce({
        success: true,
        content: {
          totalCount: 60,
          data: hydratedRows,
        },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['get', 'form', 'APP_XXX', '--inst-id', 'INST-001', '--form-uuid', 'FORM-XXX']);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      formUuid: 'FORM-XXX',
      formInstanceId: 'INST-001',
      tableFieldId: 'tableField_1',
      pageSize: '100',
    });
    expect(mockLog.mock.calls[0][0]).toContain('"hydratedCount": 60');
    expect(mockLog.mock.calls[0][0]).toContain('"rowId": "new-59"');
    expect(getLoggedJson(mockLog).content.formData).toEqual({ textField_1: 'ok', tableField_1: hydratedRows });
    expect(getLoggedJson(mockLog).content._openyidaIncompleteSubforms).toBeUndefined();

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test.each([
    ['premature_end', 80, 60], ['source_total_unavailable', null, 60], ['request_failed', null, 0],
  ])('incomplete subform hydration preserves inline rows on %s', async (reason, sourceTotalCount, fetchedCount) => {
    const inlineRows = Array.from({ length: 50 }, (_, index) => ({ rowId: `inline-${index}` }));
    const fetchedRows = Array.from({ length: 60 }, (_, index) => ({ rowId: `fetched-${index}` }));
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: { formInstId: 'INST-001', formData: { tableField_1: inlineRows } },
      })
      .mockResolvedValueOnce(reason === 'request_failed'
        ? { success: false, errorCode: '403', errorMsg: 'Permission denied' }
        : { success: true, content: { ...(sourceTotalCount === null ? {} : { totalCount: sourceTotalCount }), data: fetchedRows } });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(['get', 'form', 'APP_XXX', '--inst-id', 'INST-001', '--form-uuid', 'FORM-XXX']);
      const result = getLoggedJson(log);
      expect(result.success).toBe(true);
      expect(result.content.formData.tableField_1).toEqual(inlineRows);
      expect(result.content._openyidaHydratedSubforms).toBeUndefined();
      expect(result.content._openyidaIncompleteSubforms).toEqual([{
        fieldId: 'tableField_1', originalCount: 50, fetchedCount, sourceTotalCount,
        complete: false, incompleteReason: reason,
      }]);
    } finally {
      log.mockRestore();
    }
  });

  test('--inst-id 查询失败时打印错误并退出', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: false,
      errorMsg: '实例不存在',
      errorCode: '404',
    });

    await expectCliError(run(['get', 'form', 'APP_XXX', '--inst-id', 'INST-999']), '实例不存在');
  });

  test('缺少 --inst-id 时打印错误并退出', async () => {
    await expectCliError(run(['get', 'form', 'APP_XXX']), '缺少必填参数');
  });
});

// ── create form 场景 ──────────────────────────────────────────────────

describe('run() create form', () => {
  test('subform association values use the same normalization without adding schema requests', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: 'FINST-NEW' });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const ref = { appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', formType: 'receipt', instanceId: 'FINST-SOURCE', title: '客户' };
    try {
      await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', JSON.stringify({
        tableField_lines: [{ associationFormField_customer: [ref], textField_note: '[ordinary text]' }],
      }), ...FORM_EXPECTATIONS]);
      expect(JSON.parse(new URLSearchParams(utils.httpPost.mock.calls[0][2]).get('formDataJson'))).toEqual({
        tableField_lines: [{ associationFormField_customer: [{ ...ref, subTitle: '' }], textField_note: '[ordinary text]' }],
      });
      expect(utils.httpGet.mock.calls.filter(call => call[1].includes('getFormSchema'))).toHaveLength(0);
    } finally {mockLog.mockRestore();}
  });

  test.each([
    { associationFormField_customer: [{ appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', formType: 'receipt', instanceId: 'FINST-SOURCE', title: '客户', subTitle: {} }] },
    { associationFormField_customer_id: '[]' },
  ])('invalid child association values fail before POST: %j', async row => {
    await expectCliError(run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', JSON.stringify({
      tableField_lines: [row],
    }), ...FORM_EXPECTATIONS]));
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('关联表单完整五字段按真实写入契约提交并补全空 subTitle', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: 'FINST-NEW' });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', JSON.stringify({
        associationFormField_store: [{
          appType: 'APP_SOURCE',
          formUuid: 'FORM-SOURCE',
          formType: 'receipt',
          instanceId: 'FINST-SOURCE',
          title: '杭州门店',
        }],
      }), ...FORM_EXPECTATIONS,
    ]);

    const postBody = decodeURIComponent(utils.httpPost.mock.calls[0][2]);
    expect(postBody).toContain('formDataJson={"associationFormField_store":[{"appType":"APP_SOURCE","formUuid":"FORM-SOURCE","formType":"receipt","instanceId":"FINST-SOURCE","title":"杭州门店","subTitle":""}]}');
    mockLog.mockRestore();
  });

  test.each([
    ['缺少 formType', [{ appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', instanceId: 'FINST-SOURCE', title: '杭州门店' }]],
    ['缺少 title', [{ appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', formType: 'receipt', instanceId: 'FINST-SOURCE' }]],
    ['不是数组', { appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', formType: 'receipt', instanceId: 'FINST-SOURCE', title: '杭州门店' }],
  ])('关联表单%s时在 POST 前 fail closed', async (_label, associationValue) => {
    const error = await expectCliError(run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', JSON.stringify({
        associationFormField_store: associationValue,
      }), ...FORM_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_ASSOCIATION_FORM_VALUE_INVALID');
    expect(error.details).toMatchObject({
      fieldId: 'associationFormField_store',
      sideEffectState: 'none',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('查询派生的关联表单 _id 字段禁止用于写入', async () => {
    const error = await expectCliError(run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', JSON.stringify({
        associationFormField_store_id: '[{"instanceId":"FINST-SOURCE"}]',
      }), ...FORM_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_ASSOCIATION_FORM_DERIVED_FIELD_READ_ONLY');
    expect(error.details).toMatchObject({
      fieldId: 'associationFormField_store_id',
      sideEffectState: 'none',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('receipt 创建成功时输出根层 formInstId 和已验证资源，同时深度保留 content', async () => {
    const content = {
      formInstId: 'INST-NEW',
      formData: { textField_1: 'hello' },
      metadata: { nested: { preserved: true } },
    };
    utils.httpPost.mockResolvedValue({
      success: true,
      content,
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS]);
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
    expect(getLoggedJson(mockLog)).toEqual({
      success: true,
      content,
      formInstId: 'INST-NEW',
      resource: { type: 'formInstance', id: 'INST-NEW' },
      idVerified: true,
    });
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/form/saveFormData.json');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test.each([
    ['receipt', { mode: 'receipt' }, 'formInstId', 'formInstance', 'FINST-SCALAR'],
  ])('%s 创建成功且平台 content 直接返回 ID 时输出稳定根层契约', async (
    _label,
    mode,
    idKey,
    resourceType,
    platformId
  ) => {
    formModeService.readFormMode.mockResolvedValue(mode);
    utils.httpPost.mockResolvedValue({ success: true, content: platformId });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS]);

    const output = getLoggedJson(mockLog);
    mockLog.mockRestore();
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(output.content).toBe(platformId);
    expect(output[idKey]).toBe(platformId);
    expect(output.resource).toEqual({ type: resourceType, id: platformId });
    expect(output.idVerified).toBe(true);
  });

  test('传入 --data-file 时读取文件作为创建数据', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-data-'));
    const dataPath = path.join(tmpDir, 'data.json');
    fs.writeFileSync(dataPath, JSON.stringify({ textField_1: 'from-file' }), 'utf-8');

    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpPost.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-FILE' },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-file', dataPath, ...FORM_EXPECTATIONS]);
      expect(utils.httpPost).toHaveBeenCalledTimes(1);
      expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/form/saveFormData.json');
      expect(decodeURIComponent(utils.httpPost.mock.calls[0][2])).toContain('formDataJson={"textField_1":"from-file"}');
      expect(mockLog).toHaveBeenCalledWith(expect.stringContaining('"success": true'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      mockLog.mockRestore();
      mockError.mockRestore();
    }
  });

  test('--resolve-aliases 会把提交数据中的组件别名转换为 fieldId', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(buildAliasSchema());
    utils.httpPost.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-ALIAS' },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([
      'create',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--data-json',
      '{"phone":"123","items":[{"amount":8}]}',
      '--resolve-aliases',
      ...FORM_EXPECTATIONS,
    ]);

    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    const postBody = decodeURIComponent(utils.httpPost.mock.calls[0][2]);
    expect(postBody).toContain('formDataJson={"textField_phone":"123","tableField_items":[{"numberField_amount":8}]}');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--resolve-aliases 接受字段摘要白名单外但 Schema 中真实存在的字段', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    const schema = buildAliasSchema();
    schema.content.pages[0].componentAlias.items.push({
      fieldId: 'legacyField_value',
      alias: 'legacyValue',
    });
    schema.content.pages[0].componentsTree[0].children[0].children.push({
      componentName: 'LegacyBusinessField',
      props: { fieldId: 'legacyField_value' },
    });
    utils.httpGet.mockResolvedValueOnce(schema);
    utils.httpPost.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-LEGACY' },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([
      'create',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--data-json',
      '{"legacyValue":"kept"}',
      '--resolve-aliases',
      ...FORM_EXPECTATIONS,
    ]);

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(utils.httpPost.mock.calls[0][2]))
      .toContain('formDataJson={"legacyField_value":"kept"}');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--resolve-aliases 接受 componentsTree 第二根节点中的真实字段', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    const schema = buildAliasSchema();
    schema.content.pages[0].componentAlias.items.push({
      fieldId: 'textField_secondary',
      alias: 'secondaryValue',
    });
    schema.content.pages[0].componentsTree.push({
      componentName: 'TextField',
      props: { fieldId: 'textField_secondary' },
    });
    utils.httpGet.mockResolvedValueOnce(schema);
    utils.httpPost.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-SECONDARY' },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([
      'create',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--data-json',
      '{"secondaryValue":"kept"}',
      '--resolve-aliases',
      ...FORM_EXPECTATIONS,
    ]);

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(utils.httpPost.mock.calls[0][2]))
      .toContain('formDataJson={"textField_secondary":"kept"}');

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--resolve-aliases 遇到显示标签或未知字段时在写入前阻断', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValueOnce(buildAliasSchema());

    const error = await expectCliError(run([
      'create',
      'form',
      'APP_XXX',
      'FORM-XXX',
      '--data-json',
      '{"E2E Text":"value"}',
      '--resolve-aliases',
      ...FORM_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_FIELD_REFERENCE_UNKNOWN');
    expect(error.details).toMatchObject({
      fieldRef: 'E2E Text',
      retryable: false,
      retrySafe: true,
      sideEffectState: 'none',
      nextStep: 'openyida get-schema APP_XXX FORM-XXX --field-map-json',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('create form 命中流程表时在写入前阻断', async () => {
    formModeService.readFormMode.mockResolvedValue({ mode: 'process', processCode: 'PROC-XXX' });
    const error = await expectCliError(run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_TARGET_IDENTITY_MISMATCH');
    expect(error.details).toMatchObject({
      sideEffectState: 'none',
      nextStep: 'use_data_create_process',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test.each([
    ['readFormMode 抛错', () => formModeService.readFormMode.mockRejectedValue(new Error('binding timeout')), 'FORM_MODE_READ_FAILED'],
    ['readFormMode 返回空值', () => formModeService.readFormMode.mockResolvedValue(null), 'FORM_MODE_RESULT_INVALID'],
    ['readFormMode 返回 receipt/processCode 冲突', () => formModeService.readFormMode.mockResolvedValue({ mode: 'receipt', processCode: 'PROC-CONFLICT' }), 'FORM_MODE_RESULT_INVALID'],
    ['readFormMode 返回 process 但缺少 processCode', () => formModeService.readFormMode.mockResolvedValue({ mode: 'process' }), 'FORM_MODE_RESULT_INVALID'],
  ])('%s 时 fail-closed 且远端写入为 0', async (_label, arrangeMode, expectedCauseCode) => {
    arrangeMode();
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));

    const error = await expectCliError(
      run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS])
    );

    expect(error.code).toBe('DATA_FORM_MODE_UNVERIFIED');
    expect(error.details).toEqual({ causeCode: expectedCauseCode });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test.each([
    ['receipt', { mode: 'receipt' }],
  ])('%s 创建成功但平台未返回 ID 时不猜测或重试', async (_label, mode) => {
    formModeService.readFormMode.mockResolvedValue(mode);
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    const content = { accepted: true, nested: { instanceId: 'DO-NOT-GUESS' } };
    utils.httpPost.mockResolvedValue({ success: true, content });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS]);

    const output = getLoggedJson(mockLog);
    mockLog.mockRestore();
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(output.content).toEqual(content);
    expect(output.resource).toBeNull();
    expect(output.idVerified).toBe(false);
    expect(output).not.toHaveProperty('formInstId');
    expect(output).not.toHaveProperty('processInstanceId');
  });

  test.each([
    ['receipt', { mode: 'receipt' }, '/dingtalk/web/APP_XXX/v1/form/saveFormData.json'],
  ])('%s 写失败时使用 one-shot 边界且不重试', async (_label, mode, expectedPath) => {
    formModeService.readFormMode.mockResolvedValue(mode);
    utils.requestWithAutoLogin.mockRejectedValue(new Error('auto-login replay must not run'));
    utils.httpPost.mockRejectedValue(new Error('write failed'));

    await expect(
      run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS])
    ).rejects.toThrow('write failed');

    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpPost.mock.calls[0][1]).toBe(expectedPath);
  });

  test('root/content ID 冲突时保留 content 但不验证或猜测资源 ID', async () => {
    const result = {
      success: true,
      formInstId: 'INST-ROOT',
      content: {
        formInstId: 'INST-CONTENT',
        nested: { preserved: true },
      },
    };
    utils.requestWithAutoLogin.mockResolvedValue(result);
    utils.httpPost.mockResolvedValue(result);
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(['create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}', ...FORM_EXPECTATIONS]);

    const output = getLoggedJson(mockLog);
    mockLog.mockRestore();
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(output.content).toEqual(result.content);
    expect(output.resource).toBeNull();
    expect(output.idVerified).toBe(false);
  });

  test('缺少 --data-json 时打印错误并退出', async () => {
    await expectCliError(run(['create', 'form', 'APP_XXX', 'FORM-XXX', ...FORM_EXPECTATIONS]), '缺少必填参数');
  });

  test('缺少目标身份期望时在认证和网络前停止', async () => {
    utils.loadAuthData.mockReturnValue(null);
    const error = await expectCliError(run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}',
    ]));
    expect(error.code).toBe('DATA_INVALID_ARGUMENTS');
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(formNavigation.fetchFormPageList).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('formUuid 与期望名称不一致时在写入前停止', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-XXX', formName: '目标表单', formType: 'receipt' },
      { formUuid: 'FORM-RENEW', formName: '续签跟踪', formType: 'receipt' },
    ]);
    const error = await expectCliError(run([
      'create', 'form', 'APP_XXX', 'FORM-XXX', '--data-json', '{"textField_1":"hello"}',
      '--expect-form-name', '续签跟踪', '--expect-form-type', 'receipt',
    ]));
    expect(error.code).toBe('DATA_TARGET_IDENTITY_MISMATCH');
    expect(error.details).toMatchObject({
      expected: { formName: '续签跟踪', formType: 'receipt' },
      observed: { formName: '目标表单', formType: 'receipt' },
      nameCandidates: [{ formUuid: 'FORM-RENEW', formName: '续签跟踪', formType: 'receipt' }],
      sideEffectState: 'none',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });
});

describe('run() update form alias resolution', () => {
  test('--resolve-aliases 缺少 --form-uuid 时提示错误', async () => {
    await expectCliError(
      run(['update', 'form', 'APP_XXX', '--inst-id', 'INST-001', '--data-json', '{"phone":"123"}', '--resolve-aliases', ...FORM_EXPECTATIONS]),
      '--form-uuid 是写前目标身份校验的必填参数'
    );
  });

  test('update form 对不完整关联表单值同样在 POST 前 fail closed', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { formInstId: 'INST-001', modelUuid: 'FORM-XXX' },
    });

    const error = await expectCliError(run([
      'update', 'form', 'APP_XXX', '--inst-id', 'INST-001', '--form-uuid', 'FORM-XXX',
      '--data-json', JSON.stringify({
        associationFormField_store: [{
          appType: 'APP_SOURCE',
          formUuid: 'FORM-SOURCE',
          instanceId: 'FINST-SOURCE',
        }],
      }), ...FORM_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_ASSOCIATION_FORM_VALUE_INVALID');
    expect(utils.httpPost).not.toHaveBeenCalled();
  });
});

describe('run() create process', () => {
  test('目标名称、类型和 processCode 一致时才发起流程', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: '目标流程', formType: 'process',
    }]);
    formModeService.readFormMode.mockResolvedValue({ mode: 'process', processCode: 'PROC-XXX' });
    utils.httpPost.mockResolvedValue({ success: true, content: { processInstanceId: 'PROC-INST-1' } });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run([
      'create', 'process', 'APP_XXX', 'FORM-XXX', '--process-code', 'PROC-XXX',
      '--data-json', '{"textField_1":"hello"}', ...PROCESS_EXPECTATIONS,
    ]);

    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/process/startInstance.json');
    expect(getLoggedJson(mockLog)).toMatchObject({
      processInstanceId: 'PROC-INST-1',
      idVerified: true,
    });
    mockLog.mockRestore();
  });

  test('processCode 与表单绑定不一致时不发起流程', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: '目标流程', formType: 'process',
    }]);
    formModeService.readFormMode.mockResolvedValue({ mode: 'process', processCode: 'PROC-ACTUAL' });

    const error = await expectCliError(run([
      'create', 'process', 'APP_XXX', 'FORM-XXX', '--process-code', 'PROC-WRONG',
      '--data-json', '{"textField_1":"hello"}', ...PROCESS_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_TARGET_IDENTITY_MISMATCH');
    expect(error.details.sideEffectState).toBe('none');
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('关联表单值不完整时在启动流程前 fail closed', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: '目标流程', formType: 'process',
    }]);
    formModeService.readFormMode.mockResolvedValue({ mode: 'process', processCode: 'PROC-XXX' });

    const error = await expectCliError(run([
      'create', 'process', 'APP_XXX', 'FORM-XXX', '--process-code', 'PROC-XXX',
      '--data-json', JSON.stringify({
        associationFormField_store: [{
          appType: 'APP-SOURCE',
          formUuid: 'FORM-SOURCE',
          instanceId: 'FINST-SOURCE',
        }],
      }), ...PROCESS_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_ASSOCIATION_FORM_VALUE_INVALID');
    expect(error.details.sideEffectState).toBe('none');
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test.each([
    ['update', [
      'update', 'process', 'APP_XXX', '--process-inst-id', 'PROC-INST-1',
      '--form-uuid', 'FORM-XXX',
    ]],
    ['execute', [
      'execute', 'task', 'APP_XXX', '--task-id', 'TASK-1',
      '--process-inst-id', 'PROC-INST-1', '--form-uuid', 'FORM-XXX',
      '--out-result', 'AGREE', '--remark', '同意',
    ]],
  ])('%s 流程写入同样执行关联字段契约校验', async (_action, args) => {
    formNavigation.fetchFormPageList.mockResolvedValue([{
      formUuid: 'FORM-XXX', formName: '目标流程', formType: 'process',
    }]);
    utils.httpGet.mockResolvedValue({
      success: true,
      content: { processInstanceId: 'PROC-INST-1', formUuid: 'FORM-XXX' },
    });

    const error = await expectCliError(run([
      ...args,
      '--data-json', JSON.stringify({
        associationFormField_store: [{
          appType: 'APP-SOURCE',
          formUuid: 'FORM-SOURCE',
          instanceId: 'FINST-SOURCE',
        }],
      }),
      ...PROCESS_EXPECTATIONS,
    ]));

    expect(error.code).toBe('DATA_ASSOCIATION_FORM_VALUE_INVALID');
    expect(error.details.sideEffectState).toBe('none');
    expect(utils.httpPost).not.toHaveBeenCalled();
  });
});

describe('run() delete form', () => {
  const deleteArgs = [
    'delete',
    'form',
    'APP_XXX',
    'FORM-XXX',
    '--inst-id',
    'FINST-001',
    ...FORM_EXPECTATIONS,
    '--confirm',
    '--json',
  ];

  function mockReadRequests(...responses) {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    responses.forEach(response => utils.httpGet.mockResolvedValueOnce(response));
  }

  test('缺少 --confirm 时在认证和网络前停止', async () => {
    utils.loadAuthData.mockReturnValue(null);

    const error = await expectCliError(
      run(deleteArgs.filter(arg => arg !== '--confirm'))
    );

    expect(error.code).toBe('DATA_DELETE_CONFIRMATION_REQUIRED');
    expect(error.details).toMatchObject({
      sideEffectState: 'none',
      target: {
        appType: 'APP_XXX',
        formUuid: 'FORM-XXX',
        formInstId: 'FINST-001',
      },
    });
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('删除目标名称与 formUuid 不一致时不读取实例也不发送 POST', async () => {
    formNavigation.fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-XXX', formName: '合同审批', formType: 'process' },
      { formUuid: 'FORM-RENEW', formName: '续签跟踪', formType: 'receipt' },
    ]);

    const error = await expectCliError(run([
      'delete', 'form', 'APP_XXX', 'FORM-XXX', '--inst-id', 'FINST-001',
      '--expect-form-name', '续签跟踪', '--expect-form-type', 'receipt', '--confirm', '--json',
    ]));

    expect(error.code).toBe('DATA_TARGET_IDENTITY_MISMATCH');
    expect(error.details).toMatchObject({
      expected: { formUuid: 'FORM-XXX', formName: '续签跟踪', formType: 'receipt' },
      observed: { formUuid: 'FORM-XXX', formName: '合同审批', formType: 'process' },
      nameCandidates: [{ formUuid: 'FORM-RENEW', formName: '续签跟踪', formType: 'receipt' }],
      sideEffectState: 'none',
    });
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('delete process 在认证和网络前返回稳定不支持错误', async () => {
    utils.loadAuthData.mockReturnValue(null);

    const error = await expectCliError(
      run(['delete', 'process', 'APP_XXX', '--process-inst-id', 'PROC-001', '--confirm', '--json'])
    );

    expect(error.code).toBe('DATA_PROCESS_DELETE_UNSUPPORTED');
    expect(error.details).toMatchObject({
      retryable: false,
      sideEffectState: 'none',
      nextStep: 'stop_and_report_unsupported',
    });
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('精确预检、one-shot 删除并回读不存在后输出稳定结果', async () => {
    mockReadRequests(
      {
        success: true,
        content: {
          formInstId: 'FINST-001',
          modelUuid: 'FORM-XXX',
          title: '待删除记录',
          gmtModified: 1788105600000,
        },
      },
      { success: true, content: null }
    );
    utils.httpPost.mockResolvedValue({ success: true, content: true });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(deleteArgs);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/form/getFormDataById.json');
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ formInstId: 'FINST-001' });
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/query/formdata/deleteFormData.json');
    expect(utils.httpPost.mock.calls[0][2]).toContain('formInstId=FINST-001');
    expect(getLoggedJson(mockLog)).toMatchObject({
      success: true,
      deleted: true,
      alreadyAbsent: false,
      mutationPerformed: true,
      mutationAccepted: true,
      readbackVerified: true,
      retryable: false,
      sideEffectState: 'committed',
      status: 'DELETED',
      target: {
        type: 'formInstance',
        appType: 'APP_XXX',
        formUuid: 'FORM-XXX',
        formInstId: 'FINST-001',
      },
      summary: {
        title: '待删除记录',
        gmtModified: 1788105600000,
      },
    });

    mockLog.mockRestore();
  });

  test('重复删除已不存在目标时不再次发送 POST', async () => {
    mockReadRequests({ success: true, content: null });
    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});

    await run(deleteArgs);

    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(getLoggedJson(mockLog)).toMatchObject({
      success: true,
      deleted: true,
      alreadyAbsent: true,
      mutationPerformed: false,
      readbackVerified: true,
      sideEffectState: 'none',
      status: 'ALREADY_ABSENT',
    });

    mockLog.mockRestore();
  });

  test('实例不属于目标 formUuid 时 fail closed 且不发送 POST', async () => {
    mockReadRequests({
      success: true,
      content: {
        formInstId: 'FINST-001',
        modelUuid: 'FORM-OTHER',
      },
    });

    const error = await expectCliError(run(deleteArgs));

    expect(error.code).toBe('DATA_DELETE_TARGET_MISMATCH');
    expect(error.details).toMatchObject({
      observed: { formInstId: 'FINST-001', formUuid: 'FORM-OTHER' },
      sideEffectState: 'none',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('删除响应失败时结果为 unknown 且不自动重试 POST', async () => {
    mockReadRequests({
      success: true,
      content: { formInstId: 'FINST-001', modelUuid: 'FORM-XXX' },
    });
    utils.httpPost.mockResolvedValue({ success: false, errorCode: 'REMOTE_ERROR' });

    const error = await expectCliError(run(deleteArgs));

    expect(error.code).toBe('DATA_DELETE_RESULT_UNKNOWN');
    expect(error.details).toMatchObject({
      mutationAccepted: false,
      readbackVerified: false,
      retrySafe: false,
      sideEffectState: 'unknown',
      nextStep: expect.stringContaining('data get form APP_XXX'),
    });
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
  });

  test('删除成功响应后回读仍存在时返回语义失败且不重试 POST', async () => {
    const record = { formInstId: 'FINST-001', modelUuid: 'FORM-XXX' };
    mockReadRequests(
      { success: true, content: record },
      { success: true, content: record }
    );
    utils.httpPost.mockResolvedValue({ success: true, content: true });

    const error = await expectCliError(run(deleteArgs));

    expect(error.code).toBe('DATA_DELETE_READBACK_MISMATCH');
    expect(error.details).toMatchObject({
      deleted: false,
      mutationAccepted: true,
      readbackVerified: false,
      status: 'SEMANTIC_FAILURE',
      retrySafe: false,
      sideEffectState: 'unknown',
    });
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
    expect(utils.httpGet).toHaveBeenCalledTimes(2);
  });
});

describe('run() query subform alias resolution', () => {
  test('--resolve-aliases 会把子表组件别名转换为 tableFieldId', async () => {
    utils.requestWithAutoLogin.mockImplementation((fn, session) => fn(session));
    utils.httpGet
      .mockResolvedValueOnce(buildAliasSchema())
      .mockResolvedValueOnce({
        success: true,
        content: { totalCount: 0, data: [] },
      });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run([
      'query',
      'subform',
      'APP_XXX',
      'FORM-XXX',
      '--inst-id',
      'INST-001',
      '--table-field-id',
      'items',
      '--resolve-aliases',
    ]);

    expect(utils.httpGet).toHaveBeenCalledTimes(2);
    expect(utils.httpGet.mock.calls[1][2]).toMatchObject({
      tableFieldId: 'tableField_items',
    });

    mockLog.mockRestore();
    mockError.mockRestore();
  });
});

// ── query tasks 场景 ──────────────────────────────────────────────────

describe('run() query tasks', () => {
  test('显式应用查询固定范围并透传真实服务端筛选', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: { totalCount: 4, currentPage: 2, values: [
      { appType: 'APP_XXX', processInstanceId: 'instance-a', taskId: 'task-a', title: '申请' },
    ] } });
    utils.requestWithAutoLogin.mockImplementation((request, auth) => request(auth));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await run(['query', 'tasks', 'APP_XXX', '--type', 'todo', '--transport', 'app-query', '--normalized', '--page', '2', '--size', '8',
      '--originators', '["person-a"]', '--process-codes', '["process-a"]', '--instance-create-from', '1792195200000', '--task-create-to', '1792281599999']);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/query/task/getTodoTasksInCorp.json');
    expect(JSON.parse(utils.httpGet.mock.calls[0][2].query)).toEqual({ appKeys: ['APP_XXX'], page: 2, limit: 8,
      originators: ['person-a'], processCodes: ['process-a'], instanceCreateFrom: 1792195200000, taskCreateTo: 1792281599999 });
    expect(getLoggedJson(log).content).toMatchObject({ total: 4, page: 2, pageSize: 8, items: [{ appType: 'APP_XXX', kind: 'todo' }] });
    log.mockRestore();
  });

  test.each([
    ['--app-keys', '["APP_OTHER"]'], ['--user-id', 'other'], ['--query', '{}'],
    ['--data-type', 'finst'], ['--task-finish-from', '1792195200000'], ['--transport', 'automatic'],
  ])('应用高级查询不接受范围身份覆盖或不支持字段 %j', async (...flags) => {
    await expect(run(['query', 'tasks', 'APP_XXX', '--type', 'todo', '--transport', 'app-query', ...flags])).rejects.toHaveProperty('isCliError', true);
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
  });

  test('高级查询原始输出也校验每行应用范围', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: { values: [{ appType: 'APP_OTHER', taskId: 'other' }], totalCount: 1 } });
    utils.requestWithAutoLogin.mockImplementation((request, auth) => request(auth));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await expect(run(['query', 'tasks', 'APP_XXX', '--type', 'todo', '--transport', 'app-query'])).rejects.toHaveProperty('code', 'TASK_SCOPE_MISMATCH');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  test('created 别名读取混合实例并输出统一分页和详情目标', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: { totalCount: 21, currentPage: 2, data: [
      { dataType: 'finst', formInstId: 'FINST_A', formUuid: 'FORM_A', title: '申请' },
    ] } });
    utils.requestWithAutoLogin.mockImplementation((request, auth) => request(auth));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    await run(['query', 'tasks', 'APP_XXX', '--type', 'created', '--normalized', '--page', '2', '--size', '20']);
    expect(utils.httpGet.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/process/getMySubmitInApp.json');
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({ currentPage: 2, pageSize: 20, appType: 'APP_XXX' });
    expect(getLoggedJson(log).content).toMatchObject({ total: 21, page: 2, pageSize: 20, items: [{ kind: 'created', detailTarget: { type: 'detail', formInstId: 'FINST_A' } }] });
    log.mockRestore();
  });

  test.each([
    ['--process-codes', '["p"]'], ['--instance-status', 'RUNNING'], ['--size', '0'], ['--all'],
  ])('不支持的筛选或分页不发送请求 %j', async (...flags) => {
    await expect(run(['query', 'tasks', 'APP_XXX', '--type', 'todo', ...flags])).rejects.toHaveProperty('isCliError', true);
    expect(utils.requestWithAutoLogin).not.toHaveBeenCalled();
  });

  test('查询待办任务成功时输出结果', async () => {
    utils.requestWithAutoLogin.mockResolvedValue({
      success: true,
      content: { totalCount: 3, data: [] },
    });

    const mockLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mockError = jest.spyOn(console, 'error').mockImplementation(() => {});

    await run(['query', 'tasks', 'APP_XXX', '--type', 'todo']);
    expect(utils.requestWithAutoLogin).toHaveBeenCalledTimes(1);
    expect(mockLog).toHaveBeenCalledWith(expect.stringContaining('"success": true'));

    mockLog.mockRestore();
    mockError.mockRestore();
  });

  test('--type 传入非法值时打印错误并退出', async () => {
    await expectCliError(run(['query', 'tasks', 'APP_XXX', '--type', 'invalid']), '--type 仅支持');
  });

  test('缺少 --type 时打印错误并退出', async () => {
    await expectCliError(run(['query', 'tasks', 'APP_XXX']), '缺少必填参数');
  });
});

describe('declared form/process query filters reach the native API', () => {
  const { flattenCommandManifest } = require('../lib/core/command-manifest');
  const declared = new Set(flattenCommandManifest().find(entry => entry.id === 'data')
    .args.flatMap(arg => arg.builder_options || []));
  let log;

  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => {});
    utils.requestWithAutoLogin.mockImplementation((request, session) => request(session));
    utils.httpGet.mockReset().mockResolvedValue({ success: true, content: { totalCount: 0, data: [] } });
  });

  afterEach(() => {log.mockRestore();});

  test.each([
    ['form', false, '/dingtalk/web/APP_XXX/v1/form/searchFormDatas.json'],
    ['form', true, '/dingtalk/web/APP_XXX/v1/form/searchFormDataIds.json'],
    ['process', false, '/dingtalk/web/APP_XXX/v1/process/getInstances.json'],
    ['process', true, '/dingtalk/web/APP_XXX/v1/process/getInstanceIds.json'],
  ])('%s query with idsOnly=%s preserves identity, date bounds and pagination', async (resource, idsOnly, endpoint) => {
    const args = ['query', resource, 'APP_XXX', 'FORM-XXX', '--page', '3', '--size', '7',
      '--originator-id', '00042', '--create-from', '1796083200000', '--create-to', '1796169599999',
      '--modified-from', '1796083200001', '--modified-to', '1796169599998', ...(idsOnly ? ['--ids-only'] : [])];
    await run(args);
    for (const option of args.filter(arg => arg.startsWith('--'))) {expect(declared.has(option)).toBe(true);}
    expect(utils.httpGet).toHaveBeenCalledTimes(1);
    expect(utils.httpGet.mock.calls[0][1]).toBe(endpoint);
    expect(utils.httpGet.mock.calls[0][2]).toMatchObject({
      formUuid: 'FORM-XXX', currentPage: '3', pageSize: '7', originatorId: '00042',
      createFrom: '1796083200000', createTo: '1796169599999',
      modifiedFrom: '1796083200001', modifiedTo: '1796169599998',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls.at(-1)[0]).success).toBe(true);
  });
});
