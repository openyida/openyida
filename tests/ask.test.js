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

test('ask help exposes application selection and delegation without auth or network discovery', async () => {
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await run(['--help'])).toBe(false);
    const help = output.mock.calls[0][0];
    expect(help).toContain('app-list --keyword');
    expect(help).toContain('selection.status=needs_selection');
    expect(help).toContain('ask initialize-yida-app');
    expect(help).toContain('ask question');
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally { output.mockRestore(); }
});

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


function capabilities(operation, properties, extra = {}) {
  return { contract_version: '1', operations: [{ operation, input_schema: { properties }, ...extra }] };
}
test.each(['prepare-yida-monitor', 'get-yida-monitor-draft'])(
  '%s forwards the original conversation only when the server supports it', async operation => {
    const payload = { clientRequestId: 'follow-up', sessionId: 'ask-session' };
    global.fetch.mockResolvedValueOnce(response(200, capabilities(operation, { clientRequestId: {}, sessionId: {} })))
      .mockResolvedValueOnce(response(200, { status: 'success', data: { sessionId: 'ask-session', draftId: 'draft' } }));
    const result = await invoke(operation, payload);
    expect(result.data.sessionId).toBe(payload.sessionId);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual(payload);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
test.each(['prepare-yida-monitor', 'get-yida-monitor-draft'])(
  '%s does not drop the conversation or dispatch against an older server', async operation => {
    global.fetch.mockResolvedValueOnce(response(200, capabilities(operation, { clientRequestId: {} })));
    await expect(invoke(operation, { clientRequestId: 'follow-up', sessionId: 'ask-session' }))
      .rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', details: { unsupported_fields: ['sessionId'], retryable: false } });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  });
test('enhanced AIBI discovers supported fields and preserves arguments and context', async () => {
  const payload = { question: 'total', app_id: 'APP', dataset_ids: ['FORM', 'FORM2'] };
  const result = { ...business, ask_context: { version: '1', sources: [{ object_id: 'FORM' }], next_actions: [{ type: 'call', operation: 'execute-action' }] } };
  global.fetch.mockResolvedValueOnce(response(200, capabilities('query-aibi-data', { question: {}, app_id: {}, dataset_ids: {} })))
    .mockResolvedValueOnce(response(200, result));
  expect(await invoke('query-aibi-data', payload)).toEqual(result);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(global.fetch.mock.calls[0][1].method).toBe('GET');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual(payload);
});
test.each([
  [{ contract_version: '1', operations: [] }, { reason: 'operation_missing' }],
  [capabilities('query-aibi-data', { question: {}, app_id: {}, dataset_id: {} }),
    { reason: 'parameters_missing', missing_fields: ['dataset_ids'] }],
])('unsupported additive features stop before business dispatch', async (catalog, details) => {
  global.fetch.mockResolvedValue(response(200, catalog));
  await expect(invoke('query-aibi-data', { question: 'total', app_id: 'APP', dataset_ids: ['FORM'] }))
    .rejects.toMatchObject({ code: 'ASK_CAPABILITY_UNAVAILABLE', details: { ...details, retryable: false } });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][1].method).toBe('GET');
});
test('old single-dataset server remains compatible without new guidance', async () => {
  expect(await invoke('query-aibi-data', { question: 'total', app_id: 'APP', dataset_id: 'FORM' })).toEqual(business);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test.each(['query-organization-directory', 'query-yida-person-instances', 'query-yida-department-instances', 'query-graph-context'])(
  'new read operation %s is discovered and never becomes an acting identity override', async operation => {
    global.fetch.mockResolvedValueOnce(response(200, capabilities(operation, { user_ids: {} })))
      .mockResolvedValueOnce(response(200, business));
    expect(await invoke(operation, { user_ids: ['target'] })).toEqual(business);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(() => parseArgs([operation, '--data', '{"user_id":"other"}'])).toThrow();
  });
test('selected capability missing on old server is reported rather than silently empty', async () => {
  global.fetch.mockResolvedValue(response(200, { contract_version: '1', operations: [] }));
  await expect(run(['capabilities', 'query-graph-context', '--json']))
    .rejects.toMatchObject({ code: 'ASK_CAPABILITY_UNAVAILABLE' });
});
test('CLI prints enhanced results once without following next_actions', async () => {
  const result = { ...business, ask_context: { version: '1', next_actions: [{ type: 'call', operation: 'execute-action' }] } };
  global.fetch.mockResolvedValue(response(200, result));
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await run(['query-form-data', '--data', '{"form_id":"FORM"}', '--json']);
    expect(JSON.parse(output.mock.calls[0][0])).toEqual(result);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally { output.mockRestore(); }
});
test.each(['question', 'reply', 'status', 'result', 'cancel', 'upload', 'report-link'])('ask %s help is available without credentials or discovery', async command => {
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await run([command, '--help'])).toBe(false);
    expect(output.mock.calls[0][0]).toContain('openyida ask ' + command);
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    output.mockRestore();
  }
});

test('all fixed operations and new read scopes are exported consistently', () => {
  const policy = require('../lib/ask/operations.json');
  expect(policy.operations).toHaveLength(44);
  for (const operation of ['prepare-yida-monitor-edit', 'confirm-yida-monitor-edit', 'delete-yida-monitor']) {
    const prepare = operation.startsWith('prepare-');
    expect(policy.operations.find(item => item.operation === operation)).toMatchObject({
      required_scope: prepare ? 'yida.ask.propose' : 'yida.ask.monitor',
      forward_scopes: [prepare ? 'yida.ask.propose' : 'yida.ask.monitor'],
      requires_confirmation: !prepare,
      may_initialize: false,
    });
  }
  for (const operation of policy.operations.filter(item => item.operation.startsWith('query-') && item.discovery_parameters?.includes('*'))) {
    expect(operation.required_scope).toBe('yida.ask.read');
    expect(operation.mutating).toBe(false);
    expect(operation.may_initialize).toBe(false);
  }
});


test.each([
  ['query-subtable-data', { question: 'query', form_id: 'FORM', table_field: 'items', scope: 'all_instances' }],
  ['query-subtable-data', { question: 'query', form_id: 'FORM', table_field: 'items', scope: 'parent_instance' }],
  ['get-yida-ask-initialization-status', { scope: 'organization' }],
  ['get-yida-ask-initialization-status', { scope: 'auto' }],
])('run forwards business scope for %s with the existing CLI credential', async (operation, payload) => {
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await run([operation, '--data', JSON.stringify(payload), '--json'])).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, request] = global.fetch.mock.calls[0];
    expect(url).toBe('https://example.test/openapi/cli/v1/ask/' + operation);
    expect(JSON.parse(request.body)).toEqual(payload);
    expect(request.headers.Authorization).toBe('Bearer private-cli-token');
  } finally { output.mockRestore(); }
});

