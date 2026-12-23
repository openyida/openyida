'use strict';

const fs = require('fs');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { isOmittedEmptySubformPage } = require('../app/subform-readback');
const { listLogicflowLogs, readPublishedAutomation } = require('./integration-api');
const { hash, identity, writePrivate } = require('./integration-baseline');
const { parse, binding } = require('./integration-manage');
const { fetchAll } = require('./integration-detail-log');
const { diagnoseLog } = require('./integration-diagnostics');

function check(ok, reason, details = {}) {
  if (!ok) {
    throw new CliError(t('help.integration_execution_error', reason), {
      code: 'INTEGRATION_EXECUTION_' + reason, details: { retrySafe: false, ...details },
    });
  }
}

const id = value => typeof value === 'string' && /^[\w-]+$/.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const matches = (data, values) => data && Object.entries(values).every(([k, v]) => Object.hasOwn(data, k) && data[k] === v);

function parseRequest(action, args) {
  check(action === 'verify' || action === 'recover', 'ARGUMENT');
  const recovery = action === 'recover';
  const { positional, flags } = parse(args, ['source', 'expect', recovery ? 'apply' : 'run']);
  const [appType, formUuid, processCode] = positional;
  check(positional.length === 3 && [...positional, flags.source].every(id) && appType.startsWith('APP_')
    && formUuid.startsWith('FORM-') && processCode.startsWith('LPROC-') && flags.source.startsWith('FINST-')
    && flags.expect && !flags.expect.startsWith('--') && !flags.confirm
    && (!flags.apply || flags.apply.length === 64 && id(flags.apply)) && (!flags.run || id(flags.run))
    && (recovery ? Boolean(flags['dry-run']) !== Boolean(flags.apply) : !flags['dry-run']), 'ARGUMENT');
  let expect;
  try { expect = JSON.parse(fs.readFileSync(flags.expect, 'utf8')); } catch { check(false, 'EXPECTATION'); }
  check(object(expect) && Object.keys(expect).every(k => ['formUuid', 'key', 'values', 'tableFieldId'].includes(k))
    && id(expect.formUuid) && expect.formUuid.startsWith('FORM-')
    && (expect.tableFieldId === undefined || id(expect.tableFieldId) && expect.tableFieldId.startsWith('tableField_'))
    && object(expect.key) && Object.keys(expect.key).length === 1 && object(expect.values)
    && Object.keys(expect.values).length && Object.entries(expect.values).every(([k, v]) =>
    id(k) && (typeof v === 'boolean' || Number.isFinite(v) || typeof v === 'string' && v.length)), 'EXPECTATION');
  const [[field, value]] = Object.entries(expect.key);
  check(id(field) && field.startsWith('textField_') && typeof value === 'string' && value.trim()
    && (expect.tableFieldId || !Object.hasOwn(expect.values, field) || expect.values[field] === value), 'EXPECTATION');
  return { appType, formUuid, processCode, source: flags.source, runId: flags.run, expect, recovery, apply: flags.apply };
}

async function readRecord(client, appType, formUuid, formInstId) {
  const r = await client.get('/dingtalk/web/' + appType + '/v1/form/getFormDataById.json', { formUuid, formInstId });
  const row = r?.content;
  check(r?.success === true && row?.modelUuid === formUuid && row.formInstId === formInstId && object(row.formData),
    'RECORD_UNVERIFIED');
  return row;
}

