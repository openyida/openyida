'use strict';

const fs = require('fs');
const { beginManagedMutationCapture } = require('../lib/agent/mutation-receipt');
const os = require('os');
const path = require('path');
const { run, execute, parseArgs, configHash, writableConfigHash, viewReadbackAction, validatePatch } = require('../lib/app/form-view');

let dir;
let client;
let config;
let views;
let backupPath;
test.each([undefined, 'VIEW_A'])('recovery argv resolves to a declared read-only command for view %s', async viewUuid => {
  const action = viewReadbackAction({ appType: 'APP_TEST', formUuid: 'FORM_TEST', viewUuid });
  const entry = require('../lib/core/command-manifest').flattenCommandManifest().find(item => item.id === action.commandId);
  expect(entry.path).toEqual([action.argv[0]]);
  expect(entry.sideEffect.read_actions).toContain(action.args.action);
  const parsed = parseArgs(action.argv.slice(1));
  expect(parsed).toMatchObject(action.args);
  await execute(parsed, client);
  expect(client.postFormOnce).not.toHaveBeenCalled();
});
const view = id => ({ viewUuid: id, viewType: 'table', name: JSON.stringify({ zh_CN: id }), status: JSON.stringify({ PC: 'ACTIVATED' }) });
const read = (action, extra = []) => parseArgs([action, 'APP_TEST', 'FORM_TEST', ...extra, '--json']);
function file(value) {
  const filename = path.join(dir, 'patch.json');
  fs.writeFileSync(filename, JSON.stringify(value));
  return filename;
}
function save(patch, extra = []) {
  return read('save', ['VIEW_A', '--config', file(patch), '--backup', backupPath, ...extra]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'form-view-test-'));
  backupPath = path.join(dir, 'before.json');
  config = { viewUuid: 'VIEW_A', staticConfig: { columnFilter: ['name', 'status'], buttonList: [{ code: 'edit' }] },
    defaultConfig: { showFields: ['name', 'status'], filter: { values: {}, conditionType: 'AND' }, widths: { name: 200 }, unknownPlatformSetting: true } };
  views = [view('VIEW_A'), view('VIEW_B')];
  client = {
    get: jest.fn(async (endpoint, params) => {
      if (endpoint.includes('listDataViewInForm')) {
        return { success: true, content: views.map(item => ({ formUuid: 'FORM_TEST', ...item })) };
      }
      if (endpoint.includes('customButtonManage/list')) {
        expect(params.formUuid).toBe('FORM_DATA');
        return { success: true, content: [
          { buttonUuid: 'BUTTON_A', formUuid: 'FORM_DATA', name: '{"type":"i18n","zh_CN":"跟进"}', actionConfig: '{}' },
        ] };
      }
      return { success: true, content: { componentValueVoList: [
        { id: 'name', componentName: 'TextField' }, { id: 'status', componentName: 'SelectField', operatorMap: [{ value: 'eq' }] },
      ] } };
    }),
    postForm: jest.fn(async (endpoint, params) => {
      if (endpoint.includes('getFormSchemaInfo')) { return { success: true, content: { pageType: 'process', multiViewInfos: views } }; }
      if (endpoint.includes('getViewConfig')) { return { success: true, content: JSON.parse(JSON.stringify({ ...config, viewUuid: params.viewUuid })) }; }
      throw new Error(endpoint);
    }),
    postFormOnce: jest.fn(async (endpoint, params) => {
      if (endpoint.includes('updateConfig')) {
        config = { viewUuid: params.viewUuid, staticConfig: JSON.parse(params.staticConfig),
          defaultConfig: params.defaultConfig ? JSON.parse(params.defaultConfig) : config.defaultConfig };
      }
      if (endpoint.includes('updateBaseInfo')) {
        const item = views.find(row => row.viewUuid === params.viewUuid);
        Object.assign(item, { name: params.name, status: params.status, description: params.description });
      }
      if (endpoint.includes('createView')) { views.push({ ...view('VIEW_C'), name: params.name }); }
      if (endpoint.includes('updateViewPageConfig')) { views = JSON.parse(params.viewConfig).map(id => views.find(v => v.viewUuid === id)); }
      return { success: true, content: true };
    }),
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test.each([0, 70000])('managed save emits one receipt without truncating JSON (extra chars: %i)', async size => {
  config.defaultConfig.unknownPlatformSetting = 'x'.repeat(size);
  const args = ['save', 'APP_TEST', 'FORM_TEST', 'VIEW_A', '--json', '--backup', backupPath,
    '--config', file({ defaultConfig: { widths: { name: 250 } } })];
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  async function managedSave(eventId) {
    const capture = beginManagedMutationCapture({
      command: 'form-view', args, eventId,
      env: { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_TEST' },
    });
    try {
      const result = await run(args, { client, onResult: capture.recordResult });
      expect(result.readbackVerified).toBe(true);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(JSON.stringify(result, null, 2));
      if (size) { expect(log.mock.calls[0][0].length).toBeGreaterThan(65536); }
      log.mockClear();
      return capture.commit();
    } finally { capture.discard(); }
  }
  try {
    const receipt = await managedSave('first');
    expect(receipt).toMatchObject({ formUuid: 'FORM_TEST', operation: 'update_form' });
    expect(JSON.stringify(receipt)).not.toContain('unknownPlatformSetting');
    expect(await managedSave('repeat')).toBeNull();
    expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  } finally { log.mockRestore(); }
});

test('renames an existing view in place and preserves its status and description', async () => {
  views[0].description = '{"zh_CN":"业务视图"}';
  const result = await execute(read('rename', ['VIEW_A', '--name', '待跟进', '--backup', backupPath]), client);
  expect(result).toMatchObject({
    viewUuid: 'VIEW_A', changed: true, readbackVerified: true,
    view: { name: { zh_CN: '待跟进' }, description: '{"zh_CN":"业务视图"}', status: { PC: 'ACTIVATED' } },
  });
  expect(JSON.parse(fs.readFileSync(backupPath)).config.name).toEqual({ zh_CN: 'VIEW_A' });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  expect(await execute(read('rename', ['VIEW_A', '--name', '待跟进']), client)).toMatchObject({ changed: false, mutationPerformed: false });
});

test('refuses a view rename when native readback still has the old name', async () => {
  client.postFormOnce.mockResolvedValueOnce({ success: true });
  await expect(execute(read('rename', ['VIEW_A', '--name', '待跟进', '--backup', backupPath]), client))
    .rejects.toMatchObject({ code: 'FORM_VIEW_READBACK_MISMATCH' });
});

test('appends a data-form button once, keeping existing operation order and view defaults', async () => {
  views[0].dataFormUuid = 'FORM_DATA';
  const previousButtons = config.staticConfig.buttonList;
  const previousDefaults = config.defaultConfig;
  const write = client.postFormOnce.getMockImplementation();
  client.postFormOnce.mockImplementationOnce(async (endpoint, params) => {
    const result = await write(endpoint, params);
    const added = config.staticConfig.buttonList.at(-1);
    added.name = { ...added.name, en_US: '跟进', pureEn_US: null, key: null, value: null };
    return result;
  });
  const args = read('add-button', ['VIEW_A', '--button', 'BUTTON_A', '--backup', backupPath]);
  const result = await execute(args, client);
  expect(result.readbackVerified).toBe(true);
  expect(result.config.staticConfig.buttonList).toEqual([...previousButtons,
    { code: 'BUTTON_A', category: 'custom', name: { type: 'i18n', zh_CN: '跟进', en_US: '跟进', pureEn_US: null, key: null, value: null } }]);
  expect(result.config.defaultConfig).toEqual(previousDefaults);
  expect(client.postFormOnce.mock.calls[0][1]).not.toHaveProperty('defaultConfig');
  expect(await execute(args, client)).toMatchObject({ changed: false, mutationPerformed: false });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('rejects stale settings or a write that fails to append the requested button', async () => {
  views[0].dataFormUuid = 'FORM_DATA';
  const args = ['VIEW_A', '--button', 'BUTTON_A', '--backup', backupPath];
  await expect(execute(read('add-button', [...args, '--expected-hash', 'stale']), client))
    .rejects.toMatchObject({ code: 'FORM_VIEW_CONFLICT' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
  client.postFormOnce.mockResolvedValueOnce({ success: true });
  await expect(execute(read('add-button', args), client))
    .rejects.toMatchObject({ code: 'FORM_VIEW_READBACK_MISMATCH' });
});

test('keeps implicit process system buttons and rejects buttons from outside the data form', async () => {
  views[0].dataFormUuid = 'FORM_DATA';
  config.staticConfig.buttonList = [];
  await expect(execute(read('add-button', ['VIEW_A', '--button', 'BUTTON_OTHER']), client))
    .rejects.toMatchObject({ code: 'CUSTOM_BUTTON_NOT_FOUND' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
  const result = await execute(read('add-button', ['VIEW_A', '--button', 'BUTTON_A', '--backup', backupPath]), client);
  expect(result.config.staticConfig.buttonList.map(item => item.code)).toEqual(['detail', 'delete', 'log', 'var', 'BUTTON_A']);
});

test('lists all native views and optionally reads every configuration', async () => {
  const result = await execute(read('list', ['--with-config']), client);
  expect(result.totalCount).toBe(2);
  expect(result.views[1]).toMatchObject({ name: { zh_CN: 'VIEW_B' }, config: { viewUuid: 'VIEW_B' } });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('inspect parses serialized configs and returns a stable content hash', async () => {
  const original = client.postForm.getMockImplementation();
  client.postForm.mockImplementation(async (...args) => {
    const result = await original(...args);
    if (args[0].includes('getViewConfig')) { result.content.staticConfig = JSON.stringify(result.content.staticConfig); }
    return result;
  });
  const result = await execute(read('inspect', ['VIEW_A']), client);
  expect(result.configHash).toBe(configHash(config));
  expect(configHash({ ...config, defaultConfig: { ...config.defaultConfig } })).toBe(result.configHash);
});

test('inspect preserves platform visibility and order for building an explicit default column list', async () => {
  client.get.mockResolvedValueOnce({ success: true, content: { componentValueVoList: [
    { id: 'title', componentId: 'processInstanceTitle', supportVisible: true, showTerm: 'y', showOrder: 0 },
    { id: 'name', supportVisible: true, showTerm: 'y', showOrder: 2 },
    { id: 'status', supportVisible: true, showTerm: 'n', showOrder: 1 },
  ] } });
  const result = await execute(read('inspect', ['VIEW_A']), client);
  expect(JSON.parse(JSON.stringify(result.fields))).toMatchObject([
    { id: 'processInstanceTitle', supportVisible: true, showTerm: 'y', showOrder: 0 },
    { id: 'name', supportVisible: true, showTerm: 'y', showOrder: 2 },
    { id: 'status', supportVisible: true, showTerm: 'n', showOrder: 1 },
  ]);
});

test('patches visibility/order, width, frozen columns and default filter while preserving unrelated settings', async () => {
  const before = JSON.parse(JSON.stringify(config));
  const result = await execute(save({ defaultConfig: { showFields: ['status', 'name'], widths: { status: 150 }, lockFieldIds: ['status'], filter: { values: { status: 'open' } } } }), client);
  expect(result.readbackVerified).toBe(true);
  expect(result.config.defaultConfig).toMatchObject({ widths: { name: 200, status: 150 }, lockFieldIds: ['status'], unknownPlatformSetting: true,
    filter: { values: { status: 'open' } } });
  expect(result.config.staticConfig).toEqual(before.staticConfig);
  expect(JSON.parse(fs.readFileSync(backupPath)).config).toEqual(before);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('clears frozen columns with [] and does not mutate no-op patches', async () => {
  config.defaultConfig.lockFieldIds = ['name'];
  expect((await execute(save({ defaultConfig: { lockFieldIds: [] } }), client)).config.defaultConfig.lockFieldIds).toEqual([]);
  client.postFormOnce.mockClear();
  expect(await execute(save({ defaultConfig: { lockFieldIds: [] } }), client)).toMatchObject({ changed: false, mutationPerformed: false });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('empty filter replaces old conditions and invalid field/operator references fail before writes', async () => {
  config.defaultConfig.filter = { values: { status: 'open' }, operationValues: { status: 'eq' } };
  expect((await execute(save({ defaultConfig: { filter: {} } }), client)).config.defaultConfig.filter).toEqual({});
  client.postFormOnce.mockClear();
  for (const patch of [
    { defaultConfig: { showFields: ['missing'] } },
    { defaultConfig: { filter: { operationValues: { status: 'INVALID' } } } },
    { defaultConfig: { showFields: ['status'], lockFieldIds: ['name'] } },
    { staticConfig: { columnFilter: ['name'] }, defaultConfig: { showFields: ['status'] } },
  ]) {
    await expect(execute(save(patch), client)).rejects.toMatchObject({ code: 'FORM_VIEW_INVALID_CONFIG' });
  }
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('stale expected hash and concurrent changes both stop before mutation', async () => {
  await expect(execute(save({ defaultConfig: { widths: { name: 250 } } }, ['--expected-hash', 'stale']), client)).rejects.toMatchObject({ code: 'FORM_VIEW_CONFLICT' });
  const original = client.postForm.getMockImplementation();
  let reads = 0;
  client.postForm.mockImplementation(async (...args) => {
    if (args[0].includes('getViewConfig') && ++reads === 2) { config.defaultConfig.widths.name = 300; }
    return original(...args);
  });
  await expect(execute(save({ defaultConfig: { widths: { name: 250 } } }), client)).rejects.toMatchObject({ code: 'FORM_VIEW_CONFLICT' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('recovers a stale save readback with one write', async () => {
  const previous = JSON.parse(JSON.stringify(config));
  const write = client.postFormOnce.getMockImplementation();
  client.postFormOnce.mockImplementationOnce(async (...args) => {
    const response = await write(...args);
    client.postForm.mockResolvedValueOnce({ success: true, content: previous });
    return response;
  });

  const result = await execute(save({ defaultConfig: { widths: { name: 250 } } }), client);
  expect(result.readbackVerified).toBe(true);
  expect(result.config.defaultConfig.widths.name).toBe(250);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('reports a concurrent edit immediately without repeating the save', async () => {
  const write = client.postFormOnce.getMockImplementation();
  client.postFormOnce.mockImplementationOnce(async (...args) => {
    const response = await write(...args);
    client.postForm.mockClear();
    config.defaultConfig.unknownPlatformSetting = false;
    return response;
  });

  await expect(execute(save({ defaultConfig: { widths: { name: 250 } } }), client)).rejects.toMatchObject({
    code: 'FORM_VIEW_READBACK_MISMATCH', details: { mutationAccepted: true, retrySafe: false },
  });
  expect(client.postForm).toHaveBeenCalledTimes(1);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('a persistent stale save fails verification after one read-only retry', async () => {
  client.postFormOnce.mockImplementationOnce(async () => {
    client.postForm.mockClear();
    return { success: true };
  });
  await expect(execute(save({ defaultConfig: { widths: { name: 250 } } }), client)).rejects.toMatchObject({
    code: 'FORM_VIEW_READBACK_MISMATCH', details: { mutationAccepted: true, retrySafe: false, backupPath,
      readbackStatus: 'stale', expectedHash: expect.any(String), actualHash: expect.any(String),
      differences: [{ path: '$.defaultConfig.widths.name', expectedType: 'number', actualType: 'number' }] },
  });
  expect(client.postForm).toHaveBeenCalledTimes(2);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('writable verification hashes ignore only known derived timestamp and button i18n fields', () => {
  const before = { staticConfig: { buttonList: [{ name: { zh_CN: '详情' } }] }, defaultConfig: { showFields: ['a', 'b'] } };
  const after = { staticConfig: { buttonList: [{ name: { type: 'i18n', zh_CN: '详情', en_US: '详情', pureEn_US: '详情', key: null } }] }, defaultConfig: { showFields: ['a', 'b'], latestUpdateTime: 123 } };
  expect(writableConfigHash(before)).toBe(writableConfigHash(after));
  after.staticConfig.buttonList[0].name.customSetting = null;
  expect(writableConfigHash(before)).not.toBe(writableConfigHash(after));
  delete after.staticConfig.buttonList[0].name.customSetting;
  after.defaultConfig.showFields.reverse();
  expect(writableConfigHash(before)).not.toBe(writableConfigHash(after));
});

test('readback diagnostics expose paths and types without configuration values', async () => {
  const write = client.postFormOnce.getMockImplementation();
  client.postFormOnce.mockImplementationOnce(async (...args) => {
    const result = await write(...args);
    config.defaultConfig.privateSetting = 'do-not-log-this-value';
    return result;
  });
  let failure;
  try {await execute(save({ defaultConfig: { widths: { name: 250 } } }), client);} catch (error) {failure = error;}
  expect(failure.details).toMatchObject({ readbackStatus: 'mismatch',
    differences: [{ path: '$.defaultConfig.privateSetting', expectedType: 'undefined', actualType: 'string' }] });
  expect(JSON.stringify(failure.details)).not.toContain('do-not-log-this-value');
});

test('accepts only the server-generated latestUpdateTime difference on readback', async () => {
  const original = client.postFormOnce.getMockImplementation();
  client.postFormOnce.mockImplementation(async (...args) => {
    const result = await original(...args);
    config.defaultConfig.latestUpdateTime = Date.now();
    return result;
  });
  const result = await execute(save({ defaultConfig: { widths: { name: 250 } } }), client);
  expect(result.readbackVerified).toBe(true);
  expect(result.config.defaultConfig.latestUpdateTime).toEqual(expect.any(Number));
});

test('restores a native backup without dropping platform settings or sending its old timestamp', async () => {
  config.defaultConfig.latestUpdateTime = 123;
  const original = JSON.parse(JSON.stringify(config));
  const result = await execute(save({ defaultConfig: { widths: { name: 250, status: 100 } } }), client);
  const saved = JSON.parse(fs.readFileSync(result.backupPath)).config;
  const restored = await execute(save({ staticConfig: saved.staticConfig, defaultConfig: saved.defaultConfig }, [
    '--backup', path.join(dir, 'restore-before.json'), '--replace', '--expected-hash', configHash(result.config),
  ]), client);
  expect(restored.config.defaultConfig.widths).toEqual(original.defaultConfig.widths);
  expect(restored.config.defaultConfig.unknownPlatformSetting).toBe(true);
  expect(JSON.parse(client.postFormOnce.mock.calls[1][1].defaultConfig)).not.toHaveProperty('latestUpdateTime');
});

test('full replacement requires both config objects and an expected hash', async () => {
  for (const patch of [{ defaultConfig: {} }, { staticConfig: {}, defaultConfig: {} }]) {
    await expect(execute(save(patch, ['--replace']), client)).rejects.toMatchObject({ code: 'FORM_VIEW_INVALID_CONFIG' });
  }
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('transport failures never replay writes and retain recovery details', async () => {
  client.postFormOnce.mockRejectedValue(new Error('connection reset'));
  await expect(execute(save({ defaultConfig: { widths: { name: 250 } } }), client)).rejects.toMatchObject({ details: { retrySafe: false, sideEffectState: 'unknown', backupPath } });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(backupPath)).toBe(true);
});

test('refuses cross-form view IDs, missing platform capability and permission errors', async () => {
  await expect(execute(read('inspect', ['OTHER_VIEW']), client)).rejects.toMatchObject({ code: 'FORM_VIEW_TARGET_MISMATCH' });
  client.postForm.mockResolvedValue({ success: true, content: {} });
  await expect(execute(read('list'), client)).rejects.toMatchObject({ code: 'FORM_VIEW_UNSUPPORTED' });
  client.postForm.mockResolvedValue({ success: false, errorCode: 'NO_PERMISSION', errorMsg: 'denied' });
  await expect(execute(read('list'), client)).rejects.toMatchObject({ code: 'FORM_VIEW_API_ERROR', details: { platformErrorCode: 'NO_PERMISSION' } });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('local IO and transport exceptions retain structured CLI errors', async () => {
  await expect(run(['save', 'APP_TEST', 'FORM_TEST', 'VIEW_A', '--config', path.join(dir, 'absent.json'), '--json'], { client }))
    .rejects.toMatchObject({ isCliError: true, code: 'FORM_VIEW_FAILED' });
  client.postForm.mockRejectedValue(new Error('offline'));
  await expect(run(['list', 'APP_TEST', 'FORM_TEST', '--json'], { client }))
    .rejects.toMatchObject({ isCliError: true, code: 'FORM_VIEW_FAILED', message: 'offline' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('creates a table view and verifies its returned UUID from the native list', async () => {
  const result = await execute(read('create', ['--name', 'Open orders', '--backup', backupPath]), client);
  expect(result).toMatchObject({ viewUuid: 'VIEW_C', readbackVerified: true });
});

test('orders every view and rejects missing or duplicate UUIDs', async () => {
  for (const ids of [['VIEW_A'], ['VIEW_A', 'VIEW_A'], ['VIEW_A', 'OTHER']]) {
    await expect(execute(read('order', ['--config', file(ids), '--backup', backupPath]), client)).rejects.toMatchObject({ code: 'FORM_VIEW_INVALID_CONFIG' });
  }
  await expect(execute(read('order', ['--config', file(['VIEW_A', 'VIEW_B'])]), client))
    .resolves.toMatchObject({ changed: false, mutationPerformed: false });
  expect(client.postFormOnce).not.toHaveBeenCalled();
  const result = await execute(read('order', ['--config', file(['VIEW_B', 'VIEW_A']), '--backup', backupPath]), client);
  expect(result.views.map(v => v.viewUuid)).toEqual(['VIEW_B', 'VIEW_A']);
  expect(result.readbackVerified).toBe(true);
});

test.each([
  { defaultConfig: { showFields: [] } }, { defaultConfig: { showFields: ['name', 'name'] } },
  { defaultConfig: { widths: { name: -1 } } }, { defaultConfig: { widths: { name: '200px' } } },
  { defaultConfig: { lockFieldIds: 'name' } }, { defaultConfig: { filter: [] } },
  { staticConfig: null }, { defaultConfig: { sort: 'name' } }, { viewUuid: 'OTHER' },
  JSON.parse('{"defaultConfig":{"__proto__":{"polluted":true}}}'),
])('invalid patches are rejected before a remote write: %j', async patch => {
  expect(() => validatePatch(patch)).toThrow();
  await expect(execute(save(patch), client)).rejects.toMatchObject({ code: 'FORM_VIEW_INVALID_CONFIG' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test.each([
  ['save', 'APP_TEST', 'FORM_TEST', 'VIEW_A'], ['inspect', 'APP_TEST', 'FORM_TEST'],
  ['list', 'APP_TEST', 'FORM_TEST', '--bogus'], ['list', '../APP', 'FORM_TEST'],
  ['create', 'APP_TEST', 'FORM_TEST', '--name'], ['list', 'APP_TEST', 'FORM_TEST', '--config', 'x'],
])('strict argument parsing refuses %j', (...args) => expect(() => parseArgs(args)).toThrow());
