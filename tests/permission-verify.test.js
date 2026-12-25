'use strict';

const { validate, verify, compare, run } = require('../lib/permission/permission-verify');
const { inspectForm, fieldValue, editState, list, probe } = require('../lib/permission/permission-probe');
const store = require('../lib/auth/token-store');
const { createAuthRef } = require('../lib/core/yida-client');
const { verifyTokenSession } = require('../lib/auth/token-auth');

jest.mock('../lib/auth/token-auth', () => ({ verifyTokenSession: jest.fn() }));
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn(), createYidaClient: jest.fn() }));
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

const appType = 'APP_FIXTURE';
const formUuid = 'FORM-TEST';
const formInstId = 'FINST-ONE';
const marker = 'private-fixture';
const allowed = { page: 'allow', records: { one: { access: 'allow', fields: { amount: 'plain' },
  operations: { OPERATE_EDIT: 'deny' } } } };
const row = { formInstId, formUuid, version: 12, gmtModified: 12345, formData: { amount: marker } };
const deny = { success: false, errorCode: '000006' };

function fixture() {
  return JSON.parse(JSON.stringify({ appType, corpId: 'corp', baseUrl: 'https://example.com', control: 'control',
    subjects: [{ name: 'control', profile: 'p1', userId: 'u1' }, { name: 'sales', profile: 'p2', userId: 'u2' }],
    forms: [{ name: 'orders', formUuid, records: [{ name: 'one', formInstId, markers: { amount: marker } }],
      expect: { control: allowed, sales: { page: 'deny', records: { one: { access: 'deny' } } } } }] }));
}

function collect(options = {}) {
  return async (plan, subject) => {
    const sample = { subject: subject.name, time: Date.now(), versions: [], checks: [] };
    const granted = subject.name === 'control' || options.granted;
    const fields = { amount: subject.name === 'control' ? 'plain' : options.field || 'plain' };
    const item = { ...row, version: options.version || row.version, formData: options.data || row.formData };
    async function page({ formInstId: id }) {
      if (!granted) { return { access: options.page || 'deny' }; }
      if (id) {
        return { access: 'allow', fields, responseFields: options.response || fields, templateVersion: 1 };
      }
      return { access: 'allow', listComplete: true, visibleIds: [formInstId], responseIds: [formInstId],
        listFields: { [formInstId]: options.listDisplay || fields },
        listResponseFields: { [formInstId]: options.listResponse || fields } };
    }
    async function get(endpoint) {
      if (!granted) { return options.rejection || deny; }
      if (endpoint === 'v1/form/searchFormDatas') {
        return { success: true, content: { currentPage: 1, totalCount: 1, data: [item] } };
      }
      if (endpoint === 'v1/form/getFormDataById') { return { success: true, content: item }; }
      if (endpoint === 'query/formdata/queryOperatePermission') { return { success: true, content: { OPERATE_EDIT: 'n' } }; }
      throw new Error('Unexpected endpoint');
    }
    await inspectForm({ plan, form: plan.forms[0], sample, get, page });
    return sample;
  };
}

test.each([
  p => { p.subjects[1].profile = 'p1'; }, p => { p.subjects[1].userId = 'u1'; },
  p => { p.subjects[0].token = 'secret'; }, p => { p.subjects[0].profile = '../outside'; },
  p => { p.baseUrl = 'https://evil.example/path'; }, p => { p.appType = 'APP_OTHER'; },
  p => { p.forms[0].records[0].markers.amount = ''; }, p => { p.forms[0].expect.sales.records = {}; },
  p => { p.forms[0].expect.control.records.one.edit = { amount: 'editable' }; },
  p => { p.forms[0].expect.control.records.one.fields = {}; },
  p => { p.forms[0].expect.sales.records.one.fields = {}; },
  p => { p.forms[0].records.push(p.forms[0].records[0]); },
])('reject invalid or ambiguous plan before authentication %#', change => {
  const plan = fixture();
  change(plan);
  expect(() => validate(plan, appType)).toThrow();
  expect(createAuthRef).not.toHaveBeenCalled();
});

test('independent page, native list, direct link, API, operation and stable control evidence', async () => {
  const worker = jest.fn(collect());
  const report = await verify(validate(fixture(), appType), undefined, worker);
  expect(report).toMatchObject({ runtimeVerified: true, status: 'passed', remoteWrites: 0 });
  expect(worker.mock.calls.map(([, s]) => s.name)).toEqual(['control', 'sales', 'control']);
  const text = JSON.stringify(report);
  for (const value of [marker, formInstId, appType, 'example.com', 'userId', 'profile', 'formData']) {
    expect(text).not.toContain(value);
  }
});

