'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { assertFormUpdatePermissions } = require('./form-edit-permissions');
const { buildWriteContract, prepareWriteData, compareWriteData, supportsWriteComponent } = require('../app/form-data-contract');
const { createSchemaHash } = require('../app/schema-field-resolution');
const { isOmittedEmptySubformPage } = require('../app/subform-readback');

const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && !!value.trim();
const empty = value => value === null || value === undefined || value === '' || Array.isArray(value) && !value.length;
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const digest = content => createSchemaHash({ content: { data: content } });
const pageSize = 50;

function check(condition, reason, details = {}) {
  if (!condition) {
    throw new CliError(t('data_subform.blocked', reason), {
      code: 'DATA_SUBFORM_PREFLIGHT_FAILED', details: { reason, ...details, mutationPerformed: false,
        retrySafe: true, sideEffectState: 'none', nextStep: 'read_snapshot_and_preview_again' },
    });
  }
}

function validateArguments(action, positionals, options) {
  const update = action === 'update';
  if (process.env.OPENYIDA_MANAGED_RUN === '1' && process.env.OPENYIDA_AGENT_FORM_UUID) {
    check(positionals[1] === process.env.OPENYIDA_AGENT_FORM_UUID, 'managed_form_mismatch');
  }
  const flags = ['inst_id', 'table_field_id', 'resolve_aliases', 'json',
    ...update ? ['expect_form_name', 'expect_form_type', 'data_file', 'confirm_plan', 'confirm_delete'] : ['complete']];
  check(positionals.length === 2 && positionals.every(nonempty) && nonempty(options.inst_id)
    && nonempty(options.table_field_id) && Object.keys(options).every(key => flags.includes(key))
    && ['resolve_aliases', 'json', 'complete'].every(key => options[key] === undefined || options[key] === true)
    && (!update || nonempty(options.expect_form_name) && options.expect_form_type === 'receipt' && nonempty(options.data_file)
      && (options.confirm_plan === undefined || nonempty(options.confirm_plan))
      && (options.confirm_delete === undefined || options.confirm_plan && nonempty(options.confirm_delete))), 'invalid_arguments');
}

// Read the original instance twice. A page count alone cannot prove that the
// native cells and the permission-filtered business values refer to the same rows.
function readRecord(response, target) {
  const data = response?.content;
  const { appType, formUuid, formInstId } = target;
  check(response?.success === true && data?.formInstId === formInstId
    && [data.formUuid, data.modelUuid].includes(formUuid)
    && [data.formUuid, data.modelUuid].every(id => !id || id === formUuid)
    && (!data.appType || data.appType === appType)
    && Number.isSafeInteger(data.version) && Number.isSafeInteger(data.gmtModified), 'instance_unverified');
  const cells = parse(data.instValue);
  const form = parse(data.formData);
  check(Array.isArray(cells) && object(form) && cells.every(cell => cell && nonempty(cell.fieldId) && object(cell.fieldData))
    && new Set(cells.map(cell => cell.fieldId)).size === cells.length, 'instance_data_incomplete');
  return { cells, form, version: data.version, gmtModified: data.gmtModified };
}

function resolveTable(contract, reference, aliases) {
  const fields = contract.fields.filter(field => field.parentFieldId === null);
  const exact = fields.filter(field => field.fieldId === reference);
  const candidates = exact.length || !aliases ? exact : fields.filter(field => field.alias === reference);
  check(candidates.length === 1 && candidates[0].componentType === 'TableField', 'table_not_found_or_ambiguous');
  return candidates[0].fieldId;
}

function businessValue({ componentName, fieldData }) {
  const value = fieldData.value;
  if (empty(value)) {return null;}
  switch (componentName) {
    case 'NumberField': case 'RateField': case 'DateField':
      return Number(value);
    case 'EmployeeField': case 'DepartmentSelectField':
      return value.map(item => String(item.key ?? item.value ?? item.id ?? ''));
    case 'CascadeDateField':
      return [value.startDate ?? '', value.endDate ?? ''];
    case 'CitySelectField':
      return value.map(item => item.value ?? item);
    default:
      return value;
  }
}

