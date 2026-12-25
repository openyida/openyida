'use strict';

const { probePage } = require('../lib/permission/permission-page');

const baseUrl = 'https://tenant.example.test';
const authRef = { baseUrl, userId: 'member-fixture', corpId: 'corp-fixture' };
const appType = 'APP_TEST';
const formUuid = 'FORM-A';
const formInstId = 'FINST-A';
const fields = { amount: '73101', name: 'customer-check' };
const detail = { appType, formUuid, formInstId, fields, authRef };
const list = { appType, formUuid, authRef, records: [{ formInstId, markers: fields }] };
const schemaUrl = baseUrl + '/alibaba/web/APP_TEST/query/formdata/getInstanceSchema.json?formUuid=FORM-A&formInstId=FINST-A';
const listUrl = baseUrl + '/APP_TEST/query/dataQuery/queryThroughView.json?formUuid=FORM-A';
const entries = Object.entries(fields).map(([fieldId, value]) => ({ fieldId, fieldData: { value } }));
const schema = { pages: [{ id: formUuid }], instanceData: [{ id: formUuid, formData: entries }] };
const record = { appType, formUuid, formInstanceId: formInstId, instValue: JSON.stringify(entries) };
const rows = { values: [record], totalCount: 1, currentPage: 1 };
const cells = Object.entries(fields).map(([fieldId, text]) => ({ fieldId, text }));
const token = 'Bearer local-credential';
const success = content => ({ success: true, content });

function fixture(target = detail) {
  const hasId = !!target.formInstId;
  let handle;
  const dom = {
    appType, formUuid, formInstId: target.formInstId, userId: authRef.userId, corpId: authRef.corpId,
    cells: hasId ? cells : [], detail: hasId, list: !hasId,
    rows: hasId ? [] : cells.map(cell => ({ ...cell, id: formInstId })),
  };
  const main = { url: hasId ? schemaUrl : listUrl, body: success(hasId ? schema : rows) };
  const definition = { url: baseUrl + '/APP_TEST/query/instance/getFormDefination.json?formUuid=FORM-A&formInstId=FINST-A',
    body: success({ formInstId }) };
  const requests = hasId ? [main, definition] : [main];
  const sent = [];
  const blocked = [];
  const dispatch = async ({ url, method = 'GET', type = 'xhr', body, ok = true, postData }) => {
    const response = { ok: () => ok, json: async () => body };
    await handle({
      request: () => ({ url: () => url, method: () => method, postData: () => postData, resourceType: () => type, headers: () => ({ authorization: 'leak', cookie: 'private' }) }),
      fetch: async options => { sent.push({ url, ...options }); return response; },
      fulfill: async () => {}, abort: async () => { blocked.push(url); },
    });
    return response;
  };
  let location;
  const page = {
    goto: async url => {
      location = url;
      const response = await dispatch({ url, type: 'document' });
      for (const request of requests) { await dispatch(request); }
      return response;
    },
    evaluate: async () => dom, url: () => location,
  };
  const context = {
    newPage: async () => page, close: jest.fn(async () => {}),
    route: async (_, fn) => { handle = fn; }, routeWebSocket: jest.fn(),
  };
  const browser = { newContext: jest.fn(async () => context), close: jest.fn(async () => {}) };
  const deps = { playwright: { chromium: { launch: async () => browser } },
    authHeaders: async () => ({ headers: { Authorization: token } }) };
  return { dom, main, definition, page, requests, sent, blocked, context, browser, run: () => probePage(target, deps) };
}