// A failed lookup is never proof of absence. Check exact identity even when the server filtered the page.
async function readEffect(client, { appType, expect }) {
  const { formUuid, key, tableFieldId, values } = expect;
  const [[field, value]] = Object.entries(key);
  const base = '/dingtalk/web/' + appType + '/v1/form/';
  const result = await client.get(base + 'searchFormDatas.json', {
    appType, formUuid, currentPage: '1', pageSize: '2',
    searchFieldJson: JSON.stringify([{ key: field, value, type: 'TEXT', operator: 'eq', componentName: 'TextField' }]),
  });
  const page = result?.content;
  check(result?.success === true && Number.isSafeInteger(page?.totalCount) && page.totalCount >= 0
    && Array.isArray(page.data) && page.data.length === Math.min(2, page.totalCount)
    && (page.currentPage === 1 || !page.totalCount && page.currentPage === 0)
    && page.data.every(row => row?.formUuid === formUuid && id(row.formInstId) && matches(row.formData, key)),
  'LOOKUP_UNVERIFIED');
  if (page.totalCount !== 1) { return { count: page.totalCount, matched: false }; }
  const formInstId = page.data[0].formInstId;
  const row = await readRecord(client, appType, formUuid, formInstId);
  check(matches(row.formData, key), 'KEY_CHANGED');
  const effect = { formInstId, modified: row.gmtModified };
  if (!tableFieldId) { return { ...effect, count: 1, matched: matches(row.formData, values) }; }
  const response = await client.get(base + 'listTableDataByFormInstIdAndTableId.json',
    { formUuid, formInstanceId: formInstId, tableFieldId, currentPage: '1', pageSize: '50' });
  const sub = response?.content;
  const count = sub?.totalCount;
  check(response?.success === true && sub?.currentPage === 1 && Number.isSafeInteger(count) && count >= 0
    && (count ? Array.isArray(sub.data) && sub.data.length === count : isOmittedEmptySubformPage(response)),
  'SUBFORM_UNVERIFIED');
  let fields;
  try { fields = JSON.parse(row.instValue); } catch { check(false, 'SUBFORM_UNVERIFIED'); }
  check(Array.isArray(fields), 'SUBFORM_UNVERIFIED');
  const tables = fields.filter(cell => cell?.fieldId === tableFieldId);
  check(tables.length <= 1, 'SUBFORM_UNVERIFIED');
  const cells = tables[0]?.fieldData?.value ?? [];
  check(Array.isArray(cells) && cells.length === count, 'SUBFORM_UNVERIFIED');
  const hits = [];
  const seen = new Set();
  for (const [i, data] of (sub.data || []).entries()) {
    const rowId = cells[i]?.[0]?.rowId;
    check(id(rowId) && !seen.has(rowId) && Array.isArray(cells[i]) && cells[i].every(c => c?.rowId === rowId), 'ROW_UNVERIFIED');
    seen.add(rowId);
    if (matches(data, values)) {
      check(Object.entries(values).every(([k, v]) => cells[i].some(c => c.fieldId === k
        && String(c.fieldData?.value) === String(v))), 'ROW_UNVERIFIED');
      hits.push(rowId);
    }
  }
  return { ...effect, count, matched: hits.length === 1, matches: hits.length, rowId: hits[0] };
}

async function observe(auth, client, req) {
  const { appType, formUuid, processCode, source, runId } = req;
  const flow = await binding(auth, appType, formUuid, processCode);
  const logs = await listLogicflowLogs(auth, { appType, processCode, formInstId: source, pageSize: 100 });
  check(Array.isArray(logs.data) && !logs.hasMore && logs.currentPage === 1
    && new Set(logs.data.map(row => row?.procInstId)).size === logs.data.length && logs.data.length === logs.totalCount
    && logs.data.every(row => row?.formInstId === source && id(row.procInstId)
      && (!row.appType || row.appType === appType) && (!row.processCode || row.processCode === processCode)),
  'LOG_UNVERIFIED');
  const retry = logs.data.find(row => row.flag === 'RETRY' && row.srcProcInstId);
  const linked = !runId && logs.data.length === 2 && retry
    && logs.data.some(row => row.status === 2 && !row.flag && row.procInstId === retry.srcProcInstId);
  check(!req.recovery || !retry, 'RETRY_EXISTS', { procInstId: retry?.procInstId, nextStep: 'integration verify' });
  const candidates = linked ? [retry] : logs.data.filter(row => !runId || row.procInstId === runId);
  check(candidates.length === 1, candidates.length ? 'AMBIGUOUS' : 'NOT_FOUND', {
    runs: logs.data.map(({ procInstId, status, srcProcInstId }) => ({ procInstId, status, srcProcInstId })),
  });
  const log = candidates[0];
  const { nodes } = await fetchAll(auth, appType, log.procInstId);
  check(nodes.every(n => object(n) && id(n.uuid)) && new Set(nodes.map(n => n.uuid)).size === nodes.length, 'NODE_UNVERIFIED');
  const starts = nodes.filter(n => n?.activityKey === 'START');
  const input = starts[0]?.inputParams;
  check(starts.length === 1 && input?.__masterdata_form_inst_id === source && input.__masterdata_form_uuid === formUuid
    && input.procInstId === log.procInstId && input.processCode === processCode, 'TRIGGER_UNVERIFIED');
  const effect = await readEffect(client, req);
  const failed = nodes.filter(n => n.status === 'failed' || n.outputParams?.success === false);
  const complete = log.status === 3 && !failed.length && nodes.at(-1)?.status === 'finished'
    && nodes.every(n => n.status === 'running' || n.status === 'finished');
  const { tableFieldId, formUuid: destination } = req.expect;
  const model = tableFieldId ? destination + '_' + tableFieldId : destination;
  const created = nodes.some(n => {
    const data = n.inputParams?.innerBatchInsertParam || n.inputParams;
    if (n.activityKey !== 'DATA_CREATE' || n.outputParams?.success !== true || data?.formUuid !== model) { return false; }
    return Object.values(data.instanceDatas || data.instanceData || {}).some(row =>
      row.app_type === appType && row.model_uuid === model && row.pid === (effect.rowId || effect.formInstId)
      && (!tableFieldId || row.parent_pid === effect.formInstId) && matches(row, req.expect.values));
  });
  const runtimeVerified = complete && effect.matched && created;
  let reason;
  if (!runtimeVerified) {
    if (log.status === 0) { reason = 'RUNNING'; }
    else if (failed.some(n => typeof n.others === 'string' && n.others.includes('对应的主表数据为空'))) { reason = 'PARENT_MISSING'; }
    else if (!complete) { reason = 'NODE_OR_RUN_INCOMPLETE'; }
    else if (!effect.matched) { reason = 'BUSINESS_MISMATCH'; }
    else { reason = 'UNRELATED_WRITE'; }
  }
  const result = { reason, appType, formUuid, processCode, source, procInstId: log.procInstId, status: log.status, effect, recoveredFrom: log.srcProcInstId || undefined,
    runtimeVerified, nodes: nodes.map(n => ({ name: n.name, activityKey: n.activityKey, status: n.status,
      operationSuccess: n.outputParams?.success })), diagnostics: diagnoseLog(log).map(x => x.id) };
  return { result, flow, nodes, input, log };
}

