'use strict';

const crypto = require('crypto');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { prepareWriteData, compareWriteData } = require('../app/form-data-contract');
const { assertFormUpdatePermissions, assertEditablePatch } = require('./form-edit-permissions');
const { prepareDateClear, compareClearedDates } = require('./form-date-clear');
const { offsetMinutes } = require('./data-seed');

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const validId = id => typeof id === 'string' && /^FINST[-_][A-Za-z0-9_-]+$/.test(id);
const empty = value => value === null || value === undefined || value === '' || Array.isArray(value) && !value.length;
const MAX_ROWS = 1000;

function fail(reason, details = {}) {
  const code = 'DATA_BATCH_' + reason;
  throw new CliError(t('data_batch.failed', code), { code, details: { retrySafe: false, ...details } });
}

function validateArguments(action, positionals, options) {
  const base = ['expect_form_name', 'expect_form_type', 'batch_file', 'resolve_aliases', 'json'];
  const update = action === 'batch-update';
  if (update) { base.push('execution'); }
  const upload = update && Object.hasOwn(options, 'confirm_upload');
  const extra = options.plan ? options.status ? ['plan', 'status']
    : upload ? ['plan', 'confirm_upload'] : ['plan', 'resume', 'confirm_count'] : [];
  if (options.plan && !options.status && !upload) {
    if (action === 'batch-delete') {
      extra.push('confirm_batch_delete', 'confirm_delete_count');
      if (options.confirm_batch_delete !== true) { fail('DELETE_CONFIRMATION_REQUIRED'); }
    } else if (update) { extra.push('confirm_batch_update'); }
  }
  if (options.execution !== undefined && !['native', 'per-record'].includes(options.execution)
    || upload && (options.execution === 'per-record' || !/^[1-9]\d*$/.test(options.confirm_upload))) {
    fail('INVALID_ARGUMENTS');
  }
  if (positionals.length !== 2 || !/^APP_[A-Za-z0-9_-]+$/.test(positionals[0])
    || !/^FORM[-_][A-Za-z0-9_-]+$/.test(positionals[1])
    || !only(options, [...base, ...extra]) || options.expect_form_type !== 'receipt'
    || ['expect_form_name', 'batch_file'].some(key => typeof options[key] !== 'string' || !options[key].trim())
    || ['resolve_aliases', 'json', 'status', 'resume'].some(key => Object.hasOwn(options, key) && options[key] !== true)
    || options.plan && (!/^[a-f0-9]{64}$/.test(options.plan)
      || !options.status && !upload && !/^[1-9]\d*$/.test(options.confirm_count))) { fail('INVALID_ARGUMENTS'); }
}

async function permission(ctx, formInstId) {
  const result = await ctx.get('query/formdata/queryOperatePermission', { formUuid: ctx.formUuid, ...(formInstId ? { formInstId } : {}) });
  const operation = { 'batch-create': 'CREATE', 'batch-update': 'EDIT', 'batch-delete': 'DELETE' }[ctx.action];
  const grant = result?.content;
  if (!ctx.ok(result) || grant?.['OPERATE_BATCH_' + operation] !== 'y'
    || grant['OPERATE_' + operation] !== 'y') { fail('PERMISSION_REQUIRED'); }
}

function resolveField(ctx, key) {
  const top = ctx.contract.fields.filter(field => !field.parentFieldId);
  const exact = top.filter(field => field.fieldId === key);
  const found = exact.length ? exact : top.filter(field => ctx.options.resolve_aliases && field.alias === key);
  if (!key || found.length !== 1) { fail('INVALID_FIELD', { fieldId: key }); }
  return found[0].fieldId;
}

