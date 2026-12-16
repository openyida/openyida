/**
 * app-list.js - 查询我的应用列表
 *
 * 用法：openyida app-list [--type managed|created] [--page N] [--size N] [--keyword <名称>] [--json]
 *
 * 输出字段：
 *   appName    - 应用名称（zh_CN）
 *   appType    - 应用唯一标识
 *   systemLink - 平台返回的应用访问地址
 *   appUrl / workbenchUrl - 应用工作台地址
 *   adminUrl   - 开发者管理后台地址（不表示已验证访问权限）
 */

'use strict';

const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { buildApplicationEntryUrls } = require('./application-entry-urls');
const { throwCommandError, throwUsage } = require('../core/command-errors');

const API_PATH = '/query/app/getAppList.json';
const DEFAULT_PAGE_SIZE = 16;
const DEFAULT_PAGE_INDEX = 1;
const DEFAULT_TYPE = 'managed';
const APP_TYPES = Object.freeze(['managed', 'created']);

/**
 * 拉取单页应用列表
 */
function fetchAppListPage(auth, pageIndex, pageSize, type) {
  return createYidaClient({ authRef: auth }).get(API_PATH, (ref) => ({
    _api: 'nattyFetch',
    _mock: 'false',
    pageIndex,
    pageSize,
    isAdmin: true,
    // 管理权限与创建人是独立条件；仅“我创建的”附加创建人筛选。
    ...(type === 'created' ? { creator: ref.userId } : {}),
    _stamp: Date.now(),
  }));
}

function parsePositiveInteger(value, optionName) {
  if (!/^\d+$/.test(String(value || '')) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throwUsage(t('app_list.invalid_positive_integer', optionName, value || ''));
  }
  return Number(value);
}

function parseArgs(args = []) {
  const options = {
    type: DEFAULT_TYPE,
    pageIndex: DEFAULT_PAGE_INDEX,
    pageSize: DEFAULT_PAGE_SIZE,
    keyword: '',
    json: false,
  };

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--type') {
      const type = args[++index];
      if (!APP_TYPES.includes(type)) {
        throwUsage(t('app_list.invalid_type', type || '', APP_TYPES.join(', ')));
      }
      options.type = type;
    } else if (arg === '--page') {
      options.pageIndex = parsePositiveInteger(args[++index], '--page');
    } else if (arg === '--size') {
      options.pageSize = parsePositiveInteger(args[++index], '--size');
    } else if (arg === '--keyword') {
      const keyword = args[++index];
      if (!keyword || keyword.startsWith('--') || !keyword.trim()) {
        throwUsage(t('app_list.invalid_argument', '--keyword'));
      }
      options.keyword = keyword.trim();
    } else if (arg === '--json') {
      options.json = true;
    } else {
      throwUsage(t('app_list.invalid_argument', arg));
    }
  }

  return options;
}

/**
 * 将应用原始数据提取为输出字段
 */
function formatApp(app, baseUrl) {
  return {
    appName: (app.appName && app.appName.zh_CN) || '',
    appType: app.appType || '',
    systemLink: app.systemLink || '',
    ...(app.appTag === 'CODE_APP' ? { appTag: app.appTag } : {}),
    ...(app.accessEntries ? { accessEntries: app.accessEntries } : {}),
    ...buildApplicationEntryUrls({ appType: app.appType, systemLink: app.systemLink, baseUrl, appTag: app.appTag }),
  };
}

function hasHelpFlag(args) {
  return (args || []).includes('--help') || (args || []).includes('-h');
}

function filterApps(apps, keyword) {
  if (!keyword) { return apps; }
  const seen = new Set();
  return apps.filter(app => {
    if (!app.appName.toLowerCase().includes(keyword.toLowerCase()) || seen.has(app.appType)) {
      return false;
    }
    seen.add(app.appType);
    return true;
  });
}

