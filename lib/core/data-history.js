'use strict';

const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { buildCommonParams, createYidaClient } = require('./yida-client');

function fail(code, details = {}) {
  throw new CliError(t('data_history.' + code.toLowerCase()), {
    code: 'DATA_HISTORY_' + code, details: { ...details, sideEffectState: 'none' },
  });
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() ? value : undefined;
const isHistoryQuery = (action, resource) => action === 'query' && ['form-history', 'modify-task'].includes(resource);

function validateArguments(resource, targets, options) {
  const instance = resource === 'form-history';
  const allowed = ['page', 'size', 'json', ...(instance ? ['inst_id'] : ['record_uuid', 'detail_status', 'detail_page'])];
  if (targets.length !== 2 || !/^APP_[A-Za-z0-9_-]+$/.test(targets[0]) || !/^FORM[-_][A-Za-z0-9_-]+$/.test(targets[1])
    || Object.keys(options).some(key => !allowed.includes(key))
    || (options.json !== undefined && options.json !== true)) {fail('INVALID_ARGUMENTS');}
  for (const key of ['page', 'size', 'detail_page']) {
    const value = options[key];
    if (value !== undefined && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)
      || Number(value) > (key === 'size' ? 100 : 2147483647))) {fail('INVALID_ARGUMENTS');}
  }
  if (instance) {
    if (!text(options.inst_id) || !/^FINST[-_][A-Za-z0-9_-]+$/.test(options.inst_id)) {fail('INVALID_ARGUMENTS');}
  } else if (options.record_uuid !== undefined || options.detail_status !== undefined || options.detail_page !== undefined) {
    if (!text(options.record_uuid) || !/^[A-Za-z0-9_-]+$/.test(options.record_uuid)
      || !['SUCCESS', 'FAIL'].includes(options.detail_status)) {fail('INVALID_ARGUMENTS');}
  }
}

async function readPage(session, target, stage, currentPage, pageSize, params = {}) {
  const { appType, formUuid } = target;
  let response;
  try {
    response = await createYidaClient({ authRef: session }).getOnce(
      `/alibaba/web/${appType}/query/${stage}.json`,
      auth => buildCommonParams(auth, { appType, formUuid, currentPage, pageSize, ...params })
    );
  } catch { fail('REQUEST_FAILED', { stage }); }
  if (response?.success !== true || response.__needLogin || response.__csrfExpired
    || (response.errorCode && String(response.errorCode) !== '0')) {
    const platformCode = typeof response?.errorCode === 'number' ? response.errorCode : text(response?.errorCode);
    fail(String(platformCode) === '000006' ? 'FORBIDDEN' : 'REQUEST_FAILED', { stage, platformCode });
  }
  const page = response.content;
  // Empty native detail pages can use currentPage=0. The total can include
  // hidden events, so preserve it separately from the visible page length.
  if (!isObject(page) || !Array.isArray(page.data) || page.data.length > pageSize
    || !page.data.every(isObject)
    || (page.totalCount !== null && page.totalCount !== undefined && (!Number.isSafeInteger(page.totalCount) || page.totalCount < page.data.length))
    || (page.currentPage !== currentPage && !(page.currentPage === 0 && page.totalCount === 0 && !page.data.length))) {
    fail('REQUEST_FAILED', { stage });
  }
  return { rows: page.data, pagination: { page: currentPage, size: pageSize, totalCount: page.totalCount ?? null },
    titles: page.titles };
}

function label(value) {
  if (typeof value === 'string' && value.startsWith('{')) {
    try {value = JSON.parse(value);} catch {return value;}
  }
  return isObject(value) ? text(value.zh_CN) || text(value.en_US) : text(value);
}

function change(row) {
  if (!isObject(row)) {fail('REQUEST_FAILED');}
  // Limit the projection to viewer fields. Never forward props or unfiltered nested records.
  const fieldId = text(row.varKey);
  if (row.fieldPermit) {return { redacted: true };}
  if (!fieldId) {return {};}
  const result = { fieldId, fieldName: label(row.fieldName), componentName: text(row.componentName) };
  if (Object.hasOwn(row, 'preValue')) {result.before = row.preValue;}
  if (Object.hasOwn(row, 'value')) {result.after = row.value;}
  return result;
}

function event(row) {
  if (!text(row.operationType) || !text(row.operationId) || !Number.isFinite(row.gmtModified)
    || (row.combineOpLogs !== null && row.combineOpLogs !== undefined && !Array.isArray(row.combineOpLogs))) {fail('REQUEST_FAILED');}
  return {
    operationId: row.operationId, operationType: row.operationType, modifiedAt: row.gmtModified,
    operator: text(row.name) || text(row.nickName), agent: text(row.agentName), ruleName: text(row.ruleName),
    ...change(row),
    ...(!row.fieldPermit && row.combineOpLogs?.length ? { changes: row.combineOpLogs.map(change) } : {}),
  };
}

async function queryHistory(session, target, options) {
  const { rows, pagination } = await readPage(session, target, 'operationLog/listOperationLog',
    Number(options.page || 1), Number(options.size || 10), { formInstId: target.formInstId });
  return { success: true, target, ...pagination, events: rows.map(event) };
}

function task(row, target) {
  if (row.formUuid !== target.formUuid || !text(row.uuid) || (row.status !== '' && !text(row.status))) {fail('TARGET_UNVERIFIED');}
  // A newly accepted asynchronous task can appear before its status is populated.
  return { recordUuid: row.uuid, status: row.status || 'PENDING', name: text(row.fileName), description: text(row.description),
    createdAt: row.gmtCreate, operator: text(row.creatroInfo?.displayName) || text(row.creatroInfo?.name) || text(row.creator),
    fileExpired: row.fileExpired };
}

// Internal page data includes the upload reference needed to reconcile a submission.
// Only the public query below should project these rows into CLI output.
function readModifyPage(session, target, page, size, detail) {
  const stage = detail ? 'batchUpdate/listRecordDetails' : 'batchUpdate/listRecords';
  return readPage(session, target, stage, page, size, detail);
}

async function queryModifyTask(session, target, options) {
  const page = Number(options.page || 1);
  const size = Number(options.size || 10);
  const { rows, pagination } = await readModifyPage(session, target, page, size);
  const tasks = rows.map(row => task(row, target));
  if (!options.record_uuid) {return { success: true, target, ...pagination, tasks };}
  // The detail endpoint is keyed only by recordUuid. Prove form ownership on
  // the requested list page before issuing any detail request.
  const selected = tasks.filter(item => item.recordUuid === options.record_uuid);
  if (selected.length !== 1) {fail('TARGET_UNVERIFIED', { ...pagination });}
  const status = options.detail_status;
  const details = await readModifyPage(session, target,
    Number(options.detail_page || 1), size, { recordUuid: options.record_uuid, status });
  const items = details.rows.map(row => {
    if (row.status !== status || !Array.isArray(row.conditionValues) || !Number.isSafeInteger(row.num) || row.num < 0) {
      fail('REQUEST_FAILED');
    }
    return { status, conditionValues: row.conditionValues, count: row.num, reason: text(row.errorMsg) };
  });
  return { success: true, target, task: selected[0], listPage: page,
    details: { ...details.pagination, status, titles: details.titles, items } };
}

module.exports = { isHistoryQuery, validateArguments, queryHistory, queryModifyTask, readModifyPage, fail };
