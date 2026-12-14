'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
jest.mock('../lib/auth/oauth-loopback', () => ({ runDingtalkLoopback: jest.fn() }));
const { runDingtalkLoopback } = require('../lib/auth/oauth-loopback');
const { tokenLogin, tokenStatus, tokenRefresh, getAccessToken } = require('../lib/auth/token-auth');
const { saveTokenSession, saveProjectLegacyTokenSession, getUserProfileFilePath, getAuthProfilePointerFilePath } = require('../lib/auth/token-store');
const { isCodexWindowsOAuth, finalizeStandaloneLogin } = require('../lib/auth/codex-windows');

const ACCESS = 'fixture-access-never-print';
const REFRESH = 'fixture-refresh-never-print';

describe('Codex Windows OAuth compatibility', () => {
  let directory; let options; let session; let server;
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-codex-auth-'));
    fs.writeFileSync(path.join(directory, 'config.json'), '{}');
    options = { projectRoot: directory, authDir: path.join(directory, 'auth'), envName: 'public',
      platform: 'win32', env: { CODEX_THREAD_ID: 'fixture' }, requirePersistence: true,
      dingtalkVersion: 'domestic', noBrowser: true };
    server = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(session));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    options.endpoint = `http://127.0.0.1:${server.address().port}`;
    session = { access_token: ACCESS, refresh_token: REFRESH, base_url: options.endpoint,
      client_id: 'fixture-client', corp_id: 'fixture-corp', user_id: 'fixture-user' };
    runDingtalkLoopback.mockReset();
    runDingtalkLoopback.mockResolvedValue({ code: 'fixture-code', redirectUri: 'http://127.0.0.1/callback', state: 'fixture' });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test.each([
    ['Windows Codex', 'win32', { CODEX_THREAD_ID: 'fixture' }, true],
    ['macOS Codex', 'darwin', { CODEX_THREAD_ID: 'fixture' }, false],
    ['Linux Codex', 'linux', { CODEX_THREAD_ID: 'fixture' }, false],
    ['QwenWork desktop with inherited Codex variables', 'win32', { CODEX_THREAD_ID: 'fixture', QWENWORK_INTEGRATION_MODE: 'desktop' }, false],
    ['QwenWork web with inherited Codex variables', 'win32', { CODEX_THREAD_ID: 'fixture', QWENWORK_SANDBOX_ID: 'fixture' }, false],
    ['Qoder', 'win32', { CODEX_THREAD_ID: 'fixture', QODER_PRODUCT_ID: 'qoder', QODER_SESSION_TYPE: 'app' }, false],
    ['injected access token', 'win32', { CODEX_THREAD_ID: 'fixture', OPENYIDA_ACCESS_TOKEN: ACCESS }, false],
    ['injected refresh token', 'win32', { CODEX_THREAD_ID: 'fixture', OPENYIDA_REFRESH_TOKEN: REFRESH }, false],
    ['env token mode', 'win32', { CODEX_THREAD_ID: 'fixture', OPENYIDA_AUTH_MODE: 'token' }, false],
    ['managed task grant', 'win32', { CODEX_THREAD_ID: 'fixture', OPENYIDA_MANAGED_RUN: '1' }, false],
  ])('scope is limited to %s', (_name, platform, env, expected) => {
    expect(isCodexWindowsOAuth({ platform, env, cwd: directory })).toBe(expected);
  });

  function denyDirectories(targets) {
    const mkdir = fs.mkdirSync;
    jest.spyOn(fs, 'mkdirSync').mockImplementation((target, ...args) => {
      if (targets.some(root => String(target).startsWith(root))) {
        throw Object.assign(new Error('fixture write denied'), { code: 'EPERM', syscall: 'mkdir' });
      }
      return mkdir(target, ...args);
    });
  }

  test('two denied stores fail standalone login without returning credentials', async () => {
    denyDirectories([options.authDir, path.join(directory, '.cache')]);
    const result = await tokenLogin(options);
    expect(result).toMatchObject({ ok: false, can_auto_use: false, failure_reason: 'auth_persistence_failed',
      auth_store: 'process', user_auth_store_writable: false });
    expect(result.storage_errors).toEqual(expect.arrayContaining([
      { store: 'user', operation: 'write', code: 'EPERM', syscall: 'mkdir' }, { store: 'project_cache', operation: 'write', code: 'EPERM', syscall: 'mkdir' },
    ]));
    expect(JSON.stringify(result)).not.toMatch(new RegExp(`${ACCESS}|${REFRESH}`));
  });

  test('project-cache fallback remains a successful reusable login', async () => {
    denyDirectories([options.authDir]);
    const result = await tokenLogin(options);
    expect(result).toMatchObject({ access_token: ACCESS, auth_store: 'project_cache', persistence_scope: 'project' });
    expect(result.failure_reason).toBeUndefined();
    expect(tokenStatus(options)).toMatchObject({ ok: true, can_auto_use: true });
  });

  test('a failed project pointer does not invalidate a persisted user profile', async () => {
    saveTokenSession({ ...session, corp_id: 'previous-corp' }, options);
    denyDirectories([path.dirname(getAuthProfilePointerFilePath(options))]);
    const result = await tokenLogin(options);
    expect(result).toMatchObject({ auth_store: 'user', persistence_scope: 'user' });
    expect(result.warning).toContain('project_auth_pointer_unavailable');
    expect(result.failure_reason).toBeUndefined();
    expect(result.next_step_commands).toEqual([`openyida auth profile switch ${result.auth_profile}`]);
  });

  test('an unreadable project pointer cannot silently select another profile', () => {
    saveTokenSession(session, options);
    const pointerFile = getAuthProfilePointerFilePath(options);
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === pointerFile) { throw Object.assign(new Error('fixture denied'), { code: 'EPERM', syscall: 'open' }); }
      return read(file, ...args);
    });
    expect(tokenStatus(options)).toMatchObject({ ok: false, failure_reason: 'auth_store_access_denied',
      storage_errors: expect.arrayContaining([{ store: 'project_pointer', operation: 'read', code: 'EPERM', syscall: 'open', selected: true }]) });
  });

  test('an unreadable selected profile stops OAuth and cannot switch to another organization', async () => {
    saveTokenSession({ ...session, corp_id: 'other-corp' }, options);
    const selected = saveTokenSession(session, options);
    const selectedFile = getUserProfileFilePath(selected.auth_profile, options);
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === selectedFile) { throw Object.assign(new Error('fixture denied'), { code: 'EACCES', syscall: 'open' }); }
      return read(file, ...args);
    });
    expect(tokenStatus(options)).toMatchObject({ can_auto_use: false, failure_reason: 'auth_store_access_denied' });
    await expect(tokenLogin(options)).resolves.toMatchObject({ ok: false, failure_reason: 'auth_store_access_denied' });
    await expect(getAccessToken(options)).rejects.toMatchObject({ code: 'AUTH_STORE_ACCESS_DENIED' });
    await expect(tokenRefresh(options)).rejects.toMatchObject({ code: 'AUTH_STORE_ACCESS_DENIED' });
    expect(runDingtalkLoopback).not.toHaveBeenCalled();
  });

  test('an inaccessible user directory does not block a valid project-cache session', () => {
    saveProjectLegacyTokenSession(session, options);
    const readDirectory = fs.readdirSync;
    jest.spyOn(fs, 'readdirSync').mockImplementation((target, ...args) => {
      if (String(target).startsWith(options.authDir)) { throw Object.assign(new Error('fixture denied'), { code: 'EPERM' }); }
      return readDirectory(target, ...args);
    });
    expect(tokenStatus(options)).toMatchObject({ ok: true, auth_store: 'project_cache' });
  });

  test('unrelated corrupt profiles do not affect the current profile or require writes', () => {
    saveTokenSession(session, options);
    fs.writeFileSync(path.join(options.authDir, 'profiles', 'broken.json'), '{invalid');
    const write = jest.spyOn(fs, 'writeFileSync');
    expect(tokenStatus(options)).toMatchObject({ ok: true, auth_store: 'user' });
    expect(write).not.toHaveBeenCalled();
  });

  test('persist:false remains usable for the cloud fallback without saving', async () => {
    const saved = saveTokenSession(session, options);
    const selectedFile = getUserProfileFilePath(saved.auth_profile, options);
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (file === selectedFile) { throw Object.assign(new Error('fixture denied'), { code: 'EACCES' }); }
      return read(file, ...args);
    });
    const write = jest.spyOn(fs, 'writeFileSync');
    await expect(tokenLogin({ ...options, persist: false })).resolves.toMatchObject({ access_token: ACCESS, can_auto_use: true });
    expect(write).not.toHaveBeenCalled();
  });

  test('standalone login fails if the exact newly saved profile cannot be read back', async () => {
    const read = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (String(file).startsWith(path.join(options.authDir, 'profiles'))) {
        throw Object.assign(new Error('fixture denied'), { code: 'EACCES', syscall: 'open' });
      }
      return read(file, ...args);
    });
    await expect(tokenLogin(options)).resolves.toMatchObject({ ok: false, failure_reason: 'auth_persistence_failed',
      storage_errors: [{ store: 'user', operation: 'read', code: 'EACCES', syscall: 'open' }] });
  });

  test('task grants retain valid attempt-scope memory authentication', () => {
    const env = { CODEX_THREAD_ID: 'fixture', OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_fixture',
      OPENYIDA_AGENT_CORP_ID: 'fixture-corp', OPENYIDA_AGENT_USER_ID: 'fixture-user', OPENYIDA_AGENT_RUN_ID: 'fixture-run',
      OPENYIDA_AGENT_ATTEMPT_ID: 'fixture-attempt', OPENYIDA_AGENT_BASE_URL: 'https://www.aliwork.com',
      OPENYIDA_AGENT_TASK_GRANT: 'fixture-grant-not-for-output' };
    expect(tokenStatus({ ...options, env })).toMatchObject({ ok: true, auth_source: 'task_grant',
      auth_store: 'runtime_memory', persistence_scope: 'attempt', can_auto_use: true });
  });

  test.each(['qwenwork', 'claude', 'cursor'])('%s keeps the library process fallback contract', (tool) => {
    denyDirectories([options.authDir, path.join(directory, '.cache')]);
    const settings = { ...options, runtime: { tool } };
    const saved = saveTokenSession(session, settings);
    expect(saved.auth_store).toBe('process');
    expect(finalizeStandaloneLogin(saved, settings)).toBe(saved);
  });

  test('injected credentials keep process-scope success', () => {
    expect(tokenStatus({ ...options, env: { CODEX_THREAD_ID: 'fixture', OPENYIDA_AUTH_MODE: 'token', OPENYIDA_ACCESS_TOKEN: ACCESS } }))
      .toMatchObject({ ok: true, can_auto_use: true, auth_source: 'env', persistence_scope: 'process' });
  });

  test('a refreshed token remains usable for the current request when both stores become read-only', async () => {
    saveProjectLegacyTokenSession({ ...session, access_token: undefined }, options);
    session = { ...session, access_token: 'fixture-rotated-access', refresh_token: 'fixture-rotated-refresh' };
    denyDirectories([options.authDir, path.join(directory, '.cache')]);
    await expect(getAccessToken(options)).resolves.toBe('fixture-rotated-access');
  });

  test('CLI returns nonzero when both stores fail on simulated Windows Codex', async () => {
    const env = { ...process.env, CODEX_THREAD_ID: 'fixture', OPENYIDA_ENDPOINT: options.endpoint,
      OPENYIDA_AUTH_DIR: options.authDir, OPENYIDA_AUTH_MODE: '', OPENYIDA_ACCESS_TOKEN: '', OPENYIDA_REFRESH_TOKEN: '',
      OPENYIDA_AUTH_PROFILE: '', OPENYIDA_AUTH_CORP_ID: '', OPENYIDA_AUTH_USER_ID: '', OPENYIDA_MANAGED_RUN: '',
      QWENWORK_INTEGRATION_MODE: '', QWENWORKCN_INTEGRATION_MODE: '', QWENWORK_SANDBOX_ID: '', QWENWORK: '',
      QODER_WORK_INTEGRATION_PRODUCT: '', QODER_PRODUCT_ID: '', QODER_IDE: '', QODER_AGENT: '',
      OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_SKIP_UPDATE_CHECK: '1', CI: '1', OPENYIDA_TEST_DENY_CACHE: path.join(directory, '.cache') };
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--require', path.join(__dirname, 'fixtures/codex-windows-auth-preload.js'),
        path.join(__dirname, '../bin/yida.js'), 'login', '--no-browser', '--json'], { cwd: directory, env });
      let stdout = ''; let stderr = '';
      child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
      child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
    });
    if (result.code !== 1) { throw new Error(JSON.stringify(result)); }
    expect(JSON.parse(result.stdout.trim())).toMatchObject({ type: 'login_result', ok: false,
      can_auto_use: false, failure_reason: 'auth_persistence_failed' });
    expect(result.stdout + result.stderr).not.toMatch(new RegExp(`${ACCESS}|${REFRESH}`));
  });
});
