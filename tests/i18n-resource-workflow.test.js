'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
jest.mock('../lib/integration/integration-api', () => ({ listFormLogicflows: jest.fn(), saveProcess: jest.fn() }));
jest.mock('../lib/integration/integration-baseline', () => ({ readState: jest.fn(), loadBaseline: jest.fn(), recordBaseline: jest.fn() }));
jest.mock('../lib/process/services/process-service', () => ({ assertAutomationCycle: jest.fn(), getProcessCodeFromSchema: jest.fn() }));
const integration = require('../lib/integration/integration-api');
const baseline = require('../lib/integration/integration-baseline');
const workflow = require('../lib/i18n-management/page-workflow');
const { scanValue } = require('../lib/i18n-management/resource-workflow');
const { getAt } = require('../lib/i18n-management/page-plan');
const { hash } = require('../lib/i18n-management/contract');
const clone = value => JSON.parse(JSON.stringify(value));
let dir, state, api, flow;
const localized = text => ({ type: 'i18n', zh_CN: text, en_US: '' });
const auth = { baseUrl: 'https://example.test', corpId: 'corp' };

beforeEach(() => {
  jest.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resource-i18n-'));
  flow = { processJson: { nodes: [{ nodeId: 'node1', name: localized('检查'), props: { assignees: ['owner'] }, childNodes: [] }] },
    viewJson: { schema: { children: [{ id: 'node1', props: { name: localized('检查'), assignees: ['owner'] } }] } }, nodeIdMap: {} };
  state = {
    app: { appType: 'APP_TEST', appName: localized('客户应用'), description: localized('客户服务'),
      icon: 'xian-yingyong%%#0089FF', colour: 'deepBlue', mode: 'normal', type: 'single', navType: 'top_side', navTheme: 'light',
      config: { NAV_THEME: 'light', COLOUR: 'deepBlue', APPMODE: 'normal', CUSTOM_CONFIG: 'preserve' } },
    button: { formUuid: 'FORM_TEST', buttonUuid: 'BTN_TEST', name: JSON.stringify(localized('联系客户')),
      description: JSON.stringify(localized('操作说明')), actionType: 'linkToPage', actionConfig: JSON.stringify({ url: 'https://example.test/keep', needSecondCheck: ['y'] }),
      permissionConfig: null, tableViewUuids: '[]', detailId: '[]' },
    message: { id: 23, formUuid: 'FORM_TEST', phase: 'FORM_DATA_CREATE', variable: 'originator', isSendMessage: 'n',
      cardConfig: JSON.stringify({ templateUuid: 'system_default_work_notice', cardTitle: '客户通知', mainContent: '请查看客户',
        openMore: true, buttons: [{ text: '查看', url: 'https://example.test/keep' }, { text: '其他', url: 'https://example.test/other' }], customField: 'preserve' }) },
    card: { appType: 'APP_TEST', cardCode: 'CARD-test', cardName: localized('卡片名称'), status: 'DRAFT', schemaBody: { pages: [{ componentsTree: [
      { componentName: 'Page', id: 'page', props: { title: localized('客户卡片') }, children: [] },
    ] }], config: { other: true } } }, items: {}, writes: [],
  };
  integration.listFormLogicflows.mockImplementation(async (_auth, options) => ({ data: options.type === '1'
    ? [{ processCode: 'TPROC_TEST', formUuid: 'FORM_TEST' }] : [], totalCount: options.type === '1' ? 1 : 0, hasMore: false }));
  integration.saveProcess.mockResolvedValue({ success: true });
  baseline.readState.mockImplementation(async () => ({ viewJson: clone(flow.viewJson), binding: { status: 'n' }, fingerprint: hash(flow.viewJson) }));
  baseline.loadBaseline.mockImplementation(() => clone(flow));
  baseline.recordBaseline.mockImplementation(async (_auth, _target, processJson, viewJson) => { flow.processJson = clone(processJson); flow.viewJson = clone(viewJson); });
  api = {
    getAuthRef: () => auth,
    getOverview: async () => ({ ability: { enabled: true }, config: { defaultLanguage: 'zh_CN', languageList: [{ languageTag: 'en_US', enabled: true }, { languageTag: 'zh_CN', enabled: true }] } }),
    ensureI18nAvailable: jest.fn(), unwrapContent: value => value.content,
    assertSuccess: value => { if (!value.success) { throw new Error('rejected'); } },
    getI18nItem: async (_app, key) => state.items[key],
    upsertI18nItem: jest.fn(async (_app, item) => { state.items[item.i18nKey] = clone(item); }),
    bindI18nKeys: jest.fn(),
    appGet: async (_app, endpoint) => {
      let content;
      if (endpoint.includes('formnav/')) { content = [{ formUuid: 'FORM_TEST', formType: 'receipt', title: localized('客户') }]; }
      else if (endpoint.includes('formi18n/')) { content = { data: [], totalCount: 0 }; }
      else if (endpoint.includes('getAppIncluding')) { content = state.app; }
      else if (endpoint.includes('customButtonManage')) { content = [state.button]; }
      else if (endpoint.includes('formMsgTpl')) { content = [state.message]; }
      else if (endpoint.includes('listCardInfo')) { content = { data: [state.card], totalCount: 1 }; }
      else if (endpoint.includes('getCardSchema')) { content = state.card; }
      else { throw new Error('unexpected endpoint ' + endpoint); }
      return { content: clone(content) };
    },
    appPost: jest.fn(async (_app, endpoint, data) => {
      state.writes.push({ endpoint, data });
      if (endpoint.includes('updateApp.json')) { state.app.appName = JSON.parse(data.appName); state.app.description = JSON.parse(data.description); }
      else if (endpoint.includes('saveButtonConfig')) { Object.assign(state.button, data); }
      else if (endpoint.includes('saveOrUpdateMessageBind')) { Object.assign(state.message, data); }
      else if (endpoint.includes('updateCardTitle')) { state.card.cardName = JSON.parse(data.cardName); }
      else if (endpoint.includes('updateCard')) { state.card.schemaBody = JSON.parse(data.schemaBody); }
      else { throw new Error('unexpected mutation ' + endpoint); }
      return { success: true };
    }),
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function scan(resources = 'app,buttons,messages,cards,flows') {
  return workflow.run('scan', 'APP_TEST', { resources, write_locale: 'en_US', out: path.join(dir, 'plan.json') }, api);
}

test('resource scan is read-only and identifies every selected owner without scanning unrelated pages', async () => {
  const result = await scan();
  expect(result.plan.pages).toHaveLength(0);
  expect(result.plan.resources.map(item => item.type)).toEqual(['app', 'button', 'message', 'flow', 'card']);
  expect(api.appPost).not.toHaveBeenCalled();
  expect(api.upsertI18nItem).not.toHaveBeenCalled();
});

test('edited resource translations write back while retaining settings, recipients, actions and unpublished status', async () => {
  const result = await scan();
  for (const resource of result.plan.resources) {
    for (const item of resource.entries) { item.i18nText.en_US = 'Translated ' + item.path.at(-1); }
  }
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  const saved = await workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api);
  expect(saved.resourceResults).toHaveLength(5);
  expect(saved.resourceResults.every(item => item.readbackVerified && item.published === false)).toBe(true);
  expect(state.app.config.CUSTOM_CONFIG).toBe('preserve');
  const appPayload = state.writes.find(item => item.endpoint.includes('updateApp.json')).data;
  expect(appPayload.navTheme).toBe('light');
  expect(JSON.parse(state.button.actionConfig).url).toBe('https://example.test/keep');
  const cardConfig = JSON.parse(state.message.cardConfig);
  expect(cardConfig).toMatchObject({ cardTitle: 'Translated title', mainContent: 'Translated content', openMore: true, customField: 'preserve' });
  expect(cardConfig.buttons).toHaveLength(2);
  expect(cardConfig.buttons[1].text).toBe('其他');
  expect(state.message.variable).toBe('originator');
  expect(state.card.status).toBe('DRAFT');
  expect(state.card.cardName.en_US).toBe('Translated cardName');
  expect(api.bindI18nKeys).toHaveBeenCalledWith('APP_TEST', expect.objectContaining({ targetType: 'button', catalog2: 'BTN_TEST' }), auth);
  expect(api.bindI18nKeys.mock.calls.some(([, options]) => options.targetType === 'other')).toBe(false);
  expect(flow.processJson.nodes[0].name.en_US).toBe('Translated name');
  expect(flow.viewJson.schema.children[0].props.name).toEqual(flow.processJson.nodes[0].name);
  expect(flow.processJson.nodes[0].props.assignees).toEqual(['owner']);
  expect(integration.saveProcess).toHaveBeenCalledWith(auth, expect.objectContaining({ isOnline: false, oneShot: true }));
});

test('a resource changed since scan prevents all page and resource writes', async () => {
  const result = await scan('app,buttons');
  state.button.actionConfig = JSON.stringify({ url: 'https://example.test/new' });
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api)).rejects.toMatchObject({ code: 'I18N_RESOURCE_CHANGED' });
  expect(api.upsertI18nItem).not.toHaveBeenCalled();
  expect(api.appPost).not.toHaveBeenCalled();
});

