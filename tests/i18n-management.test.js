'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../lib/core/yida-client', () => ({
  createAuthRef: jest.fn(() => ({ baseUrl: 'https://example.test', corpId: 'test-corp' })),
  isAuthRefReady: () => true,
  createYidaClient: () => mockClient,
}));

let state;
const response = content => ({ success: true, content });
const mockClient = {
  get: jest.fn(async (endpoint, params) => {
    const query = typeof params === 'function' ? params({}) : params || {};
    if (endpoint.endsWith('checkI18nAbility.json')) {return response(state.ability);}
    if (endpoint.endsWith('i18nAbilityContext.json')) {return state.contextFailure
      ? { success: false, errorCode: 'CONTEXT_UNAVAILABLE' } : response({ corpVersion: 'PRO' });}
    if (endpoint.endsWith('getAppLanguageConfig.json')) {return response(state.config);}
    if (endpoint.endsWith('checkAppI18nUpgraded.json')) {return response(state.upgraded);}
    if (endpoint.endsWith('checkAppTranslationStatus.json')) {return response(state.task);}
    if (endpoint.endsWith('get18nItem.json')) {return response(state.items[query.i18nKey] || null);}
    if (endpoint.endsWith('getBinded18nItems.json') || endpoint.endsWith('queryI18nItems.json')) {
      const keys = endpoint.endsWith('getBinded18nItems.json') ? state.bindings[query.catalog1] || [] : Object.keys(state.items);
      const rows = keys.map(key => state.items[key]).filter(Boolean).filter(item => !query.textFormat || (item.textFormat || 'plain') === query.textFormat);
      return response({ data: rows.slice((query.pageIndex - 1) * query.pageSize, query.pageIndex * query.pageSize), totalCount: rows.length });
    }
    throw new Error('Unexpected read: ' + endpoint);
  }),
  postFormOnce: jest.fn(async (endpoint, params) => {
    if (state.platformError) {return state.platformError;}
    const body = typeof params === 'function' ? params({}) : params;
    if (state.ignoreWrite) {return response(true);}
    if (endpoint.endsWith('updateAppLanguageConfig.json')) {state.config = JSON.parse(body.config);}
    else if (endpoint.endsWith('createOrUpdateI18nItem.json')) {state.items[body.i18nKey] = {
      i18nKey: body.i18nKey, textFormat: body.textFormat || 'plain',
      i18nText: { ...state.items[body.i18nKey]?.i18nText, ...JSON.parse(body.i18nText) },
    };}
    else if (endpoint.endsWith('addI18nBinding.json')) {state.bindings[body.catalog1] =
      [...new Set([...(state.bindings[body.catalog1] || []), ...body.i18nKeyList.split(',')])];}
    else if (endpoint.endsWith('deleteI18nItem.json')) {delete state.items[body.i18nKey];}
    else if (endpoint.endsWith('translateMultiLang.json')) {return response({ en_US: 'Welcome' });}
    else if (endpoint.endsWith('upgradeAppI18n.json')) {state.upgraded = true;}
    else if (!endpoint.endsWith('translateAllItems.json')) {throw new Error('Unexpected write: ' + endpoint);}
    return response(endpoint.endsWith('translateAllItems.json') ? state.task : true);
  }),
};

const api = require('../lib/i18n-management/i18n-management');
const tasks = require('../lib/i18n-management/translation-task');
const { buildYidaI18n } = require('../lib/core/yida-i18n');
const { resolveManagedPolicy } = require('../lib/core/managed-policy');
let log;

