'use strict';

const crypto = require('crypto');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

const BASIC_LANGUAGES = ['zh_CN', 'en_US'];
const ALIASES = { zh: 'zh_CN', cn: 'zh_CN', en: 'en_US', ja: 'ja_JP', jp: 'ja_JP', 'zh-hans': 'zh_CN', 'zh-hant': 'zh_TW' };

function problem(code, details = {}, messageKey = 'invalid_input') {
  return new CliError(t(`i18n_management.${messageKey}`), { code, details });
}

function normalizeLanguageTag(value) {
  const raw = String(value || '').trim().replace(/_/g, '-');
  if (!raw) { return ''; }
  if (ALIASES[raw.toLowerCase()]) { return ALIASES[raw.toLowerCase()]; }
  if (/^ext-[a-z0-9-]+$/i.test(raw)) { return `ext_${raw.slice(4).toLowerCase()}`; }
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(raw)) {
    throw problem('I18N_LANGUAGE_INVALID', { languageTag: value });
  }
  const [language, ...parts] = raw.split('-');
  return [language.toLowerCase(), ...parts.map(part => part.toUpperCase())].join('_');
}

function normalizeTexts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw problem('I18N_TEXT_INVALID'); }
  const result = {};
  for (const [tag, text] of Object.entries(value)) {
    const normalized = normalizeLanguageTag(tag);
    if (!normalized || typeof text !== 'string') { throw problem('I18N_TEXT_INVALID', { languageTag: tag }); }
    if (Object.hasOwn(result, normalized) && result[normalized] !== text) {
      throw problem('I18N_LANGUAGE_COLLISION', { languageTag: normalized });
    }
    result[normalized] = text;
  }
  return result;
}

function hash(value) {
  const stable = item => Array.isArray(item) ? item.map(stable) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, stable(item[key])])) : item;
  return crypto.createHash('sha256').update(JSON.stringify(stable(value)) ?? 'undefined').digest('hex');
}

function pageItems(value) {
  if (Array.isArray(value)) { return value; }
  const items = value && (value.data || value.values || value.items);
  if (!Array.isArray(items)) { throw problem('I18N_PAGE_INVALID'); }
  return items;
}

async function readAll(fetchPage) {
  const items = [];
  const seen = new Set();
  for (let page = 1; page <= 1000; page++) {
    const result = await fetchPage(page);
    const rows = pageItems(result);
    for (const item of rows) {
      if (!item || !item.i18nKey || seen.has(item.i18nKey)) { throw problem('I18N_PAGINATION_INVALID'); }
      seen.add(item.i18nKey);
      items.push(item);
    }
    if (Array.isArray(result) || (Number.isInteger(result.totalCount) && items.length >= result.totalCount)
      || (!Number.isInteger(result.totalCount) && rows.length < 100)) { return items; }
    if (!rows.length) { throw problem('I18N_PAGINATION_INVALID'); }
  }
  throw problem('I18N_PAGINATION_LIMIT');
}

async function verifyWrite(appType, resource, read, matches, nextArgs) {
  try {
    const actual = await read();
    if (matches(actual)) { return actual; }
  } catch (cause) {
    if (cause.code === 'I18N_READBACK_FAILED') { throw cause; }
  }
  throw problem('I18N_READBACK_FAILED', {
    appType, resource, mutationAccepted: true, retrySafe: false, sideEffectState: 'accepted',
    readbackVerified: false, nextAction: { command: 'openyida', argv: ['i18n', ...nextArgs] },
  }, 'readback_failed');
}

module.exports = { BASIC_LANGUAGES, hash, normalizeLanguageTag, normalizeTexts, pageItems, problem, readAll, verifyWrite };
