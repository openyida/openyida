'use strict';

const { I18N_COMMAND_USAGES } = require('../core/command-usages');

const { createAuthRef: createCoreAuthRef, createYidaClient, isAuthRefReady } = require('../core/yida-client');
const { BASIC_LANGUAGES, hash, normalizeLanguageTag, normalizeTexts, problem, readAll, verifyWrite } = require('./contract');
const { throwUsage } = require('../core/command-errors');

const SYSTEM_LANGUAGES = {
  zh_CN: { languageTag: 'zh_CN', languageName: '简体中文', autonym: '简体中文', support: 'full' },
  zh_TW: { languageTag: 'zh_TW', languageName: '繁体中文(中国台湾)', autonym: '繁体中文(中國台灣)', support: 'full' },
  zh_HK: { languageTag: 'zh_HK', languageName: '繁体中文(中国香港)', autonym: '繁体中文(中國香港)', support: 'full' },
  en_US: { languageTag: 'en_US', languageName: 'English', autonym: 'English', support: 'full' },
  ja_JP: { languageTag: 'ja_JP', languageName: '日语', autonym: '日本語', support: 'full' },
  ko_KR: { languageTag: 'ko_KR', languageName: '韩语', autonym: '한국어', support: 'full' },
  vi_VN: { languageTag: 'vi_VN', languageName: '越南语', autonym: 'Tiếng Việt', support: 'full' },
  th_TH: { languageTag: 'th_TH', languageName: '泰语', autonym: 'ไทย', support: 'full' },
  id_ID: { languageTag: 'id_ID', languageName: '印度尼西亚语', autonym: 'Bahasa Indonesia', support: 'full' },
  ms_MY: { languageTag: 'ms_MY', languageName: '马来语', autonym: 'Bahasa Melayu', support: 'full' },
  fr_FR: { languageTag: 'fr_FR', languageName: '法语', autonym: 'Français', support: 'full' },
  pt_BR: { languageTag: 'pt_BR', languageName: '葡萄牙语', autonym: 'Português', support: 'full' },
  tr_TR: { languageTag: 'tr_TR', languageName: '土耳其语', autonym: 'Türkçe', support: 'full' },
  es_419: { languageTag: 'es_419', languageName: '西班牙语', autonym: 'Español', support: 'full' },
  ru_RU: { languageTag: 'ru_RU', languageName: '俄语', autonym: 'Русский', support: 'full' },
};

const USAGE = `openyida i18n - 应用多语言管理

Usage:
${I18N_COMMAND_USAGES.map(usage => `  ${usage}`).join('\n')}

Examples:
  openyida i18n overview APP_XXX
  openyida i18n config set APP_XXX --default zh_CN --languages zh_CN,en_US,ja_JP
  openyida i18n upsert APP_XXX welcome_title --zh-CN "欢迎" --en-US "Welcome" --ja-JP "ようこそ"
`;

function fail(message) {
  throwUsage(message, USAGE);
}

function printJson(payload) {
  console.log(JSON.stringify(payload, null, 2));
}