function structuredResult(apps, items, content, options) {
  const count = content.totalCount;
  const numericCount = typeof count === 'number' || (typeof count === 'string' && /^\d+$/.test(count));
  const totalCount = numericCount
    && Number.isSafeInteger(Number(count)) && Number(count) >= apps.length
    ? Number(count) : null;
  const totalPages = totalCount === null ? null : Math.max(1, Math.ceil(totalCount / options.pageSize));
  const hasMore = totalPages === null ? apps.length >= options.pageSize : options.pageIndex < totalPages;
  const result = {
    scope: options.type,
    keyword: options.keyword || null,
    items,
    pagination: {
      pageIndex: options.pageIndex,
      pageSize: options.pageSize,
      returnedCount: items.length,
      scannedCount: apps.length,
      totalCount,
      totalPages,
      hasMore,
      nextPage: hasMore ? options.pageIndex + 1 : null,
    },
  };
  if (options.keyword) {
    const complete = options.pageIndex === 1 && totalCount !== null && apps.length === totalCount
      && items.every(app => typeof app.appType === 'string' && app.appType.trim());
    if (items.length > 1 || (items.length === 1 && items[0].appName !== options.keyword)) {
      result.selection = { status: 'needs_selection' };
    } else if (!complete) {
      result.selection = { status: 'incomplete' };
    } else if (items.length === 1) {
      result.selection = { status: 'resolved', appType: items[0].appType };
    } else {
      result.selection = { status: 'not_found' };
    }
  }
  return result;
}

function printUsage() {
  process.stderr.write([
    t('app_list.usage'),
    '',
    t('app_list.options'),
    t('app_list.option_type'),
    t('app_list.option_page'),
    t('app_list.option_size'),
    t('app_list.option_keyword'),
    t('app_list.option_json'),
    t('app_list.option_help'),
    '',
  ].join('\n'));
}

/**
 * app-list 命令主入口
 * @param {string[]} args
 */
async function run(args) {
  if (hasHelpFlag(args)) {
    printUsage();
    return;
  }

  const options = parseArgs(args);

  const authRef = createAuthRef();

  let result;
  try {
    result = await fetchAppListPage(
      authRef,
      options.pageIndex,
      options.pageSize,
      options.type
    );
  } catch (err) {
    throwCommandError(t('app_list.query_failed', err.message));
  }

  // 如果重试后仍然返回登录失效标记，说明登录态确实不可用
  if (result && result.__needLogin) {
    throwCommandError(t('app_list.auth_required'), { code: 'CLI_AUTH_REQUIRED' });
  }

  if (!result || !result.success) {
    throwCommandError(t('app_list.query_failed', (result && result.errorMsg) || t('app_list.unknown_error')));
  }

  const content = result.content || {};
  const apps = Array.isArray(content.data) ? content.data : [];
  const totalCount = Number.isFinite(Number(content.totalCount)) ? Number(content.totalCount) : apps.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / options.pageSize));
  const scopeLabel = t(`app_list.scope_${options.type}`);
  const formattedApps = filterApps(apps.map(app => formatApp(app, authRef.baseUrl)), options.keyword);

  if (options.json) {
    console.log(JSON.stringify(structuredResult(apps, formattedApps, content, options), null, 2));
    return;
  }

  // stdout 输出 JSON，方便 AI 工具解析
  console.log(JSON.stringify(formattedApps, null, 2));

  // stderr 输出人类可读摘要
  const { c, success: chalkSuccess, hint, listItem } = require('../core/chalk');
  chalkSuccess(t(
    'app_list.found',
    scopeLabel,
    options.pageIndex,
    totalPages,
    formattedApps.length,
    totalCount
  ));
  for (const app of formattedApps) {
    listItem(`${c.bold}${app.appName}${c.reset}  ${c.dim}[${app.appType}]${c.reset}  ${c.cyan}${app.codeAppUrl || app.systemLink}${c.reset}`);
  }
  if (options.pageIndex < totalPages) {
    hint(t(
      'app_list.next_page',
      `openyida app-list --type ${options.type} --page ${options.pageIndex + 1} --size ${options.pageSize}`
        + (options.keyword ? ` --keyword '${options.keyword.replace(/'/g, "'\\''")}'` : '')
    ));
  }
}

module.exports = { parseArgs, run };
