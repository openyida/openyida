'use strict';

const crypto = require('crypto');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

const MARKER = '风格模板引用：';
const FILE_NAMES = ['design.md', 'app_theme.css', 'form-layout.json'];
const MAX_REFERENCE_BYTES = 64 * 1024;

/** Fail without including reference text, signed URLs or provider errors. */
function styleError(code, messageKey) {
  return new CliError(t(`style_template.${messageKey}`), { code });
}

/** Accept the existing homepage JSON projection or the complete task text containing it. */
function parseReference(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_REFERENCE_BYTES) {
    throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
  }
  let text = source.trim().replace(/^\uFEFF/, '');
  const matches = [...text.matchAll(/(?:^|\n)风格模板引用：[ \t]*\r?\n/g)];
  if (matches.length > 1 || (!matches.length && !text.startsWith('{'))) {
    throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
  }
  if (matches.length === 1) {
    const match = matches[0];
    text = text.slice(match.index + match[0].length).trim();
  }
  let value;
  try { value = JSON.parse(text); } catch { throw styleError('STYLE_REFERENCE_INVALID', 'invalid'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value.id) ||
      typeof value.summary !== 'string' || !value.summary.trim() || value.summary.length > 1000 ||
      !Array.isArray(value.attachments) || value.attachments.length < 2 || value.attachments.length > 3) {
    throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
  }
  const files = new Map();
  for (const file of value.attachments) {
    if (!file || !FILE_NAMES.includes(file.name) || files.has(file.name) ||
        typeof file.url !== 'string' || file.url.length > 2048) {
      throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
    }
    let url;
    try { url = new URL(file.url); } catch { throw styleError('STYLE_REFERENCE_INVALID', 'invalid'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
        (url.port && url.port !== '443')) {
      throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
    }
    files.set(file.name, { name: file.name, url: url.href });
  }
  if (!files.has('design.md') || !files.has('app_theme.css')) {
    throw styleError('STYLE_REFERENCE_INVALID', 'invalid');
  }
  return {
    id: value.id, summary: value.summary.trim(),
    attachments: FILE_NAMES.filter(name => files.has(name)).map(name => files.get(name)),
  };
}

/** Identify the exact chosen reference without persisting its download URLs in the receipt. */
function referenceHash(reference) {
  return crypto.createHash('sha256').update(JSON.stringify(reference)).digest('hex');
}

module.exports = { MARKER, FILE_NAMES, MAX_REFERENCE_BYTES, parseReference, referenceHash, styleError };