// Native file projections add transient edit/preview URLs. Compare the original
// file identifiers and names while preserving the stored cell on untouched rows.
function sameBusinessValue(type, expected, actual) {
  if (equal(expected, actual) || empty(expected) && empty(actual)) {return true;}
  if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) {return false;}
  if (type === 'AssociationFormField') {
    return actual.every((item, j) => ['appType', 'formUuid', 'formType', 'instanceId']
      .every(prop => item[prop] === expected[j][prop]));
  }
  if (type === 'ImageField' || type === 'AttachmentField') {
    const id = file => file.fileId || file.id || file.downloadUrl || file.url;
    return actual.every((item, j) => nonempty(id(item)) && id(item) === id(expected[j])
      && (!expected[j].name || item.name === expected[j].name));
  }
  if (type === 'DepartmentSelectField') {
    return expected.every((key, index) => String(key) === String(actual[index]));
  }
  return false;
}

function readRow(cells, projection, columns, contract, tableId, ids, index) {
  const rowId = cells?.[0]?.rowId;
  check(Array.isArray(cells) && nonempty(rowId) && !ids.has(rowId) && object(projection)
    && (!Object.hasOwn(projection, 'rowId') || projection.rowId === rowId)
    && cells.every(cell => cell?.rowId === rowId && object(cell.fieldData)), 'row_identity_unverified', { index });
  ids.add(rowId);
  const values = {};
  const expected = {};
  for (const cell of cells) {
    const id = cell.fieldId;
    check(!Object.hasOwn(values, id) && columns.get(id) === cell.componentName, 'unmapped_cell', { index, fieldId: id });
    const value = businessValue(cell);
    values[id] = value;
    if (!empty(value) || !empty(projection[id]) || !empty(projection[id + '_id'])) {
      expected[id] = value;
    }
  }
  for (const id of columns.keys()) {
    check(Object.hasOwn(values, id) || !Object.hasOwn(projection, id) && !Object.hasOwn(projection, id + '_id'),
      'missing_native_cell', { index, fieldId: id });
  }
  const issues = compareWriteData({ [tableId]: [expected] }, { [tableId]: [projection] }, contract);
  check(!issues.length, 'row_projection_mismatch', { index, issues });
  return { index, rowId, values, cells };
}

async function snapshot({ get, target, contract, schemaVersion, tableId }) {
  const { appType, formUuid, formInstId } = target;
  const base = '/dingtalk/web/' + appType;
  const detail = async () => readRecord(await get(base + '/v1/form/getFormDataById.json', { formUuid, formInstId }), target);
  const record = await detail();
  check(String(record.version) === String(schemaVersion), 'instance_version_unmapped');
  const table = record.cells.find(cell => cell.fieldId === tableId);
  check(!table || table.componentName === 'TableField', 'wrong_table_type');
  const native = table?.fieldData.value ?? [];
  const inline = record.form[tableId] ?? [];
  check(Array.isArray(native) && Array.isArray(inline) && inline.length <= native.length, 'invalid_table');
  const columns = new Map(contract.fields.filter(field => field.parentFieldId === tableId)
    .map(field => [field.fieldId, field.componentType]));
  check(columns.size && [...columns].every(([id, type]) => type !== 'TableField'
    && supportsWriteComponent(type, contract.props[id])), 'unsupported_column');
  const rows = [];
  const projections = [];
  const ids = new Set();
  let total;
  for (let page = 1; page === 1 || rows.length < total; page++) {
    const businessPage = await get(base + '/v1/form/listTableDataByFormInstIdAndTableId.json',
      { formUuid, formInstanceId: formInstId, tableFieldId: tableId, currentPage: page, pageSize });
    const business = businessPage?.content;
    check(businessPage?.success === true && business?.currentPage === page && Number.isInteger(business.totalCount)
      && business.totalCount >= 0 && business.totalCount < 3000
      && business.totalCount === native.length, 'count_or_page_unverified', { page });
    total = business.totalCount;
    const count = Math.min(pageSize, total - rows.length);
    check(count ? Array.isArray(business.data) && business.data.length === count
      : isOmittedEmptySubformPage(businessPage), 'hidden_or_incomplete_page', { page });
    const rawPage = await get(base + '/query/formProcInstData/getInstSubTableDatas.json',
      { formInstId, fieldId: tableId, page, limit: pageSize });
    const raw = rawPage?.content;
    check(rawPage?.success === true && raw?.currentPage === page && raw.limit === pageSize && raw.totalCount === total
      && (count ? Array.isArray(raw.values) && raw.values.length === count : raw.values === undefined),
    'native_page_unverified', { page });
    for (let offset = 0; offset < count; offset++) {
      const index = rows.length;
      const cells = parse(raw.values[offset]?.instValue);
      const projection = business.data[offset];
      // The paged native endpoint omits null metadata retained by getFormDataById.
      check(Array.isArray(cells) && cells.length === native[index]?.length
        && cells.every((cell, i) => cell.rowId === native[index][i].rowId && cell.fieldId === native[index][i].fieldId
          && cell.componentName === native[index][i].componentName
          && sameBusinessValue(cell.componentName, businessValue(native[index][i]), businessValue(cell)))
        && (index >= inline.length || equal(projection, inline[index])), 'page_row_mismatch', { index: index + 1 });
      projections.push(projection);
      rows.push(readRow(native[index], projection, columns, contract, tableId, ids, index + 1));
    }
  }
  check(equal(record, await detail()), 'snapshot_changed');
  return { record, table, rows, columns, projections, evidence: { total, pages: Math.max(1, Math.ceil(total / pageSize)),
    version: record.version, gmtModified: record.gmtModified, complete: true } };
}