function checkRequired(data, contract, create, parent = null) {
  for (const field of contract.fields.filter(item => item.parentFieldId === parent)) {
    const id = field.fieldId;
    if (!create && !Object.hasOwn(data, id)) { continue; }
    const props = contract.props[id] || {};
    const required = props.required || [props.validation, props.validations].some(rules =>
      rules && (!Array.isArray(rules) || rules.some(rule => rule?.type === 'required')));
    if (required && empty(data[id])) { fail('REQUIRED_FIELD', { fieldId: id }); }
    if (field.componentType === 'TableField' && Object.hasOwn(data, id)) {
      if (!create) { fail('TABLE_REPLACEMENT', { fieldId: id }); }
      for (const child of data[id]) { checkRequired(child, contract, true, id); }
    }
  }
}

function compile(ctx, raw) {
  const data = ctx.normalize(prepareWriteData(raw, ctx.contract, !!ctx.options.resolve_aliases));
  checkRequired(data, ctx.contract, ctx.action === 'batch-create');
  return data;
}

// Search requests are additionally checked against each instance before inclusion.
// Restrict this to operators whose result can be checked locally.
function matches({ key, value, type, operator }, data) {
  const raw = data[key];
  if (operator === 'is') { return Object.hasOwn(data, key) && empty(raw); }
  if (empty(raw)) { return false; }
  if (operator === 'is_not') { return true; }
  if (type === 'ARRAY') {
    const actual = Array.isArray(raw) ? raw : [raw];
    const expected = Array.isArray(value) ? value : [value];
    return expected.every(item => actual.includes(item)) && (operator === 'contains' || actual.length === expected.length);
  }
  if (type === 'TEXT') { return typeof raw === 'string' && (operator === 'eq' ? raw === value : raw.includes(value)); }
  const n = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
  return Number.isFinite(n) && ({ eq: n === value, gt: n > value, ge: n >= value, lt: n < value,
    le: n <= value, between: n >= value[0] && n <= value[1] })[operator];
}

async function select(ctx, input) {
  if (ctx.action === 'batch-create') {
    if (!only(input, ['records', 'businessKey']) || !Array.isArray(input.records)
      || !input.records.length || input.records.length > MAX_ROWS) { fail('INVALID_INPUT'); }
    const key = Object.hasOwn(input, 'businessKey') ? resolveField(ctx, input.businessKey) : null;
    return { records: input.records.map(data => ({ data })), selection: { businessKey: key } };
  }
  const update = ctx.action === 'batch-update';
  if (!Object.hasOwn(input, 'search')) {
    if (update && only(input, ['records']) && Array.isArray(input.records) && input.records.length
      && input.records.every(row => only(row, ['formInstId', 'data']) && object(row.data))) {
      return { records: input.records };
    }
    if (!update && only(input, ['ids']) && Array.isArray(input.ids) && input.ids.length) {
      return { records: input.ids.map(formInstId => ({ formInstId })) };
    }
    fail('INVALID_INPUT');
  }
  const { search, limit, timezone = '+08:00' } = input;
  if (!only(input, ['search', 'limit', 'timezone', ...(update ? ['data'] : [])])
    || !Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS || offsetMinutes(timezone) === null
    || !Array.isArray(search) || !search.length) { fail('INVALID_FILTER'); }
  if (update) { compile(ctx, input.data); }
  const conditions = search.map(rule => {
    if (!only(rule, ['key', 'type', 'componentName', 'operator', 'value'])) { fail('INVALID_FILTER'); }
    const condition = { ...rule, key: resolveField(ctx, rule.key) };
    if (!ctx.validCondition(condition)) { fail('INVALID_FILTER'); }
    assertEditablePatch({ [condition.key]: condition.value }, ctx.fields, ctx.target);
    return condition;
  });
  const result = await ctx.query(conditions, limit);
  if (!ctx.ok(result) || !result.complete || !Array.isArray(result.data) || result.data.length !== result.sourceTotalCount
    || result.data.length > limit) { fail('INCOMPLETE_SELECTION', { reason: result.incompleteReason }); }
  return { records: result.data.map(formInstId => ({ formInstId, data: input.data })),
    selection: { conditions, timezone, limit } };
}

