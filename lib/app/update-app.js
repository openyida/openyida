/**
 * update-app.js - 更新宜搭应用信息
 *
 * 用法：openyida update-app <appType> --name "新名称" [--theme-file ./theme.css] [--nav-theme light] [--logo-source appIcon] [--layout side]
 */

'use strict';

const querystring = require('querystring');
const { fetchCurrentApp, resolveAppThemeState, fetchAppRuntimeContext, resolveRuntimeThemeState,
  readRuntimeThemeVerification } = require('./app-theme-state');
const {
  httpPost,
  requestWithAutoLogin,
} = require('../core/utils');
const { createAuthRef } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { redactSensitive } = require('../core/redact');
const { buildYidaI18n } = require('../core/yida-i18n');
const { throwCommandError, throwUsage } = require('../core/command-errors');
const { assertAppThemeKey } = require('./theme-presets');
const {
  buildCustomThemeStyle,
  normalizeCssColorToHex,
  normalizeThemeColor,
  readThemeCssFile,
  uploadCustomThemeFile,
} = require('./custom-theme');

const SUPPORTED_NAV_THEMES = ['light', 'dark', 'white', 'gray'];
const SUPPORTED_LOGO_SOURCES = ['appIcon', 'customImage'];
const SUPPORTED_LAYOUT_DIRECTIONS = ['side', 'top', 'l_shape'];
const LEGACY_LAYOUT_DIRECTION_MAP = {
  slide: 'side',
  ver: 'side',
  hoz: 'top',
};
const APP_ICON_VALUE_SEPARATOR = '%%';
const DEFAULT_APP_ICON_NAME = 'xian-yingyong';

function isImageAppIcon(icon) {
  return /^(https?:)?\/\//.test(String(icon || '')) || /^data:image\//.test(String(icon || ''));
}

/** 与新版 ThemeNavSetting 一致：系统图标跟随主题色，图片图标保持原值。 */
function syncSystemIconColor(icon, themeColor) {
  const currentIcon = String(icon || '');
  if (isImageAppIcon(currentIcon)) {return currentIcon;}
  const [iconName = DEFAULT_APP_ICON_NAME] = currentIcon.split(APP_ICON_VALUE_SEPARATOR);
  const iconColor = normalizeCssColorToHex(themeColor);
  if (!iconColor) {
    throw new Error(`应用主题色无法转换为图标颜色: ${themeColor}`);
  }
  return `${iconName || DEFAULT_APP_ICON_NAME}${APP_ICON_VALUE_SEPARATOR}${iconColor}`;
}

function resolveAppIcon(params, currentApp) {
  const currentIcon = currentApp.icon || currentApp.iconUrl || `${DEFAULT_APP_ICON_NAME}%%#0089FF`;
  let icon = currentIcon;
  if (params.icon) {
    icon = isImageAppIcon(params.icon)
      ? params.icon
      : `${String(params.icon).split(APP_ICON_VALUE_SEPARATOR)[0]}%%${params.iconColor || '#0089FF'}`;
  }
  return params.themeFile && params.themeColor
    ? syncSystemIconColor(icon, params.themeColor)
    : icon;
}

/**
 * 解析命令行参数
 * @param {string[]} args 命令行参数
 * @returns {Object} 解析后的参数对象
 */
function parseArgs(args) {
  const result = {
    appType: null,
    name: null,
    desc: null,
    icon: null,
    iconColor: null,
    colour: null,
    themeColor: null,
    themeFile: null,
    customThemeStyle: null,
    confirmLegacyAppStyle: false,
    disableCustomTheme: false,
    navTheme: null,
    logoSource: null,
    layoutDirection: null,
    hideAppNav: null,
  };

  // 第一个参数是 appType
  if (args.length < 1) {
    return result;
  }
  result.appType = args[0];
  if (args.includes('--hide-app-nav') && args.includes('--show-app-nav')) {
    throwCommandError(t('cli_argument.invalid', '--hide-app-nav / --show-app-nav'), { code: 'CLI_INVALID_ARGUMENTS' });
  }

  // 解析选项参数
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    const nextArg = args[i + 1];
    if (!['--hide-app-nav', '--show-app-nav', '--confirm-legacy-app-style', '--disable-custom-theme'].includes(arg) &&
        (!nextArg || nextArg.startsWith('--') || ['-n', '-d'].includes(nextArg))) {
      throwCommandError(t('cli_argument.invalid', arg), { code: 'CLI_INVALID_ARGUMENTS' });
    }

    switch (arg) {
      case '--name':
      case '-n':
        if (nextArg) {
          result.name = nextArg;
          i++;
        }
        break;
      case '--desc':
      case '-d':
        if (nextArg) {
          result.desc = nextArg;
          i++;
        }
        break;
      case '--icon':
        if (nextArg) {
          result.icon = nextArg;
          i++;
        }
        break;
      case '--icon-color':
        if (nextArg) {
          result.iconColor = nextArg;
          i++;
        }
        break;
      case '--theme':
      case '--colour':
        if (nextArg) {
          result.colour = nextArg;
          i++;
        }
        break;
      case '--theme-color':
      case '--themeColor':
        if (nextArg) {
          result.themeColor = nextArg;
          i++;
        }
        break;
      case '--theme-file':
      case '--custom-theme-file':
        if (nextArg) {
          result.themeFile = nextArg;
          i++;
        }
        break;
      case '--nav-theme':
      case '--navTheme':
        if (nextArg) {
          result.navTheme = nextArg;
          i++;
        }
        break;
      case '--logo-source':
      case '--logoSource':
        if (nextArg) {
          result.logoSource = nextArg;
          i++;
        }
        break;
      case '--layout':
      case '--layout-direction':
      case '--layoutDirection':
        if (nextArg) {
          result.layoutDirection = nextArg;
          i++;
        }
        break;
      case '--confirm-legacy-app-style':
        result.confirmLegacyAppStyle = true;
        break;
      case '--disable-custom-theme':
        result.disableCustomTheme = true;
        break;
      case '--hide-app-nav':
        result.hideAppNav = 'y';
        break;
      case '--show-app-nav':
        result.hideAppNav = 'n';
        break;
      default:
        throwCommandError(t('cli_argument.invalid', arg), { code: 'CLI_INVALID_ARGUMENTS' });
    }
  }

  assertCustomThemeOptions(result);
  return result;
}

/**
 * 打印使用帮助
 */
