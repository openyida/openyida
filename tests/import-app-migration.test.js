'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const qs = require('querystring');

jest.mock('../lib/core/utils', () => ({ httpGet: jest.fn(), httpPost: jest.fn(), requestWithAutoLogin: jest.fn((fn, auth) => fn(auth)) }));
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn(() => ({
  baseUrl: 'https://example.test', authMode: 'token', corpId: 'dingTEST', userId: 'user1',
})), isTokenAuthRef: () => true }));
jest.mock('../lib/core/chalk', () => Object.fromEntries(['banner', 'step', 'label', 'success', 'fail', 'warn', 'info', 'result', 'usage', 'hint'].map(key => [key, jest.fn()])));

const { httpGet, httpPost, requestWithAutoLogin } = require('../lib/core/utils');
const { createAuthRef } = require('../lib/core/yida-client');
const { run } = require('../lib/app/import-app');

function form(id, target, alias) {
  return { formUuid: id, name: id, alias, schema: { content: { pages: [{ id, props: { appType: 'APP_OLD',
    associationForm: target, mainFieldId: 'textField_name', label: 'APP_OLD FORM_A',
  } }] } } };
}

describe('two-phase application import', () => {
  let dir, file, cwd, log, writes, created, themeMode;
  function serveSchema(implementation) {
    httpGet.mockImplementation(async (base, url, query) => {
      if (url.endsWith('/getAppIncludingAecpInfo.json')) {
        return { success: true, content: { appType: 'APP_NEW', agentAppType: 'local',
          config: { CREATED_WITH_MODERN_THEME: themeMode === 'modern' ? 'y' : 'n' } } };
      }
      if (url.endsWith('/getAppRuntimeContext.json')) {
        return { success: true, content: { appType: 'APP_NEW', corpId: 'dingTEST', agentAppType: 'local',
          appThemeEnable: themeMode === 'modern' ? 'y' : 'n', appThemeMode: themeMode } };
      }
      return implementation(base, url, query);
    });
  }
  beforeEach(() => {
    jest.clearAllMocks();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-import-'));
    file = path.join(dir, 'export.json');
    cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
    log = jest.spyOn(console, 'log').mockImplementation(() => {});
    writes = [];
    created = [];
    themeMode = 'modern';
    serveSchema(async (_base, _url, query) => ({ success: true,
      content: { ...(writes.find(w => w.formUuid === query.formUuid)?.schema || { pages: [] }), gmtModified: 42 } }));
    httpPost.mockImplementation(async (_base, url, body) => {
      const params = qs.parse(body);
      if (url.includes('registerApp')) { return { success: true, content: 'APP_NEW' }; }
      if (url.includes('saveFormSchemaInfo')) {
        const id = `FORM_NEW_${created.length}`;
        created.push(id);
        return { success: true, content: { formUuid: id } };
      }
      writes.push({ ...params, schema: JSON.parse(params.content), createdCount: created.length });
      return { success: true };
    });
  });
  afterEach(() => { cwd.mockRestore(); log.mockRestore(); fs.rmSync(dir, { recursive: true, force: true }); });
  function input(forms) { fs.writeFileSync(file, JSON.stringify({ sourceAppType: 'APP_OLD', forms })); }
  function report() { return JSON.parse(fs.readFileSync(path.join(dir, 'yida-migration-report.json'), 'utf8')); }

  test('V2 workspace imports fail before creating an app or form', async () => {
    input([{ formUuid: 'FORM_A', schema: { pages: [{ componentsTree: [{ componentName: 'YidaCodeCanvas',
      props: { codeBundle: { version: '2', workspaceId: 'old_workspace', entryId: 'home' } } }] }] } }]);
    await expect(run([file])).rejects.toMatchObject({ code: 'IMPORT_WORKSPACE_PACKAGE_UNSUPPORTED' });
    expect(httpPost).not.toHaveBeenCalled();
  });

  test.each([false, true])('remaps forward and cyclic references without aliases (reverse order: %s)', async reverse => {
    const forms = [form('FORM_A', { appType: 'APP_OLD', formUuid: 'FORM_B' }), form('FORM_B', { appType: 'APP_OLD', formUuid: 'FORM_A' })];
    input(reverse ? forms.reverse() : forms);
    await run([file, '--theme-mode', 'modern']);
    expect(writes).toHaveLength(2);
    expect(writes.map(w => w.createdCount)).toEqual([2, 2]);
    expect(writes[0].schema.pages[0].props.associationForm.formUuid).toBe('FORM_NEW_1');
    expect(writes[1].schema.pages[0].props.associationForm.formUuid).toBe('FORM_NEW_0');
    expect(writes[0].schema.pages[0].props.mainFieldId).toBe('textField_name');
    expect(writes[0].schema.pages[0].props.label).toBe('APP_OLD FORM_A');
    expect(report().forms.map(f => f.status)).toEqual(['success', 'success']);
  });

  test('resolves forward form aliases and keeps the mapping in the report only', async () => {
    input([form('FORM_A', { formAlias: 'customer' }), form('FORM_B', {}, 'customer')]);
    await run([file, '--theme-mode', 'modern']);
    expect(writes[0].schema.pages[0].props.associationForm).toEqual({ appType: 'APP_NEW', formUuid: 'FORM_NEW_1' });
    expect(JSON.stringify(writes.map(w => w.schema))).not.toContain('formAlias');
    expect(report().forms[1]).toMatchObject({ alias: 'customer', oldFormUuid: 'FORM_B', newFormUuid: 'FORM_NEW_1' });
  });

  test.each([
    ['missing alias', () => [form('FORM_A', { formAlias: 'missing' })]],
    ['empty alias on an external reference', () => [form('FORM_A', { appType: 'APP_EXTERNAL', formUuid: 'FORM_EXTERNAL', formAlias: '' })]],
    ['duplicate alias', () => [form('FORM_A', {}, 'same'), form('FORM_B', {}, 'same')]],
    ['duplicate UUID', () => [form('FORM_A', {}), form('FORM_A', {})]],
    ['missing referenced form', () => [form('FORM_A', { appType: 'APP_OLD', formUuid: 'FORM_MISSING' })]],
    ['conflicting reference', () => [form('FORM_A', { formAlias: 'customer', formUuid: 'FORM_A' }), form('FORM_B', {}, 'customer')]],
  ])('rejects %s before creating an application', async (_label, forms) => {
    input(forms());
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_INVALID_PACKAGE' });
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('placeholder failure stops before any schema save and preserves completed IDs', async () => {
    input([form('FORM_A', {}), form('FORM_B', { formUuid: 'FORM_A' })]);
    const normal = httpPost.getMockImplementation();
    httpPost.mockImplementation(async (...args) => {
      if (args[1].includes('saveFormSchemaInfo') && created.length === 1) { throw new Error('transport interrupted'); }
      return normal(...args);
    });
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
    expect(writes).toHaveLength(0);
    expect(report().forms[0]).toMatchObject({ newFormUuid: 'FORM_NEW_0', status: 'created' });
    expect(report().forms[1]).toMatchObject({ status: 'create_unknown' });
  });

  test('schema failure preserves all IDs, records partial success and returns an error', async () => {
    input([form('FORM_A', {}), form('FORM_B', { formUuid: 'FORM_A' })]);
    const normal = httpPost.getMockImplementation();
    httpPost.mockImplementation(async (...args) => {
      if (args[1].includes('/saveFormSchema.json') && writes.length === 1) { return { success: false, errorMsg: 'save rejected' }; }
      return normal(...args);
    });
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE', details: expect.objectContaining({ retrySafe: false }) });
    expect(report().forms.map(f => f.status)).toEqual(['success', 'save_failed']);
    expect(report().forms.map(f => f.newFormUuid)).toEqual(['FORM_NEW_0', 'FORM_NEW_1']);
    const calls = httpPost.mock.calls.length;
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
    expect(httpPost).toHaveBeenCalledTimes(calls);
  });

  test('unknown schema result is journaled and never automatically replayed', async () => {
    input([form('FORM_A', {})]);
    const normal = httpPost.getMockImplementation();
    httpPost.mockImplementation(async (...args) => {
      if (args[1].includes('/saveFormSchema.json')) { throw new Error('connection closed after send'); }
      return normal(...args);
    });
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
    expect(report().forms[0].status).toBe('save_unknown');
    expect(httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
  });

  test('invalid source schemas fail before remote writes', async () => {
    input([{ formUuid: 'FORM_A', schema: { success: false, content: { pages: [] } } }]);
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_INVALID_PACKAGE' });
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('explicit external references remain unchanged', async () => {
    input([form('FORM_A', { appType: 'APP_EXTERNAL', formUuid: 'FORM_A' })]);
    await run([file, '--theme-mode', 'modern']);
    expect(writes[0].schema.pages[0].props.associationForm).toEqual({ appType: 'APP_EXTERNAL', formUuid: 'FORM_A' });
  });

  test('lost application-create response leaves a journal and blocks duplicate creation', async () => {
    input([form('FORM_A', {})]);
    httpPost.mockRejectedValue(new Error('connection closed after send'));
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
    expect(report().status).toBe('app_create_unknown');
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
    expect(httpPost).toHaveBeenCalledTimes(1);
  });

  test('an authentication challenge from registration is not replayed by import', async () => {
    input([form('FORM_A', {})]);
    requestWithAutoLogin.mockImplementation(async (fn, auth) => {
      const response = await fn(auth);
      return response?.__needLogin ? fn(auth) : response;
    });
    try {
      httpPost.mockResolvedValue({ __needLogin: true });
      await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({
        code: 'IMPORT_PARTIAL_FAILURE', details: { stage: 'create_app', retrySafe: false },
      });
      expect(httpPost).toHaveBeenCalledTimes(1);
      expect(report()).toMatchObject({ status: 'app_create_unknown', targetAppType: null });
    } finally {
      requestWithAutoLogin.mockImplementation((fn, auth) => fn(auth));
    }
  });

  test('accepted save with stale reference readback is not reported as success', async () => {
    input([form('FORM_A', { formUuid: 'FORM_B' }), form('FORM_B', {})]);
    serveSchema(async () => ({ success: true, content: { pages: [], gmtModified: 42 } }));
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
    expect(report().forms[0].status).toBe('verify_failed');
    expect(report().forms[0].readbackVerified).not.toBe(true);
    expect(writes).toHaveLength(1);
  });

  test('invalid revision stops before schema transport', async () => {
    input([form('FORM_A', {})]);
    serveSchema(async () => ({ success: true, content: { pages: [] } }));
    await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
    expect(report().forms[0].status).toBe('read_failed');
    expect(writes).toHaveLength(0);
  });

  test('a completed legacy report does not block a new import', async () => {
    input([form('FORM_A', {})]);
    fs.writeFileSync(path.join(dir, 'yida-migration-report.json'), JSON.stringify({ forms: [{ status: 'success' }] }));
    await run([file, '--theme-mode', 'modern']);
    expect(report().status).toBe('complete');
  });

  test('requires a user theme choice before auth, journal creation or remote writes', async () => {
    input([form('FORM_A', {})]);
    await expect(run([file, '--json'])).rejects.toMatchObject({
      code: 'IMPORT_THEME_CHOICE_REQUIRED', details: { nextAction: 'ask_user', mutationPerformed: false },
    });
    expect(createAuthRef).not.toHaveBeenCalled();
    expect(httpGet).not.toHaveBeenCalled();
    expect(httpPost).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, 'yida-migration-report.json'))).toBe(false);
  });

  test.each(['modern', 'legacy'])('explicit %s choice is submitted and verified before creating forms', async mode => {
    input([form('FORM_A', {})]);
    themeMode = mode;
    const normal = httpPost.getMockImplementation();
    httpPost.mockImplementation(async (...args) => {
      if (args[1].includes('saveFormSchemaInfo')) {
        expect(httpGet.mock.calls.map(call => call[1])).toEqual([
          '/APP_NEW/query/app/getAppIncludingAecpInfo.json', '/APP_NEW/query/app/getAppRuntimeContext.json',
        ]);
      }
      return normal(...args);
    });
    await run([file, '--json', '--theme-mode', mode]);
    const registration = httpPost.mock.calls.filter(call => call[1].includes('registerApp'));
    expect(registration).toHaveLength(1);
    const payload = qs.parse(registration[0][2]);
    expect(payload.createWithModernTheme).toBe(mode === 'modern' ? 'y' : 'n');
    expect(JSON.parse(payload.appName).zh_CN).not.toBe('--json');
    expect(payload.colour).toBeUndefined();
    expect(report()).toMatchObject({ status: 'complete', themeMode: mode,
      themeVerification: { verified: true, appThemeMode: mode },
      runtimeContextVerification: { verified: true, themeCapability: mode },
    });
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ success: true, themeMode: mode,
      themeVerification: { appThemeMode: mode }, runtimeContextVerification: { themeCapability: mode } });
  });

  test.each([
    ['--theme-mode'], ['--theme-mode', 'auto'], ['--theme-mode', 'modern', '--theme-mode', 'legacy'], ['--unknown'],
  ])('invalid theme/option arguments %j fail before auth or writes', async (...options) => {
    input([form('FORM_A', {})]);
    await expect(run([file, ...options])).rejects.toMatchObject({ code: 'IMPORT_INVALID_ARGUMENTS' });
    expect(createAuthRef).not.toHaveBeenCalled();
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('a requested legacy copy cannot silently become modern', async () => {
    input([form('FORM_A', {})]);
    await expect(run([file, '--theme-mode', 'legacy'])).rejects.toMatchObject({
      code: 'IMPORT_PARTIAL_FAILURE', details: { expectedThemeMode: 'legacy', themeMode: 'modern',
        targetAppType: 'APP_NEW', retryCreate: false },
    });
    expect(created).toHaveLength(0);
    expect(report()).toMatchObject({ themeMode: 'legacy', targetAppType: 'APP_NEW', status: 'app_theme_unverified' });
    expect(qs.parse(httpPost.mock.calls[0][2]).createWithModernTheme).toBe('n');
  });

  test('the CLI route returns an actionable choice error without creating a journal', () => {
    input([form('FORM_A', {})]);
    const { spawnSync } = require('child_process');
    const child = spawnSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'import', file, '--json'], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1', YIDA_QUIET: '1' },
    });
    expect(child.status).toBe(1);
    expect(child.stdout).toBe('');
    expect(JSON.parse(child.stderr)).toMatchObject({
      errorCode: 'IMPORT_THEME_CHOICE_REQUIRED', nextAction: 'ask_user', mutationPerformed: false,
    });
    expect(fs.existsSync(path.join(dir, 'yida-migration-report.json'))).toBe(false);
  });

  test.each(['configuration', 'runtime', 'read_failure', 'permission', 'identity'])(
    '%s verification failure retains the created app and prevents forms or duplicate registration', async failure => {
      input([form('FORM_A', {})]);
      const normal = httpGet.getMockImplementation();
      httpGet.mockImplementation(async (...args) => {
        const response = await normal(...args);
        if (failure === 'read_failure') { throw new Error('read timed out'); }
        if (failure === 'permission') {
          const { CliError } = require('../lib/core/cli-error');
          throw new CliError('Permission required', { code: 'YIDA_PLATFORM_ACCESS_REQUIRED',
            details: { permissionUrl: 'https://example.test/permission' } });
        }
        if (failure === 'configuration') { response.content.config = { CREATED_WITH_MODERN_THEME: 'n' }; }
        if (args[1].includes('RuntimeContext')) {
          if (failure === 'runtime') { response.content.appThemeMode = 'legacy'; }
          if (failure === 'identity') { response.content.corpId = 'dingOTHER'; }
        }
        return response;
      });
      const code = failure === 'permission' ? 'YIDA_PLATFORM_ACCESS_REQUIRED' : 'IMPORT_PARTIAL_FAILURE';
      await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code,
        details: { targetAppType: 'APP_NEW', appCreated: true, retryCreate: false, retrySafe: false } });
      expect(report()).toMatchObject({ targetAppType: 'APP_NEW', status: 'app_theme_unverified' });
      if (['runtime', 'identity'].includes(failure)) {
        expect(report().themeVerification).toMatchObject({ appThemeMode: 'modern', verified: true });
      }
      expect(created).toHaveLength(0);
      expect(writes).toHaveLength(0);
      expect(httpPost).toHaveBeenCalledTimes(1);
      await expect(run([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
      expect(httpPost).toHaveBeenCalledTimes(1);
      expect(log).not.toHaveBeenCalled();
    });
});
