'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createAuthRef } = require('../core/yida-client');
const { readManagedContext } = require('../agent/managed-context');
const { resolveLocalizedText } = require('../app/form-navigation');
const { searchUsers } = require('../corp-manager/api');
const { planEdit, verifyEditCompilation } = require('./services/process-edit-plan');
const { inspectProcessFields } = require('./services/process-form-fields');
const processService = require('./services/process-service');
const { extractPlatformView } = require('./services/process-view-verifier');
const { compileNativeApprover } = require('./services/process-native-compiler');

const USAGE = 'process change-approver <appType> <formUuid> <nodeId> --from <userId> --to <userId> (--dry-run | --save --expect <hash> | --publish <draftId> --expect <hash>) [--json]';

function fail(code, target, reason) {
  throw new CliError(t('process_change_approver.' + code.toLowerCase()), {
    code: 'PROCESS_APPROVER_' + code,
    details: { ...target, reason, remoteWrites: 0 },
  });
}

function parseArgs(args) {
  const [appType, formUuid, nodeId, ...options] = args;
  const flags = new Map();
  for (let index = 0; index < options.length; index++) {
    const option = options[index];
    if (flags.has(option)) { fail('INVALID_ARGUMENTS', {}, USAGE); }
    if (['--from', '--to', '--expect', '--publish'].includes(option)) {
      const value = options[++index];
      if (!value || value.startsWith('-')) { fail('INVALID_ARGUMENTS', {}, USAGE); }
      flags.set(option, value);
    } else if (['--dry-run', '--save', '--json'].includes(option)) {
      flags.set(option, true);
    } else {
      fail('INVALID_ARGUMENTS', {}, USAGE);
    }
  }
  const modes = ['--dry-run', '--save', '--publish'].filter(key => flags.has(key));
  const expect = flags.get('--expect');
  const draftId = flags.get('--publish');
  if (!/^APP_[A-Za-z0-9_-]+$/.test(appType || '') || !/^FORM[-_][A-Za-z0-9_-]+$/.test(formUuid || '')
    || !nodeId || nodeId.startsWith('-') || !flags.has('--from') || !flags.has('--to')
    || modes.length !== 1 || (flags.has('--dry-run') ? expect !== undefined : !/^[a-f0-9]{64}$/.test(expect || ''))
    || (draftId !== undefined && !/^[1-9]\d*$/.test(draftId))) {
    fail('INVALID_ARGUMENTS', {}, USAGE);
  }
  return { appType, formUuid, nodeId, fromUserId: flags.get('--from'), toUserId: flags.get('--to'),
    ...(flags.has('--save') ? { action: 'save', expect } : {}),
    ...(draftId ? { action: 'publish', expect, draftId } : {}) };
}

function versionRows(response, target) {
  let payload = response?.content;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { fail('VERSION_UNVERIFIED', target, 'invalid_version_json'); }
  }
  if (response?.success !== true || !Array.isArray(payload?.data)
    || (payload.totalCount !== undefined && Number(payload.totalCount) !== payload.data.length)) {
    fail('VERSION_UNVERIFIED', target, 'version_list_incomplete');
  }
  return payload.data.map(item => {
    const processId = String(item?.processId ?? item?.id ?? '');
    const version = item?.processVersion ?? item?.version;
    const processVersion = Number(version);
    const returnedCode = item?.processCode ?? item?.code;
    if (!/^[1-9]\d*$/.test(processId)
      || !/^\d+$/.test(String(version)) || !Number.isSafeInteger(processVersion)
      || !item.status || (returnedCode && returnedCode !== target.processCode)) {
      fail('VERSION_UNVERIFIED', target, 'version_identity_mismatch');
    }
    return { processId, processVersion, status: item.status };
  });
}

function currentVersion(response, target) {
  const rows = versionRows(response, target);
  if (rows.length !== 1 || rows[0].status !== 'PUBLISHED') {
    fail('VERSION_UNVERIFIED', target, 'published_version_not_unique');
  }
  const { processId, processVersion } = rows[0];
  return { processId, processVersion };
}

function locateNodes(nodes, wantedId, parents = [], runtime = false) {
  return nodes.flatMap(node => {
    if (!node || typeof node !== 'object') { return []; }
    const id = runtime ? node.nodeId : node.id;
    const children = runtime ? node.childNodes : node.children;
    const matches = id === wantedId ? [{ node, parents }] : [];
    return Array.isArray(children)
      ? matches.concat(locateNodes(children, wantedId, [...parents, id], runtime))
      : matches;
  });
}