test('a readable record despite deny is a failure, even if the rendered page was blocked', async () => {
  const report = await verify(fixture(), undefined, collect({ rejection: { success: true, content: row } }));
  expect(report.status).toBe('failed');
  expect(report.samples[1].checks).toContainEqual(expect.objectContaining({ channel: 'apiDetail', result: 'failed' }));
});

test.each([{ ...deny, content: {} }, { ...deny, data: {} }, { success: false, errorCode: '403' }, { success: true, content: null },
  { success: true, content: { ...row, formUuid: 'FORM-OTHER', formData: {} } }, { success: false, errorCode: '404' },
  { success: true, content: { data: [], currentPage: 1, totalCount: 0 } }])('ambiguous response is never denial %#', async rejection => {
  const result = await verify(fixture(), undefined, collect({ rejection }));
  expect(result.status).toBe('incomplete');
});

test('a denial envelope containing a protected marker reports exposure', async () => {
  const report = await verify(fixture(), undefined, collect({ rejection: { ...deny, content: row } }));
  expect(report.status).toBe('failed');
  expect(report.samples[1].checks).toContainEqual(expect.objectContaining({ channel: 'apiExposure', result: 'failed' }));
  expect(JSON.stringify(report)).not.toContain(marker);
});

test('page shell alone cannot pass', async () => {
  expect((await verify(fixture(), undefined, collect({ page: 'unknown' }))).status).toBe('incomplete');
});

function withAmount(rule) {
  const plan = fixture();
  plan.forms[0].expect.sales = { page: 'allow', records: { one: { access: 'allow', fields: { amount: rule } } } };
  return plan;
}

const hiddenUI = { granted: true, field: 'hidden', response: { amount: 'plain' }, listResponse: { amount: 'plain' } };

test('native hidden checks both displays and reports response and API values without asserting them', async () => {
  const plan = validate(withAmount('hidden'), appType);
  const result = await verify(plan, 'sales', collect(hiddenUI));
  expect(result).toMatchObject({ status: 'sampled', runtimeVerified: false, remoteWrites: 0 });
  const cells = result.samples[0].checks.filter(c => c.field === 'amount');
  expect(cells.filter(c => c.result === 'passed').map(c => c.channel)).toEqual(['display', 'listDisplay']);
  expect(cells.filter(c => c.result === 'observed' && c.actual === 'plain').map(c => c.channel))
    .toEqual(['pageResponse', 'apiField', 'apiListField', 'listResponse']);
  expect(JSON.stringify(result)).not.toContain(marker);
});

test.each(['pageResponse', 'listResponse', 'apiField', 'apiListField'])('explicit hidden on %s fails independently', async channel => {
  const plan = validate(withAmount({ display: 'hidden', [channel]: 'hidden' }), appType);
  const result = await verify(plan, 'sales', collect(hiddenUI));
  expect(result.status).toBe('failed');
  expect(result.samples[0].checks.filter(c => c.result === 'failed').map(c => c.channel)).toEqual([channel]);
});

test('page response and list API may differ from native displays', async () => {
  const plan = withAmount({ display: 'hidden', listDisplay: 'masked', pageResponse: 'plain',
    listResponse: 'hidden', apiField: 'hidden', apiListField: 'hidden' });
  const sample = await verify(validate(plan, appType), 'sales', collect({ ...hiddenUI, data: {},
    listDisplay: { amount: 'masked' }, listResponse: { amount: 'absent' } }));
  expect(sample.status).toBe('sampled');
  expect(sample.samples[0].checks.every(c => c.result === 'passed')).toBe(true);
});

test.each([
  [{ field: 'plain' }, 'failed'], [{ listDisplay: { amount: 'plain' } }, 'failed'],
  [{ listDisplay: { amount: 'unknown' } }, 'incomplete'], [{ field: 'unknown' }, 'incomplete'],
  [{ listDisplay: { amount: 'absent' } }, 'sampled'],
])('hidden requires actual display evidence %#', async (options, status) => {
  const report = await verify(withAmount('hidden'), 'sales', collect({ ...hiddenUI, ...options }));
  expect(report.status).toBe(status);
});

test('absent list cell without native hiding does not establish hidden', async () => {
  const report = await verify(withAmount({ display: 'plain', listDisplay: 'hidden' }), 'sales',
    collect({ ...hiddenUI, field: 'plain', listDisplay: { amount: 'absent' } }));
  expect(report.status).toBe('incomplete');
});

test('unknown data evidence is never marked passed and blocks a required assertion', async () => {
  const worker = collect({ ...hiddenUI, response: {} });
  const observation = await verify(withAmount('hidden'), 'sales', worker);
  expect(observation.status).toBe('sampled');
  expect(observation.samples[0].checks).toContainEqual(expect.objectContaining({
    channel: 'pageResponse', result: 'observed', expected: 'observe', actual: 'unknown' }));
  const strict = await verify(withAmount({ display: 'hidden', pageResponse: 'hidden' }), 'sales', worker);
  expect(strict.status).toBe('incomplete');
});

