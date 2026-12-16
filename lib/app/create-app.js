/**
 * create-app.js - 宜搭应用创建命令
 *
 * 用法：openyida create-app "<appName>" [description] [icon] [iconColor] [--json]
 *       openyida create-app --name "<appName>" [--desc "<description>"] [--json]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const querystring = require('querystring');
const {
  httpPost,
  requestWithAutoLogin,
  detectRuntimeCapabilities,
} = require('../core/utils');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { buildApplicationEntryUrls, buildCreatedAppLinkPresentation } = require('./application-entry-urls');
const { buildYidaI18n, normalizeYidaLocale, resolveContentLocale } = require('../core/yida-i18n');
const { parseOpenOption, withBrowserHandoff } = require('../core/browser-handoff');
const { throwCommandError } = require('../core/command-errors');
const { isPermissionGuidanceError } = require('../core/permission-guidance');
const { resolveBuilderAiSource } = require('./builder-ai-source');
const { fetchCurrentApp, verifyCreatedAppTheme } = require('./app-theme-state');
const { APP_TAG: CODE_APP_TAG } = require('../code-workspace/code-app');

const DEFAULT_APP_OPTIONS = {
  iconColor: '#0089FF',
};

// 与 yida-next/src/components/IconSelect/Icon.js 保持一致。
const APP_ICON_NAMES = Object.freeze([
  'xian-xinwen',
  'xian-diqiu',
  'xian-zhengfu',
  'xian-qiche',
  'xian-yingyong',
  'xian-feiji',
  'xian-xueshimao',
  'xian-diannao',
  'xian-qiye',
  'xian-gongzuozheng',
  'xian-danju',
  'xian-gouwuche',
  'xian-shichang',
  'xian-xinyongka',
  'xian-jingli',
  'xian-huodong',
  'xian-falv',
  'xian-jiangbei',
  'xian-baogao',
  'xian-liucheng',
  'huoche',
  'chaxun',
  'shenbao',
  'daka',
]);

function selectRandomAppIcon(random = Math.random) {
  const index = Math.min(APP_ICON_NAMES.length - 1, Math.floor(random() * APP_ICON_NAMES.length));
  return APP_ICON_NAMES[Math.max(0, index)];
}

const INDUSTRY_APP_DEFAULTS = [
  {
    name: 'legal',
    pattern: /(律所|律师|法律|法务|合规|仲裁|知识产权|诉讼|legal|law\s*firm|lawyer)/i,
    options: {
      icon: 'xian-falv',
      iconColor: '#5C72FF',
    },
  },
  {
    name: 'tea-ecology',
    pattern: /(茶叶|茶园|茶业|茶庄|茶文化|农业|生态|环保|有机|健康|tea|agri|eco|green)/i,
    options: {
      icon: 'xian-diqiu',
      iconColor: '#00B853',
    },
  },
  {
    name: 'command-screen',
    pattern: /(数据大屏|大屏|实时监控|监测预警|预警系统|态势|指挥舱|水质|物联网|iot|screen|monitoring|command\s*center)/i,
    options: {
      icon: 'xian-baogao',
      iconColor: '#14A9FF',
    },
  },
  {
    name: 'professional-service',
    pattern: /(咨询|审计|会计|投顾|专业服务|企业服务|consulting|audit|advisory)/i,
    options: {
      icon: 'xian-qiye',
      iconColor: '#5C72FF',
    },
  },
];

function inferAppDefaults(appName, description) {
  const text = `${appName || ''} ${description || ''}`;
  const matched = INDUSTRY_APP_DEFAULTS.find((item) => item.pattern.test(text));
  return matched ? { industry: matched.name, ...matched.options } : { industry: 'default', ...DEFAULT_APP_OPTIONS };
}

// ── prd 文档更新 ──────────────────────────────────────

function findPrdFile() {
  let currentDir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const prdDir = path.join(currentDir, 'prd');
    if (fs.existsSync(prdDir)) {
      const files = fs.readdirSync(prdDir);
      const mdFile = files.find((f) => f.endsWith('.md'));
      if (mdFile) {return path.join(prdDir, mdFile);}
    }
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {break;}
    currentDir = parentDir;
  }
  return null;
}

function updatePrdCorpId(prdFilePath, corpId, appType, baseUrl) {
  if (!prdFilePath || !fs.existsSync(prdFilePath)) {
    const { warn: chalkWarn } = require('../core/chalk');
    chalkWarn(t('create_app.prd_not_found'));
    return false;
  }

  try {
    let content = fs.readFileSync(prdFilePath, 'utf-8');
    const hasAppConfig = content.includes('## 应用配置') || content.includes('## App Config') || content.includes('## アプリ設定') || content.includes('| appType |');

    if (hasAppConfig) {
      const corpIdRegex = /[|] corpId [|] [^|]*[|]/;
      if (corpIdRegex.test(content)) {
        content = content.replace(corpIdRegex, `| corpId | ${corpId} |`);
      } else {
        content = content.replace(
          /([|] appType [|] [^|]*[|])(\r?\n)/,
          `$1$2| corpId | ${corpId} |$2`
        );
      }
      content = content.replace(/[|] appType [|] [^|]*[|]/, `| appType | ${appType} |`);
      content = content.replace(/[|] baseUrl [|] [^|]*[|]/, `| baseUrl | ${baseUrl} |`);
    } else {
      const appConfigSection = `${t('create_app.prd_config_title')}\n\n| ${t('create_app.prd_config_key')} | ${t('create_app.prd_config_value')} |\n| --- | --- |\n| appType | ${appType} |\n| corpId | ${corpId} |\n| baseUrl | ${baseUrl} |\n\n`;
      if (content.startsWith('#')) {
        content = content.replace(/^(# .*\r?\n)/, `$1\n${appConfigSection}`);
      } else {
        content = appConfigSection + content;
      }
    }

    fs.writeFileSync(prdFilePath, content, 'utf-8');
    const { success: prdSuccess } = require('../core/chalk');
    prdSuccess(t('create_app.prd_updated', path.basename(prdFilePath)));
    return true;
  } catch (err) {
    const { warn: prdWarn } = require('../core/chalk');
    prdWarn(t('create_app.prd_update_failed', err.message));
    return false;
  }
}

// ── 主逻辑 ────────────────────────────────────────────

function hasHelpFlag(args) {
  return (args || []).includes('--help') || (args || []).includes('-h');
}

function readOptionValue(args, index, optionName) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${optionName} requires a value`);
  }
  return value;
}

function parseCreateAppArgs(args, random = Math.random) {
  const params = {
    appName: null,
    description: null,
    icon: null,
    iconColor: null,

    locale: null,
  };
  const positional = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];

    switch (arg) {
      case '--code-app':
        params.codeApp = true;
        break;
      case '--i18n-file': {
        const input = JSON.parse(fs.readFileSync(readOptionValue(args, index, arg), 'utf8'));
        if (!input || Array.isArray(input) || Object.keys(input).some(key => !['appName', 'description'].includes(key))) {
          throw require('../i18n-management/contract').problem('I18N_APP_INPUT_INVALID');
        }
        const { normalizeTexts } = require('../i18n-management/contract');
        params.i18n = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, normalizeTexts(value)]));
        index++;
        break;
      }
      case '--json':
        // Success already emits JSON on stdout; accept the explicit format flag.
        break;
      case '--name':
      case '-n':
        params.appName = readOptionValue(args, index, arg);
        index++;
        break;
      case '--desc':
      case '--description':
      case '-d':
        params.description = readOptionValue(args, index, arg);
        index++;
        break;
      case '--icon':
        params.icon = readOptionValue(args, index, arg);
        index++;
        break;
      case '--icon-color':
      case '--iconColor':
        params.iconColor = readOptionValue(args, index, arg);
        index++;
        break;
      case '--theme':
      case '--colour':
      case '--nav-theme':
      case '--navTheme':
      case '--logo-source':
      case '--logoSource':
      case '--theme-file':
      case '--custom-theme-file':
      case '--theme-color':
      case '--themeColor':
      case '--hide-app-nav':
      case '--show-app-nav':
      case '--layout':
      case '--layout-direction':
      case '--layoutDirection':
        throw new Error(t('create_app.update_only_option', arg));
      case '--locale':
      case '--content-locale':
      case '--lang':
        params.locale = readOptionValue(args, index, arg);
        if (!normalizeYidaLocale(params.locale)) {
          throw new Error(`Unsupported locale: ${params.locale}`);
        }
        index++;
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown option: ${arg}`);
        }
        positional.push(arg);
    }
  }

  if (positional.length > 4) {
    throw new Error(t('create_app.update_only_option', 'colour/navTheme/layoutDirection'));
  }

  params.appName = params.appName || positional[0] || null;
  params.description = params.description || positional[1] || params.appName;

  const explicitIcon = params.icon || positional[2] || null;
  params.iconWasExplicit = !!explicitIcon;
  const inferredDefaults = inferAppDefaults(params.appName, params.description);
  params.icon = explicitIcon || (
    inferredDefaults.industry === 'default'
      ? selectRandomAppIcon(random)
      : inferredDefaults.icon
  );
  params.iconColor = params.iconColor || positional[3] || inferredDefaults.iconColor;
  params.industry = inferredDefaults.industry;

  return params;
}

function printUsage() {
  const { c } = require('../core/chalk');
  process.stderr.write(`\n  ${c.yellow}${t('create_app.usage')}${c.reset}\n`);
  process.stderr.write(`  ${c.dim}${t('create_app.example')}${c.reset}\n`);
  process.stderr.write(`  ${c.dim}${t('create_app.available_icons')}${c.reset}\n`);
  process.stderr.write(`  ${c.dim}${t('create_app.icons_list')}${c.reset}\n`);
  process.stderr.write(`  ${c.dim}${t('create_app.available_colors')}${c.reset}\n`);
  process.stderr.write(`  ${c.dim}${t('create_app.colors_list')}${c.reset}\n`);
}

/** Build the registration payload shared by ordinary creation and migration. */
function buildCreateAppPayload(params, auth, contentLocale, openExclusive = 'n', openPhysicColumn = 'n', themeMode = 'modern') {
  if (!['modern', 'legacy'].includes(themeMode)) { throw new TypeError('Invalid application theme mode'); }
  const { appName, description = appName, icon = 'xian-yingyong', iconColor = '#0089FF',
  } = params;
  const iconValue = `${icon}%%${iconColor}`;
  return {
    _csrf_token: auth.csrfToken,
    appName: JSON.stringify(buildYidaI18n(params.i18n?.appName || appName, {}, { sourceOnly: true, locale: contentLocale })),
    description: JSON.stringify(buildYidaI18n(params.i18n?.description || description, {}, { sourceOnly: true, locale: contentLocale })),
    icon: iconValue,
    iconUrl: iconValue,
    defaultLanguage: contentLocale,
    openExclusive,
    openPhysicColumn,
    openIsolationDatabase: 'n',
    openExclusiveUnit: 'n',
    group: 'ALL',
    fromBuilderAi: 'y',
    builderAiSource: resolveBuilderAiSource(),
    createWithModernTheme: themeMode === 'modern' ? 'y' : 'n',
  };
}

