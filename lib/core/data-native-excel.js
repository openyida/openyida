'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { buildCommonParams, createYidaClient } = require('./yida-client');
const { httpPostMultipart, resolveBearerAuthHeaders } = require('./utils');

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const REQUEST_TIMEOUT = 30000;
const FIELD_TYPES = new Set(['TextField', 'TextareaField', 'NumberField', 'DateField', 'RadioField', 'SelectField', 'CheckboxField', 'MultiSelectField']);
const COMMAND_OPTIONS = {
  'import form': { required: ['file', 'mapping_file', 'expect_form_name'], optional: ['remark', 'check', 'execute_expressions', 'execute_page_expressions'] },
  'export form': { required: ['columns'], optional: ['search_json', 'search_file', 'resolve_aliases'] },
  'query import-task': { required: [], optional: ['sequence', 'remark', 'page', 'size'] },
  'query export-task': { required: [], optional: ['sequence', 'page', 'size'] },
  'download export-task': { required: ['sequence', 'output'], optional: ['manage_uuid', 'page', 'size'] },
};

function fail(code, message, details) {
  throw new CliError(t(`data_excel.${message}`), { code: `DATA_EXCEL_${code}`, details });
}

function check(condition, message, details) {
  if (!condition) {fail('INVALID_ARGUMENTS', message, { ...details, sideEffectState: 'none' });}
}

function pageOption(value, fallback, max) {
  if (value === undefined) {return fallback;}
  const number = Number(value);
  check(typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0 && number <= max, 'arguments');
  return number;
}

function validateArguments(command, targets, options) {
  const contract = COMMAND_OPTIONS[command];
  const text = [ ...contract.required, ...contract.optional ].filter(key => !['check', 'execute_expressions', 'execute_page_expressions', 'resolve_aliases'].includes(key));
  check(targets.length === 2 && /^APP_[A-Za-z0-9_-]+$/.test(targets[0]) && /^FORM[-_][A-Za-z0-9_-]+$/.test(targets[1]), 'arguments');
  for (const key of Object.keys(options)) {
    const allowed = contract.required.includes(key) || contract.optional.includes(key) || key === 'json';
    check(allowed && (text.includes(key) ? typeof options[key] === 'string' && !!options[key].trim() : options[key] === true), 'arguments', { option: key });
  }
  for (const key of contract.required) {check(!!options[key], 'arguments', { option: key });}
  if (options.sequence) {check(/^[A-Za-z0-9_-]{1,120}$/.test(options.sequence), 'arguments', { option: 'sequence' });}
  if (options.output) {check(path.extname(options.output).toLowerCase() === '.xlsx', 'arguments', { option: 'output' });}
  check(!(options.search_json && options.search_file), 'arguments');
  pageOption(options.page, 1, Number.MAX_SAFE_INTEGER);
  pageOption(options.size, 20, 100);
}

function readLocalFile(file, maxBytes, extension) {
  try {
    const stat = fs.statSync(file);
    if (path.extname(file).toLowerCase() !== extension || !stat.isFile() || !stat.size || stat.size > maxBytes) {throw new Error();}
    const content = fs.readFileSync(file);
    if (!content.length || content.length > maxBytes) {throw new Error();}
    return content;
  } catch {
    fail('INVALID_FILE', 'file', { file, extension, maxBytes, sideEffectState: 'none' });
  }
}

function readMapping(file) {
  const content = readLocalFile(file, 1024 * 1024, '.json');
  try {
    const mapping = JSON.parse(content);
    if (mapping && typeof mapping === 'object' && !Array.isArray(mapping)) {
      const entries = Object.entries(mapping);
      if (entries.length && entries.every(([header, field]) => header.trim() && typeof field === 'string' && field.trim()) && new Set(entries.map(([, field]) => field)).size === entries.length) {return entries;}
    }
  } catch { /* Report the same input error for malformed mapping JSON. */ }
  fail('INVALID_MAPPING', 'mapping', { file, sideEffectState: 'none' });
}

