'use strict';

const http = require('http');

function oauthError(statusCode, payload) {
  const error = new Error(`http_${statusCode}`);
  error.statusCode = statusCode;
  error.payload = payload;
  return error;
}

function loadDeviceModule(requestJson) {
  jest.resetModules();
  jest.doMock('../lib/auth/token-auth', () => ({
    requestJson,
    getTokenPayload: (response) => {
      if (!response || typeof response !== 'object') { return response || {}; }
      return response.data || response.content || response;
    },
  }));
  return require('../lib/auth/oauth-device');
}

describe('OAuth device authorization flow', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.dontMock('../lib/auth/token-auth');
    jest.resetModules();
  });

  test('uses the camelCase device contract and resolves relative verification URLs', async () => {
    const requestJson = jest.fn()
      .mockResolvedValueOnce({
        content: {
          deviceCode: 'device-1',
          userCode: 'ABCD-EFGH',
          verificationUri: '/openapi/cli/v1/auth/device/verify',
          verificationUriComplete: '/openapi/cli/v1/auth/device/verify?userCode=ABCD-EFGH',
          expiresIn: 60,
          interval: 0.001,
        },
      })
      .mockResolvedValueOnce({ status: 'ok', clientId: 'client-1' })
      .mockResolvedValueOnce({ status: 'ok', state: 'one-time-state/&?' })
      .mockResolvedValueOnce({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    const { runDeviceCodeFlow, DEVICE_GRANT_TYPE } = loadDeviceModule(requestJson);
    const states = [];

    const result = await runDeviceCodeFlow({
      authBaseUrl: 'https://example.test/openapi/cli/v1/auth',
      clientId: 'client-1',
      envHint: 'pre',
      quiet: true,
      onState: state => states.push(state),
    });

    expect(requestJson).toHaveBeenNthCalledWith(1, 'POST',
      'https://example.test/openapi/cli/v1/auth/device/code', {
        clientId: 'client-1',
        envHint: 'pre',
      }, {}, expect.objectContaining({ timeoutMs: expect.any(Number) }));
    expect(requestJson).toHaveBeenNthCalledWith(2, 'GET',
      'https://example.test/openapi/cli/v1/auth/device/verify/check?userCode=ABCD-EFGH',
      undefined, {}, expect.objectContaining({ timeoutMs: expect.any(Number) }));
    expect(requestJson).toHaveBeenNthCalledWith(3, 'GET',
      'https://example.test/openapi/cli/v1/auth/device/verify/state?userCode=ABCD-EFGH',
      undefined, {}, expect.objectContaining({ timeoutMs: expect.any(Number) }));
    expect(requestJson).toHaveBeenNthCalledWith(4, 'POST',
      'https://example.test/openapi/cli/v1/auth/device/token', {
        grantType: DEVICE_GRANT_TYPE,
        deviceCode: 'device-1',
        clientId: 'client-1',
      }, {}, expect.objectContaining({ timeoutMs: expect.any(Number) }));
    expect(states[0]).toMatchObject({
      state: 'awaiting_verification',
      verificationUri: 'https://example.test/openapi/cli/v1/auth/device/verify',
      userCode: 'ABCD-EFGH',
      expiresIn: 60,
    });
    const authorization = new URL(states[0].verificationUriComplete);
    expect(authorization.origin + authorization.pathname).toBe('https://login.dingtalk.com/oauth2/auth');
    expect(authorization.searchParams.get('client_id')).toBe('client-1');
    expect(authorization.searchParams.get('state')).toBe('one-time-state/&?');
    expect(authorization.searchParams.get('scope')).toBe('openid corpid');
    expect(authorization.searchParams.get('prompt')).toBe('consent');
    expect(authorization.searchParams.get('redirect_uri'))
      .toBe('https://example.test/openapi/cli/v1/auth/device/verify?userCode=ABCD-EFGH');
    expect(states[0].verificationUriComplete).not.toContain('device-1');
    expect(result).toMatchObject({ accessToken: 'access-token' });
  });

  test.each(['check', 'state'])('rejects an unusable %s response without emitting a link or polling', async step => {
    const requestJson = jest.fn().mockResolvedValueOnce({
      deviceCode: 'private-device', userCode: 'ABCD-EFGH', verificationUri: '/verify', expiresIn: 600,
    });
    if (step === 'state') {
      requestJson.mockResolvedValueOnce({ status: 'ok', clientId: 'client-1' });
    }
    requestJson.mockResolvedValueOnce({ status: 'expired_token', state: '', message: 'private-device' });
    const { runDeviceCodeFlow } = loadDeviceModule(requestJson);
    const onState = jest.fn();
    await expect(runDeviceCodeFlow({
      authBaseUrl: 'https://example.test/auth', clientId: 'client-1', quiet: true, onState,
    })).rejects.toMatchObject({ code: 'device_link_failed' });
    expect(onState).not.toHaveBeenCalled();
    expect(requestJson.mock.calls.some(call => call[1].endsWith('/device/token'))).toBe(false);
  });

  test('stops immediately for permanent OAuth errors', async () => {
    const requestJson = jest.fn().mockRejectedValue(oauthError(400, {
      error: 'invalid_request',
      errorDescription: 'deviceCode is malformed',
    }));
    const { pollDeviceToken } = loadDeviceModule(requestJson);

    await expect(pollDeviceToken({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      deviceCode: 'bad-device',
      intervalMs: 1,
      timeoutMs: 1000,
    })).rejects.toMatchObject({
      code: 'invalid_request',
      message: 'deviceCode is malformed',
    });
    expect(requestJson).toHaveBeenCalledTimes(1);
  });

  test('retries an unstructured gateway 400 and can recover', async () => {
    const requestJson = jest.fn()
      .mockRejectedValueOnce(oauthError(400, { raw: 'temporary gateway response' }))
      .mockResolvedValueOnce({ accessToken: 'recovered-token' });
    const { pollDeviceToken } = loadDeviceModule(requestJson);
    const states = [];

    await expect(pollDeviceToken({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      deviceCode: 'device-1',
      intervalMs: 1,
      timeoutMs: 1000,
      onState: state => states.push(state),
    })).resolves.toMatchObject({ accessToken: 'recovered-token' });
    expect(states).toEqual(expect.arrayContaining([
      expect.objectContaining({ state: 'poll_retry', statusCode: 400 }),
    ]));
  });

  test('redacts sensitive data in poll_retry body', async () => {
    const requestJson = jest.fn()
      .mockRejectedValueOnce(oauthError(400, { raw: 'token=abc123secret&Cookie: session=xyz' }))
      .mockResolvedValueOnce({ accessToken: 'safe-token' });
    const { pollDeviceToken } = loadDeviceModule(requestJson);
    const states = [];

    await pollDeviceToken({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      deviceCode: 'device-1',
      intervalMs: 1,
      timeoutMs: 1000,
      onState: state => states.push(state),
    });

    const retryState = states.find(s => s.state === 'poll_retry');
    expect(retryState).toBeDefined();
    expect(retryState.body).not.toMatch(/abc123secret/);
    expect(retryState.body).not.toMatch(/session=xyz/);
    expect(retryState.body).toMatch(/\*\*\*/);
  });

  test('does not hang when the real /device/token HTTP response never completes', async () => {
    const server = http.createServer((request, response) => {
      if (request.url === '/auth/device/code') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          deviceCode: 'device-1',
          userCode: 'ABCD-EFGH',
          verificationUri: 'https://example.test/verify',
          expiresIn: 600,
          interval: 0.001,
        }));
      } else if (request.url.startsWith('/auth/device/verify/check?')) {
        response.end(JSON.stringify({ status: 'ok', clientId: 'client-1' }));
      } else if (request.url.startsWith('/auth/device/verify/state?')) {
        response.end(JSON.stringify({ status: 'ok', state: 'one-time-state' }));
      }
      // Intentionally leave /device/token connected without a response.
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      jest.resetModules();
      const { runDeviceCodeFlow } = require('../lib/auth/oauth-device');
      const startTime = Date.now();
      await expect(runDeviceCodeFlow({
        authBaseUrl: `http://127.0.0.1:${port}/auth`,
        clientId: 'client-1',
        quiet: true,
        timeoutMs: 50,
      })).rejects.toMatchObject({ code: 'device_timeout' });
      expect(Date.now() - startTime).toBeLessThan(5000);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  test('does not hang when the real /device/code HTTP response never completes', async () => {
    const server = http.createServer(() => {
      // Intentionally accept the request without sending a response.
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    try {
      jest.resetModules();
      const { runDeviceCodeFlow } = require('../lib/auth/oauth-device');
      await expect(runDeviceCodeFlow({
        authBaseUrl: `http://127.0.0.1:${port}/auth`,
        clientId: 'client-1',
        quiet: true,
        timeoutMs: 50,
      })).rejects.toMatchObject({ code: 'device_timeout' });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  test.each(['check', 'state'])('bounds the real verification %s request by the device timeout', async step => {
    const server = http.createServer((request, response) => {
      response.setHeader('content-type', 'application/json');
      if (request.url === '/auth/device/code') {
        response.end(JSON.stringify({
          deviceCode: 'device-1', userCode: 'ABCD-EFGH', verificationUri: '/verify', expiresIn: 600,
        }));
      } else if (request.url.startsWith('/auth/device/verify/check?') && step !== 'check') {
        response.end(JSON.stringify({ status: 'ok', clientId: 'client-1' }));
      }
      // Hold the selected verification request open to exercise the HTTP deadline.
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      jest.resetModules();
      const { requestDeviceCode } = require('../lib/auth/oauth-device');
      await expect(requestDeviceCode({
        authBaseUrl: `http://127.0.0.1:${server.address().port}/auth`, clientId: 'client-1', timeoutMs: 100,
      })).rejects.toMatchObject({ code: 'device_timeout' });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });

  test('applies slow_down to subsequent polling', async () => {
    jest.useFakeTimers();
    const requestJson = jest.fn()
      .mockRejectedValueOnce(oauthError(400, { error: 'slow_down' }))
      .mockResolvedValueOnce({ accessToken: 'access-token' });
    const { pollDeviceToken } = loadDeviceModule(requestJson);
    const states = [];

    const resultPromise = pollDeviceToken({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      deviceCode: 'device-1',
      intervalMs: 1000,
      timeoutMs: 10000,
      onState: state => states.push(state),
    });
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(6000);

    await expect(resultPromise).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(states).toEqual(expect.arrayContaining([
      expect.objectContaining({ state: 'slow_down', intervalMs: 6000 }),
    ]));
  });

  test('caps the server device lifetime with the caller timeout', async () => {
    jest.useFakeTimers();
    const requestJson = jest.fn()
      .mockResolvedValueOnce({
        deviceCode: 'device-1',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://example.test/verify',
        expiresIn: 600,
        interval: 0.001,
      })
      .mockResolvedValueOnce({ status: 'ok', clientId: 'client-1' })
      .mockResolvedValueOnce({ status: 'ok', state: 'one-time-state' })
      .mockRejectedValue(oauthError(400, { error: 'authorization_pending' }));
    const { runDeviceCodeFlow } = loadDeviceModule(requestJson);

    const resultPromise = runDeviceCodeFlow({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      quiet: true,
      timeoutMs: 30,
    });
    const rejection = expect(resultPromise).rejects.toMatchObject({ code: 'device_timeout' });
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(30);

    await rejection;
  });

  test('deducts device-code request time from the polling budget', async () => {
    jest.useFakeTimers();
    const requestJson = jest.fn()
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({
        deviceCode: 'device-1',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://example.test/verify',
        expiresIn: 600,
        interval: 0.001,
      }), 20)))
      .mockResolvedValueOnce({ status: 'ok', clientId: 'client-1' })
      .mockResolvedValueOnce({ status: 'ok', state: 'one-time-state' })
      .mockResolvedValueOnce({ accessToken: 'access-token' });
    const { runDeviceCodeFlow } = loadDeviceModule(requestJson);

    const resultPromise = runDeviceCodeFlow({
      authBaseUrl: 'https://example.test/auth',
      clientId: 'client-1',
      quiet: true,
      timeoutMs: 30,
    });
    await jest.advanceTimersByTimeAsync(20);
    await expect(resultPromise).resolves.toMatchObject({ accessToken: 'access-token' });

    const codeBudget = requestJson.mock.calls[0][4].timeoutMs;
    const pollBudget = requestJson.mock.calls[3][4].timeoutMs;
    expect(codeBudget).toBe(30);
    expect(pollBudget).toBeLessThanOrEqual(10);
  });

  test('deducts link preparation from the device lifetime and preserves that expiry when saved', async () => {
    jest.useFakeTimers();
    const startedAt = Date.now();
    const requestJson = jest.fn()
      .mockResolvedValueOnce({
        deviceCode: 'device-1', userCode: 'ABCD-EFGH', verificationUri: '/verify', expiresIn: 0.06,
      })
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({
        status: 'ok', clientId: 'client-1',
      }), 20)))
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({
        status: 'ok', state: 'one-time-state',
      }), 20)));
    const device = loadDeviceModule(requestJson);
    const result = device.requestDeviceCode({
      authBaseUrl: 'https://example.test/auth', clientId: 'client-1', timeoutMs: 1000,
    });
    await jest.advanceTimersByTimeAsync(40);
    const code = await result;
    expect(code.expiresAt).toBe(startedAt + 60);
    expect(requestJson.mock.calls[2][4].timeoutMs).toBe(40);
    const fs = require('fs');
    jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {});
    const write = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
    try {
      const record = device.savePendingDeviceCode(code, {
        authBaseUrl: 'https://example.test/auth', clientId: 'client-1',
      }, { authDir: '/unused-device-test' });
      expect(record.expiresAt).toBe(startedAt + 60);
      expect(write).toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
    }
  });
});

