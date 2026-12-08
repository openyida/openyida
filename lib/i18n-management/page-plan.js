'use strict';

const { hash, normalizeTexts, problem } = require('./contract');
const { inferFormat, validateTranslations } = require('./text-format');

const SKIP_KEYS = new Set(['code', 'runtimeCode', 'codeBundle', 'js', 'actions', 'lifeCycles', 'dataSource', 'dataSourceMap', 'i18nData']);
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function parseObject(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return value; }
  }
  return value;
}

function textsOf(value, defaultLanguage) {
  value = parseObject(value);
  if (typeof value === 'string') { return value ? { [defaultLanguage]: value } : {}; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) { return {}; }
  return normalizeTexts(Object.fromEntries(Object.entries(value).filter(([key, text]) =>
    /^(?:[a-z]{2,3}_[A-Z0-9]{2,3}|ext_[a-z0-9-]+)$/.test(key) && typeof text === 'string')));
}

function visit(node, path, callback, sources) {
  if (!node || typeof node !== 'object') { return; }
  if (['JSExpression', 'JSFunction'].includes(node.type)) { return; }
  if (callback(node, path)) { return; }
  for (const [key, child] of Object.entries(node)) {
    if (SKIP_KEYS.has(key)) {
      if (['code', 'runtimeCode', 'codeBundle'].includes(key) && child) { sources.push(path.concat(key)); }
      continue;
    }
    if (UNSAFE_KEYS.has(key)) { continue; }
    visit(child, path.concat(Array.isArray(node) ? Number(key) : key), callback, sources);
  }
}

function getAt(root, path) {
  if (!Array.isArray(path) || !path.length || path.some(key => UNSAFE_KEYS.has(key)
    || !['string', 'number'].includes(typeof key))) { throw problem('I18N_PATH_INVALID'); }
  return path.reduce((value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined, root);
}

function setAt(root, path, value) {
  getAt(root, path);
  const parent = path.slice(0, -1).reduce((node, key) => node[key], root);
  parent[path.at(-1)] = value;
}

function entry(appType, formUuid, kind, path, original, texts, mode, oldItems) {
  const parsed = parseObject(original);
  const oldKey = parsed && typeof parsed === 'object' ? parsed.key : null;
  if (mode === 'legacy' && !oldKey?.startsWith('i18n-')) { return null; }
  if (oldKey && !oldKey.startsWith('i18n-')) { return null; }
  const old = oldKey?.startsWith('i18n-') ? oldItems.get(oldKey) : null;
  const i18nText = { ...texts, ...(old ? textsOf(old.i18nText, 'zh_CN') : {}) };
  if (!Object.values(i18nText).some(text => text.trim())) { return null; }
  const i18nKey = 'oy_' + hash([appType, formUuid, kind, path, oldKey]).slice(0, 24);
  const textFormat = inferFormat(i18nText, old?.textFormat || parsed?.textFormat);
  return { kind, path, original, oldKey: oldKey || null, i18nKey, i18nText, textFormat,
    ...(textFormat !== 'plain' ? { formatSource: Object.values(i18nText).find(text => text && inferFormat({ text }) === textFormat)
      || Object.values(i18nText).find(Boolean), formatOriginalTexts: { ...i18nText } } : {}) };
}

function scanSchema(appType, formUuid, schema, options) {
  const entries = [];
  const manualSources = [];
  (schema.pages || []).forEach((page, index) => {
    visit(page.componentsTree, ['pages', index, 'componentsTree'], (value, path) => {
      if (value.type !== 'i18n' && !(options.loose && (value.zh_CN || value.en_US))) { return false; }
      const texts = textsOf(value, options.defaultLanguage);
      const item = entry(appType, formUuid, 'schema', path, value, texts, options.mode, options.oldItems);
      if (item) { entries.push(item); }
      return true;
    }, manualSources);
  });
  return { entries, manualSources };
}

function expectedValue(item) {
  const original = parseObject(item.original);
  return { ...(original && typeof original === 'object' ? original : {}), type: 'i18n',
    key: item.i18nKey, ...normalizeTexts(item.i18nText),
    ...(original?.pureEn_US !== undefined ? { pureEn_US: item.i18nText.en_US || '' } : {}) };
}

function matchesReference(value, item) {
  const actual = parseObject(value);
  if (!actual || actual.key !== item.i18nKey) { return false; }
  // Native APIs normalize pureEn_US and may omit extra inline languages.
  // All submitted translations are separately verified against the item store.
  return Object.entries(item.i18nText).every(([tag, text]) =>
    !['zh_CN', 'en_US'].includes(tag) && !Object.hasOwn(actual, tag) || actual[tag] === text);
}

function collectKeys(schema) {
  const keys = new Set();
  visit(schema.pages, ['pages'], value => {
    if (value.type === 'i18n' && typeof value.key === 'string' && !value.key.startsWith('i18n-')) { keys.add(value.key); }
    return value.type === 'i18n';
  }, []);
  const config = parseObject(schema.config) || {};
  if (config.i18nKeyList !== undefined && !Array.isArray(config.i18nKeyList)) { throw problem('I18N_CONFIG_INVALID'); }
  (config.i18nKeyList || []).forEach(key => { if (typeof key === 'string' && !key.startsWith('i18n-')) { keys.add(key); } });
  return [...keys];
}

function scopeHash(plan) {
  const immutable = entries => entries.map(({ i18nText: _texts, ...item }) => item);
  return hash({ ...plan, scopeHash: undefined, pages: plan.pages.map(page => ({ ...page,
    entries: immutable(page.entries) })), ...(plan.resources ? { resources: plan.resources.map(resource => ({ ...resource,
    entries: immutable(resource.entries) })) } : {}) });
}

function validatePlan(plan, appType, authRef) {
  if (!plan || plan.version !== 1 || plan.appType !== appType || plan.baseUrl !== authRef.baseUrl
    || plan.corpId !== (authRef.corpId || '') || !Array.isArray(plan.pages) || !plan.pages.length && !plan.resources?.length
    || !['extract', 'legacy'].includes(plan.mode) || plan.scopeHash !== scopeHash(plan)
    || new Set(plan.pages.map(page => page.formUuid)).size !== plan.pages.length) { throw problem('I18N_PLAN_INVALID'); }
  for (const page of plan.pages) {
    if (!/^[a-z0-9_-]+$/i.test(page.formUuid) || !Array.isArray(page.entries)
      || !Number.isFinite(page.revision) || page.revision < 0) { throw problem('I18N_PLAN_INVALID'); }
    for (const item of page.entries) {
      if (!['schema', 'title', 'view'].includes(item.kind) || !/^oy_[a-f0-9]{24}$/.test(item.i18nKey)) { throw problem('I18N_PLAN_INVALID'); }
      normalizeTexts(item.i18nText);
      validateTranslations(item);
    }
  }
  if (plan.resources) {
    if (!Array.isArray(plan.resources) || new Set(plan.resources.map(item => `${item.type}:${item.formUuid || ''}:${item.id}`)).size !== plan.resources.length) {
      throw problem('I18N_PLAN_INVALID');
    }
    plan.resources.forEach(require('./resource-workflow').validate);
  }
  return plan;
}

module.exports = { collectKeys, entry, expectedValue, getAt, matchesReference, parseObject, scanSchema, scopeHash, setAt, textsOf, validatePlan };