function printUsage() {
  const { usage } = require('../core/chalk');
  usage(t('update_app.usage'), t('update_app.example'));
  process.stderr.write(`  ${t('update_app.options')}\n`);
}

function hasShellUpdate(params) {
  return !!(
    params.desc ||
    params.icon ||
    params.colour ||
    params.themeColor ||
    params.themeFile ||
    params.disableCustomTheme ||
    params.navTheme ||
    params.logoSource ||
    params.layoutDirection ||
    (params.hideAppNav !== null && params.hideAppNav !== undefined)
  );
}

function assertNavTheme(navTheme) {
  if (!navTheme || SUPPORTED_NAV_THEMES.includes(navTheme)) {return;}
  throw new Error(`Unsupported nav theme: ${navTheme}. Use one of: ${SUPPORTED_NAV_THEMES.join(', ')}.`);
}

function assertLogoSource(logoSource) {
  if (!logoSource || SUPPORTED_LOGO_SOURCES.includes(logoSource)) {return;}
  throw new Error(`Unsupported logo source: ${logoSource}. Use one of: ${SUPPORTED_LOGO_SOURCES.join(', ')}.`);
}

function normalizeLayoutDirection(layoutDirection) {
  if (!layoutDirection) {return null;}
  const normalized = LEGACY_LAYOUT_DIRECTION_MAP[layoutDirection] || layoutDirection;
  if (!SUPPORTED_LAYOUT_DIRECTIONS.includes(normalized)) {
    throw new Error(`Unsupported layout direction: ${layoutDirection}. Use one of: ${SUPPORTED_LAYOUT_DIRECTIONS.join(', ')}.`);
  }
  return normalized;
}

/** 与 yc-utils 的应用配置归一化一致；不应用详情页 Shell 的 top_fold 覆盖。 */
function normalizeStoredLayoutDirection(layoutDirection, navType) {
  if (SUPPORTED_LAYOUT_DIRECTIONS.includes(layoutDirection)) {return layoutDirection;}
  if (layoutDirection === 'hoz') {return navType === 'top_side' ? 'l_shape' : 'top';}
  if (layoutDirection === 'ver') {return 'side';}
  if (navType === 'top_fold') {return 'top';}
  if (navType === 'top_side') {return 'l_shape';}
  return 'side';
}

/** 保存协议跟随应用实际主题能力；缺失运行态字段时保留既有保存行为。 */
function isLegacyNavigation(app) {
  return pickAppField(app, 'appThemeEnable', 'APP_THEME_ENABLE') === 'n' ||
    pickAppField(app, 'appThemeMode', 'APP_THEME_MODE') === 'legacy';
}

/** 旧 Shell 的布局协议与新版布局不同；保留已有旧值，不反写 navType。 */
function resolveSavedLayoutDirection(layoutDirection, navType, app, explicit = false) {
  if (!isLegacyNavigation(app)) {
    return explicit ? normalizeLayoutDirection(layoutDirection) : normalizeStoredLayoutDirection(layoutDirection, navType);
  }
  if (['slide', 'ver', 'hoz'].includes(layoutDirection)) {return layoutDirection;}
  const layout = explicit ? normalizeLayoutDirection(layoutDirection) : normalizeStoredLayoutDirection(layoutDirection, navType);
  return { side: 'ver', top: 'hoz', l_shape: 'ver' }[layout];
}

/** 旧导航没有白/灰独立风格，降级到已有浅色；不改应用品牌色和自定义 CSS。 */
function resolveSavedNavTheme(navTheme, app) {
  return isLegacyNavigation(app) && ['white', 'gray'].includes(navTheme) ? 'light' : navTheme;
}

function pickAppField(currentApp, fieldName, configName) {
  if (currentApp[fieldName] !== undefined && currentApp[fieldName] !== null) {
    return currentApp[fieldName];
  }
  return currentApp.config && currentApp.config[configName];
}

function mergeOwners(owners) {
  if (typeof owners === 'string') {return owners;}
  if (!Array.isArray(owners)) {return '';}
  return owners
    .map((owner) => owner && (owner.emplId || owner.userId || owner.key))
    .filter(Boolean)
    .join(',');
}

