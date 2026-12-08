'use strict';

const { problem } = require('./contract');

const url = value => /^https?:\/\/\S+$/i.test(value);
const placeholders = value => [...new Set(String(value).match(/\$\{[^{}]+\}|#\{[^{}]+\}|\{\{[^{}]+\}\}|\{[a-zA-Z_][a-zA-Z0-9_.]*\}/g) || [])].sort();
function inferFormat(texts, explicit) {
  if (explicit) { return explicit; }
  const values = Object.values(texts).filter(Boolean);
  if (values.length && values.every(url)) { return 'image'; }
  if (values.some(value => /^\s*\[\s*"root"/.test(value))) { return 'asl'; }
  if (values.some(value => /<\/?[a-z][^>]*>/i.test(value))) { return 'html'; }
  return 'plain';
}

function structure(value, key = '') {
  if (Array.isArray(value) && typeof value[0] === 'string' && value[1] && typeof value[1] === 'object') {
    if (['img', 'code', 'formula', 'attachment'].includes(value[0].toLowerCase())) { return value; }
    return value.map((item, index) => index < 2 ? item : typeof item === 'string' ? '<translated-text>' : structure(item));
  }
  if (Array.isArray(value)) { return value.map((item, index) => structure(item, index === 0 ? 'tag' : key)); }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, structure(item, name)]));
  }
  if (typeof value !== 'string') { return value; }
  return ['text', 'content', 'value'].includes(key) && !url(value) ? '<translated-text>' : value;
}

function validateTranslations(item) {
  const original = typeof item.original === 'object' ? item.original : {};
  const source = item.formatSource || Object.values(original).find(value => typeof value === 'string' && value
    && value !== 'i18n' && inferFormat({ source: value }) === item.textFormat);
  const plainSource = typeof item.original === 'string' ? item.original : original.zh_CN || original.en_US || source || '';
  for (const [language, text] of Object.entries(item.i18nText)) {
    if (!text) { continue; }
    if (text === item.formatOriginalTexts?.[language]) { continue; }
    if (item.textFormat !== 'image' && JSON.stringify(placeholders(plainSource)) !== JSON.stringify(placeholders(text))) {
      throw problem('I18N_PLACEHOLDERS_CHANGED', { language });
    }
    if (item.textFormat === 'image' && !url(text)) { throw problem('I18N_IMAGE_URL_INVALID', { language }); }
    if (source && item.textFormat === 'html') {
      const tags = value => value.match(/<[^>]+>/g) || [];
      if (JSON.stringify(tags(source)) !== JSON.stringify(tags(text))) {
        throw problem('I18N_FORMAT_STRUCTURE_CHANGED', { language, format: 'html' });
      }
    }
    if (source && ['asl', 'custom'].includes(item.textFormat) && /^\s*[[{]/.test(source)) {
      let before, after;
      try { before = structure(JSON.parse(source)); after = structure(JSON.parse(text)); }
      catch { throw problem('I18N_FORMAT_STRUCTURE_CHANGED', { language, format: 'asl' }); }
      if (JSON.stringify(before) !== JSON.stringify(after)) { throw problem('I18N_FORMAT_STRUCTURE_CHANGED', { language, format: 'asl' }); }
    }
  }
}

module.exports = { inferFormat, validateTranslations };