function verifyNativeContent(raw, stage) {
  if (raw?.success !== true || raw.__needLogin || raw.__csrfExpired || (raw.errorCode && raw.errorCode !== '0') || raw.content === null || raw.content === undefined) {
    fail('PLATFORM_ERROR', 'request', { stage, platformCode: raw?.errorCode, authenticationRequired: !!(raw?.__needLogin || raw?.__csrfExpired) });
  }
  return raw.content;
}

function nativeUrl(value, baseUrl) {
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol === 'https:' && url.origin === new URL(baseUrl).origin && !url.username && !url.password
      && (['/fileHandle', '/ossFileHandle', '/ossFileHandle.json'].includes(url.pathname) || url.pathname.startsWith('/o/'))) {return url;}
  } catch { /* An invalid native file address cannot be fetched. */ }
  fail('FILE_URL_UNVERIFIED', 'file_url');
}

function zipHeader(buffer) {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
}

function connect(target, session, dependencies = {}) {
  const client = dependencies.client || createYidaClient({ authRef: session });
  const route = action => `/alibaba/web/${target.appType}/query/${action}.json`;
  const params = extra => auth => buildCommonParams(auth, { appType: target.appType, formUuid: target.formUuid, ...extra });
  return {
    get: async (stage, extra) => verifyNativeContent(await client.getOnce(route(stage), params(extra), { timeout: REQUEST_TIMEOUT }), stage),
    post: async (stage, extra) => verifyNativeContent(await client.postFormOnce(route(stage), params(extra), { timeout: REQUEST_TIMEOUT }), stage),
    upload: async (fileName, content) => verifyNativeContent(await (dependencies.upload || httpPostMultipart)(session.baseUrl,
      '/query/attach/upload.json', params({})(session), { uploadInput: { fileName, content, contentType: XLSX_TYPE } }, { timeout: REQUEST_TIMEOUT }), 'upload'),
  };
}

async function submitTask(api, action, values, target, reconcile) {
  let receipt;
  try {
    receipt = await api.post(action, values);
    if (typeof receipt?.sequence === 'string' && receipt.sequence.trim()) {return receipt.sequence;}
  } catch (error) {
    if (error.code === 'DATA_EXCEL_PLATFORM_ERROR' && error.details?.platformCode && error.details.platformCode !== '500') {throw error;}
  }
  fail('SUBMISSION_UNVERIFIED', 'submission', { target, stage: action,
    sideEffectState: 'unknown', retrySafe: false, readbackAllowed: true, nextStep: 'query_original_task', ...reconcile });
}

function prepareMapping(entries, columns, fields) {
  const mapped = {};
  for (const [header, fieldId] of entries) {
    const indexes = columns.flatMap((column, index) => column.name === header ? [index] : []);
    check(indexes.length === 1 && fields.has(fieldId), 'mapping', { header, fieldId });
    mapped[indexes[0]] = { fieldId, parentId: '' };
  }
  return mapped;
}

async function uploadWorkbook(api, filename, input, target, baseUrl) {
  check(zipHeader(input) && input.length <= MAX_UPLOAD_BYTES, 'file');
  const upload = await api.upload(filename, input);
  const uploadUrl = nativeUrl(upload.url, baseUrl);
  if (upload.formUuid !== target.formUuid || (upload.appKey || uploadUrl.searchParams.get('appType')) !== target.appType
    || /^y$/i.test(upload.open || '')) {
    fail('FILE_URL_UNVERIFIED', 'file_url', { stage: 'upload' });
  }
  return upload;
}