function serializeCustomThemeStyle(value) {
  if (!value) {return null;}
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function pickText(value, fallback) {
  if (!value) {return fallback || '';}
  if (typeof value === 'string') {return value;}
  return value.zh_CN || value.value || value.en_US || fallback || '';
}

function normalizeI18nJson(value, fallback, options = {}) {
  if (typeof value === 'string' && options.parseJson !== false) {
    try {
      const parsed = JSON.parse(value);
      if (parsed === null || typeof parsed === 'object') {return JSON.stringify(parsed);}
    } catch { /* Plain display text. */ }
  }
  if (value && typeof value === 'object') {
    return JSON.stringify(value);
  }
  const text = value || fallback || '';
  return JSON.stringify(buildYidaI18n(text, {
    en_US: text,
    ja_JP: text,
  }, options));
}

function buildUpdateAppNamePostData(params, authRef) {
  const postDataObj = {
    _csrf_token: authRef.csrfToken,
    _locale_time_zone_offset: '28800000',
    appType: params.appType,
  };

  if (params.name) {
    postDataObj.appName = JSON.stringify(buildYidaI18n(params.name, {
      en_US: params.name,
      ja_JP: params.name,
    }, { includePureEn: true }));
  }

  return postDataObj;
}

function metadataValue(value) {
  if (typeof value === 'string' && (/^\s*[[{"]/.test(value) || value.trim() === 'null')) {
    try {return JSON.parse(value);} catch {return value;}
  }
  return value;
}

function sameValue(left, right) {
  if (left === right) {return true;}
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Array.isArray(left) !== Array.isArray(right)) {return false;}
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

function sameMetadata(expected, actual) {
  const before = metadataValue(expected);
  const after = metadataValue(actual);
  return typeof before === 'string' ? pickText(after, '') === before : sameValue(before, after);
}

function validAppName(value) {
  const name = metadataValue(value);
  if (typeof name === 'string') {return !!name.trim() && name.trim() !== 'null' && !/^\s*[[{]/.test(name);}
  return !!name && !Array.isArray(name) && typeof name === 'object' &&
    Object.entries(name).some(([key, text]) => (key === 'key' || /^[a-z]{2}_[A-Z]{2}$/.test(key) || key === 'pureEn_US') &&
      typeof text === 'string' && !!text.trim());
}

function assertCurrentAppName(params, app) {
  if (params.name && !validAppName(params.name)) {
    throwUsage(t('update_app.invalid_current_name'), t('update_app.usage'));
  }
  if (params.name || validAppName(app.appName)) {return;}
  throwCommandError(t('update_app.invalid_current_name'), {
    code: 'APP_NAME_REPAIR_REQUIRED', details: { appType: params.appType,
      applicationSettingsWritten: false, nextAction: 'repair_app_name' },
  });
}

// Only the updateApp protocol fields are sent. The server merges unrecognised
// config keys from its existing record; do not flatten them into request args.
const EXTRA_SETTINGS = {
  reVersion: 'REVERSION', languageChangeUrl: 'LANGUAGECHANGEURL', needAnalysis: 'NEEDAYALYSIS',
  formLogo: 'FORMLOGO', consultants: 'CONSULTANTS', defaultConsultant: 'DEFAULT_CONSULTANT',
  shortUrl: 'SHORTURL', allowExternalAddressBook: 'ALLOW_EXTERNAL_ADDRESS_BOOK',
  newAllowExternalAddressBook: 'NEW_ALLOW_EXTERNAL_ADDRESS_BOOK',
  pcMarketingPage: 'PC_MARKETING_PAGE', mobileMarketingPage: 'MOBILE_MARKETING_PAGE',
  categoryId: 'APP_CATEGORY',
};

function preserveUpdateSettings(payload, params, app) {
  const existing = {};
  preserveBasicSettings(existing, app);
  // The API exposes a defaulted Boolean even when SHOWAPPTITLE is absent.
  // Preserve its stored representation rather than persisting a derived default.
  if (typeof app.showAppTitle === 'boolean' && !Object.hasOwn(app.config || {}, 'SHOWAPPTITLE')) {
    delete payload.showAppTitle;
  }
  for (const [field, value] of Object.entries(existing)) {
    if (['icon', 'iconUrl'].includes(field) && (params.icon || params.themeFile)) {continue;}
    if (['colour', 'themeColor'].includes(field) && (params.colour || params.themeColor || params.customThemeStyle)) {continue;}
    if (params[field] === undefined || params[field] === null || params[field] === '') {
      // Theme operations retain their established navigation migration rules.
      if (['navTheme', 'layoutDirection'].includes(field) && !params.desc) {continue;}
      payload[field] = value;
    }
  }
  for (const [field, key] of Object.entries(EXTRA_SETTINGS)) {
    const value = pickAppField(app, field, key);
    if (value !== undefined && value !== null) {payload[field] = value;}
  }
  for (const field of ['appGroupId', 'aecpAppType', 'subCorpId', 'componentContain', 'componentConfig', 'appDeptId']) {
    if (app[field] !== undefined && app[field] !== null) {
      payload[field] = typeof app[field] === 'object' ? JSON.stringify(app[field]) : app[field];
    }
  }
  for (const [field, idField] of Object.entries({ mainManagers: 'managerIdList', dataManagers: 'dataManagerUserIdList',
    devManagers: 'devManagerUserIdList', mainRoleManagers: 'mainRoleManagerIdList',
    devRoleManagers: 'devRoleManagerIdList', dataRoleManagers: 'dataRoleManagerIdList' })) {
    if (typeof app[idField] === 'string') {payload[field] = app[idField];}
    else if (field.endsWith('RoleManagers') && app[field]) {
      payload[field] = Array.isArray(app[field]) ? app[field].map(role => role.roleId || role.id || role.key).filter(Boolean).join(',') : app[field];
    }
  }
}

function metadataVerification(params, before, actual, expected) {
  const fields = ['appName', 'description'];
  const checks = Object.fromEntries(fields.filter(field => Object.hasOwn(expected, field))
    .map(field => [field, sameMetadata(expected[field], actual[field])]));
  if (params.name) {checks.appName = pickText(metadataValue(actual.appName), '') === params.name;}
  if (params.desc) {checks.description = pickText(metadataValue(actual.description), '') === params.desc;}
  // Preserve every pre-existing config key except those explicitly requested.
  if (params.desc) {
    const changedConfig = new Set();
    const requestedKeys = { colour: params.colour === 'custom' ? ['COLOUR'] : ['COLOUR', 'THEME_COLOR', 'CUSTOM_THEME_STYLE'],
      themeColor: ['COLOUR', 'THEME_COLOR'], themeFile: ['COLOUR', 'THEME_COLOR', 'CUSTOM_THEME_STYLE'],
      customThemeStyle: ['COLOUR', 'CUSTOM_THEME_STYLE'], navTheme: ['NAV_THEME', 'NAVTHEME'],
      layoutDirection: ['LAY_OUT_DIRECTION'], hideAppNav: ['HIDE_APP_NAV'], logoSource: ['LOGO_SOURCE'] };
    for (const [field, keys] of Object.entries(requestedKeys)) {
      if (params[field]) {keys.forEach(key => changedConfig.add(key));}
    }
    checks.settings = Object.entries(before.config || {}).filter(([key]) => !changedConfig.has(key)).every(([key, value]) =>
      sameValue(value, actual.config?.[key]));
    for (const field of ['icon', 'iconUrl', 'showAppTitle', 'appGroupId', 'managers', 'mainManagers', 'dataManagers', 'devManagers',
      'managerIdList', 'dataManagerUserIdList', 'devManagerUserIdList', 'mainRoleManagerIdList',
      'dataRoleManagerIdList', 'devRoleManagerIdList', 'componentContain', 'componentConfig', 'subCorpId']) {
      if (['icon', 'iconUrl'].includes(field) && (params.icon || params.themeFile)) {continue;}
      if (Object.hasOwn(before, field)) {checks[field] = sameValue(before[field], actual[field]);}
    }
  }
  return { verified: Object.values(checks).every(Boolean), checks,
    expected: Object.fromEntries(fields.filter(field => Object.hasOwn(expected, field)).map(field => [field, metadataValue(expected[field])])),
    actual: Object.fromEntries(fields.map(field => [field, metadataValue(actual[field])])) };
}

function assertCustomThemeOptions(params) {
  const otherUpdates = ['name', 'desc', 'icon', 'iconColor', 'colour', 'themeColor', 'themeFile',
    'customThemeStyle', 'navTheme', 'logoSource', 'layoutDirection'];
  if (params.disableCustomTheme && (otherUpdates.some(key => params[key]) ||
      (params.hideAppNav !== null && params.hideAppNav !== undefined))) {
    throwCommandError(t('update_app.disable_theme_conflict'), { code: 'CLI_INVALID_ARGUMENTS' });
  }
}

function disabledCustomThemeStyle(rawStyle) {
  let style = rawStyle;
  if (typeof style === 'string') {
    try {style = JSON.parse(style);} catch (_) {style = null;}
  }
  if (!style || Array.isArray(style) || typeof style !== 'object' ||
      typeof style.cssUrl !== 'string' || !style.cssUrl.trim()) {
    throwCommandError(t('update_app.custom_theme_config_invalid'), { code: 'APP_CUSTOM_THEME_CONFIG_INVALID' });
  }
  return JSON.stringify({ ...style, enabled: false, iframePropagation: false });
}

// A disable operation preserves the exact latest basic settings, including empty values.
function preserveBasicSettings(payload, app) {
  const configKeys = {
    colour: 'COLOUR', themeColor: 'THEME_COLOR', mode: 'APPMODE', type: 'APPTYPE', navLayout: 'NAVLAYOUT',
    layoutDirection: 'LAY_OUT_DIRECTION', navType: 'NAVTYPE', navTheme: 'NAV_THEME', homepageLogo: 'HOMEPAGELOGO',
    logoSource: 'LOGO_SOURCE', logoLink: 'LOGOLINK', systemLink: 'SYSTEMLINK', showAppTitle: 'SHOWAPPTITLE',
    showIcon: 'SHOWICON', showNav: 'SHOWNAV', showCrumb: 'SHOWCRUMB', showAppCenter: 'SHOWAPPCENTER',
    deviceType: 'DEVICETYPE', detailLayout: 'DETAIL_LAYOUT', procOperateRecordLayout: 'PROC_OPERATERECORD_LAYOUT',
    navigation: 'NAVIGATION', pageHeader: 'PAGEHEADER', pageFooter: 'PAGEFOOTER',
    addWaterMark: 'ADDWATERMARK', sentryMode: 'SENTRY_MODE', hideAppNav: 'HIDE_APP_NAV',
  };
  for (const [field, key] of Object.entries(configKeys)) {
    const value = field === 'showAppTitle' && typeof app.showAppTitle === 'boolean'
      ? app.config?.[key] : pickAppField(app, field, key);
    if (value !== undefined && value !== null) {payload[field] = value;}
    else {delete payload[field];}
  }
  for (const field of ['icon', 'iconUrl']) {
    if (app[field] !== undefined && app[field] !== null) {payload[field] = app[field];}
  }
}

function requireAppStyleConfirmation(params, app, runtime) {
  const theme = resolveRuntimeThemeState(runtime);
  if (theme.mode !== 'modern' && params.confirmLegacyAppStyle !== true) {
    const storedMode = pickAppField(app, 'appThemeMode', 'APP_THEME_MODE');
    throwCommandError(t('update_app.legacy_style_confirm_required'), {
      code: 'LEGACY_APP_CUSTOM_THEME_CONFIRMATION_REQUIRED',
      details: { appType: params.appType, applicationSettingsWritten: false,
        themeCapability: theme.mode, storedThemeMode: typeof storedMode === 'string' ? storedMode : null,
        nextAction: 'ask_user_for_application_style_injection' },
    });
  }
}

async function checkAppStyleInjection(params, authRef) {
  // Validate the appType and login snapshot before writing app-level CSS.
  // Never open /admin or follow a browser login redirect to validate an API write.
  const app = await fetchCurrentApp(params.appType, authRef, true);
  const runtime = await fetchAppRuntimeContext(params.appType, authRef);
  requireAppStyleConfirmation(params, app, runtime);
  assertCurrentAppName(params, app);
}

function buildUpdateAppPostData(params, currentApp = {}, authRef) {
  assertCustomThemeOptions(params);
  assertAppThemeKey(params.colour);
  if (params.colour && params.colour !== 'custom' && (params.themeFile || params.customThemeStyle || params.themeColor)) {
    throw new Error(t('update_app.theme_preset_conflict'));
  }
  const appName = params.name || pickText(currentApp.appName, '');
  const description = params.desc || pickText(currentApp.description, '');
  const icon = resolveAppIcon(params, currentApp);

  const currentThemeColor = pickAppField(currentApp, 'themeColor', 'THEME_COLOR');
  const currentCustomThemeStyle = pickAppField(currentApp, 'customThemeStyle', 'CUSTOM_THEME_STYLE');
  const addWaterMark = pickAppField(currentApp, 'addWaterMark', 'ADDWATERMARK');
  const sentryMode = pickAppField(currentApp, 'sentryMode', 'SENTRY_MODE');
  const currentNavType = currentApp.navType || (currentApp.config && currentApp.config.NAVTYPE);
  const currentLayoutDirection = currentApp.layoutDirection || (currentApp.config && currentApp.config.LAY_OUT_DIRECTION);
  const currentNavTheme = currentApp.navTheme || (currentApp.config && currentApp.config.NAV_THEME);
  if (params.colour === 'custom' && !params.themeColor && !currentThemeColor) {
    throw new Error(t('update_app.custom_theme_color_required'));
  }
  const postDataObj = {
    _csrf_token: authRef.csrfToken,
    _locale_time_zone_offset: '28800000',
    appType: params.appType,
    appKey: params.appType,
    appName: params.name
      ? normalizeI18nJson(params.name, appName, { includePureEn: true, parseJson: false })
      : normalizeI18nJson(currentApp.appName, appName, { includePureEn: true }),
    description: params.desc
      ? normalizeI18nJson(params.desc, description, { parseJson: false })
      : currentApp.description === null ? 'null' : normalizeI18nJson(currentApp.description, description),
    icon,
    iconUrl: icon,
    colour: params.customThemeStyle || params.themeColor
      ? 'custom'
      : (params.colour || currentApp.colour || (currentApp.config && currentApp.config.COLOUR) || (currentThemeColor ? 'custom' : 'deepBlue')),
    // updateApp 的报错文案叫 appMode，但实际接受的请求字段是 mode。
    mode: currentApp.mode || (currentApp.config && currentApp.config.APPMODE) || 'normal',
    type: currentApp.type || (currentApp.config && currentApp.config.APPTYPE) || 'single',
    navLayout: currentApp.navLayout || (currentApp.config && currentApp.config.NAVLAYOUT) || 'auto',
    layoutDirection: resolveSavedLayoutDirection(
      params.layoutDirection || currentLayoutDirection, currentNavType, currentApp, !!params.layoutDirection),
    homepageLogo: currentApp.homepageLogo || (currentApp.config && currentApp.config.HOMEPAGELOGO) || '',
    logoSource: params.logoSource || currentApp.logoSource || (currentApp.config && currentApp.config.LOGO_SOURCE) || 'appIcon',
    logoLink: currentApp.logoLink || (currentApp.config && currentApp.config.LOGOLINK) || '',
    systemLink: currentApp.systemLink || (currentApp.config && currentApp.config.SYSTEMLINK) || '',
    showAppTitle: currentApp.showAppTitle || (currentApp.config && currentApp.config.SHOWAPPTITLE) || '',
    mainManagers: mergeOwners(
      Array.isArray(currentApp.managers) && currentApp.managers.length
        ? currentApp.managers
        : currentApp.mainManagers
    ),
    dataManagers: mergeOwners(currentApp.dataManagers),
    devManagers: mergeOwners(currentApp.devManagers),
    showIcon: currentApp.showIcon || (currentApp.config && currentApp.config.SHOWICON) || 'n',
    showNav: currentApp.showNav || (currentApp.config && currentApp.config.SHOWNAV) || 'y',
    showCrumb: currentApp.showCrumb || (currentApp.config && currentApp.config.SHOWCRUMB) || 'y',
    showAppCenter: currentApp.showAppCenter || (currentApp.config && currentApp.config.SHOWAPPCENTER) || 'n',
    deviceType: currentApp.deviceType || (currentApp.config && currentApp.config.DEVICETYPE) || 'web,mobile',
    detailLayout: currentApp.detailLayout || (currentApp.config && currentApp.config.DETAIL_LAYOUT) || 'vertical',
    procOperateRecordLayout: currentApp.procOperateRecordLayout || (currentApp.config && currentApp.config.PROC_OPERATERECORD_LAYOUT) || 'merge',
    navigation: currentApp.navigation || (currentApp.config && currentApp.config.NAVIGATION) || 'TODO,DONE,SUBMIT',
    pageHeader: currentApp.pageHeader || '',
    pageFooter: currentApp.pageFooter || '',
  };

  // ThemeNavSetting 保存现有 navType；新布局由 layoutDirection 控制，不反写或补造旧字段。
  if (currentNavType) {postDataObj.navType = currentNavType;}
  if (params.disableCustomTheme && !params.layoutDirection) {
    if (currentLayoutDirection) {postDataObj.layoutDirection = currentLayoutDirection;}
    else {delete postDataObj.layoutDirection;}
  }
  const navTheme = params.disableCustomTheme && !params.navTheme
    ? currentNavTheme : resolveSavedNavTheme(params.navTheme || currentNavTheme, currentApp);
  if (navTheme) {postDataObj.navTheme = navTheme;}
  if (addWaterMark !== undefined && addWaterMark !== null) {
    postDataObj.addWaterMark = addWaterMark;
  }
  if (sentryMode !== undefined && sentryMode !== null) {
    postDataObj.sentryMode = sentryMode;
  }
  if (params.hideAppNav !== null && params.hideAppNav !== undefined) {
    postDataObj.hideAppNav = params.hideAppNav;
  } else {
    const hideAppNav = pickAppField(currentApp, 'hideAppNav', 'HIDE_APP_NAV');
    if (hideAppNav !== undefined && hideAppNav !== null) {
      postDataObj.hideAppNav = hideAppNav;
    }
  }
  if (params.themeColor) {
    postDataObj.themeColor = params.themeColor;
  } else if (params.colour && params.colour !== 'custom') {
    postDataObj.themeColor = '';
  } else if (currentThemeColor !== undefined && currentThemeColor !== null) {
    postDataObj.themeColor = currentThemeColor;
  }

  preserveUpdateSettings(postDataObj, params, currentApp);
  if (params.disableCustomTheme) {
    preserveBasicSettings(postDataObj, currentApp);
    postDataObj.customThemeStyle = disabledCustomThemeStyle(currentCustomThemeStyle);
  } else if (params.colour && params.colour !== 'custom' && !params.customThemeStyle) {
    // 切回平台预置主题时必须清空旧 CSS，避免 CUSTOM_THEME_STYLE 继续覆盖 colour。
    postDataObj.customThemeStyle = '';
  } else {
    const customThemeStyle = serializeCustomThemeStyle(params.customThemeStyle || currentCustomThemeStyle);
    if (customThemeStyle) {
      postDataObj.customThemeStyle = customThemeStyle;
    }
  }

  return postDataObj;
}

function getThemeSettings(app) {
  const rawStyle = pickAppField(app, 'customThemeStyle', 'CUSTOM_THEME_STYLE');
  let customThemeStyle = rawStyle || null;
  if (typeof customThemeStyle === 'string') {
    try { customThemeStyle = JSON.parse(customThemeStyle); } catch { /* Keep malformed data visible to verification. */ }
  }
  return {
    colour: pickAppField(app, 'colour', 'COLOUR') || '',
    themeColor: pickAppField(app, 'themeColor', 'THEME_COLOR') || '',
    customThemeStyle,
  };
}

function themeSettingsMatch(expected, actual) {
  const normalizeColor = (value) => value ? normalizeCssColorToHex(value) || value : '';
  if (expected.colour !== actual.colour || normalizeColor(expected.themeColor) !== normalizeColor(actual.themeColor)) {
    return false;
  }
  const expectedStyle = expected.customThemeStyle;
  const actualStyle = actual.customThemeStyle;
  if (!expectedStyle || !actualStyle || typeof expectedStyle !== 'object' || typeof actualStyle !== 'object') {
    return expectedStyle === actualStyle;
  }
  return ['enabled', 'iframePropagation'].every((key) => expectedStyle[key] === actualStyle[key]) &&
    ['cssUrl', 'cssFileName'].every((key) => (expectedStyle[key] || '') === (actualStyle[key] || ''));
}

function themeReadbackEvidence(params, details) {
  const operation = params.disableCustomTheme ? 'disable'
    : params.customThemeStyle ? 'bind_resource'
      : params.colour || params.themeColor ? 'update_theme' : 'preserve';
  return { ...details, scope: 'configuration_readback', operation, runtimeVerified: false };
}

/** Configuration completion is separate from rendering. */
function getThemeCompletion(params, currentApp, app, themeVerified, navigationVerified) {
  const before = resolveAppThemeState(currentApp);
  const theme = resolveAppThemeState(app);
  const operation = params.customThemeStyle ? 'application_css'
    : params.disableCustomTheme ? 'disable'
      : params.colour && params.colour !== 'custom' ? 'preset' : 'partial_update';
  const actual = getThemeSettings(app);
  const checks = {
    themeModeVerified: theme.mode !== 'unknown' && theme.mode === before.mode,
    settingsVerified: themeVerified === true,
    navigationVerified: navigationVerified === true,
  };
  if (operation === 'application_css') {
    checks.resourceBound = actual.colour === 'custom' && !!normalizeCssColorToHex(actual.themeColor) &&
      actual.customThemeStyle?.enabled === true &&
      typeof actual.customThemeStyle?.cssUrl === 'string' && !!actual.customThemeStyle.cssUrl.trim();
    // Legacy overlays require scope approval.
    if (theme.mode === 'legacy') {checks.legacyScopeConfirmed = params.confirmLegacyAppStyle === true;}
  }
  const complete = operation !== 'partial_update' && Object.values(checks).every(value => value === true);
  return { scope: 'configuration_readback', operation, mode: theme.mode, modeSource: theme.source,
    complete, status: complete ? 'complete' : operation === 'partial_update' ? 'partial' : 'incomplete',
    checks, missing: Object.keys(checks).filter(key => !checks[key]), runtimeVerified: false };
}

function noThemeUpload(appType) {
  return { requested: false, status: 'not_requested', uploadedThisRun: false, appType };
}

function themeFailureEvidence(themeUpload) {
  const uncertain = themeUpload.uploadedThisRun === true || themeUpload.status === 'unknown';
  return { themeUpload, runtimeVerification: { verified: false, status: 'not_checked' },
    ...(uncertain ? { target: { appType: themeUpload.appType }, retrySafe: false,
      sideEffectState: 'unknown', readbackAllowed: true } : {}),
  };
}

function getRequestedNavigationSettings(params, payload) {
  return Object.fromEntries(['navTheme', 'layoutDirection', 'hideAppNav', 'logoSource']
    .filter((name) => params[name] !== undefined && params[name] !== null && params[name] !== '')
    .map((name) => [name, payload[name]]));
}

function getNavigationSettings(app, fields, currentApp = app, rawLayout = false) {
  const configKeys = { navTheme: 'NAV_THEME', layoutDirection: 'LAY_OUT_DIRECTION', hideAppNav: 'HIDE_APP_NAV', logoSource: 'LOGO_SOURCE', navType: 'NAVTYPE', homepageLogo: 'HOMEPAGELOGO' };
  return Object.fromEntries(fields.map((name) => {
    let value = pickAppField(app, name, configKeys[name]);
    if (name === 'layoutDirection' && !rawLayout) {
      const navType = pickAppField(app, 'navType', 'NAVTYPE');
      // A missing response field is not evidence that the requested default was saved.
      value = isLegacyNavigation(currentApp)
        ? (value || null)
        : (value || navType ? normalizeStoredLayoutDirection(value, navType) : null);
    }
    return [name, value === undefined ? null : value];
  }));
}

/** updateApp 整包保存；读取最新配置后合并，并核验主题资源和本次请求的导航设置。 */
async function saveAppSettings(params, authRef) {
  assertCustomThemeOptions(params);
  if (params.customThemeStyle) {await checkAppStyleInjection(params, authRef);}
  const currentApp = await fetchCurrentApp(params.appType, authRef);
  assertCurrentAppName(params, currentApp);
  if (params.desc && (!currentApp.config || typeof currentApp.config !== 'object' || Array.isArray(currentApp.config) ||
      !pickAppField(currentApp, 'mode', 'APPMODE') || !pickAppField(currentApp, 'colour', 'COLOUR') ||
      !(currentApp.icon || currentApp.iconUrl))) {
    throwCommandError(t('update_app.settings_incomplete'), { code: 'APP_SETTINGS_INCOMPLETE',
      details: { appType: params.appType, applicationSettingsWritten: false } });
  }
  const payload = buildUpdateAppPostData(params, currentApp, authRef);
  const submittedFields = params.disableCustomTheme ? redactSensitive({
    customThemeStyle: JSON.parse(payload.customThemeStyle), colour: payload.colour, themeColor: payload.themeColor,
    navType: payload.navType, navTheme: payload.navTheme, layoutDirection: payload.layoutDirection,
    logoSource: payload.logoSource, homepageLogo: payload.homepageLogo,
  }) : (params.name || params.desc) ? { ...(params.name ? { name: params.name } : {}),
    ...(params.desc ? { desc: params.desc } : {}) } : undefined;
  let response;
  try {
    response = await requestWithAutoLogin((auth) => httpPost(
      auth.baseUrl,
      `/${params.appType}/query/app/updateApp.json?_api=Form.updateApp&_mock=false&_stamp=${Date.now()}`,
      querystring.stringify({ ...payload, _csrf_token: auth.csrfToken })
    ), authRef);
  } catch (error) {
    throwCommandError(error.message, { code: error.code || 'APP_SETTINGS_WRITE_UNCONFIRMED',
      details: { target: { appType: params.appType }, submittedFields,
        retrySafe: false, sideEffectState: 'unknown', readbackAllowed: true } });
  }
  if (!response || !response.success) { return submittedFields ? { ...response, submittedFields } : response; }

  const expected = getThemeSettings(payload);
  const verifyTheme = !!(params.colour || params.themeColor || params.customThemeStyle || params.disableCustomTheme || expected.themeColor || expected.customThemeStyle);
  const expectedNavigation = params.disableCustomTheme
    ? Object.fromEntries(['navType', 'navTheme', 'layoutDirection', 'hideAppNav', 'logoSource', 'homepageLogo']
      .filter(field => Object.hasOwn(payload, field)).map(field => [field, payload[field]]))
    : getRequestedNavigationSettings(params, payload);
  const navigationFields = Object.keys(expectedNavigation);
  const verifyMetadata = !!(params.name || params.desc);
  const expectedMetadata = { appName: params.name ? metadataValue(payload.appName) : metadataValue(currentApp.appName),
    ...(params.desc || Object.hasOwn(currentApp, 'description')
      ? { description: params.desc ? metadataValue(payload.description) : metadataValue(currentApp.description) } : {}) };
  if (!verifyTheme && !navigationFields.length && !verifyMetadata) {return response;}
  let actual;
  let actualApp = {};
  let actualNavigation;
  let readbackError;
  let themeVerified = !verifyTheme;
  let navigationVerified = !navigationFields.length;
  let metadata = { verified: !verifyMetadata };
  // 只重试查询，避免重复上传资源或用旧快照再次覆盖设置。
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) { await new Promise((resolve) => setTimeout(resolve, attempt * 250)); }
    try {
      const app = await fetchCurrentApp(params.appType, authRef);
      actualApp = app;
      actual = getThemeSettings(app);
      actualNavigation = getNavigationSettings(app, navigationFields, currentApp, params.disableCustomTheme);
      readbackError = undefined;
      themeVerified = !verifyTheme || themeSettingsMatch(expected, actual);
      navigationVerified = navigationFields.every((name) => expectedNavigation[name] === actualNavigation[name]);
      metadata = verifyMetadata ? metadataVerification(params, currentApp, app, expectedMetadata) : metadata;
      const themeCompletion = getThemeCompletion(params, currentApp, app, themeVerified, navigationVerified);
      if (themeVerified && navigationVerified && metadata.verified && (!params.customThemeStyle || themeCompletion.complete)) {
        return { ...response, themeCompletion,
          ...(verifyTheme ? { runtimeContextVerification: await readRuntimeThemeVerification(params.appType, authRef) } : {}),
          ...(verifyMetadata ? { metadataVerification: metadata } : {}),
          ...(submittedFields ? { submittedFields } : {}),
          ...(verifyTheme ? { themeVerification: themeReadbackEvidence(params, { verified: true, ...actual }) } : {}),
          ...(navigationFields.length ? { navigationVerification: { verified: true, ...actualNavigation } } : {}),
        };
      }
    } catch (error) {
      readbackError = error.message;
      themeVerified = !verifyTheme;
      navigationVerified = !navigationFields.length;
      if (verifyMetadata) {metadata = { ...metadata, verified: false, readbackError };}
    }
  }
  return {
    success: false,
    ...(verifyMetadata ? { metadataVerification: metadata, mutationAccepted: true, retrySafe: false,
      sideEffectState: 'unknown', readbackAllowed: true } : {}),
    themeCompletion: getThemeCompletion(params, currentApp, actualApp, themeVerified, navigationVerified),
    ...(submittedFields ? { submittedFields } : {}),
    errorCode: !metadata.verified ? 'APP_METADATA_NOT_PERSISTED' : !themeVerified ? 'APP_THEME_NOT_PERSISTED' : !navigationVerified
      ? 'APP_NAVIGATION_NOT_PERSISTED' : 'APP_THEME_CONFIGURATION_INCOMPLETE',
    errorMsg: t(!metadata.verified ? 'update_app.metadata_not_persisted' : !themeVerified ? 'update_app.theme_not_persisted' : !navigationVerified
      ? 'update_app.navigation_not_persisted' : 'update_app.theme_configuration_incomplete'),
    ...(verifyTheme ? { themeVerification: themeReadbackEvidence(params, themeVerified
      ? { verified: true, ...actual } : { verified: false, expected, actual, readbackError }) } : {}),
    ...(navigationFields.length ? { navigationVerification: navigationVerified
      ? { verified: true, ...actualNavigation }
      : { verified: false, expected: expectedNavigation, actual: actualNavigation, readbackError } } : {}),
  };
}

async function applyCustomThemeUpdate(appType, themeParams, authRef) {
  const params = {
    ...themeParams,
    appType,
    layoutDirection: normalizeLayoutDirection(themeParams.layoutDirection),
  };
  assertNavTheme(params.navTheme);
  assertLogoSource(params.logoSource);

  let themeUpload = { requested: true, status: 'not_started', uploadedThisRun: false, appType };
  try {
    assertCustomThemeOptions(params);
    await checkAppStyleInjection(params, authRef);
    readThemeCssFile(params.themeFile);
    // Lost responses leave upload state unknown.
    themeUpload = { ...themeUpload, status: 'unknown', uploadedThisRun: null };
    const uploadResponse = await requestWithAutoLogin(
      (auth) => uploadCustomThemeFile(appType, params.themeFile, auth),
      authRef
    );
    if (uploadResponse.themeUpload) {themeUpload = uploadResponse.themeUpload;}
    params.customThemeStyle = buildCustomThemeStyle(uploadResponse);
    params.themeColor = themeUpload.themeColor;
    return { ...await saveAppSettings(params, authRef), themeUpload };
  } catch (error) {
    throwCommandError(error.message, { code: error.code || 'APP_THEME_UPDATE_FAILED', exitCode: error.exitCode,
      details: { ...error.details, appType, uploadedResource: params.customThemeStyle,
        ...themeFailureEvidence(themeUpload), applicationSettingsVerified: false } });
  }
}

async function saveAppName(params, authRef) {
  const before = await fetchCurrentApp(params.appType, authRef);
  const submittedFields = { name: params.name };
  let response;
  try {
    response = await requestWithAutoLogin(auth => httpPost(auth.baseUrl,
      `/${params.appType}/query/app/updateAppName.json?_api=Form.updateAppName&_mock=false&_stamp=${Date.now()}`,
      querystring.stringify(buildUpdateAppNamePostData(params, auth))), authRef);
  } catch (error) {
    throwCommandError(error.message, { code: error.code || 'APP_METADATA_WRITE_UNCONFIRMED',
      details: { target: { appType: params.appType }, submittedFields,
        retrySafe: false, sideEffectState: 'unknown', readbackAllowed: true } });
  }
  if (!response?.success) {return { ...response, submittedFields };}
  let verification;
  const expected = { appName: metadataValue(buildUpdateAppNamePostData(params, authRef).appName),
    ...(Object.hasOwn(before, 'description') ? { description: metadataValue(before.description) } : {}) };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {await new Promise(resolve => setTimeout(resolve, attempt * 250));}
    try {
      const actual = await fetchCurrentApp(params.appType, authRef);
      verification = metadataVerification(params, before, actual, expected);
      if (verification.verified) {return { ...response, submittedFields, metadataVerification: verification };}
    } catch (error) {verification = { verified: false, expected, readbackError: error.message };}
  }
  return { success: false, errorCode: 'APP_NAME_NOT_PERSISTED',
    errorMsg: t('update_app.metadata_not_persisted'), submittedFields, metadataVerification: verification,
    mutationAccepted: true, retrySafe: false, sideEffectState: 'unknown', readbackAllowed: true };
}

async function run(args) {
  if ((args || []).includes('--help') || (args || []).includes('-h')) {
    printUsage();
    return;
  }
  const params = parseArgs(args || []);
  if (params.name !== null && !validAppName(params.name)) {
    throwUsage(t('update_app.invalid_current_name'), t('update_app.usage'));
  }

  // 验证必填参数
  const { c, banner, step, label, warn, success: chalkSuccess, result: chalkResult, error: chalkError } = require('../core/chalk');

  if (!params.appType) {
    chalkError(t('update_app.missing_app_type'), { exit: false });
    printUsage();
    throwUsage(t('update_app.missing_app_type'), t('update_app.usage'));
  }

  if (
    !params.name &&
    !params.desc &&
    !params.icon &&
    !params.colour &&
    !params.themeColor &&
    !params.themeFile &&
    !params.disableCustomTheme &&
    !params.navTheme &&
    !params.logoSource &&
    !params.layoutDirection &&
    params.hideAppNav === null
  ) {
    chalkError(t('update_app.missing_update_field'), { exit: false });
    printUsage();
    throwUsage(t('update_app.missing_update_field'), t('update_app.usage'));
  }
  assertCustomThemeOptions(params);
  assertAppThemeKey(params.colour);
  if (params.colour && params.colour !== 'custom' && (params.themeFile || params.themeColor)) {
    throw new Error(t('update_app.theme_preset_conflict'));
  }
  params.themeColor = normalizeThemeColor(params.themeColor);
  assertNavTheme(params.navTheme);
  assertLogoSource(params.logoSource);
  params.layoutDirection = normalizeLayoutDirection(params.layoutDirection);
  if (params.themeFile) {
    // 自定义主题文件是主色唯一来源，避免命令参数和 CSS token 漂移。
    params.themeColor = readThemeCssFile(params.themeFile).themeColor;
  }

  banner(t('update_app.title'));
  label('App', params.appType);
  if (params.name) {label('Name', params.name);}
  if (params.desc) {label('Desc', params.desc);}
  if (params.icon) {label('Icon', `${params.icon} ${c.dim}(${params.iconColor || '#0089FF'})${c.reset}`);}
  if (params.colour || params.themeColor || params.themeFile || params.navTheme || params.logoSource || params.layoutDirection) {
    label('Theme', `${params.colour || params.themeColor || '-'} / ${params.navTheme || '-'} / ${params.logoSource || '-'} / ${params.layoutDirection || '-'}`);
  }
  if (params.themeFile) {
    label('Theme CSS', params.themeFile);
  }
  if (params.hideAppNav !== null) {
    label('Hide App Nav', params.hideAppNav);
  }

  // Step 1: 读取登录态
  step(1, t('common.step_login', 1));
  const authRef = createAuthRef();
  chalkSuccess(t('common.login_ready', authRef.baseUrl));

  // Step 2: 更新应用
  step(2, t('update_app.step_update'));

  const shellUpdate = hasShellUpdate(params);
  if (params.layoutDirection) {
    warn(t('update_app.layout_notice'));
  }

  const response = params.themeFile ? await applyCustomThemeUpdate(params.appType, params, authRef)
    : shellUpdate ? await saveAppSettings(params, authRef) : await saveAppName(params, authRef);
  const themeUpload = params.themeFile ? response?.themeUpload : noThemeUpload(params.appType);
  if (themeUpload?.uploadedThisRun) {params.themeColor = themeUpload.themeColor;}

  // Verify the persisted resource before exposing success or a mutation receipt.
  const nameVerification = response?.success && params.name
    ? { verified: true, name: params.name } : undefined;

  // 输出结果
  if (response && response.success) {
    const details = [['appType', params.appType]];
    if (params.name) {details.push(['Name', params.name]);}
    chalkResult(true, t(params.disableCustomTheme ? 'update_app.custom_theme_disabled' : 'update_app.success'), details);

    console.log(JSON.stringify({
      success: true,
      appType: params.appType,
      themeVerification: response.themeVerification,
      themeCompletion: response.themeCompletion,
      runtimeContextVerification: response.runtimeContextVerification,
      themeUpload,
      nameVerification,
      metadataVerification: response.metadataVerification,
      submittedFields: response.submittedFields,
      navigationVerification: response.navigationVerification,
      runtimeVerification: { verified: false, status: 'not_checked' },
      updatedFields: {
        name: params.name || undefined,
        desc: params.desc || undefined,
        icon: params.icon || undefined,
        colour: params.colour || undefined,
        themeColor: params.themeColor || undefined,
        themeFile: params.themeFile || undefined,
        customThemeStyle: params.disableCustomTheme ? response.themeVerification.customThemeStyle : undefined,
        navTheme: params.navTheme || undefined,
        logoSource: params.logoSource || undefined,
        layoutDirection: params.layoutDirection || undefined,
        hideAppNav: params.hideAppNav === null ? undefined : params.hideAppNav,
      },
    }));
  } else {
    const errorMsg = response ? response.errorMsg || t('common.unknown_error') : t('common.request_failed');
    chalkResult(false, t('update_app.failed', errorMsg));
    console.log(JSON.stringify({ success: false, appType: params.appType, error: errorMsg,
      themeUpload,
      runtimeVerification: { verified: false, status: 'not_checked' },
      submittedFields: response && response.submittedFields,
      metadataVerification: response && response.metadataVerification,
      themeCompletion: response && response.themeCompletion,
      errorCode: response && response.errorCode, themeVerification: response && response.themeVerification,
      navigationVerification: response && response.navigationVerification }));
    throwCommandError(errorMsg, { code: response && response.errorCode,
      details: response && { ...(response.errorCode === 'APP_NAVIGATION_NOT_PERSISTED' ? response.navigationVerification : response.themeVerification),
        ...(response.metadataVerification ? { target: { appType: params.appType },
          metadataVerification: response.metadataVerification, submittedFields: response.submittedFields,
          mutationAccepted: response.mutationAccepted, retrySafe: response.retrySafe,
          sideEffectState: response.sideEffectState, readbackAllowed: response.readbackAllowed } : {}),
        themeCompletion: response.themeCompletion, ...themeFailureEvidence(themeUpload) } });
  }
}

module.exports = {
  fetchCurrentApp,
  getThemeSettings,
  getNavigationSettings,
  run,
  parseArgs,
  hasShellUpdate,
  buildUpdateAppNamePostData,
  buildUpdateAppPostData,
  normalizeThemeColor,
  assertNavTheme,
  assertLogoSource,
  normalizeLayoutDirection,
  syncSystemIconColor,
  applyCustomThemeUpdate,
  saveAppSettings,
};
