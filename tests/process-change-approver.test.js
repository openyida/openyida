'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { parseArgs, previewApproverChange, changeApprover } = require('../lib/process/change-approver');
const { decodeSave } = require('../lib/process/services/process-native-compiler');

const target = { appType: 'APP_FIXTURE', formUuid: 'FORM_FIXTURE' };
const targetNode = { nodeId: 'finance-right', fromUserId: '0001', toUserId: '0003' };
const input = { ...target, ...targetNode };

function approval(id, memberIds = ['0001']) {
  return {
    id,
    componentName: 'ApprovalNode',
    props: {
      name: { zh_CN: '财务审核' },
      approverRules: {
        type: 'ext_target_approval',
        approvals: memberIds.map(userId => ({ id: userId, label: userId, type: 'employee' })),
      },
    },
  };
}

function serviceFixture() {
  const node = approval('finance-right', ['0001', '0002']);
  const view = {
    bindingForm: target.formUuid,
    schema: { componentName: 'CanvasEngine', children: [
      approval('finance-left'),
      { id: 'route', componentName: 'ConditionContainer', children: [
        { id: 'branch', componentName: 'ConditionNode', children: [node] },
      ] },
    ] },
  };
  const version = { id: '4200', version: '0', code: 'TPROC_FIXTURE', status: 'PUBLISHED' };
  const versions = { data: [version] };
  const services = {
    getProcessCodeFromAppParam: jest.fn().mockResolvedValue(version.code),
    queryProcessVersions: jest.fn().mockResolvedValue({ success: true, content: versions }),
    getProcessById: jest.fn().mockImplementation(async () => ({ success: true, content: JSON.stringify(view) })),
  };
  return { view, node, version, versions, services };
}