function fingerprint(identity, view) {
  const sortedJson = JSON.stringify({ ...identity, view }, (key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) { return value; }
    return Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]));
  });
  return createHash('sha256').update(sortedJson).digest('hex');
}

async function readBaseline(authRef, input, services) {
  const { appType, formUuid, nodeId, fromUserId, toUserId } = input;
  const target = { appType, formUuid };
  const getBinding = services.getProcessCodeFromAppParam;
  const list = services.queryProcessVersions;
  const read = services.getProcessById;
  const processCode = await getBinding(authRef, appType, formUuid);
  if (!processCode) { fail('VERSION_UNVERIFIED', target, 'form_process_binding_missing'); }
  const flow = { ...target, processCode };
  const version = currentVersion(await list(authRef, appType, processCode, 'PUBLISHED', { pageSize: 2 }), flow);
  const identity = { ...flow, ...version };
  const view = extractPlatformView(await read(authRef, identity));
  if (view.bindingForm !== formUuid || (view.processCode && view.processCode !== processCode)) {
    fail('VERSION_UNVERIFIED', identity, 'designer_binding_mismatch');
  }
  if (input.patch) { return planEdit(authRef, identity, view, input.patch, services, fingerprint); }
  const matches = locateNodes(view.schema.children, nodeId);
  if (matches.length !== 1) { fail('NODE_UNVERIFIED', { ...identity, nodeId }, 'node_id_not_unique'); }
  const [{ node, parents }] = matches;
  const rules = node.props?.approverRules;
  if (node.componentName !== 'ApprovalNode' || rules?.type !== 'ext_target_approval'
    || !Array.isArray(rules.approvals) || node.props.multiApproverRules) {
    fail('NODE_UNVERIFIED', { ...identity, nodeId }, 'fixed_member_approval_required');
  }
  const approvals = rules.approvals;
  if (approvals.some(approval => !approval || typeof approval.id !== 'string' || !approval.id
    || (approval.type && approval.type !== 'employee'))) {
    fail('NODE_UNVERIFIED', { ...identity, nodeId }, 'invalid_fixed_members');
  }
  const before = approvals.map(approval => approval.id);
  if (before.filter(id => id === fromUserId).length !== 1
    || (fromUserId !== toUserId && before.includes(toUserId))) {
    fail('NODE_UNVERIFIED', { ...identity, nodeId }, 'source_or_destination_conflict');
  }
  const preview = {
    success: true,
    ...identity,
    node: { id: nodeId, name: resolveLocalizedText(node.props?.name || node.title, nodeId), path: parents },
    before,
    after: before.map(id => id === fromUserId ? toUserId : id),
    changed: fromUserId !== toUserId,
    viewFingerprint: fingerprint(identity, view),
    verificationLevel: 'APPROVER_PREVIEW_VERIFIED',
    remoteWrites: 0,
  };
  return { preview, identity, view, index: before.indexOf(fromUserId), actor: approvals[before.indexOf(fromUserId)] };
}

async function previewApproverChange(authRef, input, overrides = {}) {
  return (await readBaseline(authRef, input, { ...processService, ...overrides })).preview;
}

function patchedView(view, input, index, member) {
  const expected = JSON.parse(JSON.stringify(view));
  const matches = locateNodes(expected.schema.children, input.nodeId);
  if (matches.length !== 1) { fail('NODE_UNVERIFIED', input, 'native_node_not_unique'); }
  const approvals = matches[0].node.props?.approverRules?.approvals;
  if (approvals?.[index]?.id !== input.fromUserId) { fail('NODE_UNVERIFIED', input, 'native_approver_mismatch'); }
  approvals[index] = member;
  return expected;
}

function verifyNativeCompilation(baseline, compiled, input, member) {
  const { identity, view, index } = baseline;
  const expectedView = patchedView(compiled.before.view, input, index, member);
  if (!isDeepStrictEqual(compiled.before.view, view) || !isDeepStrictEqual(compiled.after.view, expectedView)) {
    fail('VERSION_UNVERIFIED', identity, 'native_designer_changed_other_configuration');
  }
  const runtime = JSON.parse(JSON.stringify(compiled.before.runtime));
  const matches = locateNodes(runtime.nodes, input.nodeId, [], true);
  const runtimeNode = matches.length === 1 ? matches[0].node : null;
  if (runtimeNode?.props?.approvals?.[index] !== input.fromUserId) {
    fail('NODE_UNVERIFIED', identity, 'native_runtime_approver_mismatch');
  }
  runtimeNode.props.approvals[index] = input.toUserId;
  if (!isDeepStrictEqual(runtime, compiled.after.runtime)) {
    fail('VERSION_UNVERIFIED', identity, 'native_runtime_changed_other_configuration');
  }
}