function validateAppType(appType) {
  if (!appType) {
    throw new Error('缺少 appType');
  }
  if (/[/?#]/.test(appType)) {
    throw new Error(`无效 appType：${appType}`);
  }
  return appType;
}

function validateI18nKey(i18nKey) {
  if (!i18nKey) {
    throw new Error('缺少 i18nKey');
  }
  if (/[,\s]/.test(i18nKey)) {
    throw new Error(`无效 i18nKey：${i18nKey}`);
  }
  return i18nKey;
}

function parseCliOptions(tokens = []) {
  const positionals = [];
  const options = {};

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.startsWith('--')) {
      const key = token.slice(2).replace(/-/g, '_');
      const next = tokens[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        options[key] = next;
        index += 1;
      } else {
        options[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }

  return { positionals, options };
}

function splitList(value) {
  if (!value || value === true) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  return String(value).split(',').map(item => item.trim()).filter(Boolean);
}

function unique(values) {
  return [...new Set((values || []).map(value => String(value).trim()).filter(Boolean))];
}

function toPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value || `${fallback}`, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getLanguageName(languageTag, fallbackName) {
  const tag = normalizeLanguageTag(languageTag);
  const language = SYSTEM_LANGUAGES[tag];
  return fallbackName || (language && language.languageName) || (language && language.autonym) || tag;
}

function normalizeLanguageItem(item, fallbackEnabled = true) {
  if (typeof item === 'string') {
    const languageTag = normalizeLanguageTag(item);
    return {
      enabled: fallbackEnabled,
      languageName: getLanguageName(languageTag),
      languageTag,
    };
  }

  const languageTag = normalizeLanguageTag(item && item.languageTag);
  return {
    ...item,
    enabled: item && Object.prototype.hasOwnProperty.call(item, 'enabled') ? !!item.enabled : fallbackEnabled,
    languageName: getLanguageName(languageTag, item && (item.languageName || item.autonym)),
    languageTag,
  };
}

function buildLanguageConfig(currentConfig = {}, options = {}) {
  const currentLanguages = Array.isArray(currentConfig.languageList) ? currentConfig.languageList : [];
  const currentMap = new Map(currentLanguages.map(item => [normalizeLanguageTag(item.languageTag), item]));
  const languageTags = unique(splitList(options.languages || options.languageList)).map(normalizeLanguageTag);
  const nextTags = languageTags.length
    ? languageTags
    : currentLanguages.map(item => normalizeLanguageTag(item.languageTag)).filter(Boolean);
  nextTags.push(...splitList(options.enable).map(normalizeLanguageTag));

  const defaultLanguage = normalizeLanguageTag(
    options.defaultLanguage || options.default || currentConfig.defaultLanguage || nextTags[0] || 'zh_CN',
  );

  if (!nextTags.includes(defaultLanguage)) {
    nextTags.unshift(defaultLanguage);
  }

  return {
    ...currentConfig,
    defaultLanguage,
    languageList: unique(nextTags).map(tag => {
      const item = normalizeLanguageItem(currentMap.get(tag) || tag);
      if (splitList(options.enable).map(normalizeLanguageTag).includes(tag) || tag === defaultLanguage) { item.enabled = true; }
      if (splitList(options.disable).map(normalizeLanguageTag).includes(tag)) {
        if (tag === defaultLanguage) { throw problem('I18N_DEFAULT_DISABLED'); }
        item.enabled = false;
      }
      return item;
    }),
  };
}

function buildI18nTextFromOptions(options = {}) {
  return Object.fromEntries(Object.entries(options).filter(([key, text]) =>
    typeof text === 'string' && (/^[a-z]{2}(?:_[a-z0-9]{2,3})?$/i.test(key) || /^ext_[a-z0-9_-]+$/i.test(key))));
}

function normalizeI18nItem(input = {}) {
  const i18nKey = validateI18nKey(input.i18nKey || input.key);
  const i18nText = normalizeTexts(input.i18nText || buildI18nTextFromOptions(input));
  if (!Object.keys(i18nText).length) { throw problem('I18N_TEXT_REQUIRED'); }
  const textFormat = input.textFormat || input.format || 'plain';
  if (typeof textFormat !== 'string' || !/^[a-z][a-zA-Z]*$/.test(textFormat)) { throw problem('I18N_FORMAT_INVALID'); }
  return { i18nKey, i18nText, textFormat };
}

function getAuthRef() {
  const authRef = createCoreAuthRef();
  if (!isAuthRefReady(authRef)) {
    throw new Error('无法获取有效 token 登录态');
  }
  return authRef;
}

function buildCommonParams(authRef, params = {}) {
  return {
    _locale_time_zone_offset: String(-new Date().getTimezoneOffset() * 60 * 1000),
    _stamp: String(Date.now()),
    ...params,
  };
}

function buildRequestPath(appType, path) {
  if (/^\/(?:dingtalk|alibaba)\//.test(path)) {
    return path;
  }
  return `/${validateAppType(appType)}/${path.replace(/^\/+/, '')}`;
}

function assertSuccess(result, action) {
  if (result && result.success) {
    return result;
  }
  const message = result && (result.errorMsg || result.message || result.errorCode);
  throw problem(String(result && result.errorCode || 'I18N_PLATFORM_FAILED'), {
    action, platformMessage: message,
    nextStep: 'Check application access, language entitlement, SaaS trial and platform limits.',
  }, 'platform_failed');
}

function unwrapContent(result, action) {
  return assertSuccess(result, action).content;
}

async function appGet(appType, path, params = {}, authRef = getAuthRef()) {
  return createYidaClient({ authRef }).get(
    buildRequestPath(appType, path),
    auth => buildCommonParams(auth, params),
    { silentStatus: true },
  );
}

async function appPost(appType, path, params = {}, authRef = getAuthRef()) {
  try {
    return await createYidaClient({ authRef }).postFormOnce(
      buildRequestPath(appType, path),
      auth => buildCommonParams(auth, params),
      { silentStatus: true },
    );
  } catch (cause) {
    throw problem('I18N_WRITE_UNKNOWN', { target: { appType, path }, retrySafe: false,
      sideEffectState: 'unknown', causeCode: cause.code,
      nextAction: { command: 'openyida', argv: ['i18n', 'overview', appType] } }, 'readback_failed');
  }
}

async function checkI18nAbility(appType, authRef = getAuthRef()) {
  const [enabledResult, contextResult] = await Promise.allSettled([
    appGet(appType, '/query/commodity/checkI18nAbility.json', {}, authRef),
    appGet(appType, '/query/commodity/i18nAbilityContext.json', {}, authRef),
  ]);
  if (enabledResult.status === 'rejected') { throw enabledResult.reason; }
  const enabled = unwrapContent(enabledResult.value, 'checkI18nAbility');
  if (typeof enabled !== 'boolean') { throw problem('I18N_ABILITY_INVALID'); }
  const context = contextResult.status === 'fulfilled' && contextResult.value?.success
    ? contextResult.value.content : null;
  return { enabled, context, contextAvailable: context !== null };
}

async function ensureI18nAvailable(appType, authRef = getAuthRef(), languageTags) {
  const ability = await checkI18nAbility(appType, authRef);
  if (!ability.enabled && (!Array.isArray(languageTags) || languageTags.some(tag => !BASIC_LANGUAGES.includes(normalizeLanguageTag(tag))))) {
    throw problem('I18N_ENTITLEMENT_REQUIRED', {
      appType, ability, basicLanguages: BASIC_LANGUAGES, translationSource: 'local-agent',
      nextAction: { command: 'openyida', argv: ['i18n', 'overview', appType] },
    }, 'entitlement_required');
  }
  return ability;
}

async function getLanguageConfig(appType, authRef = getAuthRef()) {
  return unwrapContent(
    await appGet(appType, '/query/appI18n/getAppLanguageConfig.json', {}, authRef),
    '查询应用多语言配置',
  );
}

async function updateLanguageConfig(appType, config, authRef = getAuthRef()) {
  if (!config || !Array.isArray(config.languageList) || !config.languageList.length
    || !config.languageList.some(item => item.languageTag === config.defaultLanguage && item.enabled === true)) {
    throw problem('I18N_CONFIG_INVALID');
  }
  await ensureI18nAvailable(appType, authRef, config.languageList.filter(item => item.enabled).map(item => item.languageTag));
  const result = await appPost(appType, '/query/appI18n/updateAppLanguageConfig.json', {
    config: JSON.stringify(config),
  }, authRef);
  assertSuccess(result, '保存应用多语言配置');
  const fields = value => ({ defaultLanguage: value?.defaultLanguage,
    languageList: value?.languageList?.map(({ languageTag, enabled }) => ({ languageTag, enabled })) });
  const actual = await verifyWrite(appType, 'config', () => getLanguageConfig(appType, authRef),
    value => hash(fields(value)) === hash(fields(config)), ['config', 'get', appType]);
  return {
    success: true,
    appType,
    config: actual,
    readbackVerified: true,
    content: result.content,
  };
}

async function listExtendLanguages(appType, authRef = getAuthRef()) {
  return unwrapContent(
    await appGet(appType, `/dingtalk/web/${validateAppType(appType)}/query/appI18n/listExtendLanguages.json`, {}, authRef),
    '查询扩展语言列表',
  ) || [];
}

async function checkAppI18nUpgraded(appType, authRef = getAuthRef()) {
  return unwrapContent(
    await appGet(appType, '/query/appI18n/checkAppI18nUpgraded.json', {}, authRef),
    '检查应用多语言升级状态',
  );
}

async function upgradeAppI18n(appType, authRef = getAuthRef()) {
  await ensureI18nAvailable(appType, authRef, BASIC_LANGUAGES);
  const result = await appPost(appType, '/query/appI18n/upgradeAppI18n.json', {}, authRef);
  assertSuccess(result, '升级应用多语言配置');
  await verifyWrite(appType, 'upgrade-marker', () => checkAppI18nUpgraded(appType, authRef),
    value => value === true, ['overview', appType]);
  return { success: true, appType, content: result.content, markerVerified: true, contentMigrated: false };
}

async function getTranslationStatus(appType, authRef = getAuthRef(), targetLanguage) {
  return unwrapContent(
    await appGet(appType, '/query/appI18n/checkAppTranslationStatus.json', targetLanguage ? { targetLanguage: normalizeLanguageTag(targetLanguage) } : {}, authRef),
    '查询一键翻译状态',
  );
}

async function getOverview(appType, authRef = getAuthRef()) {
  const [ability, config, upgraded, translationStatus] = await Promise.all([
    checkI18nAbility(appType, authRef),
    getLanguageConfig(appType, authRef),
    checkAppI18nUpgraded(appType, authRef),
    getTranslationStatus(appType, authRef),
  ]);
  return {
    success: true,
    appType,
    baseUrl: authRef.baseUrl,
    ability,
    config,
    upgraded,
    translationStatus,
    requiresInternationalAbility: !ability.enabled,
    capabilities: { basicLanguages: BASIC_LANGUAGES, advancedLanguages: ability.enabled, platformTranslation: ability.enabled,
      localAgentTranslation: true, nativeLanguageActivationRequiresEntitlement: true },
    translationGuidance: require('../core/i18n').t('i18n_management.local_translation'),
  };
}

async function queryI18nItems(appType, options = {}, authRef = getAuthRef()) {
  const params = {
    keyword: options.keyword || '',
    pageIndex: toPositiveInt(options.page || options.pageIndex, 1),
    pageSize: toPositiveInt(options.size || options.pageSize, 20),
    ...(options.textFormat === 'all' ? {} : { textFormat: options.textFormat || 'plain' }),
  };

  if (options.targetType && options.targetType !== 'ALL') {
    params.targetType = options.targetType;
  }
  for (const key of ['languageTag', 'catalog2', 'catalog3']) {
    if (options[key]) { params[key] = key === 'languageTag' ? normalizeLanguageTag(options[key]) : options[key]; }
  }
  if (options.formUuid || options.catalog1) {
    params.catalog1 = options.formUuid || options.catalog1;
  }

  if (options.formUuid || options.catalog1) {
    return unwrapContent(
      await appGet(appType, '/query/appI18n/getBinded18nItems.json', params, authRef),
      '查询页面绑定多语言词条',
    );
  }

  return unwrapContent(
    await appGet(appType, '/query/appI18n/queryI18nItems.json', params, authRef),
    '查询多语言词条',
  );
}

async function getI18nItem(appType, i18nKey, authRef = getAuthRef()) {
  return unwrapContent(
    await appGet(appType, '/query/appI18n/get18nItem.json', { i18nKey: validateI18nKey(i18nKey) }, authRef),
    '查询多语言词条',
  );
}

async function bindI18nKeys(appType, options = {}, authRef = getAuthRef()) {
  const formUuid = options.formUuid || options.bind || options.catalog1;
  const i18nKeys = unique(options.i18nKeys || splitList(options.i18nKeyList)).map(validateI18nKey);

  if (!formUuid) {
    throw new Error('缺少绑定目标，请提供 --bind <formUuid>');
  }
  if (i18nKeys.length === 0) {
    throw new Error('缺少要绑定的 i18nKey');
  }

  await ensureI18nAvailable(appType, authRef, BASIC_LANGUAGES);
  const result = await appPost(appType, '/query/appI18n/addI18nBinding.json', {
    targetType: options.targetType || 'page',
    catalog1: formUuid,
    i18nKeyList: i18nKeys.join(','),
    ...(options.catalog2 ? { catalog2: options.catalog2 } : {}),
  }, authRef);
  assertSuccess(result, '绑定多语言词条');
  await verifyWrite(appType, 'binding', () => readAll(page => queryI18nItems(appType, {
    formUuid, targetType: options.targetType || 'page', catalog2: options.catalog2, page, size: 100, textFormat: 'all',
  }, authRef)), value => i18nKeys.every(key => value.some(item => item.i18nKey === key)),
  ['list', appType, '--form-uuid', formUuid, '--target-type', options.targetType || 'page']);
  return { success: true, appType, formUuid, i18nKeys, content: result.content, readbackVerified: true };
}

async function upsertI18nItem(appType, input = {}, authRef = getAuthRef()) {
  const item = normalizeI18nItem(input);
  await ensureI18nAvailable(appType, authRef, Object.keys(item.i18nText));
  const params = {
    i18nKey: item.i18nKey,
    i18nText: JSON.stringify(item.i18nText),
  };
  if (item.textFormat && item.textFormat !== 'plain') {
    params.textFormat = item.textFormat;
  }

  const result = await appPost(appType, '/query/appI18n/createOrUpdateI18nItem.json', params, authRef);
  assertSuccess(result, '保存多语言词条');
  const verifyFormat = ['html', 'asl', 'image'].includes(item.textFormat);
  await verifyWrite(appType, item.i18nKey, async () => ({ value: await getI18nItem(appType, item.i18nKey, authRef),
    formats: verifyFormat ? await readAll(page => queryI18nItems(appType, { page, size: 100, textFormat: item.textFormat }, authRef)) : [] }),
  ({ value, formats }) => Object.entries(item.i18nText).every(([tag, text]) => value?.i18nText?.[tag] === text)
      && (!verifyFormat || formats.some(value => value.i18nKey === item.i18nKey)),
  ['get', appType, item.i18nKey]);
  let binding = null;
  if (input.bind || input.formUuid || input.catalog1) {
    binding = await bindI18nKeys(appType, {
      formUuid: input.bind || input.formUuid || input.catalog1,
      targetType: input.targetType,
      catalog2: input.catalog2,
      i18nKeys: [item.i18nKey],
    }, authRef);
  }

  return {
    success: true,
    appType,
    ...item,
    content: result.content,
    binding,
    readbackVerified: true,
  };
}

async function batchUpsertI18nItems(appType, items = [], authRef = getAuthRef()) {
  if (!Array.isArray(items) || !items.length || items.length > 1000) { throw problem('I18N_BATCH_INVALID'); }
  const normalized = items.map(normalizeI18nItem);
  if (new Set(normalized.map(item => item.i18nKey)).size !== normalized.length) { throw problem('I18N_DUPLICATE_KEY'); }
  await ensureI18nAvailable(appType, authRef, normalized.flatMap(item => Object.keys(item.i18nText)));
  const results = [];
  try {
    // createOrUpdate preserves existing languages and formats; batchCreate is insert-only on the platform.
    for (const item of normalized) { results.push(await upsertI18nItem(appType, item, authRef)); }
  } catch (error) {
    error.details = { ...error.details, partial: results.length > 0, retrySafe: false,
      residual: { completedKeys: results.map(item => item.i18nKey) } };
    throw error;
  }
  return { success: true, appType, count: results.length, results, readbackVerified: true };
}

async function deleteI18nItem(appType, i18nKey, authRef = getAuthRef()) {
  await ensureI18nAvailable(appType, authRef);
  const result = await appPost(appType, '/query/appI18n/deleteI18nItem.json', {
    i18nKey: validateI18nKey(i18nKey),
  }, authRef);
  assertSuccess(result, '删除多语言词条');
  await verifyWrite(appType, i18nKey, () => getI18nItem(appType, i18nKey, authRef),
    value => value === null, ['get', appType, i18nKey]);
  return { success: true, appType, i18nKey, content: result.content, readbackVerified: true };
}

async function translateText(appType, options = {}, authRef = getAuthRef()) {
  await ensureI18nAvailable(appType, authRef);
  const sourceLanguage = normalizeLanguageTag(options.source || options.sourceLanguage || 'zh_CN');
  const targetLanguageList = unique(splitList(options.targets || options.targetLanguageList)).map(normalizeLanguageTag);
  const sourceText = options.text || options.sourceText;
  if (!sourceText) {
    throw new Error('缺少待翻译文案，请提供 --text');
  }
  if (targetLanguageList.length === 0) {
    throw new Error('缺少目标语言，请提供 --targets');
  }

  const result = await appPost(appType, '/query/appI18n/translateMultiLang.json', {
    sourceText,
    sourceLanguage,
    textFormat: options.textFormat || options.format || 'plain',
    targetLanguageList: JSON.stringify(targetLanguageList),
  }, authRef);
  return {
    success: true,
    appType,
    sourceLanguage,
    targetLanguageList,
    translations: unwrapContent(result, '翻译文案'),
  };
}

async function translateAllItems(appType, targetLanguage, authRef = getAuthRef()) {
  await ensureI18nAvailable(appType, authRef);
  const target = normalizeLanguageTag(targetLanguage);
  if (!target) {
    throw new Error('缺少目标语言');
  }
  const result = await appPost(appType, '/query/appI18n/translateAllItems.json', {
    targetLanguage: target,
  }, authRef);
  assertSuccess(result, `一键翻译 ${target}`);
  return { success: true, appType, targetLanguage: target, content: result.content, stage: 'submitted', translationVerified: false };
}


async function run(args = []) {
  return require('./cli')(module.exports).run(args);
}

module.exports = {
  SYSTEM_LANGUAGES, USAGE, appGet, appPost, assertSuccess, batchUpsertI18nItems, bindI18nKeys,
  buildLanguageConfig, checkAppI18nUpgraded, checkI18nAbility, deleteI18nItem, ensureI18nAvailable,
  fail, getAuthRef, getI18nItem, getLanguageConfig, getOverview, getTranslationStatus,
  listExtendLanguages, normalizeI18nItem, normalizeLanguageTag, parseCliOptions, printJson,
  queryI18nItems, run, splitList, translateAllItems, translateText, unique,
  unwrapContent, updateLanguageConfig, upgradeAppI18n, upsertI18nItem,
};