test('run preserves equivalent group forms through discovery and the subtable POST', async () => {
  const payload = { question: 'group totals', form_id: 'FORM', table_field: 'items', scope: 'all_instances',
    aggregations: [
      { function: 'count', output_alias: 'rows', group_by: 'product' },
      { function: 'sum', field: 'amount', output_alias: 'total', group_by: { scope: 'child', field: 'product' } },
    ] };
  global.fetch.mockResolvedValueOnce(response(200, capabilities('query-subtable-data',
    Object.fromEntries(Object.keys(payload).map(key => [key, {}])))))
    .mockResolvedValueOnce(response(200, business));
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    expect(await run(['query-subtable-data', '--data', JSON.stringify(payload), '--json'])).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0][1].method).toBe('GET');
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual(payload);
  } finally { output.mockRestore(); }
});

test.each([
  ['my-tasks', { scope: 'organization' }],
  ['query-form-data', { scope: 'all_instances' }],
  ['my-tasks', { scope: 'yida.ask.execute' }],
  ['query-subtable-data', { scope: 'all_instances', user_id: 'other' }],
  ['query-subtable-data', { scope: 'all_instances', corp_id: 'other' }],
  ['get-yida-ask-initialization-status', { scope: 'organization', requested_scopes: ['yida.ask.execute'] }],
])('run rejects scope or identity override for %s before any request', async (operation, payload) => {
  await expect(run([operation, '--data', JSON.stringify(payload)]))
    .rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each(['query-subtable-data', 'get-yida-ask-initialization-status'])(
  'invalid business scope for %s remains a server validation failure without replay', async operation => {
    global.fetch.mockResolvedValue(response(422, { detail: [{ loc: ['body', 'scope'], type: 'literal_error' }] }));
    await expect(run([operation, '--data', '{"scope":"yida.ask.execute"}']))
      .rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', details: { httpStatus: 422, retryable: false,
        validation_errors: [{ field: 'scope', type: 'literal_error' }] } });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

test('simple inline query needs no parameter file and is sent unchanged', async () => {
  const fs = require('fs');
  const read = jest.spyOn(fs, 'readFileSync');
  const write = jest.spyOn(fs, 'writeFileSync');
  const output = jest.spyOn(console, 'log').mockImplementation(() => {});
  const payload = { app_id: 'APP', form_id: 'FORM', fields: ['价格'], page: 1, limit: 20 };
  try {
    await run(['query-form-data', '--data', JSON.stringify(payload), '--json']);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual(payload);
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  } finally { read.mockRestore(); write.mockRestore(); output.mockRestore(); }
});

test('subtable page typo is an argument error even when a known additive field is also missing', async () => {
  const payload = { question: '明细', form_id: 'FORM', table_field: 'items', scope: 'all_instances', parent_fields: ['number'], page: 1 };
  global.fetch.mockResolvedValue(response(200, capabilities('query-subtable-data', {
    question: {}, form_id: {}, table_field: {}, scope: {},
  })));
  await expect(invoke('query-subtable-data', payload)).rejects.toMatchObject({
    code: 'INVALID_ARGUMENTS', details: { unsupported_fields: ['page'], retryable: false },
  });
  expect(payload.page).toBe(1);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][1].method).toBe('GET');
});

