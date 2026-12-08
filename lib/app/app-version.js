/**
 * app-version.js - 宜搭应用草稿版本管理
 *
 * 用法：
 *   openyida app-version create <appType> [--description <desc>]
 *   openyida app-version list <appType> [--json]
 *   openyida app-version rollback <appType> <version>
 *   openyida app-version publish <appType>
 */

'use strict';

const querystring = require('querystring');
const {
  httpGet,
  httpPost,
  requestWithAutoLogin,
} = require('../core/utils');
const { createAuthRef } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { throwCommandError, throwUsage } = require('../core/command-errors');
const { APP_VERSION_COMMAND_USAGES, appVersionParameters } = require('../core/command-usages');

const ACTIONS = Object.freeze({
  create: Object.freeze({
    endpoint: 'createAgentDraftVersion',
    method: 'POST',
  }),
  list: Object.freeze({
    endpoint: 'listAgentAppVersions',
    method: 'GET',
  }),
  rollback: Object.freeze({
    endpoint: 'rollbackAppVersionResources',
    method: 'POST',
  }),
  publish: Object.freeze({
    endpoint: 'publishDraft',
    method: 'POST',
  }),
});

/** 解析具体动作的参数；无效或不适用的选项在鉴权和请求前报错。 */
function parseArgs(action, args = []) {
  const params = {
    appType: null,
    description: null,
    version: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const equal = arg.indexOf('=');
    const flag = equal < 0 ? arg : arg.slice(0, equal);
    if (arg === '--help' || arg === '-h') {
      params.help = true;
    } else if (['--description', '--desc', '-d'].includes(flag)) {
      if (action !== 'create') {throwUsage(t('app_version.invalid_argument', flag));}
      const value = equal < 0 ? args[i + 1] : arg.slice(equal + 1);
      if (!value || equal < 0 && value.startsWith('-')) {
        throwUsage(t('app_version.missing_description_value'));
      }
      params.description = value;
      if (equal < 0) {i++;}
    } else if (arg === '--json') {
      params.json = true;
    } else if (!arg.startsWith('-') && !params.appType) {
      params.appType = arg;
    } else if (!arg.startsWith('-') && action === 'rollback' && !params.version) {
      params.version = arg;
    } else {
      throwUsage(t('app_version.invalid_argument', arg));
    }
  }

  return params;
}

function buildRequestPath(action, appType) {
  const config = ACTIONS[action];
  if (!config) {
    throwCommandError(t('app_version.invalid_action', action), {
      code: 'APP_VERSION_INVALID_ACTION',
    });
  }
  return `/dingtalk/web/${encodeURIComponent(appType)}/query/yidaAppVersion/${config.endpoint}.json`;
}

function unwrapResponse(response, action) {
  if (!response) {
    throwCommandError(t('app_version.request_failed', action), {
      code: 'APP_VERSION_EMPTY_RESPONSE',
    });
  }
  if (response.__needLogin) {
    throwCommandError(t('app_version.need_login'), {
      code: 'APP_VERSION_NEED_LOGIN',
    });
  }
  if (response.success === false) {
    const errorMsg = response.errorMsg || response.message || response.errorCode;
    throwCommandError(errorMsg || t('app_version.request_failed', action), {
      code: 'APP_VERSION_REQUEST_FAILED',
      details: { action, errorCode: response.errorCode },
    });
  }
  // 宜搭不同接口会把有效负载放在 content 或 result 字段里，优先取 content，
  // content 为空时再取 result，都没有时直接返回 response 本身。
  const content = response.content !== undefined && response.content !== null
    ? response.content
    : (response.result !== undefined && response.result !== null ? response.result : response);
  // 部分宜搭 API 将第二层结果包在 content / result 里，需要把其中的错误也抛出来
  if (content && typeof content === 'object' && content.success === false) {
    const errorMsg = content.errorMsg || content.message || content.errorCode;
    throwCommandError(errorMsg || t('app_version.request_failed', action), {
      code: 'APP_VERSION_REQUEST_FAILED',
      details: { action, errorCode: content.errorCode },
    });
  }
  return content;
}

function normalizeVersion(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return raw;
  }
  // 实际接口可能把版本号放在 result / content / version 等字段里
  if (raw.result !== undefined && raw.result !== null) {
    return raw.result;
  }
  if (raw.content !== undefined && raw.content !== null) {
    return raw.content;
  }
  if (raw.version !== undefined && raw.version !== null) {
    return raw.version;
  }
  return raw;
}

async function createDraft(params, authRef = createAuthRef()) {
  const body = querystring.stringify({
    _csrf_token: authRef.csrfToken || '',
    description: params.description || '',
  });

  const response = await requestWithAutoLogin(
    (auth) => httpPost(auth.baseUrl, buildRequestPath('create', params.appType), body),
    authRef
  );

  const version = normalizeVersion(unwrapResponse(response, 'create'));
  return {
    success: true,
    action: 'create',
    appType: params.appType,
    version,
  };
}

async function listVersions(params, authRef = createAuthRef()) {
  const response = await requestWithAutoLogin(
    (auth) => httpGet(auth.baseUrl, buildRequestPath('list', params.appType), null),
    authRef
  );

  const versions = normalizeVersion(unwrapResponse(response, 'list')) || [];
  if (!Array.isArray(versions)) {
    throwCommandError(t('app_version.request_failed', 'list'), { code: 'APP_VERSION_INVALID_RESPONSE' });
  }
  return {
    success: true,
    action: 'list',
    appType: params.appType,
    versions,
  };
}