beforeEach(() => {
  jest.clearAllMocks();
  state = { ability: true, items: {}, bindings: {}, task: { status: 'running' }, upgraded: false,
    config: { defaultLanguage: 'zh_CN', languageList: [
      { languageTag: 'zh_CN', enabled: true }, { languageTag: 'en_US', enabled: true },
    ] } };
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => log.mockRestore());

test.each(Object.keys(api.SYSTEM_LANGUAGES))('preserves the exact platform language %s', tag => {
  expect(api.normalizeLanguageTag(tag)).toBe(tag);
});

test('preserves separate simplified, Taiwan and Hong Kong text; conflicting aliases fail', () => {
  expect(api.normalizeI18nItem({ key: 'greeting', i18nText: { zh_CN: '简体', zh_TW: '台繁', zh_HK: '港繁' } }).i18nText)
    .toEqual({ zh_CN: '简体', zh_TW: '台繁', zh_HK: '港繁' });
  expect(() => api.normalizeI18nItem({ key: 'greeting', i18nText: { zh: 'A', zh_CN: 'B' } }))
    .toThrow(expect.objectContaining({ code: 'I18N_LANGUAGE_COLLISION' }));
  expect(api.normalizeLanguageTag('EXT_AR')).toBe('ext_ar');
  expect(api.normalizeLanguageTag('en-gb')).toBe('en_GB');
});

test('Agent-supplied title and field translations retain all explicit languages and empty gaps', () => {
  expect(buildYidaI18n({ zh_CN: '客户', en_US: 'Customer', zh_HK: '客戶' })).toMatchObject({
    zh_CN: '客户', en_US: 'Customer', zh_HK: '客戶', ja_JP: '',
  });
});

test('scalar form text keeps its historical source slot regardless of CLI display language', () => {
  const before = process.env.OPENYIDA_LANG;
  try {
    process.env.OPENYIDA_LANG = 'en';
    expect(buildYidaI18n('客户', {}, { sourceOnly: true })).toMatchObject({ zh_CN: '客户', en_US: '', ja_JP: '' });
  } finally {
    if (before === undefined) { delete process.env.OPENYIDA_LANG; } else { process.env.OPENYIDA_LANG = before; }
  }
});

test('making a disabled language the default enables it; explicitly disabling it fails', () => {
  state.config.languageList[1].enabled = false;
  expect(api.buildLanguageConfig(state.config, { default: 'en' }).languageList[1].enabled).toBe(true);
  expect(() => api.buildLanguageConfig(state.config, { disable: 'zh' })).toThrow();
});

test('basic configuration and local Agent translations work without advanced entitlement', async () => {
  state.ability = false;
  await api.run(['config', 'set', 'APP_1', '--default', 'en_US', '--languages', 'zh_CN,en_US']);
  const saved = await api.upsertI18nItem('APP_1', { key: 'welcome', zh_CN: '欢迎', en_US: 'Welcome' });
  expect(saved.readbackVerified).toBe(true);
  expect(state.config.defaultLanguage).toBe('en_US');
  expect(mockClient.postFormOnce.mock.calls.map(call => call[0])).not.toEqual(expect.arrayContaining([
    expect.stringContaining('translateMultiLang'),
  ]));
});

test('no entitlement blocks extra native languages and platform translation before writes', async () => {
  state.ability = false;
  await expect(api.upsertI18nItem('APP_1', { key: 'welcome', ja_JP: 'ようこそ' })).rejects.toMatchObject({ code: 'I18N_ENTITLEMENT_REQUIRED' });
  await expect(api.run(['config', 'set', 'APP_1', '--enable', 'ja_JP'])).rejects.toMatchObject({ code: 'I18N_ENTITLEMENT_REQUIRED' });
  await expect(api.translateText('APP_1', { text: '欢迎', targets: 'en' })).rejects.toMatchObject({ code: 'I18N_ENTITLEMENT_REQUIRED' });
  expect(mockClient.postFormOnce).not.toHaveBeenCalled();
});

test('context metadata failure does not override the authoritative boolean; non-boolean fails closed', async () => {
  state.contextFailure = true;
  expect(await api.checkI18nAbility('APP_1')).toMatchObject({ enabled: true, context: null });
  await api.updateLanguageConfig('APP_1', state.config);
  state.ability = 'true';
  await expect(api.checkI18nAbility('APP_1')).rejects.toMatchObject({ code: 'I18N_ABILITY_INVALID' });
});

test('upsert preserves unsupplied translations and binds the requested page with readback', async () => {
  state.items.title = { i18nKey: 'title', i18nText: { zh_CN: '旧标题', ja_JP: '題名' } };
  const result = await api.upsertI18nItem('APP_1', { key: 'title', en_US: 'Title', bind: 'FORM_1' });
  expect(state.items.title.i18nText).toEqual({ zh_CN: '旧标题', ja_JP: '題名', en_US: 'Title' });
  expect(result.binding).toMatchObject({ formUuid: 'FORM_1', readbackVerified: true });
});

test('accepted but unapplied writes fail readback without replaying a write', async () => {
  state.ignoreWrite = true;
  await expect(api.upsertI18nItem('APP_1', { key: 'title', en_US: 'Title' })).rejects.toMatchObject({
    code: 'I18N_READBACK_FAILED', details: { mutationAccepted: true, retrySafe: false,
      nextAction: { argv: ['i18n', 'get', 'APP_1', 'title'] } },
  });
  expect(mockClient.postFormOnce).toHaveBeenCalledTimes(1);
});

test('platform entitlement, SaaS and permission error codes remain visible', async () => {
  for (const errorCode of ['141003', '88202', 'ACCESS_DENIED']) {
    state.platformError = { success: false, errorCode, errorMsg: 'Platform denied the operation' };
    await expect(api.upsertI18nItem('APP_1', { key: 'title', en_US: 'Title' })).rejects.toMatchObject({ code: errorCode });
  }
});

test('batch-upsert preserves rich format and safely updates existing keys', async () => {
  state.items.rich = { i18nKey: 'rich', i18nText: { zh_CN: '原文' } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-batch-'));
  try {
    const file = path.join(dir, 'items.json');
    fs.writeFileSync(file, JSON.stringify([{ key: 'rich', i18nText: { en_US: '<b>Text</b>' }, textFormat: 'rich' }]));
    await api.run(['batch-upsert', 'APP_1', '--file', file]);
    expect(state.items.rich).toMatchObject({ i18nText: { zh_CN: '原文', en_US: '<b>Text</b>' }, textFormat: 'rich' });
    expect(mockClient.postFormOnce.mock.calls[0][0]).toContain('createOrUpdateI18nItem');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('delete and translate-all require explicit confirmation before any request', async () => {
  await expect(api.run(['delete', 'APP_1', 'title'])).rejects.toThrow();
  await expect(api.run(['translate-all', 'APP_1', '--targets', 'en_US'])).rejects.toThrow();
  expect(mockClient.get).not.toHaveBeenCalled();
  expect(mockClient.postFormOnce).not.toHaveBeenCalled();
});

test('config get and item get remain read-only; translate only returns copy', async () => {
  await api.run(['config', 'get', 'APP_1']);
  await api.run(['get', 'APP_1', 'missing']);
  expect(mockClient.postFormOnce).not.toHaveBeenCalled();
  await api.run(['translate', 'APP_1', '--text', '欢迎', '--targets', 'en_US']);
  expect(JSON.parse(log.mock.calls.at(-1)[0])).toMatchObject({ translations: { en_US: 'Welcome' } });
  expect(Object.keys(state.items)).toHaveLength(0);
});

test('task submission is distinguished from completion and completion exposes missing copy', async () => {
  const pending = await tasks.submit('APP_1', 'en_US', {}, api, api.getAuthRef());
  expect(pending).toMatchObject({ stage: 'submitted', translationVerified: false });
  state.task.status = 'finish';
  state.items.title = { i18nKey: 'title', i18nText: { zh_CN: '标题' } };
  const checked = await tasks.status('APP_1', { targets: 'en_US', wait: true }, api);
  expect(checked).toMatchObject({ success: false, results: [{ missingKeys: ['title'], coverageVerified: false }] });
});

test('completion audits HTML, ASL and image entries and identifies assets requiring translation', async () => {
  state.task.status = 'finish';
  state.items.html = { i18nKey: 'html', textFormat: 'html', i18nText: { zh_CN: '<b>欢迎</b>', en_US: '<b>Welcome</b>' } };
  state.items.asl = { i18nKey: 'asl', textFormat: 'asl', i18nText: { zh_CN: '["root",{},"内容"]' } };
  state.items.image = { i18nKey: 'image', textFormat: 'image', i18nText: { zh_CN: 'https://example.test/zh.png' } };
  const result = await tasks.status('APP_1', { targets: 'en_US' }, api);
  expect(result).toMatchObject({ success: false, results: [{ checkedCount: 3, missingKeys: ['asl', 'image'], formats: ['html', 'asl', 'image'], manualAssetKeys: ['image'] }] });
});

test('nonplain upsert verifies both translations and the persisted format', async () => {
  await expect(api.upsertI18nItem('APP_1', { key: 'html', textFormat: 'html', i18nText: { zh_CN: '<b>欢迎</b>', en_US: '<b>Welcome</b>' } }))
    .resolves.toMatchObject({ readbackVerified: true });
  expect(mockClient.get.mock.calls.some(([endpoint, params]) => endpoint.endsWith('queryI18nItems.json') && params({}).textFormat === 'html')).toBe(true);
});

test('native responses without format metadata still flag untranslated image and ASL copy', async () => {
  state.task.status = 'finish';
  state.items.image = { i18nKey: 'image', i18nText: { zh_CN: 'https://example.test/zh.png' } };
  state.items.asl = { i18nKey: 'asl', i18nText: { zh_CN: '["root",{},"内容"]' } };
  expect(await tasks.status('APP_1', { targets: 'en_US' }, api)).toMatchObject({ success: false,
    results: [{ missingKeys: ['image', 'asl'], manualAssetKeys: ['image'], formatsInferred: true, formats: ['image', 'asl'] }] });
});

test('waiting timeout only polls status and does not resubmit translation', async () => {
  jest.useFakeTimers();
  try {
    const waiting = tasks.status('APP_1', { targets: 'en_US', wait: true, timeout: 1, interval: 1 }, api);
    const assertion = expect(waiting).rejects.toMatchObject({ code: 'I18N_TRANSLATION_TIMEOUT' });
    await jest.advanceTimersByTimeAsync(1001);
    await assertion;
    expect(mockClient.postFormOnce).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

test.each(['get', 'bind', 'scan', 'apply', 'migrate', 'status'])('managed %s is app-scoped', action => {
  expect(resolveManagedPolicy('i18n', [action, 'APP_1']).policy).toMatchObject({ scope: 'app', appPosition: 1 });
});