test.each([null, {}, [], { display: 'observe' }, { display: 'hidden', listDisplay: 'observe' },
  { display: 'hidden', apiField: null }, { display: 'hidden', pageResponse: 'maybe' },
  { display: 'hidden', unknownChannel: 'hidden' }])('reject ambiguous channel policy %#', rule => {
  expect(() => validate(withAmount(rule), appType)).toThrow();
});

test('standalone UI sampling permits hidden fields, multi-user control still proves all plaintext markers', () => {
  const plan = withAmount('hidden');
  plan.forms[0].expect.control = plan.forms[0].expect.sales;
  expect(() => validate(plan, appType)).toThrow();
  plan.subjects.shift();
  plan.control = 'sales';
  delete plan.forms[0].expect.control;
  expect(validate(plan, appType)).toBe(plan);
  plan.forms[0].records[0].markers.amount = 'x';
  expect(() => validate(plan, appType)).toThrow();
});

test('observation-only results do not block a complete access matrix or override a real failure', async () => {
  const plan = withAmount('hidden');
  plan.subjects.push({ name: 'visitor', profile: 'p3', userId: 'u3' });
  plan.forms[0].expect.visitor = { page: 'deny', records: { one: { access: 'deny' } } };
  const probeMember = (p, s) => collect(s.name === 'sales' ? hiddenUI : {})(p, s);
  const result = await verify(validate(plan, appType), undefined, probeMember);
  expect(result).toMatchObject({ status: 'passed', runtimeVerified: true });
  expect(result.samples[1].checks.filter(c => c.result === 'observed')).toHaveLength(4);
  plan.forms[0].expect.sales.records.one.fields.amount = { display: 'hidden', pageResponse: 'hidden' };
  expect(await verify(validate(plan, appType), undefined, probeMember))
    .toMatchObject({ status: 'failed', runtimeVerified: false });
});

test('observations remain distinct in external review and cannot replace assertions', async () => {
  const plan = validate(withAmount('hidden'), appType);
  const control = await verify(plan, 'control', collect());
  const sales = await verify(plan, 'sales', collect(hiddenUI));
  const result = compare(plan, [control, sales]);
  expect(result.status).toBe('manual_review');
  expect(result.samples[1]).toMatchObject({ observed: 4, failed: 0, unknown: 0 });
  sales.samples[0].checks.find(c => c.result === 'observed').channel = 'display';
  expect(() => compare(plan, [control, sales])).toThrow();
});

test('hidden DOM and plain API are separate findings', async () => {
  const plan = withAmount({ display: 'hidden', apiField: 'hidden' });
  const result = await verify(plan, 'sales', collect({ granted: true, field: 'hidden' }));
  expect(result.status).toBe('failed');
  expect(result.samples[0].checks).toContainEqual(expect.objectContaining({ channel: 'display', result: 'passed' }));
  expect(result.samples[0].checks).toContainEqual(expect.objectContaining({ channel: 'apiField', result: 'failed' }));
});

test('raw exposure, masked, missing and empty values are distinct', () => {
  const field = data => fieldValue({ ...row, formData: data }, 'amount', marker);
  expect(field({ amount: '' })).toBe('unknown');
  expect(field({})).toBe('hidden');
  expect(field({ amount: '***' })).toBe('masked');
  expect(field({ amount_value: marker })).toBe('plain');
  expect(field({ other: marker })).toBe('exposed');
  expect(fieldValue({ formData: {}, instValue: JSON.stringify([{ fieldId: 'amount', fieldData: { value: marker } }]) },
    'amount', marker)).toBe('plain');
  expect(editState({ behavior: 'NORMAL', restrictions: [{ behavior: 'READONLY' }] })).toBe('readonly');
  expect(editState({ behavior: 'NORMAL', restrictions: [{ behavior: 'UNVERIFIED' }] })).toBe('unknown');
  expect(editState({ behavior: 'NORMAL', restrictions: [] })).toBe('editable');
});

test('paged enumeration rejects repeated, truncated or drifting pages', async () => {
  const get = (second, totalCount = 2) => async (_, { currentPage }) => ({ success: true, content: {
    data: currentPage === '1' ? [row] : second, currentPage: Number(currentPage), totalCount: currentPage === '1' ? 2 : totalCount,
  } });
  const other = { ...row, formInstId: 'FINST-OTHER' };
  expect((await list(get([other]), appType, formUuid)).complete).toBe(true);
  for (const client of [get([row]), get([]), get([other], 3)]) {
    expect((await list(client, appType, formUuid)).complete).toBeFalsy();
  }
});

