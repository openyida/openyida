'use strict';

const { randomUUID } = require('crypto');
const { readModifyPage } = require('./data-history');
const { connect, uploadWorkbook } = require('./data-native-excel');
const { fail, hash, verify } = require('./data-batch-form');

// Keep each sheet within the preview limit. Delete has a separate conservative cap.
const SHEET_ROWS = 100;
const DELETE_ROWS = 100;
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0
  && value.length <= 32767 && !/^[=+@-]/.test(value) && !Array.from(value).some(c => c.charCodeAt(0) < 32 && c !== '\n');

function groupPlan(ctx, plan) {
  const groups = [];
  const keys = new Set();
  const latest = new Map();
  const update = !!plan.matchBy;
  const capacity = update ? SHEET_ROWS : DELETE_ROWS;
  for (const row of plan.rows) {
    if (row.state !== 'ready') { continue; }
    const fields = Object.keys(row.data || {}).sort();
    if (update) {
      if (!text(row.match) || keys.has(row.match) || fields.includes(plan.matchBy)) { fail('MATCH_KEY_CONFLICT'); }
      keys.add(row.match);
      if (!fields.length || ![plan.matchBy, ...fields].every(id => ctx.fields.get(id)?.componentName === 'TextField')
        || !fields.every(id => text(row.data[id]))) { fail('UNSUPPORTED_WORKBOOK_VALUE'); }
    }
    const key = JSON.stringify(fields);
    let group = latest.get(key);
    if (!group || group.indices.length >= capacity) {
      group = { fields, indices: [] };
      latest.set(key, group);
      groups.push(group);
    }
    group.indices.push(row.index);
  }
  return groups;
}

function table(plan, group) {
  const headers = [plan.matchBy, ...group.fields];
  const values = group.indices.map(index => {
    const row = plan.rows[index];
    return [row.match, ...group.fields.map(field => row.data[field])];
  });
  return { headers, values };
}

async function workbook(plan, group) {
  const { createWorkbook, createExcelFile } = require('excel-builder-vanilla');
  const book = createWorkbook();
  // A blank <fill/> is rejected by strict XLSX readers. Cell strings are untrusted keys.
  book.getStyleSheet().fills[0] = { type: 'pattern', patternType: 'none' };
  book.sharedStrings.strings = Object.create(null);
  const sheet = book.createWorksheet({ name: 'Batch' });
  const { headers, values } = table(plan, group);
  sheet.setData([headers, ...values]);
  book.addWorksheet(sheet);
  return Buffer.from(await createExcelFile(book, 'Uint8Array'));
}

async function verifyMatches(ctx, plan, group) {
  for (const index of group.indices) {
    const row = plan.rows[index];
    const condition = { key: plan.matchBy, value: row.match, type: 'TEXT', componentName: 'TextField', operator: 'eq' };
    const matches = await ctx.query([condition], 2);
    if (!ctx.ok(matches) || !matches.complete || matches.sourceTotalCount !== 1
      || matches.data?.length !== 1 || matches.data[0] !== row.formInstId) {
      fail('MATCH_KEY_CONFLICT', { recordIndex: index });
    }
  }
}

function apiFor(ctx) {
  return connect(ctx.target, ctx.session);
}

async function checkWorkbook(ctx, plan, group, file) {
  const api = apiFor(ctx);
  const { headers, values } = table(plan, group);
  const vars = await api.get('import/getImportVariables', { manageUuid: ctx.formUuid });
  if (!Array.isArray(vars) || !headers.every(id => vars.some(field =>
    field.componentId === id && !field.noPermission && field.componentName === 'TextField'))) {
    fail('FIELD_UNAVAILABLE');
  }
  const preview = await api.get('import/getInfo', { url: file.fileUrl, mode: 'BATCH_UPDATE_DATA', maxRows: SHEET_ROWS, tableImport: 'n' });
  const sheet = preview.sheetList?.[0];
  const rows = preview.dataList?.[0];
  if (preview.sheetList?.length !== 1 || preview.failedSheetList?.length || sheet?.sheetNum !== 0
    || sheet.containTable || sheet.totalCount !== values.length || preview.dataList?.length !== 1
    || hash(rows?.titleList?.map(column => column.name) || []) !== hash(headers)
    || hash(rows?.valueList || []) !== hash(values)) { fail('WORKBOOK_MISMATCH'); }
  const summary = await api.get('batchUpdate/getSummary', file);
  const counts = summary.updateNumOfEachCondition;
  if (summary.totalUpdateNum !== values.length || !Array.isArray(counts)
    || counts.length !== values.length || counts.some(n => n !== 1)) { fail('MATCH_COUNT_MISMATCH'); }
  return counts;
}

async function checkLimits(ctx, groups) {
  const result = await ctx.get('query/import/getImportLimit', { importScene: 'UPDATE' });
  const limits = result?.content;
  if (!ctx.ok(result) || !Number.isSafeInteger(limits?.maxRowLimit) || !(limits.fileSizeLimit > 0)
    || groups.some(group => group.indices.length > limits.maxRowLimit)) { fail('LIMIT_UNVERIFIED'); }
  ctx.uploadBytes = Math.min(limits.fileSizeLimit, 20) * 1024 * 1024;
}

