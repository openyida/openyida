'use strict';

const { createHash } = require('node:crypto');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { readEditableFields } = require('../core/form-edit-permissions');
const { fieldExpectations } = require('./permission-verify');
const { probePage } = require('./permission-page');
const store = require('../auth/token-store');
const { verifyTokenSession } = require('../auth/token-auth');

function denied(response) {
  return response?.success === false && [undefined, null].includes(response.content) &&
    [undefined, null].includes(response.data) && ['000006', 'TIANSHU_000006'].includes(response.errorCode);
}

function matches(row, formUuid) {
  return (row?.formUuid || row?.modelUuid) === formUuid &&
    (!row.modelUuid || row.modelUuid === formUuid) && typeof row.formInstId === 'string' && row.formInstId.startsWith('FINST-');
}

async function list(get, appType, formUuid) {
  const rows = new Map();
  let total;
  // Only small, dedicated fixtures. A truncated or drifting result cannot establish an absence.
  for (let page = 1; page <= 10; page++) {
    const result = await get('v1/form/searchFormDatas', { appType, formUuid, currentPage: String(page), pageSize: '50' });
    if (page === 1 && denied(result)) { return { rows, denied: true }; }
    const body = result?.success === true && result.content;
    if (!Array.isArray(body?.data) || body.currentPage !== page || !Number.isSafeInteger(body.totalCount) ||
      (page > 1 && total !== body.totalCount)) { break; }
    total = body.totalCount;
    for (const row of body.data) {
      if (!matches(row, formUuid) || rows.has(row.formInstId)) { return { rows }; }
      rows.set(row.formInstId, row);
    }
    if (!body.data.length || rows.size > total) { break; }
    if (rows.size === total) { return { rows, complete: true }; }
  }
  return { rows };
}

function fieldValue(row, field, marker) {
  if (!row?.formData) { return 'unknown'; }
  const data = row.formData;
  let entries;
  try { entries = JSON.parse(row.instValue || '[]'); } catch { entries = null; }
  const values = [data[field], data[field + '_value']];
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (entry?.fieldId === field) { values.push(entry.fieldData?.value); }
    }
  }
  if (values.some(v => String(v ?? '') === marker)) { return 'plain'; }
  if (marker.length >= 4 && JSON.stringify([data, entries, row.title]).includes(marker)) { return 'exposed'; }
  if (!Array.isArray(entries)) { return 'unknown'; }
  if (values.some(v => typeof v === 'string' && (v.includes('***') || v.includes('•••')))) { return 'masked'; }
  return values.every(v => v === undefined) ? 'hidden' : 'unknown';
}

function editState(field) {
  if (!field || !Array.isArray(field.restrictions)) { return 'unknown'; }
  const rules = field.restrictions.map(rule => rule.behavior);
  if (rules.includes('UNVERIFIED')) { return 'unknown'; }
  if (rules.includes('HIDDEN')) { return 'hidden'; }
  if (rules.some(value => ['DISABLED', 'READONLY'].includes(value))) { return 'readonly'; }
  return rules.length === 0 && field.behavior === 'NORMAL' ? 'editable' : 'unknown';
}

function version(row, templateVersion) {
  if (row?.version === undefined || row.version === null || !row.gmtModified) { return null; }
  return createHash('sha256').update(JSON.stringify([row.formInstId, row.version, row.gmtModified, templateVersion])).digest('hex');
}