test('uses the native page, isolates credentials and reports only field states', async () => {
  const t = fixture();
  const cdn = 'https://g.alicdn.com/ui.js';
  const external = 'https://other.example.test/widget.js';
  t.requests.push({ url: cdn, type: 'script' }, { url: external, type: 'script' });
  const result = await t.run();
  expect(result).toMatchObject({ access: 'allow', fields: { name: 'plain', amount: 'plain' },
    responseFields: { name: 'plain', amount: 'plain' } });
  expect(t.sent[0].url).toBe(baseUrl + '/APP_TEST/formDetail/FORM-A?formInstId=FINST-A&isRenderNav=false');
  expect(t.sent.map(r => r.headers.authorization)).toEqual([token, token, token, undefined]);
  expect(t.sent[3].headers).toEqual({ accept: '*/*' });
  expect(t.sent[1].headers).toEqual({ authorization: token, 'x-requested-with': 'XMLHttpRequest',
    referer: t.sent[0].url, accept: '*/*' });
  expect(t.sent.every(r => r.maxRedirects === 0)).toBe(true);
  expect(t.blocked).toEqual([external]);
  expect(t.browser.newContext).toHaveBeenCalledWith({ serviceWorkers: 'block' });
  expect(t.context.routeWebSocket).toHaveBeenCalled();
  expect(t.context.close).toHaveBeenCalled();
  expect(t.browser.close).toHaveBeenCalled();
  for (const value of [token, authRef.userId, authRef.corpId, ...Object.values(fields)]) {
    expect(JSON.stringify(result)).not.toContain(value);
  }
});

test.each([
  ['saveAssociatedForm.json', 'GET'], ['deleteFormData.json', 'GET'], ['submit.json', 'POST'],
  ['getInstanceSchema.json', 'POST'], ['https://external.example.test/write', 'POST'],
])('blocks %s and invalidates the page evidence', async (path, method) => {
  const t = fixture();
  const url = new URL(path, schemaUrl).href;
  t.requests.push({ method, url });
  expect(await t.run()).toMatchObject({ access: 'unknown', reason: 'PAGE_WRITE_BLOCKED' });
  expect(t.blocked).toContain(url);
  expect(t.sent).toHaveLength(3);
});

test.each([
  ['identity drift', t => { t.dom.userId = 'other'; }],
  ['organization drift', t => { t.dom.corpId = 'other'; }],
  ['wrong form', t => { t.dom.formUuid = 'FORM-B'; }],
  ['duplicate target', t => { t.main.url += '&formInstId=FINST-X'; }],
  ['wrong record', t => { t.main.url = schemaUrl.replace('FINST-A', 'FINST-B'); }],
  ['wrong echo', t => { t.definition.body = success({ formInstId: 'FINST-B' }); }],
  ['contradictory schema ID', t => { t.main.body = success({ ...schema, formInstanceId: 'FINST-OTHER' }); }],
  ['missing echo', t => { t.requests.pop(); }],
  ['duplicate echo', t => { t.requests.push(t.definition); }],
  ['wrong server form', t => { t.main.body = success({ ...schema, pages: [{ id: 'FORM-B' }] }); }],
  ['mixed detail', t => { t.main.body = success({ ...schema, instanceData: [...schema.instanceData, ...schema.instanceData] }); }],
  ['wrong application', t => { t.main.url = schemaUrl.replace('APP_TEST', 'APP_OTHER'); }],
  ['duplicate responses', t => { t.requests.push(t.main); }],
  ['wrong origin', t => { t.page.url = () => 'https://other.example.test'; }],
  ['empty shell', t => { t.dom.cells = []; }],
  ['missing record', t => { t.main.body = { success: false, errorCode: '404' }; }],
  ['expired session', t => { t.main.body = { success: false, errorCode: '401' }; }],
  ['ambiguous denial', t => { t.main.body = { success: false, errorCode: '403' }; }],
  ['redirect', t => { t.main.ok = false; }],
  ['browser error', t => { t.page.evaluate = () => { throw Error(token); }; }],
])('does not assume access or denial on %s', async (_, change) => {
  const t = fixture();
  change(t);
  const result = await t.run();
  expect(result.access).toBe('unknown');
  expect(JSON.stringify(result)).not.toContain(token);
  expect(t.browser.close).toHaveBeenCalled();
});

test('explicit denial only applies to the exact native request with no rendered data', async () => {
  const t = fixture();
  t.main.body = { success: false, errorCode: 'TIANSHU_000006' };
  expect((await t.run()).access).toBe('unknown');
  t.requests.pop();
  t.dom.detail = false;
  t.dom.cells = [];
  expect((await t.run()).access).toBe('deny');
  t.main.body.content = schema;
  expect((await t.run()).access).toBe('unknown');
  t.main.body = { success: false, errorCode: '000006', data: schema };
  expect((await t.run()).access).toBe('unknown');
});

