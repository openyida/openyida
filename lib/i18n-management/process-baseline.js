'use strict';

const fs = require('fs');
const path = require('path');
const { hash, problem } = require('./contract');
const service = require('../process/services/process-service');
const { extractPlatformView } = require('../process/services/process-view-verifier');
const identity = (auth, target) => ({ baseUrl: auth.baseUrl, corpId: auth.corpId || '', ...target });
const location = (auth, target) => path.resolve(process.cwd(), '.cache/openyida/i18n/process', hash(identity(auth, target)) + '.json');

function record(auth, target, processId, processVersion, processJson, viewJson, versionStamp) {
  const value = { identity: identity(auth, target), processId, processVersion, processJson, viewJson,
    ...(versionStamp ? { versionStamp } : {}) };
  const file = location(auth, target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...value, integrity: hash(value) }, null, 2), { mode: 0o600 });
  return file;
}

async function read(auth, target) {
  const file = location(auth, target);
  if (!fs.existsSync(file)) { throw problem('I18N_PROCESS_SOURCE_REQUIRED', { ...target, baselinePath: file }); }
  const { integrity, ...value } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (integrity !== hash(value) || hash(value.identity) !== hash(identity(auth, target))) { throw problem('I18N_PLAN_INVALID'); }
  const versions = await service.queryProcessVersions(auth, target.appType, target.processCode, '', { pageSize: 100 });
  if (versions?.success !== true || !Array.isArray(versions.content?.data)) { throw problem('I18N_RESOURCE_INVALID'); }
  const current = versions.content.data.find(item => String(item.processId || item.id) === String(value.processId)
    && Number(item.processVersion ?? item.version) === Number(value.processVersion));
  if (!current) { throw problem('I18N_RESOURCE_CHANGED'); }
  if (versions.content.data.some(item => Number(item.processVersion ?? item.version) > Number(value.processVersion))
    || value.versionStamp && Number(current.modifiedTime || current.gmtModified) !== Number(value.versionStamp)) {
    throw problem('I18N_PROCESS_SOURCE_CHANGED');
  }
  const view = extractPlatformView(await service.getProcessById(auth, { ...target, processId: value.processId, processVersion: value.processVersion }));
  if (hash(view) !== hash(value.viewJson)) { throw problem('I18N_PROCESS_SOURCE_CHANGED'); }
  return { ...value, currentState: { versions: versions.content.data, version: current } };
}

async function save(auth, target, expected) {
  if (expected.currentState.version.status === 'SAVED') {
    await saveDefinition(auth, target, expected, expected.processId, expected.processVersion);
    return;
  }
  const draft = await service.newDraftProcess(auth, target.appType, target.processCode, target.formUuid,
    expected.processId, Number(expected.processVersion) + 1, { oneShot: true });
  if (draft?.success !== true) { throw problem(draft?.errorCode || 'I18N_PROCESS_DRAFT_FAILED', { retrySafe: false, platformErrorCode: draft?.errorCode, platformErrorMsg: draft?.errorMsg }); }
  let payload = draft.content;
  if (typeof payload === 'string' && payload.startsWith('{')) { payload = JSON.parse(payload); }
  let processId = payload?.processId || payload?.id || (['string', 'number'].includes(typeof payload) ? payload : null);
  const processVersion = payload?.processVersion ?? payload?.version ?? Number(expected.processVersion) + 1;
  if (!processId) {
    const result = await service.queryProcessVersions(auth, target.appType, target.processCode, 'SAVED', { oneShot: true });
    const knownIds = new Set(expected.currentState.versions.map(item => String(item.processId || item.id)));
    const candidates = result?.success === true ? (result.content?.data || []).filter(item => item.status === 'SAVED'
      && Number(item.processVersion ?? item.version) === Number(processVersion) && !knownIds.has(String(item.processId || item.id))) : [];
    if (candidates.length === 1) { processId = candidates[0].processId || candidates[0].id; }
  }
  if (!processId || !Number.isFinite(Number(processVersion))) { throw problem('I18N_PROCESS_DRAFT_UNKNOWN', { retrySafe: false, draftCreated: true }); }
  await saveDefinition(auth, target, expected, processId, processVersion);
}

async function saveDefinition(auth, target, expected, processId, processVersion) {
  // Preserve an intent record before the one-shot save. It is usable only when
  // the platform view matches; an uncertain outcome never replays draft creation.
  record(auth, target, processId, processVersion, expected.processJson, expected.viewJson);
  const response = await service.saveProcessById(auth, target.appType, target.formUuid, target.processCode,
    processId, processVersion, JSON.stringify(expected.processJson), JSON.stringify(expected.viewJson), { oneShot: true });
  if (response?.success !== true) { throw problem('I18N_PROCESS_SAVE_FAILED', { retrySafe: false, processId, processVersion }); }
  const actual = await read(auth, target);
  record(auth, target, processId, processVersion, expected.processJson, expected.viewJson,
    actual.currentState.version.modifiedTime || actual.currentState.version.gmtModified);
}

module.exports = { location, read, record, save };