async function inspectForm({ authRef, plan, form, sample, get, page }) {
  const { appType } = plan;
  const { formUuid, records } = form;
  const expected = form.expect[sample.subject];
  const target = { authRef, appType, formUuid };
  function recordCell(record, channel, wanted, actual = 'unknown', reason, field) {
    const result = wanted === 'observe' ? 'observed'
      : actual === 'unknown' ? 'unknown' : wanted === actual ? 'passed' : 'failed';
    sample.checks.push({ form: form.name, record, channel, field, expected: wanted, actual, result,
      reason: reason || (actual === 'unknown' ? 'insufficient_evidence' : channel), time: Date.now() });
  }
  const view = await page({ ...target, records });
  recordCell(undefined, 'page', expected.page, view.access, view.reason);
  const apiList = await list(get, appType, formUuid);
  for (const { name, formInstId, markers } of records) {
    const rule = expected.records[name];
    const cell = (...args) => recordCell(name, ...args);
    const params = { formUuid, formInstId };
    const listed = apiList.rows.get(formInstId);
    const visible = view.visibleIds?.includes(formInstId);
    cell('list', rule.access, visible ? 'allow' :
      view.access === 'deny' || view.listComplete && view.visibleIds?.length ? 'deny' : 'unknown');
    cell('apiList', rule.access, listed ? 'allow' : apiList.denied || apiList.complete && apiList.rows.size ? 'deny' : 'unknown');
    const returned = view.responseIds?.includes(formInstId);
    cell('listData', rule.access, returned ? 'allow' :
      view.access === 'deny' || view.listComplete && view.responseIds?.length ? 'deny' : 'unknown');
    const detail = await page({ ...target, formInstId, fields: markers });
    cell('direct', rule.access, detail.access, detail.reason);
    const result = await get('v1/form/getFormDataById', params);
    const row = result?.success === true && matches(result.content, formUuid) &&
      result.content.formInstId === formInstId && result.content;
    cell('apiDetail', rule.access, row ? 'allow' : denied(result) ? 'deny' : 'unknown');
    if (row) {
      const pageVersion = [detail.templateVersion, detail.designVersion];
      const stamp = version(row, pageVersion);
      const same = stamp && Number.isSafeInteger(detail.templateVersion) &&
        (!listed || stamp === version(listed, pageVersion));
      cell('version', 'stable', same ? 'stable' : 'unknown');
      if (stamp) { sample.versions.push([form.name + '/' + name, stamp]); }
    }
    if (rule.access !== 'allow') {
      // Even a failed envelope can leak a sample. Do not print the value or its location in the payload.
      if (!row && result && Object.values(markers).some(marker => marker.length >= 4 && JSON.stringify(result).includes(marker))) {
        cell('apiExposure', 'deny', 'allow');
      }
      continue;
    }
    let operations;
    let editable;
    if (rule.operations) {
      const permissions = await get('query/formdata/queryOperatePermission', params);
      operations = permissions?.success === true && permissions.content;
      for (const [key, wanted] of Object.entries(rule.operations)) {
        const flag = operations?.[key];
        cell('operation', wanted, flag === 'y' ? 'allow' : flag === 'n' ? 'deny' : 'unknown', undefined, key);
      }
    }
    if (rule.edit && operations?.OPERATE_EDIT === 'y') {
      const schema = await get('query/formdata/getFormEditSchema', params);
      try { editable = readEditableFields(schema, { appType, ...params }); } catch { /* incomplete */ }
    }
    for (const [field, wanted] of Object.entries(rule.fields)) {
      const policy = fieldExpectations(wanted);
      const check = (channel, actual) => cell(channel, policy[channel], actual, undefined, field);
      check('display', detail.fields?.[field]);
      check('pageResponse', detail.responseFields?.[field]);
      check('apiField', fieldValue(row, field, markers[field]));
      check('apiListField', fieldValue(listed, field, markers[field]));
      if (returned) {
        const response = view.listResponseFields?.[formInstId]?.[field];
        const display = view.listFields?.[formInstId]?.[field];
        // Only infer visibility for a rendered row with a missing cell and
        // positive native hiding evidence. Visible but ambiguous text stays unknown.
        const hidden = visible && detail.fields?.[field] === 'hidden';
        check('listDisplay', display === 'absent' ? (hidden ? 'hidden' : 'unknown') : display);
        check('listResponse', response === 'absent' ? 'hidden' : response);
      }
      if (rule.edit?.[field]) { cell('edit', rule.edit[field], editState(editable?.get(field)), undefined, field); }
    }
  }
}

async function probe(plan, subject) {
  const unavailable = { subject: subject.name, error: 'identity_unverified' };
  const revision = store.authProfileRevision(subject.profile);
  function current() {
    const session = store.loadTokenSession();
    return revision && store.authProfileRevision(subject.profile) === revision &&
      session?.auth_store === 'user' && session.auth_profile === subject.profile &&
      session.corp_id === plan.corpId && session.user_id === subject.userId &&
      session.base_url === plan.baseUrl && session;
  }
  const session = current();
  if (!session || session.auth_mode !== 'token' || !await verifyTokenSession(session)) { return unavailable; }
  const authRef = createAuthRef(session);
  if (authRef.authProfile !== subject.profile || authRef.baseUrl !== plan.baseUrl ||
    authRef.userId !== subject.userId || authRef.corpId !== plan.corpId) { return unavailable; }
  const client = createYidaClient({ authRef });
  const sample = { subject: subject.name, time: Date.now(), checks: [], versions: [] };
  const guard = () => { if (!current()) { throw new Error('identity_changed'); } };
  async function get(endpoint, params) {
    guard();
    try {
      return await client.getOnce('/dingtalk/web/' + plan.appType + '/' + endpoint + '.json',
        params, { silentStatus: true });
    } catch { return null; }
  }
  async function page(params) {
    guard();
    try { return await probePage(params); } catch { return { access: 'unknown', reason: 'page_unavailable' }; }
  }
  for (const form of plan.forms) { await inspectForm({ authRef, plan, form, sample, get, page }); }
  return current() && await verifyTokenSession(session) && current() ? sample : unavailable;
}

if (require.main === module && process.send) {
  process.once('message', async ({ plan, subject }) => {
    let sample;
    try { sample = await probe(plan, subject); } catch { sample = { subject: subject.name, error: 'probe_unavailable' }; }
    process.send(sample, () => process.disconnect());
  });
}

module.exports = { probe, inspectForm, list, fieldValue, editState };
