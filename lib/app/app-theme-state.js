'use strict';

const { httpGet, requestWithAutoLogin } = require('../core/utils');
const { throwCommandError } = require('../core/command-errors');
const { t } = require('../core/i18n');
const { CliError } = require('../core/cli-error');
const { isAgentAppType } = require('./agent-app-type');

function themeContextFailure(reason, details = {}) {
  throwCommandError(t('upgrade_app_theme.context_failed'), {
    code: 'APP_THEME_CONTEXT_UNVERIFIED', details: { reason, ...details },
  });
}

// Persisted configuration only. Never use this result as a runtime capability gate.
function resolveAppThemeState(app = {}) {
  const config = app.config && typeof app.config === 'object' && !Array.isArray(app.config) ? app.config : {};
  const mode = app.appThemeMode ?? config.APP_THEME_MODE;
  const enabled = app.appThemeEnable;
  const createdModern = config.CREATED_WITH_MODERN_THEME;
  if (enabled === 'n' || mode === 'legacy' || createdModern === 'n') {
    return { mode: 'legacy', source: 'server_settings' };
  }
  if (enabled === 'y' && mode === 'modern') {
    return { mode: 'modern', source: 'server_theme_state' };
  }
  if (enabled !== undefined && enabled !== null && enabled !== 'y') {
    return { mode: 'unknown', source: 'server_settings' };
  }
  if (createdModern === 'y' &&
      (mode === 'modern' || ((mode === undefined || mode === null || mode === '') && isAgentAppType(app.agentAppType)))) {
    return { mode: 'modern', source: 'server_creation_config' };
  }
  return { mode: 'unknown', source: 'server_settings' };
}

// Tianshu owns platform-version/gray decisions. Do not reproduce them in the CLI.
function resolveRuntimeThemeState(context = {}) {
  const source = 'getAppRuntimeContext';
  if (typeof context.agentAppType !== 'string' || !context.agentAppType.trim() ||
      !['y', 'n'].includes(context.appThemeEnable) || !['modern', 'legacy'].includes(context.appThemeMode)) {
    return { mode: 'unknown', source };
  }
  if (context.appThemeMode === 'legacy') { return { mode: 'legacy', source }; }
  return { mode: context.appThemeEnable === 'y' && isAgentAppType(context.agentAppType) ? 'modern' : 'unknown', source };
}

async function fetchAppRuntimeContext(appType, authRef) {
  const target = { baseUrl: authRef.baseUrl, corpId: authRef.corpId, userId: authRef.userId };
  if (typeof appType !== 'string' || !/^[A-Za-z0-9_-]+$/.test(appType) ||
      typeof target.corpId !== 'string' || !target.corpId || !target.baseUrl) {
    themeContextFailure('invalid_target');
  }
  const assertIdentity = auth => {
    if (Object.keys(target).some(key => auth[key] !== target[key])) { themeContextFailure('identity_changed'); }
  };
  const response = await requestWithAutoLogin(auth => {
    assertIdentity(auth);
    return httpGet(auth.baseUrl, `/${encodeURIComponent(appType)}/query/app/getAppRuntimeContext.json`, {
      _api: 'nattyFetch', _mock: 'false', _csrf_token: auth.csrfToken, _stamp: Date.now(),
    });
  }, authRef);
  assertIdentity(authRef);
  const context = response?.content;
  if (response?.success !== true || !context || typeof context !== 'object' || Array.isArray(context)) {
    themeContextFailure('runtime_query_failed', typeof response?.errorCode === 'string'
      ? { serverErrorCode: response.errorCode } : {});
  }
  // Unlike app-details corpId (the owner), this endpoint returns the authenticated organization.
  if (context.appType !== appType || context.corpId !== target.corpId) { themeContextFailure('runtime_identity_mismatch'); }
  if (resolveRuntimeThemeState(context).mode === 'unknown') { themeContextFailure('runtime_fields_invalid'); }
  return Object.fromEntries(['appType', 'corpId', 'agentAppType', 'appThemeEnable', 'appThemeMode'].map(key => [key, context[key]]));
}

