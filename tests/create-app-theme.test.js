'use strict';

jest.mock('../lib/core/utils', () => ({
  httpGet: jest.fn(), httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((fn, auth) => fn(auth)),
}));
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn(), createYidaClient: jest.fn() }));
jest.mock('../lib/core/browser-handoff', () => ({
  parseOpenOption: args => ({ args, mode: 'never' }), withBrowserHandoff: value => value,
}));

const fs = require('fs');
const { stripVTControlCharacters } = require('util');
const { httpGet, httpPost, requestWithAutoLogin } = require('../lib/core/utils');
const { createAuthRef, createYidaClient } = require('../lib/core/yida-client');
const { run } = require('../lib/app/create-app');
const { resolveAppThemeState } = require('../lib/app/app-theme-state');
const { t } = require('../lib/core/i18n');
const auth = { baseUrl: 'https://example.com', corpId: 'dingTEST', userId: 'user-1', csrfToken: 'fixture' };
const app = { appType: 'APP_TEST', corpId: auth.corpId, agentAppType: 'qwenwork',
  config: { CREATED_WITH_MODERN_THEME: 'y' } };
const runtime = { appType: 'APP_TEST', corpId: auth.corpId, agentAppType: 'qwenwork',
  appThemeEnable: 'y', appThemeMode: 'modern' };
const serveApp = (details = app, context = runtime) => httpGet.mockImplementation(async (_base, url) => ({
  success: true, content: url.endsWith('/getAppRuntimeContext.json') ? context : details,
}));

beforeEach(() => {
  jest.clearAllMocks();
  createAuthRef.mockReturnValue({ ...auth });
  createYidaClient.mockReturnValue({ get: jest.fn().mockResolvedValue({ success: true, content: true }) });
  requestWithAutoLogin.mockImplementation((fn, current) => fn(current));
  httpPost.mockImplementation(async (_base, url) => ({ success: true,
    content: url === '/query/app/registerApp.json' ? 'APP_TEST' : {} }));
  serveApp();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  // Load real progress messages before disabling PRD filesystem discovery.
  t('common.step_login');
  jest.spyOn(fs, 'existsSync').mockReturnValue(false);
});
afterEach(() => jest.restoreAllMocks());

test('an extra native default language is checked before app creation and retains platform denials', async () => {
  const get = jest.fn().mockResolvedValue({ success: true, content: false });
  createYidaClient.mockReturnValue({ get });
  await expect(run(['Test app', '--locale', 'ja_JP'])).rejects.toMatchObject({ code: 'I18N_ENTITLEMENT_REQUIRED' });
  expect(httpPost).not.toHaveBeenCalled();
  get.mockResolvedValue({ success: false, errorCode: 'ACCESS_DENIED', errorMsg: 'No permission' });
  await expect(run(['Test app', '--locale', 'ja_JP'])).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  expect(httpPost).not.toHaveBeenCalled();
});

test.each([
  ['Test app'],
  ['Test app', 'Description', 'xian-yingyong', '#0089FF', '--json'],
  ['--name', 'Test app', '--desc', 'Description', '--json'],
])('creation emits one JSON result and performs one creation: %j', async (...args) => {
  const output = [];
  const previousQuiet = process.env.YIDA_QUIET;
  process.env.YIDA_QUIET = '0';
  console.log.mockImplementation(value => output.push(`${value}\n`));
  console.error.mockImplementation(value => output.push(`${value}\n`));
  process.stderr.write.mockImplementation(value => { output.push(value); return true; });
  const stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    await run(args);
  } finally {
    if (previousQuiet === undefined) { delete process.env.YIDA_QUIET; }
    else { process.env.YIDA_QUIET = previousQuiet; }
  }
  expect(console.log).toHaveBeenCalledTimes(1);
  expect(JSON.parse(console.log.mock.calls[0][0])).toMatchObject({ success: true, appType: 'APP_TEST' });
  expect(stdout).not.toHaveBeenCalled();
  // Hooks may observe merged stdout/stderr and parse each line as JSON.
  const documents = stripVTControlCharacters(output.join('')).split(/\r?\n/).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  expect(documents).toEqual([expect.objectContaining({
    success: true, appType: 'APP_TEST', adminUrl: 'https://example.com/APP_TEST/admin',
  })]);
  const requests = httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json');
  expect(requests).toHaveLength(1);
  expect(new URLSearchParams(requests[0][2]).has('json')).toBe(false);
});

test.each([['--json'], ['Test app', '--unknown', '--json']])('invalid JSON invocation fails before auth or HTTP: %j', async (...args) => {
  await expect(run(args)).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(createAuthRef).not.toHaveBeenCalled();
  expect(httpPost).not.toHaveBeenCalled();
});

