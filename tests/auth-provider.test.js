'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFile } = require('child_process');
const runChild = require('util').promisify(execFile);

let provider;
let server;
let origin;
let requests;

beforeEach(async () => {
  jest.resetModules();
  provider = require('../lib/auth/auth-provider');
  requests = [];
  server = http.createServer((req, res) => {
    requests.push({ method: req.method, path: req.url, headers: req.headers });
    if (req.url.startsWith('/redirect')) {
      res.writeHead(302, { Location: '/unexpected' }); res.end('{}'); return;
    }
    if (req.url.startsWith('/denied')) { res.writeHead(401); res.end('{}'); return; }
    if (req.url.startsWith('/bundle')) {
      res.setHeader('Content-Type', 'application/javascript'); res.end('export default 1;'); return;
    }
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ success: true, content: { user: 'user-1' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  jest.restoreAllMocks();
  server.closeAllConnections?.();
  await new Promise(resolve => server.close(resolve));
});

function register(overrides = {}) {
  const adapter = {
    id: 'test-runtime',
    prepare: jest.fn(async () => ({ base_url: origin, user_id: 'user-1', corp_id: 'corp-1', access_token: 'must-not-leak' })),
    getHeaders: jest.fn(async () => ({ 'X-Test-Proof': 'request-proof' })),
    ...overrides,
  };
  provider.registerAuthProvider(adapter);
  return adapter;
}

test('prepares a safe context once and uses it for client identity and status', async () => {
  const adapter = register();
  await Promise.all([provider.prepareAuthProvider(), provider.prepareAuthProvider()]);
  expect(adapter.prepare).toHaveBeenCalledTimes(1);
  const utils = require('../lib/core/utils');
  expect(utils.getAuthStatus()).toMatchObject({ ok: true, auth_mode: 'external', auth_source: 'test-runtime' });
  expect(utils.getAuthStatus()).not.toHaveProperty('access_token');
  const { createAuthRef, createYidaClient } = require('../lib/core/yida-client');
  const ref = createAuthRef();
  expect(ref).toMatchObject({ authMode: 'external', userId: 'user-1', corpId: 'corp-1' });
  await expect(createYidaClient({ authRef: ref }).getOnce('/identity')).resolves.toMatchObject({ success: true });
});

test('only the command reaches prepare, while the CLI still checks identity on refresh', async () => {
  const adapter = register();
  await provider.prepareAuthProvider({
    command: 'data', args: ['create', '--data', '{"field":"private"}', '--corp-id', 'corp-1'],
  });
  await expect(provider.prepareAuthProvider({
    command: 'auth', args: ['refresh'], force: true, userId: 'another-user',
  })).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_IDENTITY_MISMATCH' });
  expect(adapter.prepare.mock.calls).toStrictEqual([[{ command: 'data' }], [{ command: 'auth' }]]);
});

test('generates authentication for each exact transport URL including legacy query encoding', async () => {
  const adapter = register();
  await provider.prepareAuthProvider();
  const utils = require('../lib/core/utils');
  await utils.httpGet(origin, '/query?existing=a%20b', { q: 'hello world', ids: ['a', 'b'] }, { silentStatus: true });
  await utils.httpPost(origin, '/form?value=a%20b', 'x=y', { silentStatus: true });
  await utils.httpPostJson(origin, '/json?value=a%20b', { x: 1 }, { silentStatus: true });
  await utils.httpPostMultipart(origin, '/upload?value=a%20b', { name: 'test' }, {
    file: { content: 'test', fileName: 'test.txt' },
  });
  await utils.httpGetCodeBundleText(origin, '/bundle', { q: 'hello world' });
  expect(adapter.getHeaders).toHaveBeenCalledTimes(5);
  expect(adapter.getHeaders.mock.calls.map(([request]) => request)).toEqual(requests.map(request => ({
    url: origin + request.path, method: request.method,
  })));
  expect(requests[0].path).toBe('/query?existing=a%20b&q=hello%20world&ids=a&ids=b');
  for (const request of requests) { expect(request.headers['x-test-proof']).toBe('request-proof'); }
});

test('rejects another origin or embedded credentials before generating authentication', async () => {
  const adapter = register();
  await provider.prepareAuthProvider();
  await expect(provider.getRequestAuthHeaders({ url: 'https://other.example/api', method: 'GET' }))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_ORIGIN_MISMATCH' });
  await expect(provider.getRequestAuthHeaders({ url: `http://user:secret@127.0.0.1:${server.address().port}/`, method: 'GET' }))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_INVALID_URL' });
  expect(adapter.getHeaders).not.toHaveBeenCalled();
});

test('theme uploads authenticate their final endpoint including query parameters', async () => {
  const adapter = register();
  await provider.prepareAuthProvider();
  const theme = require('../lib/app/custom-theme');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-theme-'));
  try {
    const file = path.join(directory, 'theme.css');
    fs.writeFileSync(file, `:root {${theme.REQUIRED_APPLICATION_BRAND_TOKENS.map(token => `${token}: #123456;`).join('')}}`);
    const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({
      success: true, content: { url: 'https://assets.example/theme.css' },
    }) }));
    await theme.uploadCustomThemeFile('APP_TEST', file, { baseUrl: origin, csrfToken: 'test proof' }, { fetchImpl });
    expect(adapter.getHeaders).toHaveBeenCalledWith({
      url: `${origin}/query/app/customTheme/upload.json?_csrf_token=test+proof`, method: 'POST',
    });
    expect(fetchImpl.mock.calls[0][0].href).toBe(adapter.getHeaders.mock.calls[0][0].url);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: 'error', headers: { 'X-Test-Proof': 'request-proof' } });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('detail verification authenticates allowed reads separately and skips other origins', async () => {
  const baseUrl = 'https://service.example';
  const adapter = register({ prepare: async () => ({ base_url: baseUrl, user_id: 'u', corp_id: 'c' }) });
  await provider.prepareAuthProvider();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-browser-'));
  const modulePath = path.join(workspace, 'node_modules/playwright/index.js');
  fs.mkdirSync(path.dirname(modulePath), { recursive: true });
  fs.writeFileSync(modulePath, '');
  const fetch = jest.fn(async () => ({ status: () => 200 }));
  let handle;
  const page = {
    setDefaultTimeout() {}, routeWebSocket() {}, route(_, callback) { handle = callback; },
    async goto(entry) {
      for (const [url, method, headers = {}] of [[entry, 'GET'], [entry, 'GET', { Cookie: 'old' }],
        [entry, 'GET', { authorization: 'Bearer old' }], [baseUrl + '/APP/query/auth/list.json', 'POST'],
        [baseUrl + '/APP/write', 'POST'], ['https://other.example/path', 'GET']]) {
        await handle({ request: () => ({ url: () => url, method: () => method, headers: () => ({}), allHeaders: async () => headers }),
          fetch, fulfill() {}, abort: async () => {} });
      }
    },
    evaluate: () => ({ appType: 'APP', formUuid: 'FORM', formInstId: 'I', detailId: 'D', detailVersion: 1,
      userId: 'u', corpId: 'c' }),
    locator: () => ({ first: () => ({ waitFor() {} }) }),
  };
  jest.spyOn(process, 'cwd').mockReturnValue(workspace);
  jest.doMock(modulePath, () => ({ chromium: { launch: async () => ({ newPage: () => page, close() {} }) } }));
  try {
    await require('../lib/app/form-detail-verify').verify({ baseUrl, userId: 'u', corpId: 'c', authMode: 'external' },
      { appType: 'APP', formUuid: 'FORM' }, 'I', { formType: 'receipt', designId: 'D', version: 1 });
    expect(adapter.getHeaders.mock.calls).toEqual([
      [{ url: baseUrl + '/APP/formDetail/FORM?formInstId=I', method: 'GET' }],
      [{ url: baseUrl + '/APP/query/auth/list.json', method: 'POST' }],
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith({ headers: { 'X-Test-Proof': 'request-proof' }, maxRedirects: 0 });
  } finally {
    jest.restoreAllMocks();
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('invalid embedding entries return a sanitized provider error', () => {
  expect(() => register({ cliEntry: '/missing/runtime-entry.js' }))
    .toThrow(expect.objectContaining({ code: 'EXTERNAL_AUTH_INVALID_ENTRY' }));
});

test('provider errors are sanitized and do not fall back to local token refresh', async () => {
  register();
  await provider.prepareAuthProvider();
  const tokenAuth = require('../lib/auth/token-auth');
  const refresh = jest.spyOn(tokenAuth, 'tokenRefresh');
  const utils = require('../lib/core/utils');
  await expect(utils.requestWithAutoLogin(() => utils.httpGet(origin, '/denied', null, { silentStatus: true }),
    { baseUrl: origin, authMode: 'external' })).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' });
  expect(refresh).not.toHaveBeenCalled();
  await expect(tokenAuth.tokenLogout()).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' });
});

test('preparation failure cannot read a stored identity and does not expose upstream errors', async () => {
  register({ prepare: () => { throw new Error('secret-token-from-upstream'); } });
  await expect(provider.prepareAuthProvider()).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PREPARE_FAILED' });
  expect(provider.getAuthContext()).toBeNull();
  expect(require('../lib/core/utils').loadAuthData()).toBeNull();
});

test('managed task grants cannot be replaced by an external user adapter', () => {
  jest.spyOn(require('../lib/agent/managed-context'), 'readManagedContext').mockReturnValue({ taskGrant: 'task' });
  expect(() => register()).toThrow(expect.objectContaining({ code: 'EXTERNAL_AUTH_MANAGED_CONFLICT' }));
});

test('child CLI commands preserve the embedding entry rather than switching authentication', async () => {
  register({ cliEntry: path.join(__dirname, 'fixtures/external-auth-provider-cli.js') });
  const previousEndpoint = process.env.OPENYIDA_ENDPOINT;
  process.env.OPENYIDA_ENDPOINT = origin;
  try {
    const result = await require('../lib/core/batch').executeCommand(['login', '--check-only', '--json'], true);
    expect(result).toMatchObject({ success: true, output: { auth_mode: 'external', user_id: 'user-1' } });
    const execute = jest.fn((_node, args, _options, callback) => callback(null, '{"success":true}', ''));
    await require('../lib/app/create-form/batch').execute(['get-schema', 'APP_TEST', 'FORM_TEST'], { execFile: execute });
    expect(execute.mock.calls[0][1][0]).toBe(path.join(__dirname, 'fixtures/external-auth-provider-cli.js'));
    expect(execute.mock.calls[0][2].env.OPENYIDA_EXTERNAL_AUTH_REQUIRED).toBe('1');
    await provider.prepareAuthProvider();
    await require('../lib/app/create-form/batch').execute(['get-schema', 'APP_TEST', 'FORM_TEST'], { execFile: execute });
    expect(execute.mock.calls[1][2].env).toMatchObject({
      OPENYIDA_EXTERNAL_AUTH_REQUIRED: '1', OPENYIDA_AUTH_BASE_URL: origin,
      OPENYIDA_AUTH_USER_ID: 'user-1', OPENYIDA_AUTH_CORP_ID: 'corp-1',
    });
  } finally {
    if (previousEndpoint === undefined) { delete process.env.OPENYIDA_ENDPOINT; }
    else { process.env.OPENYIDA_ENDPOINT = previousEndpoint; }
  }
});

test('an embedding entry is required before spawning an externally authenticated child', () => {
  register();
  expect(() => provider.resolveCliEntry('default.js')).toThrow(expect.objectContaining({
    code: 'EXTERNAL_AUTH_CHILD_ENTRY_REQUIRED',
  }));
});

test('embedding CLI keeps metadata offline and uses external identity for login/status', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-cli-'));
  try {
    const preload = path.join(__dirname, 'fixtures', 'external-auth-provider-preload.js');
    const run = (args, extra = {}) => spawnSync(process.execPath, ['--require', preload, path.join(__dirname, '../bin/yida.js'), ...args], {
      cwd: home, encoding: 'utf8', timeout: 20000,
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENYIDA_NO_AUTO_UPDATE: '1',
        OPENYIDA_ENDPOINT: origin, TEST_EXTERNAL_AUTH_FAIL: '0', ...extra },
    });
    for (const args of [['--version'], ['--help'], ['commands']]) {
      const result = run(args, { TEST_EXTERNAL_AUTH_FAIL: '1' });
      expect(result.status).toBe(0);
    }
    for (const args of [['login', '--check-only', '--json'], ['login', '--json'], ['auth', 'status']]) {
      const result = run(args);
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, auth_mode: 'external', user_id: 'user-1' });
    }
    for (const args of [['auth', 'logout'], ['auth', 'profiles'], ['org', 'switch'], ['update'],
      ['login', '--endpoint', 'https://other.example'], ['permission-verify', 'APP_TEST', '--plan', 'dummy']]) {
      const denied = run([...args, '--json']);
      expect(denied.status).toBe(1);
      expect(JSON.parse(denied.stderr).errorCode).toBe('EXTERNAL_AUTH_PROVIDER_OWNED');
    }
    for (const args of [['login', '--check-only', '--corp-id', 'other'], ['auth', 'status', '--user-id=other']]) {
      const denied = run([...args, '--json']);
      expect(denied.status).toBe(1);
      expect(JSON.parse(denied.stderr).errorCode).toBe('EXTERNAL_AUTH_IDENTITY_MISMATCH');
    }
    const diagnostics = run(['doctor', '--auth', '--probe-auth-store', '--json']);
    expect(JSON.parse(diagnostics.stdout)).toMatchObject({ probe_performed: false, reason: 'host_managed_credentials' });
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('metadata exposes runtime authentication without interactive login or account switching', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-summary-'));
  try {
    const run = (mode, extra = {}) => spawnSync(process.execPath, [
      path.join(__dirname, 'fixtures/external-auth-provider-cli.js'), 'agent-capabilities', mode,
    ], {
      cwd: home, encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENYIDA_ENDPOINT: origin, ...extra },
    });
    for (const mode of ['--summary-json', '--json']) {
      const result = run(mode, { QWENWORK_WORKSPACE_DIR: home });
      expect(result.status).toBe(0);
      const data = JSON.parse(result.stdout);
      expect(data).toMatchObject({
        auth_mode: 'external', auth_runtime: 'external_provider',
        login: { status: 'ok', auth_mode: 'external', user_id: 'user-1', corp_id: 'corp-1', can_auto_use: true },
        builder_path: {
          preflight: { additional_login_check_default: false, trust_summary_json_as_builder_preflight: true },
          environment_check_simplification: {
            skip_login_check_only_default: true,
            minimal_probe_commands: expect.not.arrayContaining(['openyida login --check-only --json']),
          },
          auth: { mode: 'external', auth_runtime: 'external_provider', interactive_login_allowed: false,
            missing_token_action: 'STOP_AND_REQUEST_RUNTIME_AUTH' },
          interactive_login: { mode: 'not_required', recommended_command: null, agent_action: 'continue_business_command' },
        },
      });
      expect(data.builder_path.auth).not.toHaveProperty('organization_login');
      expect(data.builder_path).not.toHaveProperty('host_context');
    }
    const failed = run('--summary-json', { TEST_EXTERNAL_AUTH_FAIL: '1' });
    expect(failed.status).toBe(1);
    expect(JSON.parse(failed.stderr)).toMatchObject({
      errorCode: 'EXTERNAL_AUTH_PREPARE_FAILED', retryable: false, nextAction: 'stop_and_request_runtime_auth',
    });
    expect(failed.stderr).not.toContain('upstream-secret');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test.each([
  ['different service', () => ({ TEST_EXTERNAL_AUTH_CHILD_URL: origin.replace('127.0.0.1', 'localhost') }), 'EXTERNAL_AUTH_BASE_URL_MISMATCH'],
  ['different service path', () => ({ TEST_EXTERNAL_AUTH_CHILD_URL: origin + '/other' }), 'EXTERNAL_AUTH_BASE_URL_MISMATCH'],
  ['missing adapter', () => ({ TEST_EXTERNAL_AUTH_MISSING_CHILD: '1' }), 'EXTERNAL_AUTH_REQUIRED'],
])('batch rejects a child with %s before any business request', async (_scenario, override, code) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-child-'));
  try {
    const entry = path.join(__dirname, 'fixtures/external-auth-provider-cli.js');
    await expect(runChild(process.execPath, [entry, 'batch', '--commands', 'app-list', '--json'], {
      cwd: home, timeout: 15000,
      env: { ...process.env, HOME: home, USERPROFILE: home, OPENYIDA_ENDPOINT: origin,
        OPENYIDA_AUTH_MODE: 'token', OPENYIDA_ACCESS_TOKEN: 'legacy-env-token',
        OPENYIDA_TOKEN_USER_ID: 'user-1', OPENYIDA_TOKEN_CORP_ID: 'corp-1', OPENYIDA_NO_AUTO_UPDATE: '1',
        ...override() },
    })).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining(code) });
    expect(requests).toHaveLength(0);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('form batch cannot launch work without a verified external parent', async () => {
  register({ cliEntry: path.join(__dirname, 'fixtures/external-auth-provider-cli.js') });
  const execute = jest.fn();
  const batch = require('../lib/app/create-form/batch');
  await expect(batch.run(['APP_X', 'unused.json'], { execute }))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_REQUIRED' });
  expect(execute).not.toHaveBeenCalled();
});

test('form batch preflight and its field checks stay offline while writes require authentication', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-check-'));
  const entry = path.join(__dirname, 'fixtures/external-auth-provider-cli.js');
  const run = flags => runChild(process.execPath, [entry, 'create-form', 'batch', 'APP_X', 'plan.json', ...flags, '--json'], {
    cwd: home, timeout: 15000, env: { ...process.env, HOME: home, USERPROFILE: home, TEST_EXTERNAL_AUTH_FAIL: '1' },
  });
  try {
    fs.writeFileSync(path.join(home, 'plan.json'), JSON.stringify({
      forms: [{ key: 'a', title: 'Test', fields: [{ type: 'TextField', label: 'Name' }] }],
    }));
    const result = await run(['--check']);
    expect(JSON.parse(result.stdout)).toMatchObject({ success: true, checked: true, groups: [['a']] });
    await expect(run(['--concurrency', '--check', '--concurrency', '2']))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('FORM_BATCH_INVALID') });
    await expect(run([])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('EXTERNAL_AUTH_PREPARE_FAILED') });
    expect(fs.existsSync(path.join(home, 'plan.json.state.json'))).toBe(false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('direct and batch app-list authenticate with the verified principal and never use legacy sessions', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-app-list-'));
  const entry = path.join(__dirname, 'fixtures/external-auth-provider-cli.js');
  const legacy = path.join(home, 'project', '.cache', 'auth-token-public.json');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  const saved = JSON.stringify({ base_url: origin, user_id: 'old-user', access_token: 'legacy-token' });
  fs.writeFileSync(legacy, saved);
  const run = (args, extra = {}) => runChild(process.execPath, [entry, ...args], {
    cwd: home, timeout: 15000,
    env: { ...process.env, HOME: home, USERPROFILE: home, OPENYIDA_ENDPOINT: origin,
      OPENYIDA_ACCESS_TOKEN: 'legacy-env-token', OPENYIDA_AUTH_MODE: 'env', ...extra },
  });
  try {
    const direct = await run(['app-list', '--type', 'created']);
    expect(JSON.parse(direct.stdout)).toEqual([]);
    const batch = await run(['batch', '--commands', 'app-list --type created', '--json'],
      { TEST_EXTERNAL_AUTH_CHILD_URL: origin + '/' });
    expect(JSON.parse(batch.stdout)).toMatchObject({ success: true, results: [{ success: true, output: [] }] });
    await expect(run(['app-list'], { TEST_EXTERNAL_AUTH_FAIL: '1' })).rejects.toMatchObject({ code: 1 });
    await expect(run(['app-list'], { OPENYIDA_AUTH_CORP_ID: 'other' })).rejects.toMatchObject({ code: 1 });
    await expect(run(['batch', '--commands', 'app-list', '--json'],
      { TEST_EXTERNAL_AUTH_CHANGE_CHILD: '1' })).rejects.toMatchObject({
      code: 1, stdout: expect.stringContaining('EXTERNAL_AUTH_IDENTITY_MISMATCH'),
    });
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(new URL(request.path, origin).searchParams.get('creator')).toBe('user-1');
      expect(request.headers['x-test-proof']).toBe('proof');
      expect(request.headers.authorization).toBeUndefined();
      expect(request.headers.cookie).toBeUndefined();
    }
    expect(fs.readFileSync(legacy, 'utf8')).toBe(saved);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('rejects ambiguous transport targets, mixed credentials and redirects without replay', async () => {
  const adapter = register();
  await provider.prepareAuthProvider();
  const utils = require('../lib/core/utils');
  const silent = { silentStatus: true };
  await expect(utils.httpPost(origin.replace('://', '://user:secret@'), '/api', '', silent))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' });
  await expect(utils.httpGet(origin, '//other.example/api', null, silent))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' });
  await expect(utils.httpPostMultipart(origin, 'https://other.example/path', {}, {}, silent))
    .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_ORIGIN_MISMATCH' });
  expect(adapter.getHeaders).not.toHaveBeenCalled();
  for (const headers of [{}, { Cookie: 'stale' }, { Authorization: 'first', authorization: 'second' }]) {
    adapter.getHeaders.mockResolvedValueOnce(headers);
    await expect(utils.httpGet(origin, '/api', null, silent)).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_HEADERS_FAILED' });
  }
  for (const send of [() => utils.httpGet(origin, '/redirect', null, silent),
    () => utils.httpPostMultipart(origin, '/redirect', {}, {}, silent)]) {
    await expect(utils.requestWithAutoLogin(send, { baseUrl: origin, authMode: 'external' }))
      .rejects.toMatchObject({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' });
  }
  expect(requests.map(req => req.path)).toEqual(['/redirect', '/redirect']);
});

test('only the provider may supply Authorization, without a second session or stale selection', async () => {
  const adapter = register({ getHeaders: async () => ({ Authorization: 'Bearer verified' }) });
  await provider.prepareAuthProvider();
  const utils = require('../lib/core/utils');
  await utils.httpGet(origin, '/api', null, { silentStatus: true, headers: { Authorization: 'Bearer stale', Cookie: 'stale' } });
  expect(requests[0].headers.authorization).toBe('Bearer verified');
  expect(requests[0].headers.cookie).toBeUndefined();
  expect(() => require('../lib/auth/token-store').loadTokenSession()).toThrow(
    expect.objectContaining({ code: 'EXTERNAL_AUTH_PROVIDER_OWNED' }));
  adapter.prepare.mockResolvedValueOnce({ base_url: origin, user_id: 'other', corp_id: 'corp-1' });
  await expect(require('../lib/auth/token-auth').tokenRefresh()).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_IDENTITY_MISMATCH' });
  expect(utils.loadAuthData()).toBeNull();
});

test('empty context is allowed only when a local command does not need a login', async () => {
  register({ prepare: async () => null });
  await expect(provider.prepareAuthProvider({ command: 'app-list' })).rejects.toMatchObject({ code: 'EXTERNAL_AUTH_INVALID_CONTEXT' });
  await expect(provider.prepareAuthProvider({ command: 'copy' })).resolves.toBeNull();
});

test('feedback keeps confirmation and signs only the final request without a local session', async () => {
  const base = 'https://runtime.example.test';
  const adapter = register({ prepare: async () => ({ base_url: base, user_id: 'u1', corp_id: 'c1' }) });
  await provider.prepareAuthProvider();
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    status: 201, json: async () => ({ status: 'submitted', feedbackId: 'OYF-9d82ac00-71bf-47bf-8ac7-a2c271dd2895' }),
  });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-feedback-'));
  try {
    const { run } = require('../lib/feedback/feedback');
    await run(['url']);
    expect(log).toHaveBeenCalledWith(base + '/openyida/feedback');
    const file = path.join(dir, 'feedback.json');
    fs.writeFileSync(file, JSON.stringify({ type: 'error', description: 'Test error' }));
    const args = ['submit', '--input', file, '--request-id', '5d0c5c43-39e3-412f-9065-8b65e8b51659', '--json'];
    await expect(run(args)).rejects.toMatchObject({ code: 'FEEDBACK_CONFIRMATION_REQUIRED' });
    await run([...args, '--preview']);
    expect(fetch).not.toHaveBeenCalled();
    expect(adapter.getHeaders).not.toHaveBeenCalled();
    await run([...args, '--confirm']);
    const url = base + '/openyida/feedback/submit.json';
    expect(adapter.getHeaders).toHaveBeenCalledWith({ url, method: 'POST' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error' }));
    const { headers } = fetch.mock.calls[0][1];
    expect(headers['X-Test-Proof']).toBe('request-proof');
    expect(headers.Authorization).toBeUndefined();
    expect(headers.Cookie).toBeUndefined();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