function runtimeThemeVerification(context) {
  return { verified: true, scope: 'server_runtime_context', ...context,
    themeCapability: resolveRuntimeThemeState(context).mode, source: 'getAppRuntimeContext', runtimeVerified: false };
}

// A post-write query failure must not hide a successfully saved configuration or invite a repeat write.
async function readRuntimeThemeVerification(appType, authRef) {
  try { return runtimeThemeVerification(await fetchAppRuntimeContext(appType, authRef)); }
  catch (error) {
    return { verified: false, scope: 'server_runtime_context', themeCapability: 'unknown',
      errorCode: error.code || 'APP_THEME_CONTEXT_UNVERIFIED', runtimeVerified: false };
  }
}

async function fetchCurrentApp(appType, authRef, verifyIdentity = false) {
  const target = { baseUrl: authRef.baseUrl, corpId: authRef.corpId, userId: authRef.userId };
  if (verifyIdentity && (typeof appType !== 'string' || !/^[A-Za-z0-9_-]+$/.test(appType) ||
      typeof target.corpId !== 'string' || !target.corpId || !target.baseUrl)) {
    themeContextFailure('invalid_target');
  }
  const assertIdentity = auth => {
    if (verifyIdentity && Object.keys(target).some(key => auth[key] !== target[key])) {
      themeContextFailure('identity_changed');
    }
  };
  const response = await requestWithAutoLogin((auth) => {
    assertIdentity(auth);
    return httpGet(
      auth.baseUrl,
      `/${encodeURIComponent(appType)}/query/app/getAppIncludingAecpInfo.json`,
      {
        _api: 'nattyFetch',
        _mock: 'false',
        appKey: appType,
        _csrf_token: auth.csrfToken,
        _stamp: Date.now(),
      }
    );
  }, authRef);
  assertIdentity(authRef);

  if (verifyIdentity) {
    const app = response?.content;
    if (response?.success !== true || !app || typeof app !== 'object' || Array.isArray(app)) {
      themeContextFailure('app_query_failed');
    }
    // The response corpId identifies the app owner. The auth snapshot tracks the login organization.
    if (app.appType !== appType) {
      themeContextFailure('app_identity_mismatch');
    }
  }

  if (!response || !response.success) {
    throw new Error(response ? response.errorMsg || '查询应用详情失败' : '查询应用详情失败');
  }
  return response.content || {};
}

/** Verify the selected mode before callers create pages; retain partial readback evidence on failure. */
async function verifyCreatedAppTheme(appType, authRef, expectedThemeMode = 'modern') {
  const evidence = {};
  const assertMode = mode => {
    if (mode !== expectedThemeMode) {
      throw new CliError(t('import_theme.unverified'), {
        code: expectedThemeMode === 'modern' ? 'APP_THEME_NOT_MODERN' : 'APP_THEME_MISMATCH',
        details: { expectedThemeMode, themeMode: mode },
      });
    }
  };
  try {
    const theme = resolveAppThemeState(await fetchCurrentApp(appType, authRef, true));
    assertMode(theme.mode);
    evidence.themeVerification = { verified: true, appThemeMode: theme.mode, source: theme.source,
      scope: 'configuration_readback', runtimeVerified: false };
    evidence.runtimeContextVerification = runtimeThemeVerification(await fetchAppRuntimeContext(appType, authRef));
    assertMode(evidence.runtimeContextVerification.themeCapability);
    return evidence;
  } catch (error) {
    error.details = { ...error.details, ...evidence };
    throw error;
  }
}

module.exports = { fetchCurrentApp, resolveAppThemeState, fetchAppRuntimeContext, resolveRuntimeThemeState,
  runtimeThemeVerification, readRuntimeThemeVerification, verifyCreatedAppTheme };
