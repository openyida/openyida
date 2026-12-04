'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');
jest.mock('../lib/auth/token-auth', () => ({
  ...jest.requireActual('../lib/auth/token-auth'),
  tokenLogin: jest.fn(),
}));
const { tokenLogin } = require('../lib/auth/token-auth');
const { ensureQwenWorkLogin } = require('../lib/auth/qwenwork-login');
const { loadTokenSession } = require('../lib/auth/token-store');
const { saveEnvsConfig } = require('../lib/core/env-manager');
const EXCHANGE_ORIGIN = 'https://davidtest.aliwork.com';
const AGENT = 'fixture-cloud-agent-secret';
const YIDA = 'fixture-yida-secret';
const USER = 'fixture-qwen-user';
const CORP = 'ding0123456789abcdef0123456789abcdef';
const ODS = 'yida0123456789abcdef0123456789abcdef';
const PERSONAL = 'ps0123456789abcdef0123456789abcdef';
const REFRESH = 'fixture-yida-private-refresh';
const QWEN = [ { alg: 'HS256' }, { sub: USER, user_id: USER, biz_org_id: 'qwen-org', exp: Math.floor(Date.now() / 1000) + 3600 } ].map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.') + '.signature';
function session() { return { status: 'ok', auth_mode: 'token', can_auto_use: true, token_type: 'Bearer', credential_source: 'qwenwork_cloud', access_token: YIDA, expires_in: 300, corp_id: CORP, user_id: 'yida-user' }; }
function status() { return { status: 'ok', auth_mode: 'token', can_auto_use: true, corp_id: CORP, user_id: 'yida-user' }; }
function environment(root, base) { return { QWENWORK_SANDBOX_ID: 'sandbox-fixture', QWENWORK_AGENT_TOKEN: AGENT, QWENWORK_GATEWAY_URL: base, QWENWORK_USER_ID: USER, OPENYIDA_ENDPOINT: base, OPENYIDA_AUTH_DIR: path.join(root, 'auth') }; }
function run(args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '../bin/yida.js'), ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', v => { stdout += v; }); child.stderr.on('data', v => { stderr += v; });
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