/** Submit one registration; callers retain their existing authentication/retry policy. */
async function registerApp(buildPayload, authRef) {
  return httpPost(authRef.baseUrl, '/query/app/registerApp.json',
    querystring.stringify(buildPayload(authRef)), { projectRoot: authRef.projectRoot });
}

async function run(args) {
  const openOption = parseOpenOption(args);
  args = openOption.args;

  if (hasHelpFlag(args)) {
    printUsage();
    return;
  }

  let params;
  try {
    params = parseCreateAppArgs(args);
  } catch (err) {
    throwCommandError(`${err.message}\n${t('create_app.usage')}`, { code: 'INVALID_ARGUMENTS' });
  }

  if (!params.appName) {
    throwCommandError(`${t('create_app.usage')}\n${t('create_app.example')}`, { code: 'INVALID_ARGUMENTS' });
  }

  const { appName, description, icon, iconColor } = params;
  const runtime = typeof detectRuntimeCapabilities === 'function' ? detectRuntimeCapabilities() : {};

  const { c, banner, step, label, success: chalkSuccess, result: chalkResult } = require('../core/chalk');

  banner(t('create_app.title'));
  label('Name', appName);
  label('Desc', description);
  label('Icon', `${icon} ${c.dim}(${iconColor})${c.reset}`);

  // Step 1: 读取登录态
  step(1, t('common.step_login', 1));
  const authRef = createAuthRef();
  chalkSuccess(t('common.login_ready', authRef.baseUrl));

  const contentLocale = resolveContentLocale({ locale: params.locale, baseUrl: authRef.baseUrl });
  label('Locale', contentLocale);
  const { BASIC_LANGUAGES, problem } = require('../i18n-management/contract');
  const extra = Object.values(params.i18n || {}).flatMap(value => Object.entries(value))
    .filter(([tag, text]) => text && !BASIC_LANGUAGES.includes(tag));
  if (extra.length || !BASIC_LANGUAGES.includes(contentLocale)) {
    const ability = await createYidaClient({ authRef }).get('/query/commodity/checkI18nAbility.json');
    if (ability?.success !== true) { throw problem(ability?.errorCode || 'I18N_ABILITY_INVALID', {
      platformErrorCode: ability?.errorCode, platformErrorMsg: ability?.errorMsg }); }
    if (ability.content !== true) { throw problem('I18N_ENTITLEMENT_REQUIRED'); }
  }

  // Step 2: 创建应用
  step(2, t('create_app.step_create'));

  // 查询企业专属域名配置，动态决定 openExclusive / openPhysicColumn 参数
  // 避免在开启了专属数据库策略的企业中硬编码 "n" 导致创建失败
  let openExclusive = 'n';
  let openPhysicColumn = 'n';
  try {
    const corpConfig = await httpPost(
      authRef.baseUrl,
      `/query/exclusive/queryCorpAppConfig.json?_api=Global.queryCorpAppConfig&_mock=false&_locale_time_zone_offset=28800000&_stamp=${Date.now()}`,
      ''
    );
    if (corpConfig && corpConfig.content) {
      if (corpConfig.content.forceExclusiveDb === 'y') {openExclusive = 'y';}
      if (corpConfig.content.forcePhysicalColumn === 'y') {openPhysicColumn = 'y';}
    }
  } catch (err) {
    if (isPermissionGuidanceError(err)) { throw err; }
    // 查询失败时使用默认值，不影响主流程
  }

  const response = params.codeApp
    ? await createYidaClient({ authRef }).postFormOnce('/query/app/registerCodeApp.json', auth =>
      buildCreateAppPayload(params, auth, contentLocale, openExclusive, openPhysicColumn))
    : await requestWithAutoLogin(auth => registerApp(current =>
      buildCreateAppPayload(params, current, contentLocale, openExclusive, openPhysicColumn), auth), authRef);

  if (response?.success && (typeof response.content !== 'string' || !/^APP_[A-Za-z0-9_-]+$/.test(response.content) ||
      (response.errorCode && !['0', '200'].includes(String(response.errorCode))))) {
    throwCommandError(t('create_app.invalid_response'), { code: 'APP_CREATE_RESPONSE_UNVERIFIED', details: {
      retryCreate: false, retrySafe: false, sideEffectState: 'unknown', mutationPerformed: true,
    } });
  }

  // 输出结果
  if (response && response.success && response.content) {
    const appType = response.content;
    const entryUrls = buildApplicationEntryUrls({ appType, baseUrl: authRef.baseUrl, appTag: params.codeApp ? CODE_APP_TAG : undefined });
    const linkPresentation = buildCreatedAppLinkPresentation({ appType, appName, ...entryUrls }, runtime);
    const appUrl = entryUrls.appUrl;
    const corpId = authRef.corpId || (authRef.authData && authRef.authData.corp_id) || '';

    let themeVerification;
    let runtimeContextVerification;
    try {
      if (params.codeApp) {
        const app = await fetchCurrentApp(appType, authRef, true);
        if (app.appTag !== CODE_APP_TAG) {
          throwCommandError(t('create_app.code_app_unverified'), { code: 'APP_TAG_NOT_CODE_APP' });
        }
      } else {
        ({ themeVerification, runtimeContextVerification } = await verifyCreatedAppTheme(appType, authRef));
      }
    } catch (error) {
      ({ themeVerification, runtimeContextVerification } = error.details || {});
      const created = { appCreated: true, appType, corpId, url: appUrl, ...entryUrls,
        ...(linkPresentation ? { linkPresentation } : {}), retryCreate: false,
        partial: true, residual: { appType, corpId }, retrySafe: false, mutationPerformed: true,
        sideEffectState: 'applied', readbackAllowed: true };
      if (isPermissionGuidanceError(error)) {
        error.details = { ...error.details, ...created };
        throw error;
      }
      throwCommandError(t(params.codeApp ? 'create_app.code_app_unverified' : 'create_app.modern_theme_unverified'), {
        code: params.codeApp ? 'APP_CREATED_CODE_APP_UNVERIFIED' : 'APP_CREATED_THEME_UNVERIFIED', details: {
          ...created,
          ...(themeVerification ? { themeVerification } : {}),
          ...(runtimeContextVerification ? { runtimeContextVerification } : {}),
          causeCode: error.code || 'APP_THEME_READ_FAILED',
          ...(error.details?.themeMode ? { themeMode: error.details.themeMode } : {}),
          ...(error.details?.reason ? { reason: error.details.reason } : {}),
        },
      });
    }

    chalkResult(true, t('create_app.success'), [
      ['appType', appType],
      ['Corp ID', corpId || t('common.unknown_error')],
      ['URL', `${c.cyan}${appUrl}${c.reset}`],
    ]);

    const prdFile = findPrdFile();
    if (prdFile) {updatePrdCorpId(prdFile, corpId, appType, authRef.baseUrl);}

    console.log(JSON.stringify(withBrowserHandoff(
      {
        success: true,
        appType,
        appName,
        corpId,
        ...(params.codeApp ? { appTag: CODE_APP_TAG } : { themeVerification, runtimeContextVerification }),
        url: appUrl,
        ...entryUrls,
        ...(linkPresentation ? { linkPresentation } : {}),
      },
      appUrl,
      { stage: 'create_app_success', title: appName },
      openOption.mode
    )));
  } else {
    const errorMsg = response ? response.errorMsg || t('common.unknown_error') : t('common.request_failed');
    chalkResult(false, t('create_app.failed', errorMsg));
    if (!args.includes('--json')) {
      console.log(JSON.stringify({ success: false, error: errorMsg }));
    }
    throwCommandError(errorMsg);
  }
}

module.exports = {
  APP_ICON_NAMES,
  run,
  parseCreateAppArgs,
  inferAppDefaults,
  selectRandomAppIcon,
  buildCreateAppPayload,
  registerApp,
};
