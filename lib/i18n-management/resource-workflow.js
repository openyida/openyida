'use strict';

const fs = require('fs');
const path = require('path');
const { BASIC_LANGUAGES, hash, normalizeTexts, problem, verifyWrite } = require('./contract');
const { collectKeys, entry, expectedValue, getAt, matchesReference, parseObject, scanSchema, setAt, textsOf } = require('./page-plan');
const { validateTranslations } = require('./text-format');
const adapters = require('./resource-adapters');

const TYPES = ['app', 'buttons', 'messages', 'cards', 'flows'];
function selected(value) {
  if (!value) { return []; }
  const values = String(value).split(',');
  if (values.includes('all')) { return TYPES; }
  if (values.some(item => !['pages', ...TYPES].includes(item))) { throw problem('I18N_RESOURCE_TYPE_INVALID'); }
  return [...new Set(values.filter(item => item !== 'pages'))];
}

async function enumerate(appType, pages, options, api, auth) {
  const resources = [];
  const requested = selected(options.resources);
  const get = async (endpoint, params = {}) => api.unwrapContent(await api.appGet(appType, endpoint, params, auth), endpoint);
  if (requested.includes('app')) { resources.push({ type: 'app', id: appType }); }
  for (const page of pages.filter(item => ['receipt', 'process'].includes(item.formType))) {
    for (const type of ['buttons', 'messages']) {
      if (!requested.includes(type)) { continue; }
      const endpoint = type === 'buttons' ? `/dingtalk/web/${appType}/query/customButtonManage/list.json` : '/query/formMsgTpl/listFormMessageBind.json';
      const rows = await get(endpoint, { formUuid: page.formUuid });
      if (!Array.isArray(rows)) { throw problem('I18N_RESOURCE_INVALID'); }
      for (const row of rows) {
        const id = String(type === 'buttons' ? row.buttonUuid || '' : row.id ?? '');
        if (!id || row.formUuid && row.formUuid !== page.formUuid) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
        resources.push({ type: type === 'buttons' ? 'button' : 'message', id, formUuid: page.formUuid });
      }
    }
    if (requested.includes('flows')) {
      const ids = new Set();
      if (page.formType === 'process') {
        const code = await require('../app/services/form-mode-service').getProcessCodeFromAppParam(auth, appType, page.formUuid);
        if (!code) { throw problem('I18N_PROCESS_ID_MISSING', { formUuid: page.formUuid }); }
        resources.push({ type: 'process', id: code, formUuid: page.formUuid });
      }
      for (const type of ['1', '2', '3', '5', '6']) {
        let count = 0;
        for (let pageIndex = 1; pageIndex <= 1000; pageIndex++) {
          const result = await require('../integration/integration-api').listFormLogicflows(auth, { appType,
            formUuid: page.formUuid, type, pageIndex, pageSize: 100 });
          if (!Array.isArray(result.data)) { throw problem('I18N_RESOURCE_INVALID'); }
          const rows = result.data.flatMap(item => item.flowList || [item]);
          for (const flow of rows) {
            if (!flow.processCode || flow.formUuid && flow.formUuid !== page.formUuid) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
            ids.add(flow.processCode);
          }
          count += result.data.length;
          if (!result.hasMore && count >= Number(result.totalCount || 0)) { break; }
          if (!rows.length || pageIndex === 1000) { throw problem('I18N_PAGINATION_INVALID'); }
        }
      }
      ids.forEach(id => resources.push({ type: 'flow', id, formUuid: page.formUuid }));
    }
  }
  if (requested.includes('cards')) {
    const seen = new Set();
    for (let currentPage = 1; currentPage <= 1000; currentPage++) {
      const result = await get('/visual/dataCardRpc/listCardInfo.json', { pageSize: 100, currentPage, onlyPublished: false });
      if (!Array.isArray(result?.data) || !Number.isInteger(result.totalCount)) { throw problem('I18N_RESOURCE_INVALID'); }
      for (const card of result.data) {
        if (!card.cardCode || seen.has(card.cardCode)) { throw problem('I18N_PAGINATION_INVALID'); }
        seen.add(card.cardCode); resources.push({ type: 'card', id: card.cardCode });
      }
      if (seen.size >= result.totalCount) { break; }
      if (!result.data.length || currentPage === 1000) { throw problem('I18N_PAGINATION_INVALID'); }
    }
  }
  return resources;
}

