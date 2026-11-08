'use strict';

jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn() }));
jest.mock('../lib/auth/token-auth', () => ({ getAccessToken: jest.fn(), tokenRefresh: jest.fn() }));
jest.mock('../lib/agent/managed-context', () => ({ readManagedContext: jest.fn() }));

const { createAuthRef } = require('../lib/core/yida-client');
const { getAccessToken, tokenRefresh } = require('../lib/auth/token-auth');
const { readManagedContext } = require('../lib/agent/managed-context');
const { invoke } = require('../lib/ask/client');
const { run, parseArgs, isFailure } = require('../lib/ask/ask');
const originalFetch = global.fetch;
const session = { baseUrl: 'https://example.test', userId: 'user', corpId: 'corp' };
const business = { status: 'success', data: { rows: [{ amount: 5 }], page: 2 }, warnings: ['partial'] };
function response(status, payload, stage = 'dispatched') {
  return { status, headers: { get: () => stage }, json: async () => payload };
}
beforeEach(() => {
  jest.clearAllMocks();
  createAuthRef.mockReturnValue(session);
  getAccessToken.mockResolvedValue('private-cli-token');
  tokenRefresh.mockResolvedValue({ access_token: 'refreshed-private-token' });
  readManagedContext.mockReturnValue(null);
  global.fetch = jest.fn().mockResolvedValue(response(200, business));
});
afterAll(() => { global.fetch = originalFetch; });

