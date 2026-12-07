'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { tokenLogin } = require('../lib/auth/token-auth');
const device = require('../lib/auth/oauth-device');
const { listUserAuthProfiles, loadTokenSession, saveTokenSession } = require('../lib/auth/token-store');

const execFileAsync = promisify(execFile);

describe('tokenLogin two-step device authorization', () => {
  let root;
  let options;
  let server;
  let requests;
  let holdTokenResponse;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-token-device-'));
    requests = [];
    holdTokenResponse = false;
    server = http.createServer((request, response) => {
      const chunks = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        requests.push({ path: request.url, body: body ? JSON.parse(body) : null });
        response.setHeader('content-type', 'application/json');
        if (request.url.endsWith('/device/code')) {
          response.end(JSON.stringify({ content: {
            deviceCode: 'test-device-code',
            userCode: 'TEST-CODE',
            verificationUri: '/verify',
            expiresIn: 600,
            interval: 0.001,
          } }));
        } else if (request.url.includes('/device/verify/check?')) {
          response.end(JSON.stringify({ status: 'ok', clientId: 'test-client' }));
        } else if (request.url.includes('/device/verify/state?')) {
          response.end(JSON.stringify({ status: 'ok', state: 'one-time-state' }));
        } else if (request.url.endsWith('/auth/status')) {
          response.end(JSON.stringify({ status: 'ok', auth_mode: 'token', can_auto_use: true, corp_id: 'test-corp', user_id: 'test-user' }));
        } else if (!holdTokenResponse) {
          // Omit baseUrl/clientId to exercise the real persistence fallback.
          response.end(JSON.stringify({ content: {
            accessToken: 'test-access-token',
            refreshToken: 'test-refresh-token',
            corpId: 'test-corp',
            userId: 'test-user',
          } }));
        }
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    options = {
      device: true,
      quiet: true,
      projectRoot: root,
      authDir: path.join(root, 'auth'),
      endpoint: `http://127.0.0.1:${server.address().port}`,
      clientId: 'test-client',
      env: {},
    };
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });

  function seedPending(expiresIn = 600) {
    return device.savePendingDeviceCode({
      deviceCode: 'test-device-code',
      userCode: 'TEST-CODE',
      verificationUri: `${options.endpoint}/verify`,
      expiresIn,
      interval: 0.001,
    }, {
      authBaseUrl: `${options.endpoint}/openapi/cli/v1/auth`,
      clientId: options.clientId,
      envHint: 'pre',
    }, options);
  }

  function webOptions(extra = {}) {
    return { ...options, verifySession: true,
      runtime: { tool: 'qwenwork', subtype: 'qwenwork_web' },
      env: { QWENWORK_AGENT_TOKEN: 'fixture-host-agent', QWENWORK_GATEWAY_URL: 'https://gateway.example.test' },
      ...extra };
  }

  function seedHost(current = webOptions()) {
    return saveTokenSession({ base_url: options.endpoint, client_id: options.clientId,
      corp_id: 'host-corp', user_id: 'host-user', access_token: 'fixture-host-token',
      credential_source: 'qwenwork_cloud' }, current);
  }

  test('Web request keeps the host selection; poll verifies and selects only the authorized organization', async () => {
    const current = webOptions();
    seedHost(current);
    const target = { ...current, corpId: 'test-corp' };
    const issued = await tokenLogin({ ...target, deviceRequestOnly: true });
    expect(issued).toMatchObject({ status: 'device_code_issued', can_auto_use: false });
    expect(loadTokenSession(current)).toMatchObject({ corp_id: 'host-corp', credential_source: 'qwenwork_cloud' });
    const result = await tokenLogin({ ...target, devicePoll: true });
    expect(result).toMatchObject({ corp_id: 'test-corp', credential_source: 'dingtalk_oauth' });
    expect(loadTokenSession(current)).toMatchObject({ corp_id: 'test-corp', access_token: 'test-access-token' });
    expect(requests.at(-1).path).toBe('/openapi/cli/v1/auth/status');
    expect(listUserAuthProfiles(current)).toHaveLength(2);
  });

  test('concurrent Web requests reuse the same unexpired authorization without changing the host', async () => {
    const current = webOptions({ corpId: 'test-corp' });
    const issued = await Promise.all([tokenLogin({ ...current, deviceRequestOnly: true }), tokenLogin({ ...current, deviceRequestOnly: true })]);
    expect(issued[0].verificationUriComplete).toBe(issued[1].verificationUriComplete);
    expect(requests).toHaveLength(3);
    expect(listUserAuthProfiles(current)).toEqual([]);
  });

  test.each([
    ['target organization', current => ({ ...current, corpId: 'another-corp' })],
    ['target user', current => ({ ...current, userId: 'another-user' })],
    ['host identity', current => ({ ...current, env: { ...current.env, QWENWORK_AGENT_TOKEN: 'another-agent' } })],
  ])('Web poll rejects a changed %s before redeeming or changing the current selection', async (_name, change) => {
    const current = webOptions();
    seedHost(current);
    const target = { ...current, corpId: 'test-corp' };
    await tokenLogin({ ...target, deviceRequestOnly: true });
    const count = requests.length;
    await expect(tokenLogin({ ...change(target), devicePoll: true })).rejects.toMatchObject({ code: 'DEVICE_CONTEXT_MISMATCH' });
    expect(requests).toHaveLength(count);
    expect(loadTokenSession(current).corp_id).toBe('host-corp');
  });

  test('Web pending authorization cannot be resumed in another project', async () => {
    const current = webOptions({ corpId: 'test-corp' });
    await tokenLogin({ ...current, deviceRequestOnly: true });
    await expect(tokenLogin({ ...current, projectRoot: path.join(root, 'another-project'), devicePoll: true }))
      .resolves.toMatchObject({ status: 'no_pending_device_code', can_auto_use: false });
    expect(requests).toHaveLength(3);
  });

  test('Web poll rejects a project selection changed while the user was authorizing', async () => {
    const current = webOptions();
    seedHost(current);
    const target = { ...current, corpId: 'test-corp' };
    await tokenLogin({ ...target, deviceRequestOnly: true });
    saveTokenSession({ base_url: options.endpoint, client_id: options.clientId,
      corp_id: 'new-selection', user_id: 'another-user', access_token: 'fixture-new-token' }, current);
    await expect(tokenLogin({ ...target, devicePoll: true })).rejects.toMatchObject({ code: 'DEVICE_CONTEXT_MISMATCH' });
    expect(requests).toHaveLength(3);
    expect(loadTokenSession(current).corp_id).toBe('new-selection');
  });

  test('Web device token for a different organization never replaces the host session', async () => {
    const current = webOptions();
    seedHost(current);
    const target = { ...current, corpId: 'requested-corp' };
    await tokenLogin({ ...target, deviceRequestOnly: true });
    await expect(tokenLogin({ ...target, devicePoll: true })).rejects.toMatchObject({ code: 'TOKEN_AUTH_REQUIRED', details: { reason: 'oauth_target_identity_mismatch' } });
    expect(loadTokenSession(current).corp_id).toBe('host-corp');
    expect(listUserAuthProfiles(current)).toHaveLength(1);
  });

  test('request-only prints instructions by default without polling or saving a token', async () => {
    const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
    const states = [];
    const result = await tokenLogin({
      ...options,
      quiet: false,
      deviceRequestOnly: true,
      onDeviceState: state => states.push(state),
    });

    expect(result).toMatchObject({ ok: true, status: 'device_code_issued', can_auto_use: false });
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('TEST-CODE');
    expect(stderr.mock.calls.map(call => call[0]).join('')).toContain('https://login.dingtalk.com/oauth2/auth?');
    expect(states).toContainEqual(expect.objectContaining({
      state: 'awaiting_verification',
      verificationUri: `${options.endpoint}/verify`,
    }));
    expect(requests).toHaveLength(3);
    const link = new URL(result.verificationUriComplete);
    expect(link.searchParams.get('redirect_uri')).toBe(`${options.endpoint}/verify?userCode=TEST-CODE`);
    expect(link.searchParams.get('state')).toBe('one-time-state');
    expect(device.loadPendingDeviceCode(options)).toMatchObject({ clientId: 'test-client' });
    expect(listUserAuthProfiles(options)).toEqual([]);
  });

  test('request and poll persist a token using the issuing environment and client', async () => {
    await tokenLogin({ ...options, deviceRequestOnly: true, envHint: 'pre' });
    const result = await tokenLogin({ ...options, devicePoll: true });

    expect(result).toMatchObject({
      base_url: options.endpoint,
      client_id: 'test-client',
      access_token: 'test-access-token',
      auth_store: 'user',
    });
    expect(loadTokenSession(options)).toMatchObject({
      base_url: options.endpoint,
      client_id: 'test-client',
      access_token: 'test-access-token',
    });
    expect(requests).toEqual([
      { path: '/openapi/cli/v1/auth/device/code', body: {
        clientId: 'test-client', scope: 'openid corpid', envHint: 'pre',
      } },
      { path: '/openapi/cli/v1/auth/device/verify/check?userCode=TEST-CODE', body: null },
      { path: '/openapi/cli/v1/auth/device/verify/state?userCode=TEST-CODE', body: null },
      { path: '/openapi/cli/v1/auth/device/token', body: {
        clientId: 'test-client', deviceCode: 'test-device-code', grantType: device.DEVICE_GRANT_TYPE,
      } },
    ]);
    expect(device.loadPendingDeviceCode(options)).toBeNull();
  });

  test.each([
    ['endpoint', { endpoint: 'https://other.example.test' }],
    ['client', { clientId: 'another-client' }],
    ['environment hint', { envHint: 'production' }],
  ])('rejects a different %s before redeeming the code', async (_name, change) => {
    const pending = seedPending();
    await expect(tokenLogin({ ...options, ...change, devicePoll: true }))
      .rejects.toMatchObject({ code: 'DEVICE_CONTEXT_MISMATCH' });
    expect(requests).toEqual([]);
    expect(device.loadPendingDeviceCode(options)).toEqual(pending);
    expect(listUserAuthProfiles(options)).toEqual([]);
  });

  test('accepts a normalized matching endpoint and explicit matching hint', async () => {
    seedPending();
    await expect(tokenLogin({
      ...options, endpoint: `${options.endpoint}/`, envHint: 'pre', devicePoll: true,
    })).resolves.toMatchObject({ base_url: options.endpoint, client_id: options.clientId });
  });

  test.each([
    ['caller option', { timeoutMs: 60 }],
    ['environment variable', { env: { OPENYIDA_OAUTH_TIMEOUT_MS: '60' } }],
  ])('honors the %s timeout during an unfinished HTTP request', async (_name, timeoutOptions) => {
    // Keep HTTP I/O real, but do not spend the timeout budget on CI scheduling.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    seedPending();
    holdTokenResponse = true;
    const received = new Promise(resolve => {
      server.once('request', request => request.once('end', resolve));
    });
    let outcome;
    const login = tokenLogin({ ...options, ...timeoutOptions, devicePoll: true }).then(
      value => { outcome = { value }; },
      error => { outcome = { error }; }
    );
    await received;
    expect(requests).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(59);
    expect(outcome).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(outcome).toMatchObject({ error: { code: 'device_timeout' } });
    await login;
    expect(device.loadPendingDeviceCode(options)).not.toBeNull();
    expect(listUserAuthProfiles(options)).toEqual([]);
  });

  test('does not extend a device lifetime shorter than one second', async () => {
    seedPending(0.1);
    holdTokenResponse = true;
    const start = Date.now();
    await expect(tokenLogin({ ...options, devicePoll: true, timeoutMs: 5000 }))
      .rejects.toMatchObject({ code: 'device_timeout' });
    expect(Date.now() - start).toBeLessThan(700);
    expect(listUserAuthProfiles(options)).toEqual([]);
  });

  test('clears an already expired code without making a token request', async () => {
    const pending = seedPending();
    jest.spyOn(Date, 'now').mockReturnValue(pending.expiresAt + 1);
    await expect(tokenLogin({ ...options, devicePoll: true }))
      .resolves.toMatchObject({ ok: false, status: 'device_code_expired', can_auto_use: false });
    expect(requests).toEqual([]);
    expect(device.loadPendingDeviceCode(options)).toBeNull();
    expect(listUserAuthProfiles(options)).toEqual([]);
  });

  test.each([
    ['ordinary OAuth', {}],
    ['QwenWork Web', { QWENWORK_SANDBOX_ID: 'fixture-sandbox', QWENWORK_AGENT_TOKEN: 'fixture-agent', QWENWORK_GATEWAY_URL: 'https://gateway.example.test' }],
  ])('%s CLI completes request-only and poll in separate processes', async (_name, hostEnv) => {
    const cli = path.join(__dirname, '..', 'bin', 'yida.js');
    const env = {
      ...process.env,
      HOME: root,
      USERPROFILE: root,
      OPENYIDA_AUTH_DIR: options.authDir,
      OPENYIDA_AUTH_MODE: '',
      OPENYIDA_ENDPOINT: '',
      OPENYIDA_NO_AUTO_UPDATE: '1',
      YIDA_AUTH_ENABLED: '',
      YIDA_QUIET: '',
      CI: '1',
      ...hostEnv,
    };
    const common = [cli, 'login', '--device', '--endpoint', options.endpoint, '--client-id', options.clientId];
    const requested = await execFileAsync(process.execPath, [...common, '--request-only'], { cwd: root, env });
    const events = requested.stdout.trim().split('\n').map(line => JSON.parse(line));
    expect(events).toContainEqual(expect.objectContaining({
      type: 'device_login_state', state: 'awaiting_verification', userCode: 'TEST-CODE',
    }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'login_result', status: 'device_code_issued' }));
    expect(requested.stderr).toContain('TEST-CODE');

    const polled = await execFileAsync(process.execPath, [...common, '--poll'], { cwd: root, env });
    expect(JSON.parse(polled.stdout.trim())).toMatchObject({
      type: 'login_result', ok: true, status: 'ok', base_url: options.endpoint,
    });
    expect(loadTokenSession(options)).toMatchObject({ base_url: options.endpoint, client_id: options.clientId });
    expect(device.loadPendingDeviceCode(options)).toBeNull();
  });
});