test('unsupported field on a new operation is not a missing server capability', async () => {
  global.fetch.mockResolvedValue(response(200, capabilities('query-graph-context', { app_id: {} })));
  await expect(invoke('query-graph-context', { app_id: 'APP', page: 1 })).rejects.toMatchObject({
    code: 'INVALID_ARGUMENTS', details: { unsupported_fields: ['page'] },
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('unavailable dependency reports its reason without a business request', async () => {
  global.fetch.mockResolvedValue(response(200, capabilities('query-graph-context', {}, {
    availability: { status: 'unavailable', reason: 'GRAPH_STORE_UNAVAILABLE' },
  })));
  await expect(invoke('query-graph-context', {})).rejects.toMatchObject({
    code: 'ASK_DEPENDENCY_UNAVAILABLE', details: { reason: 'GRAPH_STORE_UNAVAILABLE', retryable: false },
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test.each([undefined, { status: 'unknown' }, { status: 'available' }])(
  'unknown or absent dependency readiness does not block actual execution', async availability => {
    global.fetch.mockResolvedValueOnce(response(200, capabilities('query-graph-context', {}, { availability })))
      .mockResolvedValueOnce(response(200, business));
    expect(await invoke('query-graph-context', {})).toEqual(business);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

test.each([null, { operation: 'query-graph-context' },
  { operation: 'query-graph-context', input_schema: {} },
  { operation: 'query-graph-context', input_schema: { properties: [] } },
])('malformed capability schema is an invalid response, not missing capability', async item => {
  global.fetch.mockResolvedValue(response(200, { contract_version: '1', operations: [item] }));
  await expect(invoke('query-graph-context', {})).rejects.toMatchObject({ code: 'ASK_INVALID_RESPONSE' });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('server validation retains safe nested field paths without rejected input or validator text', async () => {
  global.fetch.mockResolvedValue(response(422, { detail: [
    { loc: ['body', 'filters', 0, 'operator'], type: 'literal_error', input: 'private-value', msg: 'private-msg', ctx: { secret: 'private-context' } },
    { loc: ['limit'], type: 'int_parsing', input: 'private-limit' },
    { loc: [], type: 'value_error', msg: 'private root validation' },
  ] }));
  let error;
  try { await invoke('query-form-data', {}); } catch (caught) { error = caught; }
  expect(error).toMatchObject({ code: 'INVALID_ARGUMENTS', details: { validation_errors: [
    { field: 'filters.0.operator', type: 'literal_error' },
    { field: 'limit', type: 'int_parsing' }, { field: '', type: 'value_error' },
  ] } });
  expect(JSON.stringify(error)).not.toContain('private');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test.each([
  [404, { error: { code: 'ASK_OPERATION_UNSUPPORTED' } }, 'ASK_CAPABILITY_UNAVAILABLE'],
  [400, { error: { code: 'INVALID_ARGUMENTS' } }, 'INVALID_ARGUMENTS'],
  [404, { detail: 'record missing' }, 'ASK_REQUEST_FAILED'],
  [400, { error: { code: 'BUSINESS_FAILED' } }, 'ASK_REQUEST_FAILED'],
  [422, { detail: 'business validation failed' }, 'ASK_REQUEST_FAILED'],
])('classifies only recognized HTTP errors (%s)', async (status, payload, code) => {
  global.fetch.mockResolvedValue(response(status, payload, 'preflight'));
  await expect(invoke('my-tasks', {})).rejects.toMatchObject({ code, details: { retryable: false } });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('native parameter combination and no-degrade failures remain business results', async () => {
  const failure = { execution_status: 'failed', error: 'PARENT_JOIN_NOT_SUPPORTED', degrade_allowed: false };
  global.fetch.mockResolvedValue(response(200, failure));
  expect(await invoke('query-subtable-data', {})).toEqual(failure);
  expect(isFailure(failure)).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