test('distinguishes hidden, masked and unknown display from plain response data', async () => {
  const t = fixture();
  t.dom.cells = [{ fieldId: 'name', text: 'cust***' }];
  t.main.body = success({ ...schema, pages: [{ id: formUuid, componentsTree: [
    { children: [{ props: { fieldId: 'amount', behavior: 'HIDDEN' } }] },
  ] }] });
  expect(await t.run()).toMatchObject({ fields: { name: 'masked', amount: 'hidden' },
    responseFields: { name: 'plain', amount: 'plain' } });
  t.main.body = success(schema);
  expect((await t.run()).fields.amount).toBe('unknown');
});

test('instance visibility and raw detail exposure are independent of design-time behavior', async () => {
  const t = fixture();
  const flowData = { behaviors: [{ fieldId: 'amount', fieldBehavior: 'HIDDEN' }] };
  const instanceData = { ...schema.instanceData[0], flowData };
  t.main.body = success({ pages: [{ id: formUuid, componentsTree: [
    { props: { fieldId: 'amount', behavior: 'NORMAL' } },
  ] }], instanceData });
  expect((await t.run()).fields.amount).toBe('plain');
  t.dom.cells = cells.filter(cell => cell.fieldId !== 'amount');
  expect(await t.run()).toMatchObject({ fields: { amount: 'hidden' }, responseFields: { amount: 'plain' } });
  instanceData.formData = entries.filter(entry => entry.fieldId !== 'amount');
  expect(await t.run()).toMatchObject({ fields: { amount: 'hidden' }, responseFields: { amount: 'hidden' } });
  flowData.behaviors.push({ fieldId: 'amount', fieldBehavior: 'NORMAL' });
  expect((await t.run()).fields.amount).toBe('unknown');
  flowData.behaviors = {};
  expect((await t.run()).fields.amount).toBe('unknown');
});

test('binds list fields to their row IDs and checks complete native list evidence', async () => {
  const t = fixture(list);
  expect(await t.run()).toMatchObject({ access: 'allow', listComplete: true, visibleIds: [formInstId],
    listFields: { [formInstId]: { name: 'plain' } }, listResponseFields: { [formInstId]: { amount: 'plain' } } });
  expect(t.sent[0].url).toBe(baseUrl + '/APP_TEST/workbench/FORM-A?hideLeftNav=true');
  t.main.body = success({ ...rows, totalCount: 2 });
  expect((await t.run()).listComplete).toBe(false);
  t.dom.rows = [{ id: 'FINST-OTHER' }];
  expect((await t.run()).access).toBe('unknown');
});

test('does not treat zero rows as denial', async () => {
  const t = fixture(list);
  t.main.body = success({ values: [], totalCount: 0, currentPage: 1 });
  t.dom.rows = [];
  expect((await t.run()).access).not.toBe('deny');
});

test('rejects paths and unsafe origins before requesting credentials', async () => {
  const authHeaders = jest.fn();
  for (const target of [{ ...detail, formUuid: 'FORM-X/../write' }, { ...detail, authRef: { ...authRef, baseUrl: 'http://unsafe' } }]) {
    expect((await probePage(target, { authHeaders })).access).toBe('unknown');
  }
  expect(authHeaders).not.toHaveBeenCalled();
});

test('tracks requested response IDs when native rows or the entire table are missing', async () => {
  const t = fixture(list);
  t.dom.rows = [];
  expect(await t.run()).toMatchObject({ responseIds: [formInstId], visibleIds: [], listComplete: false,
    listFields: { [formInstId]: { amount: 'unknown' } }, listResponseFields: { [formInstId]: { amount: 'plain' } } });
  t.dom.list = false;
  expect(await t.run()).toMatchObject({ access: 'unknown', responseIds: [formInstId] });
  t.main.body = { success: false, errorCode: '000006', content: rows };
  expect(await t.run()).toMatchObject({ access: 'unknown', responseIds: [formInstId] });
  t.main.ok = false;
  expect(await t.run()).toMatchObject({ access: 'unknown', responseIds: [formInstId] });
});

test('checks unrendered fields and instance titles for leaked markers', async () => {
  const t = fixture(list);
  t.dom.rows = [{ id: formInstId, fieldId: 'name', text: 'cust***' }];
  t.main.body = success({ ...rows, values: [{ ...record, instValue: [], title: fields.name }] });
  const result = await t.run();
  expect(result).toMatchObject({ listFields: { [formInstId]: { amount: 'absent', name: 'masked' } },
    listResponseFields: { [formInstId]: { amount: 'absent', name: 'plain' } } });
  expect(JSON.stringify(result)).not.toContain(fields.name);
});