test('native notification audit dates may change while recipients and content remain protected', async () => {
  state.message.gmtCreate = 1;
  state.message.gmtModified = 1;
  const result = await scan('messages');
  state.message.gmtCreate = 2;
  state.message.gmtModified = 2;
  for (const item of result.plan.resources[0].entries) { item.i18nText.en_US = 'Translated'; }
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api)).resolves.toMatchObject({ success: true });
  fs.unlinkSync(result.file);
  const next = await scan('messages');
  state.message.variable = 'other';
  await expect(workflow.run('apply', 'APP_TEST', { file: next.file, confirm: true }, api)).rejects.toMatchObject({ code: 'I18N_RESOURCE_CHANGED' });
});

test('plain notification fields require the selected output locale and preserve native single-language semantics', async () => {
  const result = await scan('messages');
  await expect(workflow.run('apply', 'APP_TEST', { file: result.file, confirm: true }, api)).rejects.toMatchObject({ code: 'I18N_RESOURCE_LOCALE_MISSING' });
  expect(api.appPost).not.toHaveBeenCalled();
});

test('HTML and image extraction retain format, reject damaged markup and unsafe image URLs', () => {
  const { entry } = require('../lib/i18n-management/page-plan');
  const { validateTranslations } = require('../lib/i18n-management/text-format');
  const rich = entry('APP_TEST', 'FORM', 'schema', ['title'], localized('<b>欢迎</b>'), { zh_CN: '<b>欢迎</b>' }, 'extract', new Map());
  expect(rich.textFormat).toBe('html');
  rich.i18nText.en_US = '<b>Welcome</b>';
  expect(() => validateTranslations(rich)).not.toThrow();
  rich.i18nText.en_US = '<a href="https://other.test">Welcome</a>';
  expect(() => validateTranslations(rich)).toThrow();
  const image = entry('APP_TEST', 'FORM', 'schema', ['image'], localized('https://example.test/zh.png'), { zh_CN: 'https://example.test/zh.png' }, 'extract', new Map());
  expect(image.textFormat).toBe('image');
  image.i18nText.en_US = 'javascript:bad';
  expect(() => validateTranslations(image)).toThrow();
});