// Retrying just the failed step reuses the original empty lookup. Restart only a proven read-then-insert
// path whose first and only write failed before an insert was issued. Never replay arbitrary flows.
async function plan(auth, client, req, observation) {
  const { appType, formUuid, processCode, source, expect } = req;
  const { flow, log, nodes, input, result } = observation;
  const { effect } = result;
  const failed = nodes.at(-1);
  check(auth.userId && auth.corpId && auth.baseUrl && log.status === 2 && flow.status === 'y' && !log.flag && !log.srcProcInstId && expect.tableFieldId
    && effect.formInstId && effect.count === 0 && effect.modified
    && nodes.slice(0, -1).every(n => n.status === 'running' && !n.flag && n.outputParams?.success !== false) && !log.srcProcInstFinishTime
    && nodes.length === 4 && !nodes[0].activityKey && nodes[1].activityKey === 'START'
    && nodes[2].activityKey === 'DATA_RETRIEVE' && nodes[2].outputParams?.success === true
    && nodes[2].outputParams.content?.total === 0 && failed.activityKey === 'DATA_CREATE'
    && failed.status === 'failed' && id(failed.uuid) && !failed.outputParams?.success
    && !failed.flag && typeof failed.others === 'string' && result.reason === 'PARENT_MISSING', 'UNSAFE_REPLAY', { observation: result });
  const target = { appType, formUuid, processCode };
  const { view, version } = await readPublishedAutomation(auth, target);
  const graph = view.schema.children;
  const start = graph[0]?.props?.start;
  const lookup = graph[1]?.props?.getData;
  const insert = graph[2]?.props?.addDataRules;
  const rule = lookup?.condition?.rules?.[0];
  const [[field, value]] = Object.entries(expect.key);
  check(Number.isSafeInteger(version.id) && version.id > 0 && version.code === processCode && version.status === 'PUBLISHED'
    && Number.isSafeInteger(version.modifiedTime) && version.modifiedTime > 0 && Number.isSafeInteger(log.createDate)
    && version.modifiedTime <= log.createDate && graph.map(x => x.componentName).join('/') ===
      'StartNode/GetSingleDataNode/AddDataNode/EndNode' && graph.every(x => !x.children?.length)
    && start?.triggerType === 'FormEvent' && start.dataFilterType === 'all' && start.formUuid === formUuid && start.formEventType?.join() === 'insert'
    && start.triggerFormEventRecursively === false && lookup?.sourceId === expect.formUuid
    && lookup.appType === appType && lookup.originalType === 'form' && lookup.filterType === 'condition'
    && id(graph[1].id) && lookup.condition?.rules?.length === 1 && rule?.id === field && rule.valueType === 'literal'
    && rule.componentType === 'TextField' && rule.opCode === 'Equal' && rule.value === value && insert?.appType === appType
    && !insert.sourceId && insert.formUuid === graph[1].id && insert.insertType === 'sub_table' && insert.type === 'single'
    && insert.subFormUuid === expect.tableFieldId, 'DEFINITION_UNVERIFIED');
  const trigger = await readRecord(client, appType, formUuid, source);
  const writes = insert.assignments;
  check(trigger.gmtModified && Array.isArray(writes) && writes.length === Object.keys(expect.values).length
    && new Set(writes.map(w => w.name)).size === writes.length && writes.every(w =>
    Object.hasOwn(expect.values, w.name) && w.valueType === 'processVar' && id(w.value)
      && trigger.formData[w.value] === expect.values[w.name]
      && (input[w.value] === trigger.formData[w.value] || w.value.startsWith('numberField_')
        && Number.isFinite(trigger.formData[w.value]) && String(trigger.formData[w.value]) === input[w.value])), 'MAPPING_CHANGED');
  const request = { procInstId: log.procInstId, uuid: failed.uuid, type: 0 };
  const scope = identity(auth, { ...target, source, request });
  const fingerprint = hash({ scope, user: auth.userId, expect, effect, version: version.id,
    revision: version.modifiedTime, view, modified: trigger.gmtModified });
  return { fingerprint, request, receipt: 'project/.cache/openyida/integration-recovery/' + hash(scope) + '.json' };
}