async function rollbackDraft(params, authRef = createAuthRef()) {
  const body = querystring.stringify({
    _csrf_token: authRef.csrfToken || '',
    appVersion: params.version,
  });

  const response = await requestWithAutoLogin(
    (auth) => httpPost(auth.baseUrl, buildRequestPath('rollback', params.appType), body),
    authRef
  );

  const result = unwrapResponse(response, 'rollback');
  return {
    success: true,
    action: 'rollback',
    appType: params.appType,
    version: params.version,
    result,
  };
}

async function publishDraft(params, authRef = createAuthRef()) {
  const body = querystring.stringify({
    _csrf_token: authRef.csrfToken || '',
  });

  const response = await requestWithAutoLogin(
    (auth) => httpPost(auth.baseUrl, buildRequestPath('publish', params.appType), body),
    authRef
  );

  const result = normalizeVersion(unwrapResponse(response, 'publish'));
  return {
    success: true,
    action: 'publish',
    appType: params.appType,
    result,
  };
}

/** 帮助与 manifest 复用同一份动作、参数和用法，JSON 帮助不触发鉴权。 */
function printUsage(action, json = false) {
  const contract = appVersionParameters();
  const usages = APP_VERSION_COMMAND_USAGES.filter(value => !action || value.startsWith(`openyida app-version ${action} `));
  const invocation = contract.invocations.find(value => value.path[0] === action);
  const output = { success: true, help: true, ...(action ? { action } : {}),
    usage_variants: usages, args: invocation ? invocation.args : contract.args,
    ...(!action ? { invocations: contract.invocations } : {}) };
  if (json) {console.log(JSON.stringify(output)); return output;}
  const { usage } = require('../core/chalk');
  usage(usages.join('\n'), 'openyida app-version list APP_XXX --json');
  return output;
}

function renderVersionList(versions) {
  if (!versions.length) {
    return t('app_version.empty_list');
  }
  return versions.map((item, index) => {
    const version = item.version || item.id || t('common.unknown_error');
    const status = item.status || '';
    const description = item.description || '';
    const gmtCreate = item.gmtCreate || '';
    return `  ${index + 1}. ${version}${status ? ` [${status}]` : ''}${description ? ` - ${description}` : ''}${gmtCreate ? ` (${gmtCreate})` : ''}`;
  }).join('\n');
}

async function run(action, args = []) {
  if (!action || ['--help', '-h'].includes(action) || action === '--json' && args.every(arg => ['--help', '-h'].includes(arg))) {
    return printUsage(null, action === '--json' || args.includes('--json'));
  }
  if (!ACTIONS[action]) {
    throwCommandError(t('app_version.invalid_action', action), {
      code: 'APP_VERSION_INVALID_ACTION',
    });
  }

  const params = parseArgs(action, args);
  if (params.help) {
    return printUsage(action, params.json);
  }
  if (!params.appType) {
    printUsage(action);
    throwUsage(t('app_version.missing_app_type'), t(`app_version.${action}_usage`), {
      code: 'APP_VERSION_USAGE',
    });
  }
  if (action === 'rollback' && !params.version) {
    printUsage(action);
    throwUsage(t('app_version.missing_version'), t(`app_version.${action}_usage`), {
      code: 'APP_VERSION_USAGE',
    });
  }

  const { banner, step, label, success: chalkSuccess, result: chalkResult } = require('../core/chalk');

  banner(t('app_version.title'));
  label('appType', params.appType);
  if (params.description) {
    label(t('app_version.description_label'), params.description);
  }
  if (params.version) {
    label(t('app_version.version_label'), params.version);
  }

  step(1, t('common.step_login', 1));
  const authRef = createAuthRef();
  chalkSuccess(t('common.login_ready', authRef.baseUrl));

  step(2, t(`app_version.step_${action}`));

  let output;
  switch (action) {
    case 'create':
      output = await createDraft(params, authRef);
      chalkResult(true, t('app_version.create_success'), [
        ['appType', output.appType],
        ['version', output.version],
      ]);
      break;
    case 'list': {
      output = await listVersions(params, authRef);
      if (!params.json && process.env.YIDA_QUIET !== '1') {
        console.error(renderVersionList(output.versions));
      }
      chalkResult(true, t('app_version.list_success', output.versions.length), [
        ['appType', output.appType],
        ['count', output.versions.length],
      ]);
      break;
    }
    case 'rollback':
      output = await rollbackDraft(params, authRef);
      chalkResult(true, t('app_version.rollback_success'), [
        ['appType', output.appType],
        ['version', output.version],
        ['result', output.result],
      ]);
      break;
    case 'publish':
      output = await publishDraft(params, authRef);
      chalkResult(true, t('app_version.publish_success'), [
        ['appType', output.appType],
        ['result', output.result],
      ]);
      break;
    default:
      throwCommandError(t('app_version.invalid_action', action), {
        code: 'APP_VERSION_INVALID_ACTION',
      });
  }

  console.log(JSON.stringify(output));
  return output;
}

module.exports = {
  ACTIONS,
  buildRequestPath,
  createDraft,
  listVersions,
  rollbackDraft,
  publishDraft,
  normalizeVersion,
  parseArgs,
  run,
};