test('native approval name and prompt entries have paired runtime/designer paths', () => {
  const resource = { type: 'process', id: 'TPROC_TEST' };
  const entries = scanValue('APP_TEST', resource, flow, { defaultLanguage: 'zh_CN', mode: 'extract', oldItems: new Map() });
  expect(entries).toHaveLength(1);
  expect(getAt(flow, entries[0].mirrors[0])).toEqual(getAt(flow, entries[0].path));
});

test('ASL translations preserve node attributes, attachments and placeholders', () => {
  const { entry } = require('../lib/i18n-management/page-plan');
  const { validateTranslations } = require('../lib/i18n-management/text-format');
  const source = JSON.stringify(['root', {}, ['p', {}, '欢迎 {name}'], ['img', { src: 'https://example.test/a.png' }, 'asset']]);
  const item = entry('APP_TEST', 'FORM', 'schema', ['richText'], localized(source), { zh_CN: source }, 'extract', new Map());
  expect(item.textFormat).toBe('asl');
  item.i18nText.en_US = source.replace('欢迎', 'Welcome');
  expect(() => validateTranslations(item)).not.toThrow();
  item.i18nText.en_US = item.i18nText.en_US.replace('{name}', 'name');
  expect(() => validateTranslations(item)).toThrow(expect.objectContaining({ code: 'I18N_PLACEHOLDERS_CHANGED' }));
  item.i18nText.en_US = source.replace('a.png', 'b.png');
  expect(() => validateTranslations(item)).toThrow(expect.objectContaining({ code: 'I18N_FORMAT_STRUCTURE_CHANGED' }));
});