function scanValue(appType, resource, value, settings) {
  const entries = [];
  const push = (at, storage = 'i18n') => {
    const original = getAt(value, at);
    const item = entry(appType, `${resource.type}_${resource.id}`, 'resource', at, original,
      textsOf(original, settings.defaultLanguage), settings.mode, settings.oldItems);
    if (item) { entries.push({ ...item, storage }); }
  };
  if (resource.type === 'app') { ['appName', 'description'].forEach(key => push([key])); }
  if (resource.type === 'button') { ['name', 'description'].forEach(key => push([key])); }
  if (resource.type === 'message') {
    for (const key of ['title', 'content']) { push(['template', key], 'text'); }
    for (const key of ['name', 'text']) {
      if (value.template.button?.[key]) { push(['template', 'button', key], 'text'); }
    }
  }
  if (resource.type === 'card') {
    if (value.cardName) { push(['cardName']); }
    const scan = scanSchema(appType, resource.id, value.schemaBody, { ...settings, loose: true });
    scan.entries.forEach(item => entries.push({ ...item, kind: 'resource', path: ['schemaBody', ...item.path], storage: 'i18n' }));
  }
  if (['flow', 'process'].includes(resource.type)) {
    const views = new Map();
    const indexViews = (nodes, prefix) => (nodes || []).forEach((node, index) => {
      views.set(node.id, prefix.concat(index));
      indexViews(node.children, prefix.concat(index, 'children'));
    });
    indexViews(value.viewJson.schema.children, ['viewJson', 'schema', 'children']);
    const visit = (nodes, children, prefix) => (nodes || []).forEach((node, index) => {
      const root = prefix.concat(index);
      const mirror = views.get(node.nodeId);
      if (!mirror) { throw problem('I18N_FLOW_NODE_MISMATCH'); }
      for (const name of ['name', 'description']) {
        if (getAt(value, root.concat(name))) {
          push(root.concat(name), name === 'name' ? 'i18n' : 'text');
          if (entries.at(-1)?.path.join('.') === root.concat(name).join('.') && getAt(value, mirror.concat('props', name)) !== undefined) {
            entries.at(-1).mirrors = [mirror.concat('props', name)];
          }
        }
      }
      const messagePath = root.concat('props', 'messageInfo');
      for (const name of ['title', 'content']) {
        if (getAt(value, messagePath.concat(name))) {
          push(messagePath.concat(name), 'text');
          if (entries.at(-1)?.path.join('.') === messagePath.concat(name).join('.')
            && getAt(value, mirror.concat('props', 'sendMessageRules', 'messageInfo', name)) !== undefined) {
            entries.at(-1).mirrors = [mirror.concat('props', 'sendMessageRules', 'messageInfo', name)];
          }
        }
      }
      visit(node[children], children, root.concat(children));
    });
    visit(value.processJson.nodes, 'childNodes', ['processJson', 'nodes']);
  }
  return entries;
}

async function scan(appType, pages, options, api, auth, settings) {
  const resources = [];
  for (const resource of await enumerate(appType, pages, options, api, auth)) {
    const value = await adapters.read(appType, resource, api, auth);
    const entries = [];
    for (const item of scanValue(appType, resource, value, settings)) {
      if (item.storage === 'text') {
        const existing = await api.getI18nItem(appType, item.i18nKey, auth);
        if (existing?.i18nText?.[options.write_locale || settings.defaultLanguage] === item.original) { continue; }
      }
      entries.push(item);
    }
    if (!settings.advanced && settings.mode !== 'legacy') {
      entries.forEach(item => { item.i18nText = Object.fromEntries(Object.entries(item.i18nText).filter(([tag]) => BASIC_LANGUAGES.includes(tag))); });
    }
    resources.push({ ...resource, snapshotHash: adapters.snapshot(resource, value), entries });
  }
  return resources;
}