async function read(ctx, formInstId) {
  const response = await ctx.get('v1/form/getFormDataById', { formInstId });
  if (!ctx.ok(response) || !Object.hasOwn(response, 'content')) { fail('READ_UNVERIFIED'); }
  const record = response.content;
  if (record === null) { return null; }
  const ids = [record?.formUuid, record?.modelUuid].filter(Boolean);
  if (record?.formInstId !== formInstId || !ids.length || ids.some(id => id !== ctx.formUuid)
    || record.appType !== undefined && record.appType !== ctx.appType) { fail('TARGET_MISMATCH'); }
  if (typeof record.formData === 'string') { record.formData = JSON.parse(record.formData); }
  if (!object(record.formData)) { fail('READ_UNVERIFIED'); }
  // The native projection omits empty dates. Require an explicit typed null in
  // the instance snapshot before accepting an empty-date condition or no-op.
  let cells = record.instValue;
  if (typeof cells === 'string') {
    try { cells = JSON.parse(cells); } catch { cells = null; }
  }
  if (Array.isArray(cells)) {
    for (const field of ctx.contract.fields) {
      if (field.componentType !== 'DateField' || field.parentFieldId || Object.hasOwn(record.formData, field.fieldId)) { continue; }
      const matches = cells.filter(cell => cell?.fieldId === field.fieldId);
      if (matches.length === 1 && matches[0].componentName === 'DateField' && matches[0].fieldData?.value === null) {
        record.formData[field.fieldId] = null;
      }
    }
  }
  return record;
}

async function inspect(ctx, row, selection, matchBy) {
  const { formInstId, data } = row;
  const record = await read(ctx, formInstId);
  if (!record) {
    if (ctx.action === 'batch-delete' && !selection?.conditions) { return { state: 'absent' }; }
    fail('TARGET_MISSING');
  }
  if (selection?.conditions?.some(condition => !matches(condition, record.formData))) { fail('FILTER_MISMATCH'); }
  await permission(ctx, formInstId);
  if (!/^\d+$/.test(String(record.gmtModified)) || !/^\d+$/.test(String(record.version))) { fail('VERSION_UNKNOWN'); }
  const snapshot = { version: String(record.version), gmtModified: String(record.gmtModified),
    fingerprint: hash(record.formData), state: 'ready' };
  if (ctx.action === 'batch-delete') { return snapshot; }
  const target = { ...ctx.target, formInstId };
  const editContext = await assertFormUpdatePermissions({ ...target, data, get: ctx.request });
  if (snapshot.version !== ctx.version || String(editContext.schema.version) !== snapshot.version) { fail('VERSION_MISMATCH'); }
  if (matchBy) {
    assertEditablePatch({ [matchBy]: record.formData[matchBy] }, editContext.fields, target);
    snapshot.match = record.formData[matchBy];
  }
  const clear = prepareDateClear({ data, record, target, editContext });
  if (clear) { snapshot.clear = { patch: clear.patch, instValue: record.instValue }; }
  if (!compareWriteData(data, record.formData, ctx.contract, record.instValue).length) { snapshot.state = 'unchanged'; }
  snapshot.before = Object.fromEntries(Object.keys(data).map(id => [id, record.formData[id]]));
  return snapshot;
}