describe('千问办公网页态云端免登', () => {
  let root; let options; let state; let fetch; let original;
  beforeEach(() => {
    tokenLogin.mockReset().mockRejectedValue(new Error('fixture OAuth unavailable'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'qwenwork-cloud-login-'));
    options = { projectRoot: root, env: environment(root, 'https://gateway.example.test'), endpoint: EXCHANGE_ORIGIN };
    state = { response: session(), yidaStatus: 200, status: 200 };
    original = globalThis.fetch;
    fetch = jest.fn(async (url, init) => {
      const p = new URL(url).pathname;
      if (p === '/openapi/cli/v1/auth/qwenwork/token') {
        if (state.throwRequest) { throw new Error(AGENT + QWEN); }
        if (state.hang) { return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error(QWEN)), { once: true })); }
        return Response.json(state.response, { status: state.yidaStatus });
      }
      if (p === '/openapi/cli/v1/auth/status') { return Response.json({ ...status(), ...(state.identity || {}) }, { status: state.status }); }
      throw new Error('unexpected request');
    });
    globalThis.fetch = fetch;
  });
  afterEach(() => { globalThis.fetch = original; fs.rmSync(root, { recursive: true, force: true }); });
  test('兑换当前千问身份并校验宜搭身份后只保存宜搭会话', async () => {
    const oauth = jest.fn();
    expect(await ensureQwenWorkLogin(options, { login: oauth })).toEqual({ ok: true, status: 'ok', can_auto_use: true, identity_type: 'ORGANIZATION', organization_type: 'DINGTALK' });
    expect(oauth).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${EXCHANGE_ORIGIN}/openapi/cli/v1/auth/qwenwork/token`, `${EXCHANGE_ORIGIN}/openapi/cli/v1/auth/status`,
    ]);
    expect(fetch.mock.calls[0][1].headers.authorization).toBe(`Bearer ${AGENT}`);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${AGENT}` }, body: JSON.stringify({ gateway_url: 'https://gateway.example.test' }) });
    expect(loadTokenSession(options)).toMatchObject({ access_token: YIDA, credential_source: 'qwenwork_cloud', base_url: EXCHANGE_ORIGIN, corp_id: CORP, user_id: 'yida-user' });
    const read = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(e => e.isDirectory() ? read(path.join(directory, e.name)) : [fs.readFileSync(path.join(directory, e.name), 'utf8')]);
    const stored = read(root).join('');
    expect(stored).not.toContain(AGENT); expect(stored).not.toContain(QWEN);
  });
  test('DingTalk corp constraint is still sent in the exchange request', async () => {
    await ensureQwenWorkLogin({ ...options, corpId: CORP });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ gateway_url: 'https://gateway.example.test', corp_id: CORP });
  });
  test.each(['https://www.aliwork.com', 'https://yida.qwenwork.cn', EXCHANGE_ORIGIN])(
    'accepts a recognized exchange origin from the current environment configuration: %s', async baseUrl => {
      delete options.endpoint;
      delete options.env.OPENYIDA_ENDPOINT;
      saveEnvsConfig({ current: 'public', environments: { public: { baseUrl } } }, root);

      await expect(ensureQwenWorkLogin(options)).resolves.toMatchObject({ ok: true });
      expect(fetch.mock.calls[0][0]).toBe(`${baseUrl}/openapi/cli/v1/auth/qwenwork/token`);
    },
  );
  test.each([
    ['option', 'https://davidtest.aliwork.com.example.invalid'],
    ['environment', 'http://davidtest.aliwork.com'],
    ['project configuration', 'https://unapproved.example.invalid'],
    ['project configuration', 'https://davidtest.aliwork.com:8443'],
  ])('blocks an unapproved exchange origin from %s before transport or fallback: %s', async (source, baseUrl) => {
    delete options.endpoint;
    delete options.env.OPENYIDA_ENDPOINT;
    if (source === 'option') {
      options.endpoint = baseUrl;
    } else if (source === 'environment') {
      options.env.OPENYIDA_ENDPOINT = baseUrl;
    } else {
      saveEnvsConfig({ current: 'public', environments: { public: { baseUrl } } }, root);
    }
    const oauth = jest.fn();

    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_ENDPOINT_INVALID' });
    expect(fetch).not.toHaveBeenCalled();
    expect(oauth).not.toHaveBeenCalled();
    expect(loadTokenSession(options)).toBeNull();
  });
  test.each(['organization-user', 'personal-user'])('ODS identity %s is preserved with both tokens and no ding_uid', async userId => {
    Object.assign(state.response, { identity_type: 'ORGANIZATION', organization_type: 'QWENWORK', corp_id: ODS, user_id: userId, refresh_token: REFRESH, refresh_token_expires_in: 2592000,
      client_id: 'suite9xvlxxerybljwheo', user_name: 'ODS user' });
    state.identity = { corp_id: ODS, user_id: userId };
    await expect(ensureQwenWorkLogin(options)).resolves.toMatchObject({ ok: true });
    expect(loadTokenSession(options)).toMatchObject({ corp_id: ODS, user_id: userId, refresh_token: REFRESH, user_name: 'ODS user' });
    expect(loadTokenSession(options)).not.toHaveProperty('ding_uid');
  });
  test.each([ODS, PERSONAL])('reusing local profile %s sends the same target constraint', async corpId => {
    Object.assign(state.response, { corp_id: corpId, refresh_token: REFRESH }); state.identity = { corp_id: corpId };
    await ensureQwenWorkLogin(options);
    const saved = loadTokenSession(options);
    await expect(ensureQwenWorkLogin({ ...options, authProfile: saved.auth_profile })).resolves.toMatchObject({ ok: true });
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ gateway_url: 'https://gateway.example.test', corp_id: corpId });
    expect(loadTokenSession(options)).toMatchObject({ corp_id: corpId, user_id: saved.user_id });
    state.response.corp_id = 'yidaffffffffffffffffffffffffffffffff';
    await expect(ensureQwenWorkLogin({ ...options, corpId })).rejects.toMatchObject({
      code: 'QWENWORK_CLOUD_RESPONSE_INVALID', details: { reason: 'corp_id_mismatch' },
    });
    expect(loadTokenSession(options).corp_id).toBe(corpId);
  });
  test.each(['yida', 'yida123', 'yida' + 'g'.repeat(32), 'yida' + '0'.repeat(33), ODS + ' ', 'ps', 'ps123', 'ps' + 'g'.repeat(32), 'ps' + '0'.repeat(31), 'ps' + '0'.repeat(33), PERSONAL + ' '])('malformed ODS tenant is still rejected: %s', async corpId => {
    state.response.corp_id = corpId;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ details: { reason: 'corp_id', status_code: 200 } });
    expect(loadTokenSession(options)).toBeNull();
  });
  test.each(['', 'bad token', AGENT, 123])('invalid refresh token cannot be persisted: %s', async token => {
    state.response.refresh_token = token;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ details: { reason: 'refresh_token' } });
    expect(loadTokenSession(options)).toBeNull();
  });
  test('diagnostic fields cannot echo an opaque token or the host credential', async () => {
    const opaque = 'a'.repeat(64);
    options.env.QWENWORK_AGENT_TOKEN = 'b61957b6-d679-4d93-aa71-33c1ea82797c';
    state.response = { status: opaque, stage: opaque, exchange_id: options.env.QWENWORK_AGENT_TOKEN };
    let error; try { await ensureQwenWorkLogin(options); } catch (e) { error = e; }
    expect(error).toMatchObject({ details: { stage: 'yida_exchange', status_code: 200 } });
    expect(JSON.stringify(error)).not.toContain(opaque);
    expect(JSON.stringify(error)).not.toContain(options.env.QWENWORK_AGENT_TOKEN);
  });
  test.each([200, 403])('exchange failure keeps safe diagnostics for HTTP %s', async http => {
    state.yidaStatus = http;
    const exchangeId = 'b61957b6-d679-4d93-aa71-33c1ea82797c';
    state.response = { status: 'qwen_identity_unmapped', stage: 'qwen_verify', exchange_id: exchangeId,
      access_token: AGENT, refresh_token: REFRESH, message: QWEN, unexpected: YIDA };
    let error; try { await ensureQwenWorkLogin(options); } catch (e) { error = e; }
    expect(error).toMatchObject({ details: { status: 'qwen_identity_unmapped', stage: 'qwen_verify', exchange_id: exchangeId, status_code: http } });
    for (const secret of [AGENT, REFRESH, QWEN, YIDA]) { expect(JSON.stringify(error)).not.toContain(secret); }
    expect(loadTokenSession(options)).toBeNull();
  });
  test.each([{ tool: 'codex', subtype: 'qwenwork_web' }, { tool: 'qwenwork', subtype: 'qwenwork_desktop' }, { tool: 'qwenwork' }, {}])('非网页运行态保留原 OAuth 路径：%j', async runtime => {
    const oauth = jest.fn(async () => ({ access_token: YIDA, base_url: options.endpoint, corp_id: CORP, user_id: 'yida-user' }));
    expect(await ensureQwenWorkLogin({ ...options, runtime }, { login: oauth })).toMatchObject({ ok: true });
    expect(oauth).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(fetch.mock.calls[0][0]).pathname).toBe('/openapi/cli/v1/auth/status');
  });
  test('缺少宿主凭据时尝试 OAuth，失败仍保留脱敏云端诊断', async () => {
    delete options.env.QWENWORK_AGENT_TOKEN; const oauth = jest.fn();
    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ code: 'QWENWORK_CREDENTIAL_MISSING' });
    expect(fetch).not.toHaveBeenCalled(); expect(oauth).toHaveBeenCalledTimes(1);
  });
  test('预检只检查登录态，不兑换凭据、不打开浏览器', async () => {
    expect(await ensureQwenWorkLogin({ ...options, checkOnly: true })).toMatchObject({ ok: false, status: 'not_logged_in' });
    expect(fetch).not.toHaveBeenCalled();
  });
  test('客户端不从千问环境身份字段推导宜搭身份', async () => {
    options.env.QWENWORK_USER_ID = 'different-user';
    expect(await ensureQwenWorkLogin(options)).toMatchObject({ ok: true });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ gateway_url: 'https://gateway.example.test' });
  });
  test('上游拒绝个人身份后尝试 OAuth，失败时不保存会话', async () => {
    state.yidaStatus = 403; const oauth = jest.fn();
    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_HTTP_ERROR' });
    expect(loadTokenSession(options)).toBeNull(); expect(fetch).toHaveBeenCalledTimes(1); expect(oauth).toHaveBeenCalledTimes(1);
  });
  test.each(['http://gateway.example.test', 'https://name:secret@gateway.example.test', 'https://gateway.example.test/path', 'https://gateway.example.test?token=secret', 'https://gateway.example.test#fragment'])('不接受非纯 HTTPS 网关 origin：%s', async gateway => {
    options.env.QWENWORK_GATEWAY_URL = gateway;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_ENDPOINT_INVALID' });
    expect(fetch).not.toHaveBeenCalled();
  });
  test.each(['a b', 'a' + String.fromCharCode(10) + 'b', 'a'.repeat(4097)])('非法 Agent Token 在请求前拒绝：%s', async token => {
    options.env.QWENWORK_AGENT_TOKEN = token;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_CREDENTIAL_INVALID' });
    expect(fetch).not.toHaveBeenCalled();
  });
  test('兼容旧沙箱环境变量且不调用 exchange', async () => {
    delete options.env.QWENWORK_AGENT_TOKEN; delete options.env.QWENWORK_GATEWAY_URL;
    options.env.MULE_AGENT_TOKEN = AGENT; options.env.MULE_GATEWAY_URL = 'https://legacy.example.test';
    expect(await ensureQwenWorkLogin(options)).toMatchObject({ ok: true });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ gateway_url: 'https://legacy.example.test' });
  });
  test.each([302, 400, 401, 403, 429, 503])('HTTP %s 尝试 OAuth，失败时保留固定错误且不泄露上游正文', async http => {
    state.yidaStatus = http; state.response = { error: AGENT + QWEN + YIDA }; const oauth = jest.fn();
    let error; try { await ensureQwenWorkLogin(options, { login: oauth }); } catch (e) { error = e; }
    expect(error).toMatchObject({ code: 'QWENWORK_CLOUD_HTTP_ERROR', details: { status_code: http } });
    expect(String(error) + JSON.stringify(error)).not.toContain(AGENT);
    expect(String(error) + JSON.stringify(error)).not.toContain(QWEN);
    expect(loadTokenSession(options)).toBeNull(); expect(oauth).toHaveBeenCalledTimes(1);
    expect(error.details.oauth_fallback_failed).toBe(true);
  });
  test.each([
    { credential_source: 'qwenwork_desktop' }, { expires_in: 0 }, { expires_in: 1801 },
    { user_id: '' }, { corp_id: 'qwen-org' }, { access_token: AGENT }, { exchange_ticket: 'unexpected' },

  ])('拒绝非法或跨环境签发结果：%j', async fields => {
    Object.assign(state.response, fields);
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_RESPONSE_INVALID' });
    expect(loadTokenSession(options)).toBeNull();
  });
  test.each(['refresh_token', 'refreshToken'])('服务端返回 %s 不影响云端免登', async name => {
    state.response[name] = 'fixture-yida-refresh';
    await expect(ensureQwenWorkLogin(options)).resolves.toEqual({ ok: true, status: 'ok', can_auto_use: true, identity_type: 'ORGANIZATION', organization_type: 'DINGTALK' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(loadTokenSession(options)).toMatchObject({ access_token: YIDA, refresh_token: 'fixture-yida-refresh', credential_source: 'qwenwork_cloud' });
  });
  test.each(['https://pre-yida.mulerun.cn', 'https://group.example.test'])('信任宜搭签发的业务域名并在该域名校验与保存会话：%s', async base => {
    Object.assign(state.response, { base_url: base, corp_id: 'dingd8e1123006514592' });
    state.identity = { corp_id: 'dingd8e1123006514592' };
    await expect(ensureQwenWorkLogin(options)).resolves.toMatchObject({ ok: true });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${EXCHANGE_ORIGIN}/openapi/cli/v1/auth/qwenwork/token`, `${base}/openapi/cli/v1/auth/status`,
    ]);
    expect(loadTokenSession(options)).toMatchObject({ base_url: base, corp_id: 'dingd8e1123006514592' });
  });
  test.each(['http://untrusted.test', 'https://name:secret@host.test', 'https://host.test/path', 'https://host.test?token=secret', '', null])('拒绝非纯 HTTPS 的业务域名：%s', async base => {
    state.response.base_url = base;
    await expect(ensureQwenWorkLogin(options)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1); expect(loadTokenSession(options)).toBeNull();
  });
  test('显式组织选择由宜搭校验，客户端也拒绝返回不同组织', async () => {
    options.corpId = 'dingffffffffffffffffffffffffffffffff';
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_RESPONSE_INVALID' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ gateway_url: 'https://gateway.example.test', corp_id: options.corpId });
  });
  test('显式用户选择不能被云端账号静默替换', async () => {
    options.userId = 'another-yida-user';
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_RESPONSE_INVALID' });
    expect(loadTokenSession(options)).toBeNull();
  });
  test('指定不存在的 profile 时不兑换其他身份', async () => {
    options.authProfile = 'missing-profile';
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'AUTH_PROFILE_REQUIRED' });
    expect(fetch).not.toHaveBeenCalled();
  });
  test('最终身份校验失败时不保存会话', async () => {
    state.status = 403;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_LOGIN_CHECK_FAILED' });
    expect(loadTokenSession(options)).toBeNull();
  });
  test('异常消息不回显凭据', async () => {
    state.throwRequest = true;
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_REQUEST_FAILED' });
  });
  test('签发超时即停止，不自动重试', async () => {
    state.hang = true;
    await expect(ensureQwenWorkLogin({ ...options, timeoutMs: 10 })).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_REQUEST_TIMED_OUT' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  test('响应超过限制时停止且不落盘', async () => {
    state.response.extra = 'a'.repeat(65536);
    await expect(ensureQwenWorkLogin(options)).rejects.toMatchObject({ code: 'QWENWORK_CLOUD_RESPONSE_INVALID' });
    expect(loadTokenSession(options)).toBeNull();
  });
  test('网页态注入的宜搭 Token 被拒绝时仍不回退 OAuth', async () => {
    options.env.OPENYIDA_ACCESS_TOKEN = YIDA; options.env.OPENYIDA_ENDPOINT = options.endpoint;
    options.env.OPENYIDA_TOKEN_CORP_ID = CORP; options.env.OPENYIDA_TOKEN_USER_ID = 'yida-user';
    state.status = 401; const oauth = jest.fn();
    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ code: 'QWENWORK_LOGIN_FAILED' });
    expect(oauth).not.toHaveBeenCalled(); expect(fetch).toHaveBeenCalledTimes(1);
  });
  test.each(['token', ''])('已注入宜搭 Token 的模式继续使用原路径：%s', async mode => {
    options.env.OPENYIDA_AUTH_MODE = mode; options.env.OPENYIDA_ACCESS_TOKEN = YIDA; options.env.OPENYIDA_ENDPOINT = options.endpoint;
    options.env.OPENYIDA_TOKEN_CORP_ID = CORP; options.env.OPENYIDA_TOKEN_USER_ID = 'yida-user';
    options.env.OPENYIDA_ACCESS_TOKEN_EXPIRES_IN = '300';
    expect(await ensureQwenWorkLogin(options)).toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(fetch.mock.calls[0][0]).pathname).toBe('/openapi/cli/v1/auth/status');
  });

  test.each(['missing-token', 'missing-gateway', 'invalid-token', 'decrypt-rejected', 'business-rejected', 'network', 'timeout'])('%s 后复用普通 OAuth，校验成功才保存并供后续命令复用', async reason => {
    if (reason === 'missing-token') { delete options.env.QWENWORK_AGENT_TOKEN; }
    if (reason === 'missing-gateway') { delete options.env.QWENWORK_GATEWAY_URL; }
    if (reason === 'invalid-token') { options.env.QWENWORK_AGENT_TOKEN = 'invalid token'; }
    if (reason === 'decrypt-rejected') { state.yidaStatus = 401; }
    if (reason === 'business-rejected') { state.response = { status: 'invalid_qwen_token', stage: 'qwen_verify' }; }
    if (reason === 'network') { state.throwRequest = true; }
    if (reason === 'timeout') { state.hang = true; options.timeoutMs = 10; }
    const normal = { ...session(), base_url: options.endpoint, refresh_token: REFRESH, credential_source: 'dingtalk_oauth' };
    const oauth = jest.fn(async () => normal);
    await expect(ensureQwenWorkLogin(options, { login: oauth })).resolves.toMatchObject({ ok: true });
    expect(oauth).toHaveBeenCalledTimes(1);
    expect(oauth.mock.calls[0][0]).toMatchObject({ endpoint: options.endpoint, noBrowser: true, persist: false });
    expect(oauth.mock.calls[0][0].env).not.toHaveProperty('QWENWORK_AGENT_TOKEN');
    expect(loadTokenSession(options)).toMatchObject({ access_token: YIDA, refresh_token: REFRESH, credential_source: 'dingtalk_oauth' });
    const check = await ensureQwenWorkLogin({ ...options, checkOnly: true }, { login: oauth });
    expect(check.ok).toBe(true); expect(oauth).toHaveBeenCalledTimes(1);
  });

  test.each(['corp', 'user'])('OAuth 回退不放宽显式 %s 约束，错误身份不落盘', async selection => {
    state.yidaStatus = 401;
    const normal = { ...session(), base_url: options.endpoint };
    options.env.OPENYIDA_AUTH_CORP_ID = CORP;
    options.env.OPENYIDA_AUTH_USER_ID = 'yida-user';
    if (selection === 'corp') { normal.corp_id = 'dingffffffffffffffffffffffffffffffff'; }
    else { normal.user_id = 'another-user'; }
    const oauth = jest.fn(async () => normal);
    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ code: 'QWENWORK_LOGIN_IDENTITY_MISMATCH' });
    expect(oauth.mock.calls[0][0]).toMatchObject({ corpId: CORP, userId: 'yida-user', endpoint: options.endpoint });
    expect(loadTokenSession(options)).toBeNull();
  });

  test('OAuth 回退校验失败不保存登录态，也不回显 OAuth 异常凭据', async () => {
    state.yidaStatus = 401; state.status = 401;
    const oauth = jest.fn(async () => ({ ...session(), base_url: options.endpoint }));
    await expect(ensureQwenWorkLogin(options, { login: oauth })).rejects.toMatchObject({ details: { oauth_fallback_failed: true } });
    expect(loadTokenSession(options)).toBeNull();
    oauth.mockRejectedValue(new Error(AGENT + YIDA));
    let error; try { await ensureQwenWorkLogin(options, { login: oauth }); } catch (e) { error = e; }
    expect(String(error) + JSON.stringify(error)).not.toContain(AGENT);
    expect(String(error) + JSON.stringify(error)).not.toContain(YIDA);
  });
});

describe('真实 CLI 子进程消费网页沙箱凭据', () => {
  let root; let server; let base; let env; let loginEnv; let calls; let issuedSession; let expireAccess;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'qwenwork-cloud-cli-')); calls = []; issuedSession = session(); expireAccess = false;
    const fixture = path.join(__dirname, 'fixtures/qwenwork-desktop-tls');
    server = https.createServer({ key: fs.readFileSync(path.join(fixture, 'key.pem')), cert: fs.readFileSync(path.join(fixture, 'cert.pem')) }, (req, res) => {
      calls.push(req.url); res.setHeader('Content-Type', 'application/json');
      if (req.url === '/openapi/cli/v1/auth/qwenwork/token') {
        let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => {
          if (req.headers.authorization !== `Bearer ${AGENT}` || JSON.parse(body).gateway_url !== base) { res.writeHead(400).end('{}'); }
          else { res.end(JSON.stringify({ base_url: base, ...issuedSession })); }
        });
      }
      else if (req.url === '/openapi/cli/v1/auth/refresh') {
        let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => {
          const request = JSON.parse(body);
          if (request.refreshToken !== REFRESH || request.clientId !== 'suite9xvlxxerybljwheo') { res.writeHead(401).end('{}'); return; }
          issuedSession = { ...issuedSession, access_token: 'fixture-rotated-access', refresh_token: 'fixture-rotated-refresh' };
          res.end(JSON.stringify(issuedSession));
        });
      }
      else if (expireAccess && req.headers.authorization !== `Bearer ${issuedSession.access_token === YIDA ? 'fixture-rotated-access' : issuedSession.access_token}`) {
        res.writeHead(401).end(JSON.stringify({ status: 'invalid_access_token' }));
      }
      else if (req.url === '/openapi/cli/v1/auth/status') { res.end(JSON.stringify({ ...status(), corp_id: issuedSession.corp_id, user_id: issuedSession.user_id, identity_type: issuedSession.identity_type, organization_type: issuedSession.organization_type })); }
      else if (req.url.startsWith('/query/exclusive/queryCorpAppConfig.json')) { res.end(JSON.stringify({ success: true, content: {} })); }
      else if (req.url.startsWith('/APP_ODS_TEST/query/app/getAppIncludingAecpInfo.json')) {
        res.end(JSON.stringify({ success: true, content: { appType: 'APP_ODS_TEST', corpId: issuedSession.corp_id,
          agentAppType: 'qwenwork', config: { CREATED_WITH_MODERN_THEME: 'y' } } }));
      }
      else if (req.url.startsWith('/APP_ODS_TEST/query/app/getAppRuntimeContext.json')) {
        res.end(JSON.stringify({ success: true, content: { appType: 'APP_ODS_TEST', corpId: issuedSession.corp_id,
          agentAppType: 'qwenwork', appThemeEnable: 'y', appThemeMode: 'modern' } }));
      }
      else if (req.url === '/query/app/registerApp.json') {
        let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => {
          if (req.headers.authorization !== `Bearer ${issuedSession.access_token}` || new URLSearchParams(body).get('createWithModernTheme') !== 'y') { res.writeHead(400).end('{}'); return; }
          res.end(JSON.stringify({ success: true, content: 'APP_ODS_TEST' }));
        });
      }
      else { res.writeHead(404).end('{}'); }
    });
    const port = await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    base = `https://127.0.0.1:${port}`;
    env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('OPENYIDA_') && !k.startsWith('QWENWORK_') && !k.startsWith('MULE_') && k !== 'AGENT_TOKEN'));
    Object.assign(env, environment(root, base), { CI: '1', OPENYIDA_SKIP_UPDATE_CHECK: '1', OPENYIDA_NO_BROWSER: '1', OPENYIDA_OAUTH_TIMEOUT_MS: '50', NODE_EXTRA_CA_CERTS: path.join(fixture, 'cert.pem') });
    // Keep the exchange origin eligible without opening a real connection to it.
    const transport = path.join(root, 'loopback-exchange.cjs');
    fs.writeFileSync(transport, `
      const fetch = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        const url = new URL(input);
        if (url.origin === ${JSON.stringify(EXCHANGE_ORIGIN)}) {
          return fetch(new URL(url.pathname + url.search, process.env.QWENWORK_GATEWAY_URL), init);
        }
        if (url.hostname !== '127.0.0.1') { throw new Error('Unexpected fetch origin'); }
        return fetch(input, init);
      };
    `);
    loginEnv = {
      ...env,
      OPENYIDA_ENDPOINT: EXCHANGE_ORIGIN,
      NODE_OPTIONS: `--require ${JSON.stringify(transport.split(path.sep).join('/'))}`,
    };
  });
  afterEach(async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); fs.rmSync(root, { recursive: true, force: true }); });
  test.each([['login', '--qwenwork'], ['auth', 'login', '--qwenwork']].map(args => [args]))('%j 使用显式免登，并供新进程复用', async args => {
    const result = await run([...args, '--json'], root, loginEnv);
    expect(result).toMatchObject({ code: 0 });
    expect(JSON.parse(result.stdout)).toEqual({ ok: true, status: 'ok', can_auto_use: true, identity_type: 'ORGANIZATION', organization_type: 'DINGTALK' });
    for (const secret of [AGENT, QWEN, YIDA]) { expect(result.stdout + result.stderr).not.toContain(secret); }
    expect(calls).toEqual(['/openapi/cli/v1/auth/qwenwork/token', '/openapi/cli/v1/auth/status']);
    const next = await run(['auth', 'status', '--json'], root, env);
    expect(next.code).toBe(0); expect(JSON.parse(next.stdout)).toMatchObject({ can_auto_use: true });
  });
  test('真实 CLI 按返回域名校验，持久化后新进程继续访问同一业务域名', async () => {
    const targetCalls = []; const fixture = path.join(__dirname, 'fixtures/qwenwork-desktop-tls');
    const group = 'dingd8e1123006514592';
    const target = https.createServer({ key: fs.readFileSync(path.join(fixture, 'key.pem')), cert: fs.readFileSync(path.join(fixture, 'cert.pem')) }, (req, res) => {
      targetCalls.push(req.url); res.setHeader('Content-Type', 'application/json');
      if (req.url === '/openapi/cli/v1/auth/status' && req.headers.authorization === `Bearer ${YIDA}`) {
        res.end(JSON.stringify({ ...status(), corp_id: group }));
      } else { res.writeHead(401).end('{}'); }
    });
    await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
    const targetBase = `https://127.0.0.1:${target.address().port}`;
    issuedSession = { ...session(), base_url: targetBase, corp_id: group };
    try {
      const login = await run(['login', '--qwenwork', '--json'], root, loginEnv); expect(login.code).toBe(0);
      const next = await run(['login', '--check-only', '--json'], root, env); expect(next.code).toBe(0);
      expect(JSON.parse(next.stdout)).toMatchObject({ ok: true, can_auto_use: true });
      expect(calls).toEqual(['/openapi/cli/v1/auth/qwenwork/token']);
      expect(targetCalls).toEqual(['/openapi/cli/v1/auth/status']);
      expect(loadTokenSession({ projectRoot: root, env })).toMatchObject({ base_url: targetBase, corp_id: group });
      for (const secret of [AGENT, QWEN, YIDA]) { expect(login.stdout + login.stderr + next.stdout + next.stderr).not.toContain(secret); }
    } finally { await new Promise(resolve => { target.close(resolve); target.closeAllConnections(); }); }
  });
  test.each([
    { identity_type: 'PERSONAL', corp_id: PERSONAL },
    { identity_type: 'PERSONAL', corp_id: ODS },
    { identity_type: 'ORGANIZATION', organization_type: 'QWENWORK', corp_id: ODS },
  ])('ODS login, profile reuse, refresh and create-app run across CLI processes: %j', async ({ corp_id: corpId, ...classification }) => {
    issuedSession = { ...session(), ...classification, corp_id: corpId, refresh_token: REFRESH, client_id: 'suite9xvlxxerybljwheo' };
    const options = { projectRoot: root, env };
    const login = await run(['login', '--qwenwork', '--json'], root, loginEnv); expect(login.code).toBe(0);
    expect(JSON.parse(login.stdout)).toMatchObject(classification);
    const initial = loadTokenSession(options);
    expect(initial).toMatchObject({ ...classification, corp_id: corpId, refresh_token: REFRESH });
    const reuse = await run(['login', '--qwenwork', '--profile', initial.auth_profile, '--json'], root, loginEnv);
    expect(reuse.code).toBe(0); expect(JSON.parse(reuse.stdout)).toMatchObject(classification);
    const authStatus = await run(['auth', 'status', '--json'], root, env);
    expect(authStatus.code).toBe(0); expect(JSON.parse(authStatus.stdout)).toMatchObject(classification);
    expireAccess = true;
    const created = await run(['create-app', '--name', 'ODS regression app', '--open', 'false'], root, env);
    expect(created.code).toBe(0);
    expect(created.stdout).toContain('APP_ODS_TEST'); expect(created.stdout).toContain(corpId);
    expect(created.stdout).toContain('"appThemeMode":"modern"');
    expect(calls.some(url => url.startsWith('/APP_ODS_TEST/query/app/getAppRuntimeContext.json'))).toBe(true);
    const runtime = await run(['app-theme', 'runtime', 'APP_ODS_TEST', '--json'], root, env);
    expect(runtime.code).toBe(0);
    expect(JSON.parse(runtime.stdout)).toMatchObject({ success: true, corpId,
      themeCapability: 'modern', scope: 'server_runtime_context', runtimeVerified: false });
    expect(calls).toContain('/openapi/cli/v1/auth/refresh'); expect(calls).toContain('/query/app/registerApp.json');
    expect(loadTokenSession(options)).toMatchObject({ ...classification, corp_id: corpId, access_token: 'fixture-rotated-access', refresh_token: 'fixture-rotated-refresh' });
    for (const secret of [AGENT, REFRESH, YIDA, 'fixture-rotated-access', 'fixture-rotated-refresh']) {
      expect(login.stdout + login.stderr + reuse.stdout + reuse.stderr + created.stdout + created.stderr + runtime.stdout + runtime.stderr).not.toContain(secret);
    }
  });
  test('ODS login --json preserves noncredential exchange diagnostics', async () => {
    issuedSession = { status: 'qwen_identity_unmapped', stage: 'qwen_verify', exchange_id: 'b61957b6-d679-4d93-aa71-33c1ea82797c', message: AGENT + REFRESH };
    const result = await run(['login', '--qwenwork', '--json'], root, loginEnv);
    expect(result.code).not.toBe(0);
    const text = (result.stdout + result.stderr).trim();
    expect(text).toContain('qwen_verify'); expect(text).toContain('b61957b6-d679-4d93-aa71-33c1ea82797c');
    expect(text).toContain('status_code'); expect(text).not.toContain(AGENT); expect(text).not.toContain(REFRESH);
  });
  test('能力快照选择云端免登并声明普通 OAuth 回退', async () => {
    const result = await run(['agent-capabilities', '--summary-json'], root, {
      ...env, OPENYIDA_ENDPOINT: 'https://davidtest.aliwork.com',
    });
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.builder_path.auth.auth_runtime).toBe('qwenwork_cloud_exchange');
    expect(snapshot.builder_path.interactive_login).toMatchObject({ mode: 'cloud_token', browser_owner: 'cli_if_auth_required', oauth_fallback: { completion_signal: 'process_exit_and_final_json' }, invocation: { required_runtime: { tool: 'qwenwork', subtype: 'qwenwork_web' } } });
    expect(calls).toEqual([]);
  });
  test('能力快照不会为自定义服务地址推荐云端免登', async () => {
    const result = await run(['agent-capabilities', '--summary-json'], root, env);
    const snapshot = JSON.parse(result.stdout);
    expect(snapshot.builder_path.auth.next_step_commands).toEqual([]);
    expect(snapshot.builder_path.interactive_login).toMatchObject({
      recommended_command: null, reason: 'qwenwork_endpoint_required',
    });
    expect(calls).toEqual([]);
  });
  test('项目配置的非受信地址不产生免登建议，执行环境仍会拒绝发送凭据', async () => {
    saveEnvsConfig({ current: 'public', environments: { public: { baseUrl: base } } }, root);
    const configuredEnv = { ...env };
    delete configuredEnv.OPENYIDA_ENDPOINT;

    const statusResult = await run(['auth', 'status', '--json'], root, configuredEnv);
    expect(JSON.parse(statusResult.stdout)).toMatchObject({
      missing_token_action: 'RESOLVE_QWENWORK_ENDPOINT', next_step_commands: [],
    });
    const snapshot = await run(['agent-capabilities', '--summary-json'], root, configuredEnv);
    expect(JSON.parse(snapshot.stdout).builder_path.interactive_login).toMatchObject({
      recommended_command: null, reason: 'qwenwork_endpoint_required',
    });
    const login = await run(['login', '--qwenwork', '--json'], root, configuredEnv);
    expect(login.code).not.toBe(0);
    expect(login.stdout + login.stderr).toContain('QWENWORK_CLOUD_ENDPOINT_INVALID');
    expect(calls).toEqual([]);
    expect(loadTokenSession({ projectRoot: root, env: configuredEnv })).toBeNull();
  });
});