function writeUnverified(stage, identity, draft, remoteWrites) {
  return new CliError(t('process_diagnostics.unknown_result'), {
    code: 'PROCESS_APPROVER_WRITE_UNVERIFIED',
    details: { ...identity, draft, stage, remoteWrites, retrySafe: false },
  });
}

async function writeOnce(stage, identity, draft, remoteWrites, write) {
  let reply;
  try { reply = await write(); } catch { throw writeUnverified(stage, identity, draft, remoteWrites); }
  if (reply?.success !== true) {
    if (!reply || reply.__needLogin || reply.__csrfExpired || reply.errorCode === '500') {
      throw writeUnverified(stage, identity, draft, remoteWrites);
    }
    throw new CliError(t('process_change_approver.version_unverified'), {
      code: 'PROCESS_APPROVER_WRITE_REJECTED',
      details: { ...identity, draft, stage, remoteWrites, serverCode: reply.errorCode,
        serverMessage: reply.errorMsg, retrySafe: false },
    });
  }
  return reply.content;
}

async function listAllVersions(authRef, identity, services) {
  const { appType, processCode } = identity;
  return versionRows(await services.queryProcessVersions(authRef, appType, processCode, '', { pageSize: 100 }), identity);
}

function findDraft(versions, processId) {
  const matches = versions.filter(row => row.processId === processId && row.status === 'SAVED');
  return matches.length === 1 ? matches[0] : null;
}

function publishFingerprint(baseline, draft, view) {
  return fingerprint({ ...baseline.identity, baseFingerprint: baseline.preview.viewFingerprint, draft }, view);
}

async function compileChange(authRef, baseline, input, services) {
  const { identity, index, actor } = baseline;
  if (input.patch) {
    const compiled = await services.compileNativeApprover(authRef, identity, { schema: baseline.next.schema })
      .catch(error => fail('VERSION_UNVERIFIED', identity,
        /^[a-z_]+$/.test(error.message) ? error.message : 'native_compilation_failed'));
    verifyEditCompilation(baseline, compiled);
    return compiled;
  }
  const users = (await services.searchUsers({ keyword: input.toUserId, size: 50 }, authRef)).users;
  const user = users.filter(person => String(person.userId) === input.toUserId);
  if (user.length !== 1 || !user[0].userName) { fail('NODE_UNVERIFIED', identity, 'replacement_member_not_found'); }
  const member = { ...actor, id: input.toUserId, label: user[0].userName };
  const compiled = await services.compileNativeApprover(authRef, identity, {
    nodeId: input.nodeId, index, fromUserId: input.fromUserId, member,
  }).catch(error => fail('VERSION_UNVERIFIED', identity,
    /^[a-z_]+$/.test(error.message) ? error.message : 'native_compilation_failed'));
  verifyNativeCompilation(baseline, compiled, input, member);
  return compiled;
}

async function saveApproverChange(authRef, baseline, input, services) {
  const { preview, identity } = baseline;
  if (input.expect !== preview.viewFingerprint) { fail('VERSION_UNVERIFIED', identity, 'preview_expired'); }
  if (!preview.changed) { return preview; }
  const compiled = await compileChange(authRef, baseline, input, services);
  const before = await listAllVersions(authRef, identity, services);
  if ((await readBaseline(authRef, input, services)).preview.viewFingerprint !== preview.viewFingerprint
    || !before.length) {
    fail('VERSION_UNVERIFIED', identity, 'active_version_changed_before_create');
  }
  const latestVersion = Math.max(...before.map(row => row.processVersion));
  const { appType, formUuid, processCode, processId } = identity;
  const created = await writeOnce('create_draft', identity, null, 1, () =>
    services.newDraftProcess(authRef, appType, processCode, formUuid, processId, latestVersion, { oneShot: true }));
  const draftId = String(created?.processId ?? created?.id ?? created ?? '');
  let draft;
  try {
    const versions = await listAllVersions(authRef, identity, services);
    draft = findDraft(versions, draftId);
    if (!draft || draft.processVersion <= latestVersion || before.some(row => row.processId === draftId)
      || !before.every(row => versions.some(current => isDeepStrictEqual(current, row)))
      || (await readBaseline(authRef, input, services)).preview.viewFingerprint !== preview.viewFingerprint) {
      throw new Error('draft_identity_unverified');
    }
    const cloned = extractPlatformView(await services.getProcessById(authRef, { ...identity, ...draft }));
    if (!isDeepStrictEqual(cloned, baseline.view)) { throw new Error('wrong_draft_base'); }
  } catch {
    throw writeUnverified('verify_new_draft', identity, draft || { processId: draftId }, 1);
  }
  await writeOnce('save_draft', identity, draft, 2, () =>
    services.saveProcessById(authRef, appType, formUuid, processCode, draft.processId, draft.processVersion,
      JSON.stringify(compiled.after.runtime), JSON.stringify(compiled.after.view), { oneShot: true }));
  try {
    const versions = await listAllVersions(authRef, identity, services);
    const savedView = extractPlatformView(await services.getProcessById(authRef, { ...identity, ...draft }));
    if (!isDeepStrictEqual(findDraft(versions, draftId), draft) || !isDeepStrictEqual(savedView, compiled.after.view)
      || !before.every(row => versions.some(current => isDeepStrictEqual(current, row)))
      || (await readBaseline(authRef, input, services)).preview.viewFingerprint !== preview.viewFingerprint) {
      throw new Error('saved_draft_not_verified');
    }
    return { ...preview, draft, publishFingerprint: publishFingerprint(baseline, draft, savedView),
      verificationLevel: input.patch ? 'EDIT_DRAFT_VERIFIED' : 'APPROVER_DRAFT_VERIFIED', remoteWrites: 2 };
  } catch {
    throw writeUnverified('verify_draft', identity, draft, 2);
  }
}