async function planBatch(ctx, input, scope) {
  if (!object(input)) { fail('INVALID_INPUT'); }
  await permission(ctx);
  let matchBy;
  if (scope.execution === 'native' && ctx.action === 'batch-update') {
    const { matchBy: key, ...rest } = input;
    if (!key) { fail('MATCH_FIELD_REQUIRED'); }
    matchBy = resolveField(ctx, key);
    input = rest;
  }
  const { records, selection } = await select(ctx, input);
  if (records.length > MAX_ROWS) { fail('LIMIT_EXCEEDED'); }
  const seen = new Set();
  const rows = [];
  for (const [index, source] of records.entries()) {
    try {
      const row = { index, state: 'ready' };
      if (ctx.action !== 'batch-delete') { row.data = compile(ctx, source.data); }
      if (ctx.action === 'batch-create') {
        assertEditablePatch(row.data, ctx.fields, ctx.target);
        const key = selection.businessKey;
        if (key) {
          const value = row.data[key];
          if (empty(value) || !['string', 'number'].includes(typeof value) || seen.has(String(value))) {
            fail('BUSINESS_KEY_CONFLICT', { fieldId: key });
          }
          seen.add(String(value));
        }
      } else {
        const id = source.formInstId;
        if (!validId(id) || seen.has(id)) { fail('INVALID_TARGET'); }
        row.formInstId = id;
        seen.add(id);
        Object.assign(row, await inspect(ctx, row, selection, matchBy));
      }
      rows.push(row);
    } catch (error) {
      if (error instanceof CliError) { error.details = { ...error.details, recordIndex: index, sideEffectState: 'none' }; }
      throw error;
    }
  }
  return { scope, matchBy, schemaHash: ctx.contract.schemaHash, version: ctx.version, selection, rows };
}

async function recheck(ctx, row) {
  if (ctx.action === 'batch-create') {
    await permission(ctx);
    assertEditablePatch(row.data, ctx.fields, ctx.target);
    return;
  }
  const current = await inspect(ctx, row, undefined, ctx.matchBy);
  if (current.state !== row.state || current.version !== row.version || current.gmtModified !== row.gmtModified
    || current.fingerprint !== row.fingerprint) { fail('TARGET_CHANGED'); }
}

async function write(ctx, row, item) {
  const { appType, formUuid, action } = ctx;
  const { formInstId, version, gmtModified } = row;
  let result;
  if (action === 'batch-create') {
    result = await ctx.post('v1/form/saveFormData', { appType, formUuid, formDataJson: JSON.stringify(row.data) });
  } else {
    if (action !== 'batch-update' || ctx.options.execution !== 'per-record') { fail('INVALID_ARGUMENTS'); }
    const params = { formUuid, formInstId, version, gmtModified };
    result = row.clear
      ? await ctx.post('query/formdata/editFormData', { ...params, value: JSON.stringify(row.clear.patch) })
      : await ctx.post('query/formdata/editFormDataByDataMap', { ...params, dataMap: JSON.stringify(row.data) });
  }
  if (!ctx.ok(result)) { fail('WRITE_UNVERIFIED'); }
  item.accepted = true;
  if (action === 'batch-create') {
    const created = ctx.created(result);
    if (!created.idVerified || !validId(created.formInstId)) {
      item.candidateIds = [result.formInstId, result.content?.formInstId || result.content].filter(validId);
      fail('ID_UNVERIFIED');
    }
    item.formInstId = created.formInstId;
  }
}

async function verify(ctx, expected, item) {
  if (!item.formInstId) { fail('ID_UNVERIFIED'); }
  const result = await read(ctx, item.formInstId);
  if (ctx.action === 'batch-delete') {
    if (result !== null) { fail('DELETE_UNVERIFIED'); }
    return;
  }
  if (!result || String(result.version) !== ctx.version) { fail('READBACK_UNVERIFIED'); }
  const issues = expected.clear
    ? compareClearedDates({ version: expected.version, instValue: expected.clear.instValue },
      result, Object.keys(expected.data)).issues
    : compareWriteData(expected.data, result.formData, ctx.contract, result.instValue);
  if (expected.match !== undefined && result.formData[ctx.matchBy] !== expected.match) { fail('TARGET_CHANGED'); }
  if (issues.length) { fail('READBACK_MISMATCH'); }
}

module.exports = { validateArguments, planBatch, recheck, write, verify, fail, hash, select, permission };