function validate(resource) {
  if (!['app', 'button', 'message', 'card', 'flow', 'process'].includes(resource.type) || !/^[a-z0-9_-]+$/i.test(resource.id)
    || resource.formUuid && !/^[a-z0-9_-]+$/i.test(resource.formUuid) || !Array.isArray(resource.entries)) { throw problem('I18N_PLAN_INVALID'); }
  for (const item of resource.entries) {
    if (item.kind !== 'resource' || !['i18n', 'text'].includes(item.storage)) { throw problem('I18N_PLAN_INVALID'); }
    getAt({}, item.path); normalizeTexts(item.i18nText); validateTranslations(item);
  }
}

function matches(value, item, writeLocale) {
  return [item.path, ...(item.mirrors || [])].every(at => item.storage === 'text'
    ? getAt(value, at) === item.i18nText[writeLocale] : matchesReference(getAt(value, at), item));
}

async function prepare(appType, resource, locale, api, auth) {
  validate(resource);
  const value = await adapters.read(appType, resource, api, auth);
  if (adapters.snapshot(resource, value) !== resource.snapshotHash
    && !(resource.entries.length && resource.entries.every(item => matches(value, item, locale)))) { throw problem('I18N_RESOURCE_CHANGED', { resource }); }
  if (resource.type === 'flow' && value.currentState.binding.status !== 'n') { throw problem('I18N_FLOW_MUST_BE_DISABLED'); }
  for (const item of resource.entries) {
    if (item.storage === 'text' && !item.i18nText[locale]) { throw problem('I18N_RESOURCE_LOCALE_MISSING', { i18nKey: item.i18nKey, locale }); }
    for (const at of item.mirrors || []) {
      if (getAt(value, at) === undefined) { throw problem('I18N_FLOW_NODE_MISMATCH'); }
    }
  }
  return value;
}

async function apply(appType, resource, locale, api, auth, backupDir) {
  let value = await prepare(appType, resource, locale, api, auth);
  const backupPath = path.join(backupDir, `${resource.type}-${resource.id}-${Date.now()}.json`);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(backupPath, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  for (const item of resource.entries) {
    const existing = await api.getI18nItem(appType, item.i18nKey, auth);
    if (existing && Object.entries(existing.i18nText || {}).some(([tag, text]) => item.i18nText[tag] !== text)) {
      throw problem('I18N_KEY_CHANGED', { i18nKey: item.i18nKey }, 'changed');
    }
    await api.upsertI18nItem(appType, item, auth);
  }
  value = await prepare(appType, resource, locale, api, auth);
  const before = JSON.parse(JSON.stringify(value));
  const complete = resource.entries.every(item => matches(value, item, locale));
  for (const item of resource.entries) {
    for (const at of [item.path, ...(item.mirrors || [])]) {
      setAt(value, at, item.storage === 'text' ? item.i18nText[locale] : expectedValue(item));
    }
    // Plain notification/prompt fields have no native i18n reference. Keep their
    // translations in the app dictionary without inventing a binding type.
    if (item.storage === 'i18n') {
      const targetType = resource.type === 'app' ? 'appConfig' : resource.type === 'card' ? 'dataCard' : ['flow', 'process'].includes(resource.type) ? 'flow' : 'button';
      await api.bindI18nKeys(appType, { formUuid: resource.type === 'app' ? item.path[0] === 'description' ? 'appDesc' : 'appName' : resource.formUuid || resource.id,
        targetType, catalog2: ['button', 'flow', 'process'].includes(resource.type) ? resource.id : undefined, i18nKeys: [item.i18nKey] }, auth);
    }
  }
  if (resource.type === 'card') { value.schemaBody.config = { ...parseObject(value.schemaBody.config), i18nKeyList: collectKeys(value.schemaBody) }; }
  if (!complete && resource.entries.length) { await adapters.save(appType, resource, value, api, auth, before); }
  await verifyWrite(appType, resource.id, () => adapters.read(appType, resource, api, auth),
    after => resource.entries.every(item => matches(after, item, locale)), ['scan', appType, '--resources', 'all']);
  return { type: resource.type, id: resource.id, entries: resource.entries.length, backupPath, readbackVerified: true,
    ...(['flow', 'process'].includes(resource.type) ? { runtimeVerified: false, verificationLevel: 'PLATFORM_VIEW_VERIFIED' } : {}),
    published: false, nativeLanguageSwitch: !resource.entries.some(item => item.storage === 'text'), writeLocale: locale };
}

module.exports = { apply, enumerate, prepare, scan, scanValue, selected, validate };