function required(props) {
  return props.required || props.validation?.some(rule => rule?.type === 'required');
}

function encodeCell(fieldId, value, type, props, rowId, previous) {
  const cell = { ...previous, fieldId, componentName: type, ...(rowId ? { rowId } : {}), fieldData: { value } };
  if (type === 'NumberField' && !empty(value)) {cell.fieldData.value = String(value);}
  if (type === 'CascadeDateField' && !empty(value)) {
    const [startDate, endDate] = value;
    cell.fieldData = { value: { startDate, endDate }, startDate, endDate };
  }
  if (['EmployeeField', 'DepartmentSelectField'].includes(type) && !empty(value)) {
    check(props.multiple !== false || value.length === 1, 'multiple_values_for_single_field', { fieldId });
    // Native department cells store value, while employee cells use key.
    cell.fieldData.value = value.map(key => type === 'DepartmentSelectField' ? { value: String(key) } : { key });
  }
  if (['SelectField', 'RadioField', 'MultiSelectField', 'CheckboxField'].includes(type)) {
    const choices = Array.isArray(props.dataSource) ? props.dataSource : [];
    const selected = empty(value) ? [] : [].concat(value);
    cell.options = selected.map(key => {
      const choice = choices.find(item => (item.value ?? item) === key);
      check(choice, 'unresolved_option', { fieldId });
      const text = choice.text ?? choice.label ?? key;
      return { value: key, text: text.zh_CN ?? text.en_US ?? text };
    });
    if (cell.options.length && !Array.isArray(value)) {cell.fieldData.text = cell.options[0].text;}
  }
  check(sameBusinessValue(type, value, businessValue(cell)),
    'lossy_encoding', { fieldId });
  return cell;
}

async function resolveDepartments(get, entries) {
  const ids = [...new Set(entries.map(entry => entry.value))];
  const names = new Map();
  for (let start = 0; start < ids.length; start += 50) {
    const group = ids.slice(start, start + 50);
    check(group.every(id => nonempty(id) && !id.includes(',')), 'invalid_department');
    const result = await get('/query/deptService/batchGetDepts.json', { deptNos: group.join(',') });
    check(result?.success === true && Array.isArray(result.content), 'unverified_department');
    for (const item of result.content) {
      const id = String(item?.emplId);
      check(group.includes(id) && !names.has(id) && nonempty(item?.name?.zh_CN), 'unverified_department');
      names.set(id, item.name);
    }
  }
  for (const entry of entries) {
    check(names.has(entry.value), 'unverified_department');
    entry.text = names.get(entry.value);
  }
}

