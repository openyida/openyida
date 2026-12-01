'use strict';

const querystring = require('querystring');
jest.mock('../lib/core/utils', () => ({
  httpGet: jest.fn(), httpPost: jest.fn(), requestWithAutoLogin: jest.fn((fn, auth) => fn(auth)),
}));
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn() }));
jest.mock('../lib/app/custom-theme', () => ({
  ...jest.requireActual('../lib/app/custom-theme'),
  readThemeCssFile: jest.fn(() => ({ themeColor: '#C89B5A' })),
  uploadCustomThemeFile: jest.fn(),
}));

const { httpGet, httpPost, requestWithAutoLogin } = require('../lib/core/utils');
const { createAuthRef } = require('../lib/core/yida-client');
const { fetchAppRuntimeContext, resolveRuntimeThemeState } = require('../lib/app/app-theme-state');
const { run, parseArgs } = require('../lib/app/app-theme');
const { applyCustomThemeUpdate, saveAppSettings } = require('../lib/app/update-app');
const { uploadCustomThemeFile } = require('../lib/app/custom-theme');
const { flattenCommandManifest } = require('../lib/core/command-manifest');
const endpoint = '/APP_1/query/app/getAppRuntimeContext.json';
const ok = content => ({ success: true, content });
let auth, context, stored, saved;

