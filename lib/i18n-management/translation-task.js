'use strict';

const { problem, readAll } = require('./contract');
const { inferFormat } = require('./text-format');

function duration(value, fallback, max) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > max) { throw problem('I18N_WAIT_INVALID'); }
  return parsed;
}

async function waitFor(appType, target, options, api, authRef) {
  const timeout = duration(options.timeout, 120, 1800) * 1000;
  const interval = duration(options.interval, 2, 10) * 1000;
  const deadline = Date.now() + timeout;
  for (;;) {
    const result = await api.getTranslationStatus(appType, authRef, target);
    if (result?.status === 'finish') { return result; }
    if (!['running', 'queued'].includes(result?.status)) {
      throw problem('I18N_TRANSLATION_FAILED', { appType, targetLanguage: target, task: result,
        retrySafe: false, nextAction: { command: 'openyida', argv: ['i18n', 'status', appType, '--targets', target] } }, 'task_failed');
    }
    if (Date.now() >= deadline) {
      throw problem('I18N_TRANSLATION_TIMEOUT', { appType, targetLanguage: target, task: result,
        mutationAccepted: true, retrySafe: false,
        nextAction: { command: 'openyida', argv: ['i18n', 'status', appType, '--targets', target, '--wait'] } }, 'task_timeout');
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, deadline - Date.now())));
  }
}

async function verifyCoverage(appType, target, api, authRef) {
  const config = await api.getLanguageConfig(appType, authRef);
  const source = config.defaultLanguage;
  const items = await readAll(page => api.queryI18nItems(appType, { page, size: 100, textFormat: 'all' }, authRef));
  const sourceItems = items.filter(item => item.i18nText?.[source]).map(item => ({ ...item,
    textFormat: item.textFormat || inferFormat(item.i18nText) }));
  const missingKeys = sourceItems.filter(item => !item.i18nText?.[target]).map(item => item.i18nKey);
  const sameAsSourceKeys = sourceItems.filter(item => item.i18nText[target] === item.i18nText[source]).map(item => item.i18nKey);
  return { sourceLanguage: source, checkedCount: sourceItems.length, missingKeys, sameAsSourceKeys,
    formats: [...new Set(sourceItems.map(item => item.textFormat || 'plain'))],
    manualAssetKeys: sourceItems.filter(item => item.textFormat === 'image').map(item => item.i18nKey),
    formatsInferred: items.some(item => !item.textFormat),
    readbackVerified: true, coverageVerified: missingKeys.length === 0 };
}

async function status(appType, options, api, authRef = api.getAuthRef()) {
  const targets = api.unique(api.splitList(options.targets)).map(api.normalizeLanguageTag);
  if (options.wait && !targets.length) { throw problem('I18N_TARGET_REQUIRED'); }
  if (!targets.length) { return { success: true, appType, task: await api.getTranslationStatus(appType, authRef) }; }
  const results = [];
  for (const targetLanguage of targets) {
    const task = options.wait ? await waitFor(appType, targetLanguage, options, api, authRef)
      : await api.getTranslationStatus(appType, authRef, targetLanguage);
    const coverage = task?.status === 'finish' ? await verifyCoverage(appType, targetLanguage, api, authRef) : {};
    results.push({ targetLanguage, task, ...coverage });
  }
  return { success: results.every(item => item.coverageVerified !== false && !['failed', 'error'].includes(item.task?.status)), appType, results };
}

async function submit(appType, target, options, api, authRef) {
  // Validate wait options before submitting a task with side effects.
  if (options.wait) { duration(options.timeout, 120, 1800); duration(options.interval, 2, 10); }
  const result = await api.translateAllItems(appType, target, authRef);
  if (!options.wait) { return result; }
  const checked = await status(appType, { ...options, targets: target }, api, authRef);
  return { ...result, success: checked.success, stage: 'finished', ...checked.results[0] };
}

module.exports = { status, submit, verifyCoverage };