function buildPlan(before, input, { contract, tableId, aliases }) {
  check(object(input) && Object.keys(input).every(key => ['append', 'update', 'delete'].includes(key))
    && Object.values(input).every(Array.isArray), 'invalid_patch');
  const { append = [], update = [], delete: remove = [] } = input;
  const tableProps = contract.props[tableId];
  const count = before.rows.length + append.length - remove.length;
  check(count >= (tableProps.minItems ?? 0) && count <= (tableProps.maxItems ?? 2999) && count < 3000
    && (count || !required(tableProps)), 'row_count_constraint');
  check(!remove.length || tableProps.showDelAction !== false && tableProps.showActions !== false, 'delete_disabled');
  const compile = data => {
    check(object(data) && Object.keys(data).length, 'missing_row_values');
    return prepareWriteData({ [tableId]: [data] }, contract, aliases)[tableId][0];
  };
  const ids = new Set(before.rows.map(row => row.rowId));
  const changes = new Map();
  for (const rowId of remove) {
    check(ids.delete(rowId), 'unknown_or_duplicate_row', { rowId });
  }
  for (const change of update) {
    check(object(change) && Object.keys(change).length === 2 && ids.delete(change.rowId),
      'unknown_or_duplicate_row', { rowId: change?.rowId });
    changes.set(change.rowId, compile(change.values));
  }

  const diff = { update: [], delete: [], append: [] };
  const planned = [];
  const departments = [];
  function apply(original, patch) {
    const { rowId, index } = original || {};
    const cells = [...(original?.cells || [])];
    const previous = original?.values || {};
    const values = { ...previous };
    const changed = {};
    for (const [fieldId, value] of Object.entries(patch)) {
      const type = before.columns.get(fieldId);
      check(type, 'invalid_column', { fieldId });
      if (equal(value, previous[fieldId]) || empty(value) && empty(previous[fieldId])) {continue;}
      const pos = cells.findIndex(cell => cell.fieldId === fieldId);
      const cell = encodeCell(fieldId, value, type, contract.props[fieldId], rowId, cells[pos]);
      if (type === 'DepartmentSelectField' && !empty(value)) {departments.push({ index: planned.length, cell });}
      cells[pos < 0 ? cells.length : pos] = cell;
      values[fieldId] = value;
      changed[fieldId] = { before: previous[fieldId] ?? null, after: value };
    }
    check(original && !Object.keys(changed).length || Object.values(values).some(value => !empty(value)),
      'empty_row', { rowId });
    for (const fieldId of before.columns.keys()) {
      check(!required(contract.props[fieldId]) || !empty(values[fieldId]), 'required_column', { rowId, fieldId });
    }
    if (!original) {diff.append.push({ index: planned.length + 1, values });}
    else if (Object.keys(changed).length) {diff.update.push({ rowId, index, changed });}
    planned.push({ rowId, cells, values });
  }
  for (const row of before.rows) {
    if (remove.includes(row.rowId)) {
      diff.delete.push({ rowId: row.rowId, index: row.index, values: row.values });
    } else {apply(row, changes.get(row.rowId) || {});}
  }
  append.forEach(data => apply(null, compile(data)));
  const table = before.table || { componentName: 'TableField', fieldId: tableId };
  return { diff, planned, departments, value: [{ ...table,
    fieldData: { ...table.fieldData, value: planned.map(row => row.cells) } }],
  tableFields: { [tableId]: { update: diff.update.map(item => item.rowId), remove } } };
}

function verify(before, after, plan, tableId) {
  const untouched = state => state.record.cells.filter(cell => cell.fieldId !== tableId)
    .map(({ fieldId, componentName, fieldData }) => ({ fieldId, componentName, fieldData }));
  check(after.record.version === before.record.version && equal(untouched(before), untouched(after)), 'other_fields_changed');
  const oldIds = new Set(before.rows.map(row => row.rowId));
  // Some deployments materialize a fresh all-empty row when the last row is
  // removed. Preserve its physical presence and ID in the receipt.
  if (!plan.planned.length && plan.diff.delete.length === before.rows.length && before.rows.length
    && after.rows.length === 1 && !oldIds.has(after.rows[0].rowId)
    && Object.values(after.rows[0].values).every(empty)) {
    return { appended: [], emptyPlaceholder: { rowId: after.rows[0].rowId }, plannedCount: 0 };
  }
  check(after.rows.length === plan.planned.length, 'row_count_mismatch');
  for (const { index, cell } of plan.departments) {
    const observed = after.rows[index].cells.find(item => item.fieldId === cell.fieldId);
    check(cell.fieldData.value.every((item, j) =>
      item.text.zh_CN === observed?.fieldData.value?.[j]?.text?.zh_CN),
    'department_label_mismatch', { index: index + 1, fieldId: cell.fieldId });
  }
  const appended = [];
  plan.planned.forEach(({ rowId, values }, i) => {
    const observed = after.rows[i];
    check(rowId ? observed.rowId === rowId : !oldIds.has(observed.rowId), 'row_reordered_or_replaced', { index: i + 1 });
    if (!rowId) {appended.push({ index: i + 1, rowId: observed.rowId });}
    for (const key of after.columns.keys()) {
      const actual = observed.values[key];
      const expected = values[key];
      check(sameBusinessValue(after.columns.get(key), expected, actual),
        'cell_mismatch', { index: i + 1, rowId: observed.rowId, fieldId: key });
    }
  });
  return { appended };
}

