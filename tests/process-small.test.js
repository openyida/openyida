'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { CliError } = require('../lib/core/cli-error');

jest.mock('child_process', () => ({
  spawnSync: jest.fn(() => ({ status: 0 })),
  execSync: jest.fn(),
}));

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(),
  triggerLogin: jest.fn(),
  resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
  findProjectRoot: jest.fn(() => require('os').tmpdir()),
}));

jest.mock('../lib/core/chalk', () => ({
  warn: jest.fn(),
}));

jest.mock('../lib/process/configure-process', () => ({
  run: jest.fn(async () => ({
    success: true,
    processCode: 'TPROC_1',
    processId: 101,
    processVersion: 1,
    verificationLevel: 'PLATFORM_VIEW_VERIFIED',
    platformViewVerified: true,
  })),
}));

jest.mock('../lib/app/create-form', () => ({
  createFormForProcess: jest.fn(),
}));

const childProcess = require('child_process');
const utils = require('../lib/core/utils');
const chalk = require('../lib/core/chalk');
const i18n = require('../lib/core/i18n');
const configureProcess = require('../lib/process/configure-process');
const createForm = require('../lib/app/create-form');
const createProcess = require('../lib/process/create-process');
test('create-process accepts JSON output for both creation and ordinary-form conversion', () => {
  expect(createProcess.parseArgs(['APP_X', '申请', 'fields.json', 'process.json', '--json']).formTitle).toBe('申请');
  expect(createProcess.parseArgs(['APP_X', '--formUuid', 'FORM-X', 'process.json', '--json']).existingFormUuid).toBe('FORM-X');
});
const previewProcess = require('../lib/process/preview-process');

test('process recovery preserves remote trace IDs through a wrapped CLI error', () => {
  const { summarizeRemoteResult } = require('../lib/process/process-diagnostics');
  const response = summarizeRemoteResult({ success: false, errorCode: 'REMOTE_FAILED', traceId: 'trace-publish-1' });
  expect(response).toMatchObject({ traceId: 'trace-publish-1' });
  const error = new CliError('publish failed', { code: 'PUBLISH_FAILED', details: { cause: response } });
  expect(summarizeRemoteResult(error)).toMatchObject({ code: 'PUBLISH_FAILED', traceId: 'trace-publish-1' });
});

const mockAuthData = {
  auth_mode: 'token',
  auth_source: 'token',
  user_id: 'user-1',
  base_url: 'https://www.aliwork.com',
  corp_id: 'corp-1',
};