test('uses one CLI authenticated relay request and preserves business payload', async () => {
  expect(await invoke('query-form-data', { app_id: 'app', form_id: 'form' })).toEqual(business);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][0]).toBe('https://example.test/openapi/cli/v1/ask/query-form-data');
  const request = global.fetch.mock.calls[0][1];
  expect(request.headers.Authorization).toBe('Bearer private-cli-token');
  expect(request.redirect).toBe('error');
  expect(JSON.parse(request.body)).toEqual({ app_id: 'app', form_id: 'form' });
});
test('refreshes once only after explicit rejection before dispatch', async () => {
  global.fetch.mockResolvedValueOnce(response(401, { status: 'invalid_access_token' }, null));
  await invoke('execute-action', { proposal_id: 'p', proposal_hash: 'h' });
  expect(tokenRefresh).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(global.fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer refreshed-private-token');
});
test.each([401, 403])('does not replay dispatched HTTP %i', async status => {
  global.fetch.mockResolvedValue(response(status, { error: { code: 'DENIED' } }));
  await expect(invoke('execute-action', {})).rejects.toMatchObject({ details: { retryable: false } });
  expect(tokenRefresh).not.toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('identity change during refresh stops before another business request', async () => {
  global.fetch.mockResolvedValueOnce(response(401, {}, 'preflight'));
  createAuthRef.mockReturnValueOnce(session).mockReturnValueOnce(session)
    .mockReturnValue({ ...session, corpId: 'other-corp' });
  await expect(invoke('execute-action', {})).rejects.toMatchObject({ code: 'AUTH_IDENTITY_CHANGED' });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test.each(['execute-action', 'initialize-yida-app', 'query-form-data', 'request-yida-use-or-app-create'])(
  'unknown outcome of %s cannot be retried or leak transport secrets', async operation => {
    global.fetch.mockRejectedValue(new Error('private-cli-token https://sensitive.test'));
    let failure;
    try { await invoke(operation, {}); } catch (error) { failure = error; }
    expect(failure.code).toBe('ASK_RESULT_UNKNOWN');
    expect(failure.details.retrySafe).toBe(false);
    expect(JSON.stringify(failure)).not.toContain('private-cli-token');
    expect(failure.message).not.toContain('sensitive.test');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
test('only read-only network failures allow safe retry', async () => {
  global.fetch.mockRejectedValue(new Error('network'));
  await expect(invoke('my-tasks', {})).rejects.toMatchObject({
    code: 'ASK_REQUEST_FAILED', details: { retryable: true, retrySafe: true },
  });
});
test('preserves explicit upstream unknown outcome without replay', async () => {
  const unknown = { status: 'unknown', outcome: 'UNKNOWN', error: { retryable: false } };
  global.fetch.mockResolvedValue(response(502, unknown));
  expect(await invoke('execute-action', {})).toEqual(unknown);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('rejects incompatible capabilities and invalid mutation response', async () => {
  global.fetch.mockResolvedValueOnce(response(200, { contract_version: '2', operations: [] }));
  await expect(invoke('capabilities')).rejects.toMatchObject({ code: 'ASK_INVALID_RESPONSE' });
  global.fetch.mockResolvedValueOnce(response(200, null));
  await expect(invoke('execute-action', {})).rejects.toMatchObject({ code: 'ASK_RESULT_UNKNOWN' });
});
test.each(['https://user:secret@example.test', 'http://example.test', 'https://example.test/other', 'https://example.test/?token=x'])(
  'rejects untrusted origin %s before sending credentials', async baseUrl => {
    createAuthRef.mockReturnValue({ ...session, baseUrl });
    await expect(invoke('my-tasks', {})).rejects.toMatchObject({ code: 'ASK_INVALID_SESSION' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
test('managed task grants cannot become ordinary ask sessions', async () => {
  readManagedContext.mockReturnValue({ grant: true });
  await expect(invoke('my-tasks', {})).rejects.toMatchObject({ code: 'ASK_MANAGED_SESSION_UNSUPPORTED' });
  expect(getAccessToken).not.toHaveBeenCalled();
});
test.each([
  ['execute-action', '--data', '{"proposal_id":"p","proposal_hash":"h"}'],
  ['notify-yida-ask-initialization-admin', '--data', '{}'],
  ['request-yida-use-or-app-create', '--data', '{"confirmed":true}'],
])('requires explicit CLI confirmation for %s', (...args) => {
  expect(() => parseArgs(args)).toThrow(expect.objectContaining({ code: 'ASK_CONFIRMATION_REQUIRED' }));
});
test.each([
  ['execute-action', '--confirm', '--data', '{"proposal_id":"p","proposal_hash":"h","amount":1}'],
  ['my-tasks', '--data', '{"corp_id":"other"}'],
  ['my-tasks', '--data', '{"user_id":"other"}'],
  ['arbitrary-handler', '--data', '{}'],
  ['my-tasks', '--data', '[]'],
])('rejects identity override or unbounded input %s', (...args) => {
  expect(() => parseArgs(args)).toThrow(expect.objectContaining({ code: 'INVALID_ARGUMENTS' }));
});
test('permission query target does not override caller identity', () => {
  expect(parseArgs(['calc-form-permission-tool', '--data', '{"user_id":"target"}']).payload.user_id).toBe('target');
});
test('confirmation becomes strict server field and stdout preserves outcome', async () => {
  global.fetch.mockResolvedValue(response(200, { status: 'PENDING', request_id: 'request' }));
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await run(['request-yida-use-or-app-create', '--data',
      '{"blocker_type":"USER_NOT_AUTHORIZED","admin_user_id":"admin"}', '--confirm'])).toBe(false);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).confirmed).toBe(true);
    expect(JSON.parse(output.mock.calls[0][0])).toEqual({ status: 'PENDING', request_id: 'request' });
  } finally { output.mockRestore(); }
});
test.each([
  { status: 'success', outcome: 'UNKNOWN' },
  { status: 'success', execution: { status: 'FAILED' } },
  { status: 'success', execution_status: 'blocked' },
  { execution: { status: 'SUCCEEDED_UNVERIFIED' } },
  { error: { code: 'PERMISSION_DENIED' } },
])('preserves failure precedence across business envelopes %j', result => {
  expect(isFailure(result)).toBe(true);
});
test.each(['UNKNOWN', 'CONFLICTED', 'FAILED', 'EXPIRED', 'STALE', 'NOT_FOUND'])(
  'business outcome %s fails even on HTTP 200', outcome => { expect(isFailure({ outcome })).toBe(true); });