async function run({ target, options, patch, get, post, identity, mode }) {
  check(mode === 'receipt' && nonempty(identity.userId) && nonempty(identity.corpId), 'receipt_or_actor_unverified');
  // The permission resolver validates all descendants even for an empty patch.
  const aliases = !!options.resolve_aliases;
  let contract, tableId;
  const { schema } = await assertFormUpdatePermissions({ get, ...target, data: editSchema => {
    contract = buildWriteContract({ content: editSchema });
    tableId = resolveTable(contract, options.table_field_id, aliases);
    return { [tableId]: [] };
  } });
  target = { ...target, tableFieldId: tableId };
  const context = { get, target, contract, tableId, schemaVersion: schema.version, aliases };
  const before = await snapshot(context);
  const base = { success: true, target, mutationPerformed: false, ...before.evidence };
  if (patch === undefined) {
    return { ...base, rows: before.rows.map(({ index, rowId, values }) => ({ index, rowId, values })) };
  }
  const plan = buildPlan(before, patch, context);
  await resolveDepartments(get, plan.departments.flatMap(({ cell }) => cell.fieldData.value));
  const { diff, planned, value, tableFields } = plan;
  const planHash = digest({ target, identity, record: before.record, patch, schema: contract.schemaHash, value, tableFields });
  const summary = { ...base, planHash, beforeCount: before.rows.length, afterCount: planned.length, diff };
  if (!options.confirm_plan) {return { ...summary, preview: true };}
  check(planHash === options.confirm_plan, 'plan_changed');
  const confirmed = options.confirm_delete?.split(',') || [];
  const removed = tableFields[tableId].remove;
  check(equal(confirmed.sort(), [...removed].sort()), 'delete_confirmation_mismatch');
  check(!removed.length || process.env.OPENYIDA_MANAGED_RUN !== '1', 'managed_delete_forbidden');
  if (!diff.update.length && !diff.delete.length && !diff.append.length) {return { ...summary, noChange: true };}
  const { appType, formUuid, formInstId } = target;
  let accepted = false;
  try {
    const result = await post('/dingtalk/web/' + appType + '/query/formdata/editFormData.json', {
      formUuid, formInstId, version: before.record.version, gmtModified: before.record.gmtModified,
      value: JSON.stringify(value), tableFields: JSON.stringify(tableFields),
    });
    if (['200007', 'TIANSHU_200007'].includes(String(result?.errorCode))) {
      check(false, 'snapshot_conflict', { target });
    }
    check(result?.success === true && !result.errorCode && result.content === formInstId,
      'write_unverified', { causeCode: result?.errorCode });
    accepted = true;
    const after = await snapshot(context);
    const verified = verify(before, after, plan, tableId);
    return { ...summary, mutationPerformed: true, mutationAccepted: true, readbackVerified: true,
      ...verified, afterCount: after.rows.length, rowIds: after.rows.map(row => row.rowId), after: after.evidence };
  } catch (error) {
    if (error?.details?.reason === 'snapshot_conflict') {throw error;}
    throw new CliError(t('data_subform.unverified'), {
      code: accepted ? 'DATA_SUBFORM_READBACK_UNVERIFIED' : 'DATA_SUBFORM_WRITE_UNVERIFIED',
      details: { target, partial: { formInstId }, planHash, beforeCount: before.rows.length, afterCount: planned.length,
        reason: error?.details?.reason, causeCode: error?.details?.causeCode || error?.code,
        retrySafe: false, readbackAllowed: true, readbackVerified: false,
        ...(accepted ? { mutationAccepted: true } : {}), sideEffectState: accepted ? 'committed' : 'unknown',
        nextStep: 'readback_existing_instance_do_not_repeat_write' },
    });
  }
}

module.exports = { run, validateArguments, snapshot, buildPlan };