beforeEach(() => {
  jest.clearAllMocks();
  auth = { baseUrl: 'https://tenant.example', corpId: 'corp-1', userId: 'user-1', csrfToken: 'csrf' };
  context = { appType: 'APP_1', corpId: 'corp-1', agentAppType: 'local', appThemeEnable: 'y', appThemeMode: 'modern' };
  stored = { appType: 'APP_1', corpId: 'owner-other', appName: { zh_CN: 'App' }, appThemeMode: 'modern',
    config: { CREATED_WITH_MODERN_THEME: 'y' }, colour: 'podBlue', themeColor: '' };
  saved = null;
  createAuthRef.mockReturnValue(auth);
  requestWithAutoLogin.mockReset().mockImplementation((fn, current) => fn(current));
  httpGet.mockReset().mockImplementation(async (_base, url) => url === endpoint ? ok(context) : ok(saved || stored));
  httpPost.mockReset().mockImplementation(async (_base, _url, body) => {
    saved = { ...stored, ...querystring.parse(body) };
    return ok(true);
  });
  uploadCustomThemeFile.mockReset().mockResolvedValue({ success: true, content: {
    url: 'https://cdn.example/theme.css', name: 'theme.css',
  }, themeUpload: { requested: true, status: 'uploaded', uploadedThisRun: true, themeColor: '#C89B5A' } });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('runtime command reads one JSON endpoint with current auth and never writes or invents V4', async () => {
  context.platformVersion = 'V4';
  context.secret = 'not-part-of-contract';
  const result = await run(['runtime', 'APP_1', '--json']);
  expect(result).toEqual({ success: true, verified: true, scope: 'server_runtime_context',
    appType: 'APP_1', corpId: 'corp-1', agentAppType: 'local', appThemeEnable: 'y', appThemeMode: 'modern',
    themeCapability: 'modern', source: 'getAppRuntimeContext', runtimeVerified: false });
  expect(httpGet).toHaveBeenCalledTimes(1);
  expect(httpGet).toHaveBeenCalledWith(auth.baseUrl, endpoint, {
    _api: 'nattyFetch', _mock: 'false', _csrf_token: 'csrf', _stamp: expect.any(Number),
  });
  expect(httpPost).not.toHaveBeenCalled();
  expect(uploadCustomThemeFile).not.toHaveBeenCalled();
  expect(JSON.parse(console.log.mock.calls[0][0])).toEqual(result);
  const command = flattenCommandManifest().find(c => c.id === 'app-theme.runtime');
  expect(command.permission.mode).toBe('allow');
  expect(command.sideEffect).toMatchObject({ mutates_yida: false, mutates_local: false });
});

test.each(['none', 'local', 'qwenwork', 'future-channel'])('valid legacy context for %s is returned without upgrading', async agentAppType => {
  Object.assign(context, { agentAppType, appThemeEnable: 'n', appThemeMode: 'legacy' });
  expect(await run(['runtime', 'APP_1'])).toMatchObject({ success: true, themeCapability: 'legacy' });
  expect(httpPost).not.toHaveBeenCalled();
});

test.each(['appType', 'corpId', 'agentAppType', 'appThemeEnable', 'appThemeMode'])('missing %s stays unverified', async key => {
  delete context[key];
  await expect(fetchAppRuntimeContext('APP_1', auth)).rejects.toMatchObject({ code: 'APP_THEME_CONTEXT_UNVERIFIED' });
  expect(httpGet).toHaveBeenCalledTimes(1);
});

test.each([
  { appType: 'APP_OTHER' }, { corpId: 'corp-other' }, { agentAppType: null }, { agentAppType: ' ' },
  { appThemeEnable: true }, { appThemeMode: 'MODERN' }, { appThemeEnable: 'n', appThemeMode: 'modern' },
  { agentAppType: 'none', appThemeEnable: 'y', appThemeMode: 'modern' },
])('invalid or mismatched context never enables modern: %j', async fields => {
  Object.assign(context, fields);
  await expect(fetchAppRuntimeContext('APP_1', auth)).rejects.toMatchObject({ code: 'APP_THEME_CONTEXT_UNVERIFIED' });
});

test.each([null, '<script>window.pageConfig=execute()</script>', { __needLogin: true },
  { success: false, errorCode: '000006' }, { success: false, errorCode: '000005' },
  { success: true, content: [] }, { success: true, content: {} },
])('malformed/denied runtime response %j never falls back to saved modern settings', async reply => {
  httpGet.mockResolvedValue(reply);
  await expect(run(['runtime', 'APP_1'])).rejects.toMatchObject({ code: 'APP_THEME_CONTEXT_UNVERIFIED' });
  expect(httpGet).toHaveBeenCalledTimes(1);
  expect(httpPost).not.toHaveBeenCalled();
});

test('unverified response retains the server error code for diagnosis', async () => {
  httpGet.mockResolvedValue({ success: false, errorCode: '000006' });
  await expect(fetchAppRuntimeContext('APP_1', auth)).rejects.toMatchObject({ code: 'APP_THEME_CONTEXT_UNVERIFIED',
    details: { reason: 'runtime_query_failed', serverErrorCode: '000006' } });
});

test.each(['baseUrl', 'corpId', 'userId'])('reauthentication cannot switch %s before or after runtime query', async field => {
  for (const after of [false, true]) {
    const current = { ...auth };
    requestWithAutoLogin.mockImplementation(async (fn, identity) => {
      if (!after) { identity[field] = 'other'; }
      const result = await fn(identity);
      if (after) { identity[field] = 'other'; }
      return result;
    });
    await expect(fetchAppRuntimeContext('APP_1', current)).rejects.toMatchObject({
      code: 'APP_THEME_CONTEXT_UNVERIFIED', details: { reason: 'identity_changed' },
    });
  }
});

test.each([['runtime'], ['runtime', '../APP'], ['runtime', 'APP_1', '--confirm'],
  ['runtime', 'APP_1', '--output-dir', 'x'], ['runtime', 'APP_1', '--force'],
])('runtime rejects unsupported input %j before auth', async (...args) => {
  expect(() => parseArgs(args)).toThrow();
  expect(httpGet).not.toHaveBeenCalled();
});

test('persisted modern with effective legacy requires CSS scope confirmation', async () => {
  Object.assign(context, { appThemeEnable: 'n', appThemeMode: 'legacy' });
  await expect(applyCustomThemeUpdate('APP_1', { themeFile: './theme.css' }, auth))
    .rejects.toMatchObject({ code: 'LEGACY_APP_CUSTOM_THEME_CONFIRMATION_REQUIRED',
      details: { themeCapability: 'legacy', storedThemeMode: 'modern' } });
  expect(uploadCustomThemeFile).not.toHaveBeenCalled();
  expect(httpPost).not.toHaveBeenCalled();
});

test('real provider allows modern upload/binding and records configuration and runtime separately', async () => {
  const result = await applyCustomThemeUpdate('APP_1', { themeFile: './theme.css' }, auth);
  expect(result).toMatchObject({ success: true,
    themeVerification: { verified: true, scope: 'configuration_readback', runtimeVerified: false },
    runtimeContextVerification: { verified: true, appThemeMode: 'modern', scope: 'server_runtime_context', runtimeVerified: false } });
  expect(uploadCustomThemeFile).toHaveBeenCalledTimes(1);
  expect(httpPost).toHaveBeenCalledTimes(1);
  expect(httpGet.mock.calls.filter(([, url]) => url === endpoint)).toHaveLength(3);
  expect(httpGet.mock.calls.some(([, url]) => url.endsWith('/admin'))).toBe(false);
});

test('effective legacy with explicit CSS approval preserves saved modern mode', async () => {
  Object.assign(context, { appThemeEnable: 'n', appThemeMode: 'legacy' });
  const result = await applyCustomThemeUpdate('APP_1', { themeFile: './theme.css', confirmLegacyAppStyle: true }, auth);
  expect(result).toMatchObject({ success: true, runtimeContextVerification: { appThemeMode: 'legacy' } });
  expect(stored.appThemeMode).toBe('modern');
  expect(querystring.parse(httpPost.mock.calls[0][2])).not.toHaveProperty('appThemeMode');
});

test('gray changes after upload stop binding without another upload', async () => {
  uploadCustomThemeFile.mockImplementation(async () => {
    Object.assign(context, { appThemeEnable: 'n', appThemeMode: 'legacy' });
    return { success: true, content: { url: 'https://cdn.example/theme.css', name: 'theme.css' } };
  });
  await expect(applyCustomThemeUpdate('APP_1', { themeFile: './theme.css' }, auth))
    .rejects.toMatchObject({ code: 'LEGACY_APP_CUSTOM_THEME_CONFIRMATION_REQUIRED' });
  expect(uploadCustomThemeFile).toHaveBeenCalledTimes(1);
  expect(httpPost).not.toHaveBeenCalled();
});

test.each(['HTTP_404', 'PERMISSION_DENIED', 'ETIMEDOUT'])('runtime %s blocks CSS even with scope approval', async code => {
  const serve = httpGet.getMockImplementation();
  httpGet.mockImplementation((base, url, ...args) => url === endpoint
    ? Promise.reject(Object.assign(new Error('Runtime unavailable'), { code })) : serve(base, url, ...args));
  await expect(applyCustomThemeUpdate('APP_1', { themeFile: './theme.css', confirmLegacyAppStyle: true }, auth))
    .rejects.toMatchObject({ code });
  expect(uploadCustomThemeFile).not.toHaveBeenCalled();
  expect(httpPost).not.toHaveBeenCalled();
});

test('post-write runtime failure preserves configuration success and an unverified runtime receipt', async () => {
  httpGet.mockImplementation(async (_base, url) => {
    if (url === endpoint) { throw new Error('Runtime unavailable'); }
    return ok(saved || stored);
  });
  const result = await saveAppSettings({ appType: 'APP_1', colour: 'podGreen' }, auth);
  expect(result).toMatchObject({ success: true, themeVerification: { verified: true },
    runtimeContextVerification: { verified: false, themeCapability: 'unknown', runtimeVerified: false } });
  expect(httpPost).toHaveBeenCalledTimes(1);
});

test('configured fields alone do not resolve runtime capability', () => {
  expect(resolveRuntimeThemeState(stored).mode).toBe('unknown');
});