async function execute(auth, req) {
  const client = createYidaClient({ authRef: auth });
  const observation = await observe(auth, client, req);
  const { result } = observation;
  if (!req.recovery) {
    check(result.runtimeVerified, 'NOT_VERIFIED', { observation: result });
    return { success: true, ...result };
  }
  const { fingerprint, request, receipt } = await plan(auth, client, req, observation);
  check(!fs.existsSync(receipt), 'ALREADY_ATTEMPTED');
  if (!req.apply) {
    return { success: true, ...result, dryRun: true, fingerprint, expected: req.expect, action: 'restart', remoteWrites: 0 };
  }
  check(req.apply === fingerprint, 'STALE_PREVIEW');
  // Exclusive receipt persists across crashes. A lost acknowledgement must never initiate another restart.
  try { writePrivate(receipt, { fingerprint, request }, true); } catch { check(false, 'RECEIPT_UNAVAILABLE'); }
  const base = '/alibaba/web/' + req.appType + '/query/';
  try {
    // This GET consumes a platform retry slot. Only call it after confirmation, never for a preview.
    const quota = await client.getOnce(base + 'appLogicflowBinding/checkRetryFrequency.json', { processCode: req.processCode });
    check(quota?.success === true && quota.content === true, 'LIMIT_DENIED');
    const fresh = await plan(auth, client, req, await observe(auth, client, req));
    check(fresh.fingerprint === fingerprint, 'STALE_PREVIEW');
  } catch (error) {
    // No restart request has been sent yet.
    fs.unlinkSync(receipt);
    if (error instanceof CliError) { throw error; }
    check(false, 'PREFLIGHT_UNKNOWN');
  }
  let response;
  try { response = await client.postFormOnce(base + 'instance/logRetryInstance.json', request); }
  catch { check(false, 'UNKNOWN', { sideEffectState: 'unknown', procInstId: request.procInstId }); }
  check(response?.success === true && response.content === true, 'NOT_CONFIRMED',
    { sideEffectState: 'unknown', causeCode: response?.errorCode });
  return { success: true, ...result, mutationAccepted: true, runtimeVerified: false, nextStep: 'integration verify' };
}

async function run(action, args) {
  if (args.includes('--help')) {
    console.log(t('help.cmd_integration_' + action));
    console.log('openyida integration ' + action + ' <appType> <formUuid> <processCode> --source <formInstId> --expect <file> '
      + (action === 'verify' ? '[--run <procInstId>]' : '(--dry-run | --apply <fingerprint>)') + ' [--json]');
    return;
  }
  const req = parseRequest(action, args);
  const result = await execute(createAuthRef(), req);
  console.log(JSON.stringify(result));
  return result;
}

module.exports = { run, parseRequest, execute };