function matchesDraft(baseline, input, draftView) {
  if (input.patch) { return isDeepStrictEqual(draftView, baseline.next); }
  const { index, actor } = baseline;
  const member = locateNodes(draftView.schema.children, input.nodeId)[0]?.node.props?.approverRules?.approvals?.[index];
  const comparableMember = { ...actor, id: input.toUserId, label: member?.label };
  return isDeepStrictEqual(member, comparableMember)
    && isDeepStrictEqual(draftView, patchedView(baseline.view, input, index, comparableMember));
}

async function publishApproverChange(authRef, baseline, input, services) {
  const { preview, identity } = baseline;
  const draft = findDraft(await listAllVersions(authRef, identity, services), input.draftId);
  if (!draft) { fail('VERSION_UNVERIFIED', identity, 'draft_not_found'); }
  const draftView = extractPlatformView(await services.getProcessById(authRef, { ...identity, ...draft }));
  if (!preview.changed || !matchesDraft(baseline, input, draftView)
    || input.expect !== publishFingerprint(baseline, draft, draftView)
    || (await readBaseline(authRef, input, services)).preview.viewFingerprint !== preview.viewFingerprint) {
    fail('VERSION_UNVERIFIED', identity, 'draft_or_base_changed_before_publish');
  }
  const { appType, formUuid, processCode } = identity;
  await writeOnce('publish', identity, draft, 1, () =>
    services.publishProcessById(authRef, appType, formUuid, processCode, draft.processId, draft.processVersion,
      { oneShot: true }));
  try {
    const current = currentVersion(await services.queryProcessVersions(authRef, appType, processCode,
      'PUBLISHED', { pageSize: 2 }), identity);
    const publishedView = extractPlatformView(await services.getProcessById(authRef, { ...identity, ...current }));
    if (current.processId !== draft.processId || current.processVersion !== draft.processVersion
      || !isDeepStrictEqual(publishedView, draftView)) {
      throw new Error('published_definition_mismatch');
    }
    return { ...preview, draft: current, published: true, verificationLevel: input.patch ? 'EDIT_PUBLISHED_VERIFIED' : 'APPROVER_PUBLISHED_VERIFIED', remoteWrites: 1 };
  } catch {
    throw writeUnverified('verify_published', identity, draft, 1);
  }
}

async function changeApprover(authRef, input, overrides = {}) {
  const services = { ...processService, compileNativeApprover, searchUsers, inspectProcessFields, ...overrides };
  const baseline = await readBaseline(authRef, input, services);
  if (input.action === 'save') { return saveApproverChange(authRef, baseline, input, services); }
  if (input.action === 'publish') { return publishApproverChange(authRef, baseline, input, services); }
  return baseline.preview;
}

async function run(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log('openyida ' + USAGE);
    return;
  }
  const input = parseArgs(args);
  if (input.action && readManagedContext()) { fail('INVALID_ARGUMENTS', input, 'local_interactive_profile_required'); }
  const output = await changeApprover(createAuthRef(), input);
  console.log(JSON.stringify(output, null, 2));
}

module.exports = { run, USAGE, parseArgs, previewApproverChange, changeApprover, verifyNativeCompilation };