async function prepareUpload(ctx, plan, group) {
  const name = 'openyida-' + randomUUID();
  const bytes = await workbook(plan, group);
  if (!(bytes.length <= ctx.uploadBytes)) { fail('LIMIT_EXCEEDED'); }
  const upload = await uploadWorkbook(apiFor(ctx), name + '.xlsx', bytes, ctx.target, ctx.identity.baseUrl);
  const update = Object.fromEntries(group.fields.map((id, i) => [id, i + 1]));
  return {
    fileName: name, description: name, fileUrl: upload.url, currentSheet: 0, isExecuteExp: 'n',
    rule: JSON.stringify({ condition: { [plan.matchBy]: 0 }, update, transferRule: {} }),
  };
}

// Read a finite set of result pages once. Missing pages never authorize another write.
async function pages(ctx, detail, inspect) {
  const rows = [];
  const pageSize = 100;
  let total;
  for (let page = 1; page <= 100; page++) {
    const result = await readModifyPage(ctx.session, ctx.target, page, pageSize, detail);
    const count = result.pagination.totalCount;
    if (count === null || (page > 1 && total !== count)
      || result.rows.length !== Math.min(pageSize, count - (page - 1) * pageSize)) {
      fail('TASK_PAGE_UNVERIFIED');
    }
    total = count;
    rows.push(...result.rows.filter(inspect));
    if (page * pageSize >= total) { return rows; }
  }
  fail('TASK_PAGE_UNVERIFIED');
}

async function tasks(ctx, group) {
  return pages(ctx, undefined, row =>
    row.description === group.file.description && row.fileName === group.file.fileName);
}

async function preflight(ctx, plan, group) {
  if (!plan.matchBy) { return; }
  if (!group.file || !group.matches) { fail('UPLOAD_REQUIRED'); }
  await verifyMatches(ctx, plan, group);
  if ((await tasks(ctx, group)).length) { fail('TASK_ALREADY_EXISTS'); }
  await checkWorkbook(ctx, plan, group, group.file);
}

async function submit(ctx, plan, group) {
  if (plan.matchBy) {
    // This API accepts an empty string, unlike the insert API which returns a sequence.
    const response = await apiFor(ctx).post('batchUpdate/saveRecord', group.file);
    if (response !== '') { fail('SUBMISSION_UNVERIFIED'); }
  } else {
    const formInstIds = group.indices.map(i => plan.rows[i].formInstId).join(',');
    const result = await ctx.post('query/formdata/batchDelete', {
      formUuid: ctx.formUuid, manageUuid: ctx.formUuid, formInstIds,
    });
    if (!ctx.ok(result) || result.content !== null) { fail('SUBMISSION_UNVERIFIED'); }
  }
  group.accepted = true;
}

async function taskResults(ctx, plan, group) {
  const found = await tasks(ctx, group);
  if (!found.length) { fail('TASK_NOT_VISIBLE'); }
  const task = found[0];
  if (found.length !== 1 || task.formUuid !== ctx.formUuid || !task.uuid || task.fileUrl !== group.file.fileUrl
    || task.creator !== ctx.identity.userId || !Number.isFinite(task.gmtCreate)
    || task.gmtCreate < group.sentAt - 60000 || task.gmtCreate > Date.now() + 60000
    || (group.recordUuid && task.uuid !== group.recordUuid)) { fail('TASK_UNVERIFIED'); }
  group.recordUuid = task.uuid;
  group.taskStatus = task.status === '' ? 'PENDING' : task.status;
  if (group.taskStatus === 'PENDING') { fail('TASK_PENDING'); }
  const results = new Map();
  const keys = new Set(group.indices.map(i => plan.rows[i].match));
  for (const status of ['SUCCESS', 'FAIL']) {
    const details = await pages(ctx, { recordUuid: task.uuid, status }, () => true);
    for (const row of details) {
      const key = row.conditionValues?.[0];
      const countValid = row.num === 1 || (status === 'FAIL' && row.num === 0);
      if (row.status !== status || !countValid || !Array.isArray(row.conditionValues) || row.conditionValues.length !== 1
        || !keys.has(key) || results.has(key)) { fail('TASK_DETAILS_UNVERIFIED'); }
      results.set(key, status);
    }
  }
  if (results.size !== keys.size) { fail('TASK_DETAILS_INCOMPLETE'); }
  return results;
}

async function reconcile(ctx, plan, receipt, group) {
  const results = plan.matchBy && await taskResults(ctx, plan, group);
  for (const index of group.indices) {
    const item = receipt.rows[index];
    if (item.state !== 'pending') { continue; }
    const row = plan.rows[index];
    if (results && results.get(row.match) === 'FAIL') {
      Object.assign(item, { state: 'failed', nextStep: 'new_preview', errorCode: 'TASK_ROW_FAILED' });
      continue;
    }
    if (results && group.taskStatus !== 'SUCCESS' && ![...results.values()].includes('FAIL')) { continue; }
    try {
      await verify(ctx, row, item);
      const verified = !!results || group.accepted;
      Object.assign(item, { state: verified ? 'verified' : 'reconciled', readbackVerified: true,
        nextStep: verified ? 'none' : 'manual_check' });
      delete item.errorCode;
    } catch (error) { item.errorCode = error.code || 'READBACK_UNVERIFIED'; }
  }
  if (!group.indices.every(i => receipt.rows[i].state === 'verified')) {
    fail(plan.matchBy ? 'TASK_UNVERIFIED' : 'DELETE_UNVERIFIED');
  }
  group.state = 'verified';
  delete group.errorCode;
}

module.exports = { checkLimits, workbook, groupPlan, prepareUpload, verifyMatches, checkWorkbook, preflight, submit, reconcile };