test('a changed control invalidates otherwise matching samples', async () => {
  let version = 1;
  const result = await verify(fixture(), undefined, (plan, subject) => collect({ version: version++ })(plan, subject));
  expect(result).toMatchObject({ status: 'changed', runtimeVerified: false });
});

test('single-member receipts require manual review; reject duplicate, expired, missing version or wrong plan', async () => {
  const plan = fixture();
  const control = await verify(plan, 'control', collect());
  const sales = await verify(plan, 'sales', collect());
  expect(control).toMatchObject({ status: 'sampled', runtimeVerified: false });
  const joined = compare(plan, [sales, control]);
  expect(joined).toMatchObject({ status: 'manual_review', runtimeVerified: false });
  expect(() => compare(plan, [sales, sales])).toThrow();
  expect(() => compare(plan, [sales, control], Date.now() + 31 * 60000)).toThrow();
  expect(() => compare(plan, [sales, { ...control, planDigest: 'different' }])).toThrow();
  control.samples[0].versions = [];
  expect(() => compare(plan, [sales, control])).toThrow();
});

test('identity mismatch never starts a browser or falls back to a different user', async () => {
  const plan = fixture();
  jest.spyOn(store, 'authProfileRevision').mockReturnValue('r1');
  jest.spyOn(store, 'loadTokenSession').mockReturnValue({ auth_store: 'user', auth_profile: 'p1',
    user_id: 'u1', corp_id: 'other', base_url: plan.baseUrl });
  expect((await probe(plan, plan.subjects[0])).error).toBe('identity_unverified');
  expect(verifyTokenSession).not.toHaveBeenCalled();
  expect(createAuthRef).not.toHaveBeenCalled();
});

test('external token override rejected before opening a plan', async () => {
  jest.spyOn(store, 'hasEnvTokenCredential').mockReturnValue(true);
  await expect(run([appType, '--plan', 'ignored'])).rejects.toMatchObject({ code: 'PERMISSION_VERIFY_USER_SESSION_REQUIRED' });
});

test('a credential change after online verification invalidates the batch', async () => {
  const plan = fixture();
  const session = { auth_store: 'user', auth_profile: 'p1', auth_mode: 'token',
    user_id: 'u1', corp_id: 'corp', base_url: plan.baseUrl };
  const revision = jest.spyOn(store, 'authProfileRevision').mockReturnValue('generation-1');
  jest.spyOn(store, 'loadTokenSession').mockReturnValue(session);
  createAuthRef.mockReturnValue({ authProfile: 'p1', baseUrl: plan.baseUrl, userId: 'u1', corpId: 'corp' });
  verifyTokenSession.mockImplementationOnce(async () => {
    revision.mockReturnValue('generation-2');
    return true;
  });
  await expect(probe(plan, plan.subjects[0])).rejects.toThrow('identity_changed');
});

test('control must remain available; missing permission evidence never becomes a pass', async () => {
  const plan = fixture();
  const worker = jest.fn(async () => ({ subject: 'control', error: 'identity_unverified' }));
  expect((await verify(plan, undefined, worker)).status).toBe('incomplete');
  expect(worker).toHaveBeenCalledTimes(1);
  plan.forms[0].expect.sales = allowed;
  const result = await verify(plan, undefined, collect({ granted: true }));
  expect(result).toMatchObject({ status: 'incomplete', runtimeVerified: false });
  const control = await verify(plan, 'control', collect());
  const sales = await verify(plan, 'sales', collect({ granted: true, version: 99 }));
  expect(compare(plan, [control, sales])).toMatchObject({ status: 'changed', runtimeVerified: false });
});

test('packaged example and CLI use the same schema', () => {
  const path = require('path');
  const text = require('fs').readFileSync(path.join(__dirname,
    '../yida-skills/skills/yida-form-permission/references/verify.md'), 'utf8');
  const plan = JSON.parse(text.split('```json')[1].split('```')[0]);
  expect(validate(plan, 'APP_EXAMPLE')).toBe(plan);
  const fields = JSON.parse(text.split('```json')[2].split('```')[0]);
  plan.forms[0].expect.guest = { page: 'allow', records: { one: { access: 'allow', fields } } };
  expect(validate(plan, 'APP_EXAMPLE')).toBe(plan);
});

test('short identifiers cannot establish masking or non-disclosure', () => {
  const plan = fixture();
  plan.forms[0].records[0].markers.amount = 'A';
  expect(validate(plan, appType)).toBe(plan);
  plan.forms[0].expect.sales = { page: 'allow', records: { one: { access: 'allow', fields: { amount: 'masked' } } } };
  expect(() => validate(plan, appType)).toThrow();
});