test('links V0 and previews only the selected nested node with a duplicate display name', async () => {
  const { view, services } = serviceFixture();
  const original = JSON.stringify(view);
  const output = await previewApproverChange({}, input, services);
  expect(output).toMatchObject({
    success: true,
    ...target,
    processCode: 'TPROC_FIXTURE',
    processId: '4200',
    processVersion: 0,
    node: { id: 'finance-right', name: '财务审核', path: ['route', 'branch'] },
    before: ['0001', '0002'],
    after: ['0003', '0002'],
    changed: true,
    remoteWrites: 0,
  });
  expect(output.viewFingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(services.getProcessById).toHaveBeenCalledWith({}, {
    ...target, processCode: 'TPROC_FIXTURE', processId: '4200', processVersion: 0,
  });
  expect(JSON.stringify(view)).toBe(original);
});

test('refuses an ambiguous published version before requesting a canvas', async () => {
  const { version, versions, services } = serviceFixture();
  versions.data.push({ ...version, id: '4201' });
  await expect(previewApproverChange({}, input, services)).rejects.toMatchObject({
    code: 'PROCESS_APPROVER_VERSION_UNVERIFIED',
    details: { reason: 'published_version_not_unique', remoteWrites: 0 },
  });
  expect(services.getProcessById).not.toHaveBeenCalled();
});

test('refuses a mismatched form and an ambiguous ID', async () => {
  const { view, services } = serviceFixture();
  view.bindingForm = 'OTHER_FORM';
  await expect(previewApproverChange({}, input, services)).rejects.toMatchObject({
    code: 'PROCESS_APPROVER_VERSION_UNVERIFIED',
    details: { reason: 'designer_binding_mismatch', remoteWrites: 0 },
  });
  view.bindingForm = target.formUuid;
  view.schema.children.push(approval(targetNode.nodeId));
  await expect(previewApproverChange({}, input, services)).rejects.toMatchObject({
    code: 'PROCESS_APPROVER_NODE_UNVERIFIED',
    details: { reason: 'node_id_not_unique', remoteWrites: 0 },
  });
});

test('handles a no-op and rejects an already assigned replacement or a dynamic approver', async () => {
  const { node, services } = serviceFixture();
  await expect(previewApproverChange({}, { ...input, toUserId: '0001' }, services)).resolves.toMatchObject({
    changed: false, before: ['0001', '0002'], after: ['0001', '0002'], remoteWrites: 0,
  });
  await expect(previewApproverChange({}, { ...input, toUserId: '0002' }, services)).rejects.toMatchObject({
    details: { reason: 'source_or_destination_conflict', remoteWrites: 0 },
  });
  node.props.approverRules.type = 'ext_target_approval_originator';
  await expect(previewApproverChange({}, input, services)).rejects.toMatchObject({
    details: { reason: 'fixed_member_approval_required', remoteWrites: 0 },
  });
});

function writeFixture() {
  const { view, version, services } = serviceFixture();
  const draft = { ...version, id: '4201', version: '1', status: 'SAVED' };
  const after = JSON.parse(JSON.stringify(view));
  after.schema.children[1].children[0].children[0].props.approverRules.approvals[0] = {
    id: '0003', label: '测试审批人', type: 'employee',
  };
  const runtime = { nodes: [{ nodeId: 'route', childNodes: [
    { nodeId: targetNode.nodeId, props: { approvals: ['0001', '0002'] } },
  ] }], formulaRules: { keep: [] } };
  const patchedRuntime = JSON.parse(JSON.stringify(runtime));
  patchedRuntime.nodes[0].childNodes[0].props.approvals[0] = '0003';
  let savedView = view;
  let created = false;
  let published = false;
  Object.assign(services, {
    queryProcessVersions: jest.fn(async (auth, appType, code, status) => ({
      success: true, content: { data: status === 'PUBLISHED'
        ? [published ? { ...draft, status: 'PUBLISHED' } : version]
        : [version, ...(created ? [draft] : [])] },
    })),
    getProcessById: jest.fn(async (auth, version) => ({
      success: true, content: version.processId === draft.id ? savedView : view,
    })),
    searchUsers: jest.fn(async () => ({ users: [{ userId: '0003', userName: '测试审批人' }] })),
    compileNativeApprover: jest.fn(async () => ({
      before: { runtime, view },
      after: { runtime: patchedRuntime, view: after },
    })),
    newDraftProcess: jest.fn(async () => { created = true; return { success: true, content: draft.id }; }),
    saveProcessById: jest.fn(async (auth, appType, form, code, id, version, runtime, view) => {
      savedView = JSON.parse(view);
      return { success: true };
    }),
    publishProcessById: jest.fn(async () => { published = true; return { success: true }; }),
  });
  return { services, patchedRuntime, draft, after };
}

test('compiles, creates, and verifies a new draft, then publishes its exact confirmed version', async () => {
  const { services, patchedRuntime, after, draft } = writeFixture();
  const { viewFingerprint } = await previewApproverChange({}, input, services);
  const saved = await changeApprover({}, { ...input, action: 'save', expect: viewFingerprint }, services);
  expect(saved).toMatchObject({ verificationLevel: 'APPROVER_DRAFT_VERIFIED', remoteWrites: 2 });
  expect(services.saveProcessById).toHaveBeenCalledWith({}, target.appType, target.formUuid, 'TPROC_FIXTURE',
    draft.id, 1, JSON.stringify(patchedRuntime), JSON.stringify(after), { oneShot: true });
  expect(services.publishProcessById).not.toHaveBeenCalled();

  const published = await changeApprover({}, { ...input, action: 'publish',
    draftId: draft.id, expect: saved.publishFingerprint }, services);
  expect(published).toMatchObject({ verificationLevel: 'APPROVER_PUBLISHED_VERIFIED', published: true });
  expect(services.publishProcessById).toHaveBeenCalledWith({}, target.appType, target.formUuid, 'TPROC_FIXTURE',
    draft.id, 1, { oneShot: true });
});

test('refuses unexpected native differences before creating a draft', async () => {
  const { services, patchedRuntime } = writeFixture();
  patchedRuntime.formulaRules.keep = ['unexpected change'];
  const { viewFingerprint } = await previewApproverChange({}, input, services);
  await expect(changeApprover({}, { ...input, action: 'save', expect: viewFingerprint }, services))
    .rejects.toMatchObject({ details: { reason: 'native_runtime_changed_other_configuration', remoteWrites: 0 } });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
});

test('an ambiguous save result retains the draft reference and never publishes', async () => {
  const { services } = writeFixture();
  services.saveProcessById.mockRejectedValue(new Error('request failed'));
  const { viewFingerprint } = await previewApproverChange({}, input, services);
  await expect(changeApprover({}, { ...input, action: 'save', expect: viewFingerprint }, services))
    .rejects.toMatchObject({ code: 'PROCESS_APPROVER_WRITE_UNVERIFIED',
      details: { stage: 'save_draft', draft: { processId: '4201' }, retrySafe: false } });
  expect(services.newDraftProcess).toHaveBeenCalledTimes(1);
  expect(services.saveProcessById).toHaveBeenCalledTimes(1);
  expect(services.publishProcessById).not.toHaveBeenCalled();
});

test('rejects an old preview or a tampered publication fingerprint before writes', async () => {
  const { services, draft } = writeFixture();
  const { viewFingerprint } = await previewApproverChange({}, input, services);
  await expect(changeApprover({}, { ...input, action: 'save', expect: '0'.repeat(64) }, services))
    .rejects.toMatchObject({ details: { reason: 'preview_expired', remoteWrites: 0 } });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
  await changeApprover({}, { ...input, action: 'save', expect: viewFingerprint }, services);
  await expect(changeApprover({}, { ...input, action: 'publish', draftId: draft.id, expect: '0'.repeat(64) }, services))
    .rejects.toMatchObject({ details: { reason: 'draft_or_base_changed_before_publish', remoteWrites: 0 } });
  expect(services.publishProcessById).not.toHaveBeenCalled();
});

test('accepts the original V0 save envelope only when it identifies the exact version', () => {
  const identity = { formUuid: target.formUuid, processCode: 'TPROC_FIXTURE', processId: '4200', processVersion: 0 };
  const payload = new URLSearchParams({ formUuid: identity.formUuid, processCode: identity.processCode,
    processId: identity.processId, processVersion: '0',
    json: '{"nodes":[]}', viewJson: JSON.stringify({ bindingForm: target.formUuid, schema: { children: [] } }),
  });
  expect(decodeSave({ postData: payload.toString() }, identity).runtime.nodes).toEqual([]);
  payload.delete('processVersion');
  expect(() => decodeSave({ postData: payload.toString() }, identity)).toThrow('designer_save_identity_mismatch');
});

test('registers the CLI and requires explicit preview before resolving auth', () => {
  const args = [target.appType, target.formUuid, targetNode.nodeId, '--from', '0001', '--to', '0003'];
  expect(parseArgs([...args, '--dry-run', '--json'])).toEqual(input);
  expect(() => parseArgs([...args, '--from', '0001', '--dry-run'])).toThrow();
  const result = spawnSync(process.execPath, [
    path.resolve(__dirname, '../bin/yida.js'), 'process', 'change-approver', ...args, '--json',
  ], {
    encoding: 'utf8',
    env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1' },
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr || result.stdout).toContain('PROCESS_APPROVER_INVALID_ARGUMENTS');
});