async function importForm(target, options, session, fieldInfo, dependencies) {
  const input = readLocalFile(options.file, MAX_UPLOAD_BYTES, '.xlsx');
  check(zipHeader(input), 'file');
  const entries = readMapping(options.mapping_file);
  const api = connect(target, session, dependencies);
  const vars = await api.get('import/getImportVariables');
  if (!Array.isArray(vars)) {fail('PLATFORM_ERROR', 'request', { stage: 'import/getImportVariables' });}
  const fields = new Set(vars.filter(item => !item.noPermission && FIELD_TYPES.has(item.componentName)
    && fieldInfo[item.componentId]?.componentName === item.componentName).map(item => item.componentId));
  for (const [, fieldId] of entries) {check(fields.has(fieldId), 'mapping', { fieldId });}
  const filename = path.basename(options.file);
  const upload = await uploadWorkbook(api, filename, input, target, session.baseUrl);
  const preview = await api.get('import/getInfo', { url: upload.url });
  const sheet = preview.sheetList?.[0];
  const columns = preview.dataList?.[0]?.titleList;
  check(preview.sheetList?.length === 1 && !preview.failedSheetList?.length && sheet.sheetNum === 0 && !sheet.containTable
    && Array.isArray(columns) && columns.every(column => column && !column.tableFieldName), 'sheet');
  const cellVariableMapping = prepareMapping(entries, columns, fields);
  const plan = { sheet: sheet.name, rows: sheet.totalCount, mapping: Object.fromEntries(entries) };
  if (options.check) {return { success: true, target, checked: true, submitted: false, ...plan };}
  const remark = options.remark || `openyida-${randomUUID()}`;
  const sequence = await submitTask(api, 'import/importFormData', {
    manageUuid: target.formUuid, url: upload.url, filename, remark,
    currentSheet: sheet.sheetNum, cellVariableMapping: JSON.stringify(cellVariableMapping), importModel: 'insert',
    isExecuteExp: options.execute_expressions ? 'y' : 'n', isExecutePageExp: options.execute_page_expressions ? 'y' : 'n',
  }, target, { remark });
  return { success: true, target, submitted: true, sequence, remark, ...plan };
}

async function exportForm(target, options, session, fieldIds, selection, dependencies) {
  if (selection?.length === 0) {return { success: true, target, submitted: false, matchedCount: 0 };}
  const api = connect(target, session, dependencies);
  const sequence = await submitTask(api, 'formInstanceExport/export', {
    manageUuid: target.formUuid, fieldFilterVal: JSON.stringify(fieldIds),
    ...(selection ? { formInstIds: JSON.stringify(selection) } : {}),
    useSearch: 'n', downloadFile: 'n', includeDataId: 'false',
  }, target);
  return { success: true, target, submitted: true, sequence, columns: fieldIds, ...(selection ? { selectedCount: selection.length } : {}) };
}

function taskPage(options) {
  return { currentPage: pageOption(options.page, 1, Number.MAX_SAFE_INTEGER), pageSize: pageOption(options.size, 20, 100) };
}

function publicTask(record) {
  return { sequence: record.sequence, status: record.status, name: record.fileName || record.resourceName,
    ...(record.remark !== undefined ? { remark: record.remark } : {}),
    ...(record.errorNum !== undefined ? { errorCount: record.errorNum } : {}),
    ...(record.fileExpired !== undefined ? { fileExpired: record.fileExpired } : {}), createdAt: record.gmtCreate };
}

async function queryImportTask(target, options, session, dependencies) {
  const api = connect(target, session, dependencies);
  if (!options.sequence) {
    const records = await api.get('import/list', { ...taskPage(options), remark: options.remark });
    if (!Array.isArray(records.values)) {fail('PLATFORM_ERROR', 'request', { stage: 'import/list' });}
    return { success: true, target, totalCount: records.totalCount, tasks: records.values.map(publicTask) };
  }
  const { sequence } = options;
  const record = await api.get('import/queryImportResult', { sequence });
  if (record.formUuid !== target.formUuid || record.sequence !== sequence) {fail('TASK_UNVERIFIED', 'task', { target, sequence });}
  const response = { success: true, target, task: publicTask(record) };
  if (['RUNNING', 'SUBMITTED'].includes(record.status)) {return response;}
  const details = await api.post('import/listRecordDetails', { sequence, status: 'FAIL', ...taskPage(options) });
  if (!Array.isArray(details.data)) {fail('PLATFORM_ERROR', 'request', { stage: 'import/listRecordDetails' });}
  return { ...response, successCount: details.successCount, failCount: details.failCount, titles: details.titles,
    failures: details.data.map(row => ({ status: row.status, reason: row.errorMsg, values: row.componentValues })) };
}