test('JSON server failure leaves one structured error to the CLI handler', async () => {
  httpPost.mockResolvedValue({ success: false, errorMsg: 'Creation rejected' });
  let failure;
  try { await run(['Test app', '--json']); } catch (error) { failure = error; }
  const { shouldUseStructuredErrorOutput, toErrorPayload } = require('../lib/core/cli-error');
  expect(shouldUseStructuredErrorOutput(failure, ['create-app', 'Test app', '--json'])).toBe(true);
  expect(toErrorPayload(failure)).toMatchObject({ success: false, errorMsg: 'Creation rejected' });
  expect(console.log).not.toHaveBeenCalled();
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
});

test.each(['qwenwork', 'local', 'cloud', 'web_local'])('creation verifies modern server configuration for %s', async agentAppType => {
  serveApp({ ...app, agentAppType }, { ...runtime, agentAppType });
  await run(['Test app']);
  const creation = httpPost.mock.calls.find(call => call[1] === '/query/app/registerApp.json');
  expect(new URLSearchParams(creation[2]).get('createWithModernTheme')).toBe('y');
  const result = JSON.parse(console.log.mock.calls.find(([value]) => typeof value === 'string' && value.startsWith('{'))[0]);
  expect(result).toMatchObject({ success: true, appType: 'APP_TEST', themeVerification: {
    appThemeMode: 'modern', verified: true, scope: 'configuration_readback', runtimeVerified: false,
  }, runtimeContextVerification: { verified: true, appThemeMode: 'modern', runtimeVerified: false } });
  expect(httpGet.mock.calls[0][1]).toBe('/APP_TEST/query/app/getAppIncludingAecpInfo.json');
});

test.each([undefined, 'other-org'])('creation verifies the theme with response corpId %s', async corpId => {
  serveApp({ ...app, corpId });
  await run(['Test app']);
  expect(JSON.parse(console.log.mock.calls[0][0])).toMatchObject({
    success: true, appType: 'APP_TEST', themeVerification: { verified: true, appThemeMode: 'modern' },
  });
});

test.each([
  { ...app, config: {} },
  { ...app, appThemeMode: 'legacy' },
  { ...app, appThemeEnable: 'n' },
  { ...app, appType: 'APP_OTHER' },
])('a created app with unverified theme/identity is not reported as success or recreated: %j', async content => {
  httpGet.mockResolvedValue({ success: true, content });
  await expect(run(['Test app'])).rejects.toMatchObject({ code: 'APP_CREATED_THEME_UNVERIFIED',
    details: { appCreated: true, appType: 'APP_TEST', retryCreate: false } });
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
  expect(console.log.mock.calls.some(([value]) => typeof value === 'string' && value.includes('"success":true'))).toBe(false);
});

test('readback failure preserves the created app ID and never retries the write', async () => {
  httpGet.mockRejectedValue(new Error('request timed out'));
  await expect(run(['Test app'])).rejects.toMatchObject({ code: 'APP_CREATED_THEME_UNVERIFIED',
    details: { appCreated: true, appType: 'APP_TEST', retryCreate: false } });
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
});

test.each([
  { ...runtime, appThemeEnable: 'n', appThemeMode: 'legacy' },
  { ...runtime, appThemeMode: undefined },
  { ...runtime, corpId: 'other-org' },
])('configured modern but runtime %j keeps the created app and reports partial verification', async context => {
  serveApp(app, context);
  await expect(run(['Test app', '--json'])).rejects.toMatchObject({
    code: 'APP_CREATED_THEME_UNVERIFIED', details: {
      appCreated: true, appType: 'APP_TEST', retryCreate: false,
      themeVerification: { verified: true, scope: 'configuration_readback' },
    },
  });
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
});

test('runtime endpoint unavailable after creation does not retry creation or use persisted mode as runtime', async () => {
  httpGet.mockImplementation(async (_base, url) => {
    if (url.endsWith('/getAppRuntimeContext.json')) { throw Object.assign(new Error('Not found'), { code: 'HTTP_404' }); }
    return { success: true, content: app };
  });
  await expect(run(['Test app'])).rejects.toMatchObject({ code: 'APP_CREATED_THEME_UNVERIFIED',
    details: { appType: 'APP_TEST', retryCreate: false, causeCode: 'HTTP_404' } });
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
});

test('readback permission guidance keeps its actionable link and records the existing app', async () => {
  const { CliError } = require('../lib/core/cli-error');
  httpGet.mockRejectedValue(new CliError('Permission required', {
    code: 'YIDA_PLATFORM_ACCESS_REQUIRED', details: { permissionUrl: 'https://example.com/permission' },
  }));
  await expect(run(['Test app'])).rejects.toMatchObject({ code: 'YIDA_PLATFORM_ACCESS_REQUIRED', details: {
    appCreated: true, appType: 'APP_TEST', retryCreate: false, permissionUrl: 'https://example.com/permission',
  } });
});