describe('Two-step device code flow (sandbox-safe)', () => {
  const path = require('path');
  const os = require('os');
  let tmpAuthDir;

  beforeEach(() => {
    tmpAuthDir = path.join(os.tmpdir(), `openyida-device-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    process.env.OPENYIDA_AUTH_DIR = tmpAuthDir;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.dontMock('../lib/auth/token-auth');
    jest.resetModules();
    delete process.env.OPENYIDA_AUTH_DIR;
  });

  test('step 1 (--request-only) persists device code to disk without polling', async () => {
    const requestJson = jest.fn().mockResolvedValueOnce({
      deviceCode: 'device-pending-1',
      userCode: 'WXYZ-1234',
      verificationUri: 'https://example.test/verify',
      verificationUriComplete: 'https://example.test/verify?userCode=WXYZ-1234',
      expiresIn: 600,
      interval: 5,
    })
      .mockResolvedValueOnce({ status: 'ok', clientId: 'client-1' })
      .mockResolvedValueOnce({ status: 'ok', state: 'one-time-state' });
    const mod = loadDeviceModule(requestJson);

    // Simulate what token-auth.js does in deviceRequestOnly mode.
    const code = await mod.requestDeviceCode({
      authBaseUrl: 'https://example.test/openapi/cli/v1/auth',
      clientId: 'client-1',
      scope: 'openid corpid',
    });
    const record = mod.savePendingDeviceCode(code, {
      authBaseUrl: 'https://example.test/openapi/cli/v1/auth',
      clientId: 'client-1',
      scope: 'openid corpid',
    });

    // Prepare the direct link without polling for a token.
    expect(requestJson).toHaveBeenCalledTimes(3);
    expect(new URL(record.verificationUriComplete).hostname).toBe('login.dingtalk.com');
    expect(record.deviceCode).toBe('device-pending-1');
    expect(record.userCode).toBe('WXYZ-1234');

    // File should exist on disk.
    const fs = require('fs');
    const filePath = mod.getPendingFilePath({ authDir: tmpAuthDir });
    expect(fs.existsSync(filePath)).toBe(true);
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    expect(saved.deviceCode).toBe('device-pending-1');
    expect(saved.expiresAt).toBeGreaterThan(Date.now());
  });

  test('step 2 (--poll) loads pending code and polls to completion', async () => {
    const requestJson = jest.fn()
      .mockResolvedValueOnce({ accessToken: 'polled-token', refreshToken: 'refresh-1' });
    const mod = loadDeviceModule(requestJson);

    // Seed a pending device code on disk.
    mod.savePendingDeviceCode(
      { deviceCode: 'device-resume-1', userCode: 'ABCD-EFGH', verificationUri: 'https://example.test/verify', expiresIn: 600, interval: 5 },
      { authBaseUrl: 'https://example.test/openapi/cli/v1/auth', clientId: 'client-1' }
    );

    const pending = mod.loadPendingDeviceCode({ authDir: tmpAuthDir });
    expect(pending).not.toBeNull();
    expect(pending.deviceCode).toBe('device-resume-1');

    const result = await mod.pollDeviceToken({
      authBaseUrl: pending.authBaseUrl,
      clientId: pending.clientId,
      deviceCode: pending.deviceCode,
      intervalMs: 5000,
      timeoutMs: 30000,
    });
    expect(result).toMatchObject({ accessToken: 'polled-token' });
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(requestJson).toHaveBeenCalledWith(
      'POST',
      'https://example.test/openapi/cli/v1/auth/device/token',
      expect.objectContaining({ deviceCode: 'device-resume-1' }),
      {},
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    );
  });

  test('step 2 fails gracefully when no pending code exists', () => {
    const mod = loadDeviceModule(jest.fn());
    const pending = mod.loadPendingDeviceCode({ authDir: tmpAuthDir });
    expect(pending).toBeNull();
  });

  test('clearPendingDeviceCode removes the file', () => {
    const fs = require('fs');
    const mod = loadDeviceModule(jest.fn());
    mod.savePendingDeviceCode(
      { deviceCode: 'to-clear', userCode: 'XXXX', verificationUri: '', expiresIn: 60, interval: 5 },
      { authBaseUrl: 'https://example.test/auth', clientId: 'client-1' }
    );
    const filePath = mod.getPendingFilePath({ authDir: tmpAuthDir });
    expect(fs.existsSync(filePath)).toBe(true);
    mod.clearPendingDeviceCode({ authDir: tmpAuthDir });
    expect(fs.existsSync(filePath)).toBe(false);
  });
});