test('does not expose unrelated records or confuse duplicated row IDs', async () => {
  const t = fixture(list);
  const other = { ...record, formInstanceId: 'FINST-PRIVATE' };
  t.dom.rows.push({ id: other.formInstanceId, fieldId: 'name', text: 'private-value' });
  t.main.body = success({ ...rows, values: [record, other], totalCount: 2 });
  const result = await t.run();
  expect(result).toMatchObject({ responseIds: [formInstId], visibleIds: [formInstId] });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(JSON.stringify(result)).not.toContain('private-value');
  t.main.body = success({ ...rows, values: [record, record], totalCount: 2 });
  expect(await t.run()).toMatchObject({ access: 'unknown', responseIds: [formInstId] });
});

test('checks the native instance title even when schema and DOM both mask a value', async () => {
  const t = fixture();
  t.dom.cells = [{ fieldId: 'name', text: '***' }];
  t.main.body = success({ ...schema, instanceData: [{ id: formUuid,
    formData: [{ fieldId: 'name', fieldData: { value: '***' } }] }] });
  expect((await t.run()).responseFields.name).toBe('masked');
  t.definition.body = success({ formInstId, title: fields.name });
  expect(await t.run()).toMatchObject({ fields: { name: 'masked' }, responseFields: { name: 'plain' } });
});

test('returns only the numeric schema version of a verified native detail', async () => {
  const t = fixture();
  t.main.body = success({ ...schema, latestSchemaVersion: 32 });
  expect((await t.run()).templateVersion).toBe(32);
  t.main.body = success({ ...schema, latestSchemaVersion: token });
  expect(await t.run()).not.toHaveProperty('templateVersion');
});

test('short identifiers are matched exactly and in the corresponding column', async () => {
  const t = fixture({ ...detail, fields: { name: 'O1' } });
  t.dom.cells = [{ fieldId: 'name', text: 'O10' }];
  t.main.body = success({ ...schema, title: 'O1', instanceData: [{ id: formUuid,
    formData: [{ fieldId: 'name', fieldData: { value: 'O10' } }] }] });
  expect(await t.run()).toMatchObject({ fields: { name: 'unknown' }, responseFields: { name: 'unknown' } });
  t.dom.cells[0].text = 'O1';
  t.main.body.content.instanceData[0].formData[0].fieldData.value = 'O1';
  expect(await t.run()).toMatchObject({ fields: { name: 'plain' }, responseFields: { name: 'plain' } });
});

function customFixture() {
  const t = fixture();
  t.dom.designId = 'DETAIL-TEST';
  t.dom.designVersion = 5;
  const layout = { url: baseUrl + '/dingtalk/web/APP_TEST/query/configdesign/getConfigSchema.json',
    method: 'POST', postData: 'designId=DETAIL-TEST&version=5&draft=false', body: success({}) };
  const localized = { ...t.definition, url: t.definition.url + '&_locale_time_zone_offset=480' };
  t.requests.push(layout, localized);
  return { t, localized, layout };
}

test('same instance echo on the published detail page and its embedded form', async () => {
  const { t } = customFixture();
  expect(await t.run()).toMatchObject({ access: 'allow', designVersion: 5 });
});

test.each([
  ({ localized }) => { localized.body = success({ formInstId: 'FINST-OTHER' }); },
  ({ localized }) => { localized.body = success({ formInstId, version: 3 }); },
  ({ t }) => { t.dom.designVersion++; },
  ({ t }) => { t.dom.designId = 'DETAIL-OTHER'; },
])('mismatched custom layout evidence %#', async mutate => {
  const fixture = customFixture();
  mutate(fixture);
  expect((await fixture.t.run()).access).toBe('unknown');
});

test.each(['&draft=true', '&version=0', '&userId=another', '&save=true'])('no extra layout parameters %s', async extra => {
  const { t, layout } = customFixture();
  layout.postData += extra;
  expect((await t.run()).access).toBe('unknown');
  expect(t.blocked).toContain(layout.url);
});