test.each([
  [{ appThemeEnable: 'y', appThemeMode: 'modern', agentAppType: 'qwenwork' }, 'modern'],
  [app, 'modern'],
  [{ ...app, appThemeMode: 'legacy' }, 'legacy'],
  [{ ...app, appThemeEnable: 'n' }, 'legacy'],
  [{ ...app, config: { CREATED_WITH_MODERN_THEME: 'n' } }, 'legacy'],
  [{ ...app, appThemeMode: 'modern', config: {} }, 'unknown'],
  [{ ...app, agentAppType: 'none' }, 'unknown'],
  [{ ...app, appThemeEnable: true }, 'unknown'],
  [{ ...app, appThemeMode: false }, 'unknown'],
  [{ ...app, config: { CREATED_WITH_MODERN_THEME: true } }, 'unknown'],
])('server theme facts %j resolve to %s without relying on host or colour', (input, mode) => {
  expect(resolveAppThemeState({ ...input, colour: 'custom' }).mode).toBe(mode);
});


test('partial creation stays machine-readable without --json so the app ID is recoverable', async () => {
  const { shouldUseStructuredErrorOutput, toErrorPayload } = require('../lib/core/cli-error');
  httpGet.mockResolvedValue({ success: true, content: { ...app, config: {} } });
  let failure;
  try { await run(['Test app']); } catch (error) { failure = error; }
  expect(shouldUseStructuredErrorOutput(failure, ['create-app', 'Test app'])).toBe(true);
  expect(toErrorPayload(failure)).toMatchObject({ success: false, partial: true,
    retrySafe: false, residual: { appType: 'APP_TEST' }, details: { appCreated: true, retryCreate: false } });
});


test('immediate Fast creation accepts --json and reaches the platform without a local plan/context', async () => {
  await run(['--name', 'Travel website', '--desc', 'Three display pages', '--json']);
  expect(httpPost.mock.calls.filter(call => call[1] === '/query/app/registerApp.json')).toHaveLength(1);
  const outputs = console.log.mock.calls.filter(([value]) => typeof value === 'string' && value.startsWith('{'));
  expect(outputs).toHaveLength(1);
  expect(JSON.parse(outputs[0][0])).toMatchObject({ success: true, appType: 'APP_TEST' });
});

test('CodeApp creation preserves the Builder AI inputs and verifies the CODE_APP tag', async () => {
  const postFormOnce = jest.fn(async (_url, payload) => {
    expect(payload(auth)).toMatchObject({ fromBuilderAi: 'y', createWithModernTheme: 'y' });
    return { success: true, content: app.appType };
  });
  createYidaClient.mockReturnValue({ postFormOnce });
  httpGet.mockResolvedValue({ success: true, content: { ...app, appTag: 'CODE_APP', config: {} } });
  await run(['--code-app', '--name', 'My workbench', '--json']);
  expect(postFormOnce).toHaveBeenCalledTimes(1);
  expect(postFormOnce).toHaveBeenCalledWith('/query/app/registerCodeApp.json', expect.any(Function));
  const result = JSON.parse(console.log.mock.calls[0][0]);
  expect(result).toMatchObject({ success: true, appTag: 'CODE_APP', appType: app.appType,
    codeAppUrl: 'https://example.com/APP_TEST/code-app', adminUrl: 'https://example.com/APP_TEST/admin' });
  expect(result).not.toHaveProperty('workbenchUrl');

  httpGet.mockResolvedValue({ success: true, content: { ...app, appTag: 'NORMAL' } });
  await expect(run(['--code-app', '--name', 'Other workbench', '--json'])).rejects.toMatchObject({
    code: 'APP_CREATED_CODE_APP_UNVERIFIED', details: { appType: app.appType, appCreated: true, retryCreate: false },
  });
  expect(postFormOnce).toHaveBeenCalledTimes(2);
});

test.each([{}, null, '', 'not-an-app-id'])('invalid CodeApp creation content %p is not reported as a created app', async content => {
  const postFormOnce = jest.fn().mockResolvedValue({ success: true, errorCode: 404, content });
  createYidaClient.mockReturnValue({ postFormOnce });
  await expect(run(['--code-app', '--name', 'Test', '--json'])).rejects.toMatchObject({
    code: 'APP_CREATE_RESPONSE_UNVERIFIED', details: { retryCreate: false, sideEffectState: 'unknown' },
  });
  expect(postFormOnce).toHaveBeenCalledTimes(1);
  expect(httpGet).not.toHaveBeenCalled();
  expect(console.log).not.toHaveBeenCalled();
});