async function findExportTask(api, target, options) {
  const list = await api.get('formInstanceExport/listRecords', { manageUuid: target.formUuid, ...taskPage(options) });
  if (!Array.isArray(list.data)) {fail('PLATFORM_ERROR', 'request', { stage: 'formInstanceExport/listRecords' });}
  if (!options.sequence) {return list;}
  const record = list.data.find(item => item.sequence === options.sequence);
  if (!record) {fail('TASK_UNVERIFIED', 'task', { target, sequence: options.sequence, currentPage: list.currentPage, totalCount: list.totalCount });}
  return record;
}

async function queryExportTask(target, options, session, dependencies) {
  const record = await findExportTask(connect(target, session, dependencies), target, options);
  if (!options.sequence) {return { success: true, target, totalCount: record.totalCount, tasks: record.data.map(publicTask) };}
  return { success: true, target, task: publicTask(record) };
}

function signedStorageUrl(value, source) {
  try {
    const url = new URL(value, source);
    const storage = url.hostname.endsWith('.aliyuncs.com') || url.hostname.endsWith('.myhuaweicloud.com');
    if (url.protocol === 'https:' && storage && !url.username && !url.password) {return url;}
  } catch { /* Reject unrecognized storage addresses. */ }
  fail('FILE_URL_UNVERIFIED', 'file_url');
}

async function downloadExportTask(target, options, session, dependencies = {}) {
  const api = connect(target, session, dependencies);
  const record = await findExportTask(api, target, options);
  if (record.status !== 'finish' || record.fileExpired === true || !record.resourceName?.toLowerCase().endsWith('.xlsx')) {
    fail('EXPORT_NOT_READY', 'download', { target, task: publicTask(record) });
  }
  const file = nativeUrl(record.resourceUrl, session.baseUrl);
  if (file.searchParams.has('appType') && file.searchParams.get('appType') !== target.appType) {
    fail('FILE_URL_UNVERIFIED', 'file_url', { target, sequence: options.sequence });
  }
  const fetchFile = dependencies.fetchImpl || fetch;
  const { headers } = await (dependencies.authHeaders || resolveBearerAuthHeaders)();
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT);
  let result;
  try {
    result = await fetchFile(file, { headers, redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      result = await fetchFile(signedStorageUrl(result.headers.get('location'), file), { redirect: 'error', signal });
    }
  } catch (error) {
    if (error instanceof CliError) {throw error;}
    fail('DOWNLOAD_FAILED', 'download', { target, sequence: options.sequence });
  }
  const type = result.headers.get('content-type') || '';
  if (!result.ok || !result.body || ![XLSX_TYPE, 'application/x-xls', 'application/octet-stream', 'application/zip'].includes(type.split(';')[0].toLowerCase())) {
    fail('DOWNLOAD_FAILED', 'download', { target, sequence: options.sequence, httpStatus: result.status });
  }
  const destination = path.resolve(options.output);
  const temp = `${destination}.${randomUUID()}.part`;
  let bytes = 0;
  try {
    await pipeline(Readable.fromWeb(result.body), new Transform({ transform(chunk, encoding, done) {
      bytes += chunk.length;
      done(bytes > MAX_DOWNLOAD_BYTES ? new Error('size') : null, chunk);
    } }), fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    const fd = fs.openSync(temp, 'r');
    try {
      const prefix = Buffer.alloc(4);
      if (fs.readSync(fd, prefix) !== 4 || !zipHeader(prefix)) {throw new Error('format');}
    } finally {fs.closeSync(fd);}
    fs.linkSync(temp, destination);
  } catch {
    fail('DOWNLOAD_FAILED', 'download', { target, sequence: options.sequence, output: destination });
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { success: true, target, sequence: options.sequence, output: destination, bytes };
}

module.exports = { connect, uploadWorkbook, COMMAND_OPTIONS, validateArguments, importForm, exportForm, queryImportTask, queryExportTask, downloadExportTask };
