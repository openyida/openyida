'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const workflow = require('../lib/i18n-management/page-workflow');
const { getAt } = require('../lib/i18n-management/page-plan');
const { hash } = require('../lib/i18n-management/contract');

const clone = value => JSON.parse(JSON.stringify(value));
let dir;
let state;
let api;
const auth = { baseUrl: 'https://example.test', corpId: 'corp-test' };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-plan-'));
  jest.spyOn(process, 'cwd').mockReturnValue(dir);
  state = {
    title: { type: 'i18n', zh_CN: '客户', en_US: 'Customers' }, items: {}, bindings: [],
    schema: { gmtModified: 10, config: {}, pages: [{ componentsTree: [{ componentName: 'Page',
      props: { label: { type: 'i18n', zh_CN: '姓名', en_US: 'Name' },
        fieldId: 'textField_abc', code: 'const text = "do not replace";',
        expression: { type: 'JSExpression', value: { type: 'i18n', zh_CN: '代码' } } }, children: [] }] }] },
    legacy: [],
  };
  api = {
    getAuthRef: () => auth,
    getOverview: async () => ({ config: { defaultLanguage: 'zh_CN' }, ability: { enabled: true }, translationGuidance: 'local' }),
    ensureI18nAvailable: jest.fn(),
    unwrapContent: value => value.content,
    assertSuccess: value => { if (!value.success) { throw new Error('server rejected write'); } },
    getI18nItem: jest.fn(async (_app, key) => state.items[key] || null),
    upsertI18nItem: jest.fn(async (_app, item) => { state.items[item.i18nKey] = clone(item); }),
    bindI18nKeys: jest.fn(async (_app, item) => { state.bindings.push(...item.i18nKeys); }),
    upgradeAppI18n: jest.fn(async () => ({ markerVerified: true })),
    appGet: jest.fn(async (_app, endpoint) => {
      if (endpoint.includes('formnav/')) { return { content: [{ formUuid: 'FORM_TEST', formType: 'display', title: clone(state.title) }] }; }
      if (endpoint.includes('formi18n/')) { return { content: { data: state.legacy, totalCount: state.legacy.length } }; }
      if (endpoint.includes('getFormSchema')) { return { content: clone(state.schema) }; }
      throw new Error('unexpected read ' + endpoint);
    }),
    appPost: jest.fn(async (_app, endpoint, body) => {
      if (endpoint.includes('saveFormSchema')) { state.schema = JSON.parse(body.content); state.schema.gmtModified++; }
      else if (endpoint.includes('updateFormTitle')) { state.title = JSON.parse(body.title); }
      else { throw new Error('unexpected write ' + endpoint); }
      return { success: true };
    }),
  };
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function planFile(legacy = false) {
  const result = await workflow.run('scan', 'APP_TEST', { out: path.join(dir, 'plan.json'), legacy }, api);
  return result;
}

test('scan is read-only, locates native copy and reports CodeCanvas code without editing it', async () => {
  const result = await planFile();
  expect(result.plan.pages[0].entries.map(item => item.kind)).toEqual(['schema', 'title']);
  expect(result.plan.pages[0].manualSources).toHaveLength(1);
  expect(api.upsertI18nItem).not.toHaveBeenCalled();
  expect(api.appPost).not.toHaveBeenCalled();
  await expect(workflow.run('scan', 'APP_TEST', { out: result.file }, api)).rejects.toMatchObject({ code: 'EEXIST' });
});

test('Agent can edit only translations, apply preserves code/fields and verifies references', async () => {
  const result = await planFile();
  result.plan.pages[0].entries[0].i18nText.en_US = 'Customer name';
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  const applied = await workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api);
  const item = result.plan.pages[0].entries[0];
  expect(getAt(state.schema, item.path)).toMatchObject({ key: item.i18nKey, en_US: 'Customer name' });
  expect(state.schema.pages[0].componentsTree[0].props).toMatchObject({ fieldId: 'textField_abc', code: 'const text = "do not replace";' });
  expect(state.bindings).toContain(item.i18nKey);
  expect(applied).toMatchObject({ success: true, readbackVerified: true });
  expect(fs.existsSync(applied.results[0].backupPath)).toBe(true);
});

test('all pages are checked before a mutation and changed content is not overwritten', async () => {
  const result = await planFile();
  state.schema.pages[0].componentsTree[0].props.fieldId = 'changedByAnotherEditor';
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api))
    .rejects.toMatchObject({ code: 'I18N_SCHEMA_CHANGED' });
  expect(api.upsertI18nItem).not.toHaveBeenCalled();
  expect(api.appPost).not.toHaveBeenCalled();
});