describe('small process commands', () => {
  let tmpDir;
  let logSpy;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-process-small-'));
    jest.clearAllMocks();
    utils.loadAuthData.mockReturnValue(mockAuthData);
    utils.findProjectRoot.mockReturnValue(tmpDir);
    utils.requestWithAutoLogin.mockImplementation((requestFn, authRef) => requestFn(authRef));
    childProcess.spawnSync.mockReturnValue({ status: 0 });
    i18n.setLanguage('zh');
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test.each([
    [[], 'appType', 'missing_value'],
    [['APP', '--formUuid'], '--formUuid', 'missing_value'],
    [['APP', '--formUuid', '  ', 'process.json'], '--formUuid', 'missing_value'],
    [['APP', '--formUuid', '--replace'], '--formUuid', 'missing_value'],
    [['APP', '--formUuid', 'FORM'], 'processDefinitionFile', 'missing_value'],
    [['APP', '--form-uuid', 'FORM', 'process.json'], '--form-uuid', 'unknown_option'],
    [['APP', '--formUuid', 'FORM', 'process.json', '--unknown'], '--unknown', 'unknown_option'],
    [['APP', '--formUuid', 'FORM', '--formUuid', 'FORM2', 'process.json'], '--formUuid', 'duplicate_option'],
    [['APP', '表单', 'fields.json', 'process.json', '--replace', '--replace'], '--replace', 'duplicate_option'],
    [['APP', '表单', 'fields.json', 'process.json', 'extra'], 'extra', 'unexpected_argument'],
    [['APP', '表单', 'fields.json', 'process.json', '--seed-template'], 'process.json', 'unexpected_argument'],
  ])('create-process rejects invalid arguments before file access or authentication: %j', async (args, argument, reason) => {
    await expect(createProcess.run(args)).rejects.toMatchObject({
      code: 'CREATE_PROCESS_INVALID_ARGUMENTS', details: { argument, reason },
    });
    expect(utils.loadAuthData).not.toHaveBeenCalled();
    expect(createForm.createFormForProcess).not.toHaveBeenCalled();
    expect(configureProcess.run).not.toHaveBeenCalled();
  });

  test('create-process accepts flags before or after positional arguments', () => {
    expect(createProcess.parseArgs(['--replace', 'APP', '表单', 'fields.json', 'process.json']))
      .toMatchObject({ appType: 'APP', formTitle: '表单', replace: true });
    expect(createProcess.parseArgs(['--formUuid', 'FORM', '--replace', 'APP', 'process.json']))
      .toMatchObject({ appType: 'APP', existingFormUuid: 'FORM', processDefinitionFile: 'process.json', replace: true });
    expect(createProcess.parseArgs(['APP', 'process.json', '--formUuid', 'FORM']))
      .toMatchObject({ appType: 'APP', existingFormUuid: 'FORM', processDefinitionFile: 'process.json', replace: false });
  });

  test('create-process uses the bundled originator approval definition in seed mode', async () => {
    configureProcess.run.mockResolvedValueOnce({ success: true, processCode: 'TPROC_SEED', processVersion: 1 });
    await createProcess.run(['APP_XXX', '--formUuid', 'FORM_1', '--seed-template']);
    expect(configureProcess.run).toHaveBeenCalledWith(['APP_XXX', 'FORM_1'], {
      suppressOutput: true,
      processDefinition: { nodes: [{ type: 'approval', name: '本人审批', approver: 'originator' }] },
    });
  });

  test('create-process reuses a form and delegates conversion and publishing to configure-process', async () => {
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }), 'utf8');
    const result = await createProcess.run(['APP_XXX', '--formUuid', 'FORM_1', processDefPath]);

    expect(result).toMatchObject({
      success: true,
      appType: 'APP_XXX',
      formUuid: 'FORM_1',
      formMode: 'reuse',
      formTitle: null,
      fieldCount: null,
      processCode: 'TPROC_1',
    });
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
    expect(configureProcess.run).toHaveBeenCalledWith(
      ['APP_XXX', 'FORM_1', processDefPath],
      { suppressOutput: true }
    );
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(result);
  });

  test('create-process rejects an invalid process definition before creating or converting a form', async () => {
    const fieldsPath = path.join(tmpDir, 'fields.json');
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([{ type: 'TextField', label: '姓名' }]), 'utf8');
    fs.writeFileSync(processDefPath, JSON.stringify({
      nodes: [{ type: 'multiApproval', name: '缺少多人审批人', mode: 'all' }],
    }), 'utf8');

    await expect(createProcess.run([
      'APP_XXX', '流程表单', fieldsPath, processDefPath,
    ])).rejects.toMatchObject({
      code: 'PROCESS_COMPILE_APPROVER_REQUIRED',
    });
    expect(createForm.createFormForProcess).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(configureProcess.run).not.toHaveBeenCalled();
  });

  test('create-process returns localized compiler errors through the public English call chain', async () => {
    const processDefPath = path.join(tmpDir, 'process-en.json');
    fs.writeFileSync(processDefPath, JSON.stringify({
      nodes: [{
        type: 'multiApproval',
        name: 'Joint review',
        mode: 'invalid',
        approver: { type: 'user', users: [{ id: 'user-1', name: 'Reviewer' }] },
      }],
    }), 'utf8');
    i18n.setLanguage('en');

    await expect(createProcess.run([
      'APP_XXX', '--formUuid', 'FORM_1', processDefPath,
    ])).rejects.toMatchObject({
      code: 'PROCESS_COMPILE_MULTI_APPROVAL_MODE_INVALID',
      message: 'Multi-approval mode must be all, or, or oneByOne: invalid',
    });
    expect(configureProcess.run).not.toHaveBeenCalled();
  });

  test.each(['new', 'existing'])('create-process rejects invalid append settings before %s form writes', async mode => {
    const fieldsPath = path.join(tmpDir, 'fields.json');
    const processDefPath = path.join(tmpDir, 'actions.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([{ type: 'TextField', label: '姓名' }]));
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [{
      type: 'approval', approver: 'originator',
      actions: { normalActions: [{ action: 'append', hidden: false, appendPosition: [] }] },
    }] }));
    const args = mode === 'new'
      ? ['APP_XXX', '审批表单', fieldsPath, processDefPath]
      : ['APP_XXX', '--formUuid', 'FORM_1', processDefPath];
    await expect(createProcess.run(args)).rejects.toMatchObject({ code: 'PROCESS_COMPILE_ACTION_CONFIG_INVALID' });
    expect(createForm.createFormForProcess).not.toHaveBeenCalled();
    expect(configureProcess.run).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
  });

  test('create-process creates a form through the JS bridge without invoking the CLI subprocess', async () => {
    const fieldsPath = path.join(tmpDir, 'fields.json');
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([{ type: 'TextField', label: '姓名' }]), 'utf8');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }), 'utf8');
    const defaultView = { viewUuid: 'VIEW_A', readbackVerified: false, mutationAccepted: true,
      sideEffectState: 'accepted_unverified', causeCode: 'FORM_VIEW_READBACK_MISMATCH' };
    createForm.createFormForProcess.mockResolvedValueOnce({
      success: true,
      appType: 'APP_XXX',
      formUuid: 'FORM_CREATED',
      formTitle: '流程表单',
      fieldCount: 1,
      defaultView,
      createResult: { content: { processCode: 'TPROC_CREATED', processId: 202 } },
    });
    configureProcess.run.mockResolvedValueOnce({
      success: true,
      processCode: 'TPROC_CREATED',
      processId: 202,
      processVersion: 1,
      verificationLevel: 'PLATFORM_VIEW_VERIFIED',
      platformViewVerified: true,
    });

    const result = await createProcess.run([
      'APP_XXX',
      '流程表单',
      fieldsPath,
      processDefPath,
    ]);

    expect(createForm.createFormForProcess).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://www.aliwork.com' }),
      {
        appType: 'APP_XXX',
        formTitle: '流程表单',
        fieldsJsonFile: fieldsPath,
      }
    );
    expect(childProcess.execSync).not.toHaveBeenCalled();
    expect(configureProcess.run).toHaveBeenCalledWith(
      [
        'APP_XXX',
        'FORM_CREATED',
        processDefPath,
      ],
      { suppressOutput: true, createdProcess: { processCode: 'TPROC_CREATED', processId: 202 } }
    );
    expect(result).toEqual({
      success: true,
      formUuid: 'FORM_CREATED',
      formMode: 'create',
      formTitle: '流程表单',
      appType: 'APP_XXX',
      fieldCount: 1,
      defaultView,
      processCode: 'TPROC_CREATED',
      processId: 202,
      processVersion: 1,
      verificationLevel: 'PLATFORM_VIEW_VERIFIED',
      platformViewVerified: true,
      url: 'https://www.aliwork.com/APP_XXX/workbench/FORM_CREATED',
    });
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(logSpy.mock.calls[0][0])).toEqual(result);
  });

  test('create-process preserves configure-process conversion failure details', async () => {
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }), 'utf8');
    configureProcess.run.mockRejectedValueOnce(new CliError('permission denied', {
      code: 'CONFIGURE_PROCESS_SWITCH_FAILED',
      details: {
        stage: 'switch_form_type',
        completedStages: ['read_definition', 'load_auth', 'build_definition'],
        nextStep: '确认当前账号有表单管理权限。',
      },
    }));

    let thrown;
    try {
      await createProcess.run(['APP_XXX', '--formUuid', 'FORM_1', processDefPath]);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      isCliError: true,
      code: 'CREATE_PROCESS_CONFIGURE_FAILED',
      details: {
        stage: 'switch_form_type',
        configureProcess: {
          stage: 'switch_form_type',
        },
      },
    });
    expect(configureProcess.run).toHaveBeenCalledTimes(1);
    expect(utils.httpPost).not.toHaveBeenCalled();
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.recovery).toMatchObject({
      action: 'inspect_existing_form', formUuid: 'FORM_1', appType: 'APP_XXX',
      processDefinitionFile: processDefPath, doNotCreateNewForm: true, noWriteRetry: false,
    });
    expect(payload.recovery.instruction).toContain('禁止移除 --formUuid');
    expect(thrown.details.recovery).toEqual(payload.recovery);
    expect(createForm.createFormForProcess).not.toHaveBeenCalled();
  });

  test('failure after creation preserves the new form and a shell-safe full path for reuse', async () => {
    const dir = path.join(tmpDir, "nested dir's $(ignored)");
    fs.mkdirSync(dir);
    const processDefPath = path.join(dir, 'process.json');
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }));
    fs.writeFileSync(fieldsPath, JSON.stringify([{ type: 'TextField', label: '姓名' }]));
    createForm.createFormForProcess.mockResolvedValueOnce({ success: true, formUuid: 'FORM_CREATED', fieldCount: 1 });
    configureProcess.run.mockRejectedValueOnce(new CliError('switch failed', { code: 'CONFIGURE_PROCESS_SWITCH_FAILED' }));
    await expect(createProcess.run(['APP_XXX', '审批表', fieldsPath, processDefPath])).rejects.toMatchObject({ code: 'CREATE_PROCESS_CONFIGURE_FAILED' });
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload.recovery).toMatchObject({ formUuid: 'FORM_CREATED', doNotCreateNewForm: true, noWriteRetry: false });
    // Parse the returned command with the platform shell, replacing the
    // executable with a harmless argv recorder; metacharacters remain literal.
    const childProcessActual = jest.requireActual('child_process');
    let result;
    let args;
    if (process.platform === 'win32') {
      const script = [
        'function openyida { ConvertTo-Json -Compress -InputObject @($args) }',
        payload.retryCommand,
      ].join('; ');
      result = childProcessActual.spawnSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command', script,
      ], { encoding: 'utf8' });
      const parsedArgs = result.status === 0 ? JSON.parse(result.stdout.trim()) : [];
      args = (Array.isArray(parsedArgs) ? parsedArgs : [parsedArgs]).slice(1);
    } else {
      const script = payload.retryCommand.replace('openyida create-process', 'set --') + '; printf "%s\\n" "$@"';
      result = childProcessActual.spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' });
      args = result.status === 0 ? result.stdout.trim().split('\n') : [];
    }
    expect(result.status).toBe(0);
    expect(args).toEqual(['APP_XXX', '--formUuid', 'FORM_CREATED', processDefPath]);
    await createProcess.run(args);
    expect(createForm.createFormForProcess).toHaveBeenCalledTimes(1);
    expect(configureProcess.run).toHaveBeenLastCalledWith(['APP_XXX', 'FORM_CREATED', processDefPath], { suppressOutput: true });
  });

  test('create-process builds retry commands for POSIX and PowerShell without interpolation', () => {
    const input = {
      appType: 'APP_XXX',
      formUuid: 'FORM_1',
      processDefinitionFile: "C:\\nested dir's $(ignored)\\process.json",
      replace: true,
    };
    expect(createProcess.buildRetryCommand({ ...input, platform: 'linux' })).toBe(
      "openyida create-process APP_XXX --formUuid FORM_1 'C:\\nested dir'\"'\"'s $(ignored)\\process.json' --replace"
    );
    expect(createProcess.buildRetryCommand({ ...input, platform: 'win32' })).toBe(
      "openyida create-process APP_XXX --formUuid FORM_1 'C:\\nested dir''s $(ignored)\\process.json' --replace"
    );
    expect(createProcess.buildRetryCommand({
      ...input,
      processDefinitionFile: 'C:\\Users\\runneradmin\\process.json',
      platform: 'win32',
    })).toBe(
      'openyida create-process APP_XXX --formUuid FORM_1 C:\\Users\\runneradmin\\process.json --replace'
    );
  });

  test('create-process preserves configure-process inner failure stage', async () => {
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }), 'utf8');
    configureProcess.run.mockRejectedValueOnce(new CliError('save denied', {
      code: 'CONFIGURE_PROCESS_SAVE_FAILED',
      details: {
        stage: 'save_definition',
        completedStages: ['read_definition', 'load_auth', 'build_definition'],
        nextStep: '检查流程节点配置后重试。',
      },
    }));

    let thrown;
    try {
      await createProcess.run(['APP_XXX', '--formUuid', 'FORM_1', processDefPath]);
    } catch (error) {
      thrown = error;
    }

    const payload = logSpy.mock.calls
      .map(call => call[0])
      .filter(line => typeof line === 'string' && line.startsWith('{'))
      .map(line => JSON.parse(line))
      .find(item => item && item.success === false);

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(configureProcess.run).toHaveBeenCalledWith(
      ['APP_XXX', 'FORM_1', processDefPath],
      { suppressOutput: true }
    );
    const expectedRetryCommand = createProcess.buildRetryCommand({
      appType: 'APP_XXX',
      formUuid: 'FORM_1',
      processDefinitionFile: processDefPath,
      replace: false,
    });
    expect(payload).toMatchObject({
      success: false,
      errorCode: 'CONFIGURE_PROCESS_SAVE_FAILED',
      formUuid: 'FORM_1',
      formMode: 'reuse',
      formTitle: null,
      fieldCount: null,
      appType: 'APP_XXX',
      error: expect.stringContaining('save denied'),
      stage: 'save_definition',
      completedStages: ['validate_inputs', 'load_auth', 'reuse_form'],
      nextStep: '检查流程节点配置后重试。',
      retryCommand: expectedRetryCommand,
      configureProcess: {
        code: 'CONFIGURE_PROCESS_SAVE_FAILED',
        stage: 'save_definition',
        completedStages: ['read_definition', 'load_auth', 'build_definition'],
        nextStep: '检查流程节点配置后重试。',
      },
    });
    expect(payload.stage).not.toBe('configure_process');
    expect(thrown).toMatchObject({
      isCliError: true,
      code: 'CREATE_PROCESS_CONFIGURE_FAILED',
      details: {
        stage: 'save_definition',
        completedStages: ['validate_inputs', 'load_auth', 'reuse_form'],
        nextStep: '检查流程节点配置后重试。',
        createProcessStage: 'configure_process',
        context: {
          appType: 'APP_XXX',
          formUuid: 'FORM_1',
          processCode: null,
          retryCommand: expectedRetryCommand,
        },
        configureProcess: {
          code: 'CONFIGURE_PROCESS_SAVE_FAILED',
          stage: 'save_definition',
          completedStages: ['read_definition', 'load_auth', 'build_definition'],
          nextStep: '检查流程节点配置后重试。',
        },
      },
    });
    expect(thrown.details.stage).not.toBe('configure_process');
  });

  test.each([
    ['draft unknown', 'NON_IDEMPOTENT_RESULT_UNKNOWN', 'create_draft'],
    ['save unknown', 'NON_IDEMPOTENT_RESULT_UNKNOWN', 'save_definition'],
    ['publish unknown', 'NON_IDEMPOTENT_RESULT_UNKNOWN', 'publish_process'],
    ['published unverified', 'PUBLISHED_UNVERIFIED', 'verify_published_view'],
  ])('create-process preserves %s and never emits a write retry command', async (_label, code, stage) => {
    const processDefPath = path.join(tmpDir, 'process.json');
    fs.writeFileSync(processDefPath, JSON.stringify({ nodes: [] }), 'utf8');
    configureProcess.run.mockRejectedValueOnce(new CliError('unsafe result', {
      code,
      details: {
        stage,
        completedStages: ['read_definition', 'load_auth', 'build_definition'],
        nextStep: '修正后重试写入。',
      },
    }));

    let thrown;
    try {
      await createProcess.run(['APP_XXX', '--formUuid', 'FORM_1', processDefPath]);
    } catch (error) {
      thrown = error;
    }
    const payload = logSpy.mock.calls
      .map(call => call[0])
      .filter(line => typeof line === 'string' && line.startsWith('{'))
      .map(line => JSON.parse(line))
      .find(item => item && item.success === false);
    const warnings = chalk.warn.mock.calls.map(call => call.join(' ')).join('\n');

    expect(thrown).toMatchObject({ code });
    expect(payload).toMatchObject({ errorCode: code, stage });
    expect(payload).not.toHaveProperty('retryCommand');
    expect(payload.noWriteRetry).toBe(true);
    expect(payload.recovery).toMatchObject({ formUuid: 'FORM_1', doNotCreateNewForm: true, noWriteRetry: true });
    expect(payload.nextStep).toMatch(/只读|人工/);
    expect(thrown.details.context).not.toHaveProperty('retryCommand');
    expect(warnings).not.toContain('openyida create-process');
  });

  test('preview-process writes an HTML preview and returns metadata', async () => {
    const outputPath = path.join(tmpDir, 'preview.html');
    utils.httpGet
      .mockResolvedValueOnce({
        success: true,
        content: {
          instanceStatus: 'COMPLETED',
          originator: { name: 'Ada' },
          createTime: '2026-05-01 10:00:00',
          actionExecutor: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        content: [],
      });

    const result = await previewProcess.run(['APP_XXX', 'PROC_INST_1', '--output', outputPath]);

    expect(result).toMatchObject({
      success: true,
      outputPath,
      processInstanceId: 'PROC_INST_1',
      instanceStatus: 'COMPLETED',
    });
    expect(fs.readFileSync(outputPath, 'utf8')).toContain('PROC_INST_1');
    expect(utils.httpGet.mock.calls[0][1]).toBe('/dingtalk/web/APP_XXX/v1/process/getInstanceById.json');
    expect(utils.httpGet.mock.calls[1][1]).toBe('/dingtalk/web/APP_XXX/v1/process/getOperationRecords.json');
    expect(childProcess.spawnSync).toHaveBeenCalled();
    const [, args] = childProcess.spawnSync.mock.calls[0];
    expect(args[args.length - 1]).toBe(outputPath);
  });

  test('preview browser launcher passes local file paths as argv', () => {
    const filePath = 'C:\\tmp\\preview & report.html';
    expect(previewProcess.resolvePreviewBrowserLauncher(filePath, 'darwin')).toEqual({
      command: 'open',
      args: [filePath],
    });
    expect(previewProcess.resolvePreviewBrowserLauncher(filePath, 'win32')).toEqual({
      command: 'rundll32',
      args: ['url.dll,FileProtocolHandler', filePath],
    });
    expect(previewProcess.resolvePreviewBrowserLauncher(filePath, 'linux')).toEqual({
      command: 'xdg-open',
      args: [filePath],
    });
  });

  test('usage errors reject as CliError instead of exiting', async () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit should not be called');
    });

    try {
      await expect(createProcess.run([])).rejects.toMatchObject({
        isCliError: true,
        code: 'CREATE_PROCESS_INVALID_ARGUMENTS',
      });
      await expect(previewProcess.run([])).rejects.toMatchObject({
        isCliError: true,
        code: 'PREVIEW_PROCESS_INVALID_ARGUMENTS',
      });
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });
});