test.each(['appType', 'baseUrl', 'corpId'])('plan cannot be replayed against another %s', async field => {
  const result = await planFile();
  result.plan[field] = 'other';
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api)).rejects.toMatchObject({ code: 'I18N_PLAN_INVALID' });
  expect(api.appPost).not.toHaveBeenCalled();
});

test('an accepted Schema write resumes in the same millisecond without overwriting its backup or resaving it', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
  const result = await planFile();
  const save = api.appPost.getMockImplementation();
  let interrupted = false;
  api.appPost.mockImplementation(async (...args) => {
    const saved = await save(...args);
    if (!interrupted && args[1].includes('saveFormSchema')) { interrupted = true; throw new Error('connection lost after save'); }
    return saved;
  });
  const failure = await workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api).catch(error => error);
  expect(failure).toMatchObject({ details: { partial: true, retrySafe: false } });
  const backupDir = failure.details.residual.backupDir;
  const files = fs.readdirSync(backupDir);
  expect(files).toHaveLength(1);
  const backupPath = path.join(backupDir, files[0]);
  const originalBackup = fs.readFileSync(backupPath, 'utf8');
  const resumed = await workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api);
  expect(resumed.success).toBe(true);
  expect(resumed.results[0].backupPath).not.toBe(backupPath);
  expect(fs.readFileSync(backupPath, 'utf8')).toBe(originalBackup);
  expect(api.appPost.mock.calls.filter(call => call[1].includes('saveFormSchema'))).toHaveLength(1);
});

test('title normalization is verified through the key and basic copy while extra translations stay in the store', async () => {
  const result = await planFile();
  const title = result.plan.pages[0].entries.find(item => item.kind === 'title');
  title.i18nText.zh_HK = '客戶';
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  const write = api.appPost.getMockImplementation();
  api.appPost.mockImplementation(async (...args) => {
    const response = await write(...args);
    if (args[1].includes('updateFormTitle')) { delete state.title.zh_HK; state.title.pureEn_US = state.title.en_US; }
    return response;
  });
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api)).resolves.toMatchObject({ readbackVerified: true });
  expect(state.items[title.i18nKey].i18nText.zh_HK).toBe('客戶');
});

test('legacy migration copies stored text and marks only after current references are re-scanned', async () => {
  state.schema.pages[0].componentsTree[0].props.label.key = 'i18n-old';
  state.legacy = [{ i18nKey: 'i18n-old', i18nText: { zh_CN: '最新姓名', en_US: 'Latest name' } }];
  const result = await planFile(true);
  const item = result.plan.pages[0].entries[0];
  expect(item.i18nText).toMatchObject({ zh_CN: '最新姓名', en_US: 'Latest name' });
  const applied = await workflow.run('migrate', 'APP_TEST', { file: result.file, confirm: true }, api);
  expect(applied).toMatchObject({ nativeContentMigrated: true, marker: { markerVerified: true } });
  expect(api.upgradeAppI18n).toHaveBeenCalledTimes(1);
  expect(hash(state.items[item.i18nKey].i18nText)).toBe(hash(item.i18nText));
});

test('a partial-page migration does not mark the whole app upgraded', async () => {
  const result = await workflow.run('scan', 'APP_TEST', { form_uuid: 'FORM_TEST', legacy: true, out: path.join(dir, 'plan.json') }, api);
  await workflow.run('migrate', 'APP_TEST', { file: result.file, confirm: true }, api);
  expect(api.upgradeAppI18n).not.toHaveBeenCalled();
});

test('CodeCanvas translator follows effective host language and falls back within enabled config', () => {
  const file = path.join(__dirname, '../lib/samples/openyida-scaffold/canvas-i18n.jsx');
  const source = fs.readFileSync(file, 'utf8').replace(/export /g, '') + '\nthis.translator = createPageTranslator;';
  const context = {};
  vm.runInNewContext(source, context);
  const messages = { title: { zh_CN: '您好，{name}', en_US: 'Hello, {name}', ja_JP: 'こんにちは', zh_TW: '您好，臺灣' } };
  const config = { defaultLanguage: 'zh_CN', languageList: [{ languageTag: 'zh_CN', enabled: true }, { languageTag: 'en_US', enabled: true }] };
  expect(context.translator(messages, config, { pageConfig: { locale: 'en_US' } }).text('title', { name: 'A' })).toBe('Hello, A');
  expect(context.translator(messages, config, { pageConfig: { locale: 'ja_JP', userLocale: 'ja_JP' } }).text('title', { name: 'A' })).toBe('您好，A');
  const traditionalConfig = { ...config, languageList: [...config.languageList, { languageTag: 'zh_TW', enabled: true }] };
  expect(context.translator(messages, traditionalConfig, { pageConfig: { locale: 'zh_CN', extLocale: 'zh_TW' } }).text('title')).toBe('您好，臺灣');
});
