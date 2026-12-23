'use strict';

const { changeApprover } = require('../lib/process/change-approver');
const { parseArgs } = require('../lib/process/edit');
const { buildConditionRules } = require('../lib/process/services/process-compiler');
const { verifyEditCompilation, planEdit } = require('../lib/process/services/process-edit-plan');

const target = { appType: 'APP_TEST', formUuid: 'FORM-TEST' };
const actor = { kind: 'user', userIds: ['member-a', 'member-b'] };
const approval = { op: 'approver', nodeId: 'a', actor, mode: 'or' };
const change = { op: 'condition', nodeId: 'gt', ruleId: 'amount-rule', value: 0, operator: 'Lesser' };
const remove = { op: 'removeApproval', nodeId: 'b' };
const add = { op: 'insertApprovalAfter', nodeId: 'start', name: '复审', actor: 'originator' };
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const group = buildConditionRules([{ fieldId: 'numberField_amount', op: 'Bigger', value: 1000, componentType: 'NumberField' }]);
  group.rules[0].ruleId = 'amount-rule';
  const node = (id, componentName = 'ApprovalNode') => ({
    id, componentName, props: { name: { zh_CN: '重复名称' }, approverRules: { type: 'ext_target_approval_originator' } },
  });
  const view = { bindingForm: target.formUuid, schema: { componentName: 'CanvasEngine', children: [
    { id: 'start', componentName: 'ApplyNode' },
    { id: 'route', componentName: 'ConditionContainer', children: [
      { id: 'gt', componentName: 'ConditionNode', props: { conditions: { conditions: group, calculate: 'condition' } },
        children: [node('a')] },
      { id: 'default', componentName: 'ConditionNode', props: { isDefault: true } },
    ] },
    node('b'), node('cc', 'CarbonNode'), { id: 'end', componentName: 'EndNode' },
  ] }, formulas: { retain: true } };
  const published = { id: '1', version: 1, code: 'TPROC-1', status: 'PUBLISHED' };
  const draft = { id: '2', version: 2, code: 'TPROC-1', status: 'SAVED' };
  const runtimeNode = (nodeId, nextId, props = {}) => ({ nodeId, type: 'approval', nextId, props, childNodes: [] });
  const runtime = { formulaRules: ['keep'], nodes: [
    { ...runtimeNode('start', ['route']), type: 'apply' },
    { ...runtimeNode('route', ['gt', 'default']), type: 'route', childNodes: [
      { ...runtimeNode('gt', ['a'], { conditions: group }), type: 'condition',
        childNodes: [{ ...runtimeNode('a', ['b'], { approvals: [['originator']] }), approvalType: 'ext_target_approval_originator' }] },
      { ...runtimeNode('default', ['b']), type: 'condition' },
    ] },
    runtimeNode('b', ['cc']), { ...runtimeNode('cc', ['end'], { params: [{ key: 'receiver', value: {} }] }), type: 'carbon' },
    { ...runtimeNode('end', []), type: 'finish' },
  ] };
  let active = published;
  let saved = view;
  const versions = [published];
  const services = {
    getProcessCodeFromAppParam: async () => published.code,
    getProcessById: async (_, { processId }) => ({ success: true, content: processId === draft.id ? saved : view }),
    queryProcessVersions: async (_, app, code, status) => ({ success: true, content: { data: status ? [active] : versions } }),
    searchUsers: async ({ keyword }) => ({ users: [{ userId: keyword, userName: '测试成员' }] }),
    inspectProcessFields: async () => ({ processCode: published.code, designerVerified: true,
      fields: [{ fieldId: 'numberField_amount', componentName: 'NumberField' }] }),
    newDraftProcess: jest.fn(async () => { versions.push(draft); return { success: true, content: draft.id }; }),
    saveProcessById: jest.fn(async (_, app, form, code, id, ver, run, data) => {
      saved = JSON.parse(data);
      return { success: true };
    }),
    publishProcessById: jest.fn(async () => { active = { ...draft, status: 'PUBLISHED' }; return { success: true }; }),
    compileNativeApprover: jest.fn(async (_, identity, { schema }) => {
      const after = clone(runtime);
      const condition = after.nodes[1].childNodes[0];
      condition.props.conditions = schema.children[1].children[0].props.conditions.conditions;
      return { before: { view, runtime }, after: { view: { ...view, schema }, runtime: after } };
    }),
  };
  const run = (patch, options) => changeApprover({}, { ...target, patch, ...options }, services);
  const plan = patch => planEdit({}, { ...target, processCode: published.code }, view, patch, services, () => 'abcdefgh');
  return { services, run, plan, view, runtime, readDraft: () => saved };
}

test('inspects exact node paths and rule IDs without publishing', async () => {
  const { run, services } = fixture();
  const result = await run([]);
  expect(result.nodes).toContainEqual(expect.objectContaining({ nodeId: 'a', path: ['route', 'gt'] }));
  expect(result.nodes.find(n => n.nodeId === 'gt').rules[0]).toMatchObject({ value: 1000, ruleId: 'amount-rule' });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
});

test('preview, save and publish preserve the active version until confirmed and retain other nodes', async () => {
  const { run, view, services } = fixture();
  const original = clone(view);
  const preview = await run([change]);
  const result = await run([change], { action: 'save', expect: preview.viewFingerprint });
  expect(result).toMatchObject({ verificationLevel: 'EDIT_DRAFT_VERIFIED', remoteWrites: 2 });
  expect(result.changes[0].after.rules[0]).toMatchObject({ value: 0, op: 'Lesser' });
  expect(view).toEqual(original);
  expect(services.publishProcessById).not.toHaveBeenCalled();
  const output = await run([change], { action: 'publish', draftId: '2', expect: result.publishFingerprint });
  expect(output).toMatchObject({ verificationLevel: 'EDIT_PUBLISHED_VERIFIED', published: true, remoteWrites: 1 });
});

test('rejects changes to the patch, active version or saved draft', async () => {
  const { run, services, view, readDraft } = fixture();
  const preview = await run([change]);
  const save = { action: 'save', expect: preview.viewFingerprint };
  await expect(run([{ ...change, value: 501 }], save)).rejects.toMatchObject({ details: { reason: 'preview_expired' } });
  view.formulas.retain = false;
  await expect(run([change], save)).rejects.toMatchObject({ details: { reason: 'preview_expired' } });
  view.formulas.retain = true;
  expect(services.newDraftProcess).not.toHaveBeenCalled();
  const draft = await run([change], save);
  readDraft().formulas.retain = false;
  await expect(run([change], { action: 'publish', draftId: '2', expect: draft.publishFingerprint }))
    .rejects.toMatchObject({ details: { reason: 'draft_or_base_changed_before_publish' } });
  expect(services.publishProcessById).not.toHaveBeenCalled();
});

test('covers insertion, removal, actor, CC, nested rule and native runtime checks', async () => {
  const { plan, view, runtime } = fixture();
  const baseline = await plan([add, remove, approval, change, { op: 'carbon', nodeId: 'cc', actor }]);
  const nodes = baseline.next.schema.children;
  expect(nodes.map(node => node.id)).toEqual(['start', 'node_ocabcdefgh', 'route', 'cc', 'end']);
  const next = clone(runtime);
  const [start, route, , cc] = next.nodes;
  const [gt, fallback] = route.childNodes;
  const child = gt.childNodes[0];
  child.approvalType = 'ext_target_approval';
  child.props = { approvals: actor.userIds, multiApprove: 'or' };
  child.nextId = fallback.nextId = ['cc'];
  gt.props.conditions = nodes[2].children[0].props.conditions.conditions;
  cc.approvalType = 'ext_target_approval';
  cc.props.params[0].value = { type: 'NORMAL', value: actor.userIds };
  start.nextId = ['node_ocabcdefgh'];
  next.nodes.splice(2, 1);
  next.nodes.splice(1, 0, { nodeId: 'node_ocabcdefgh', type: 'approval', approvalType: 'ext_target_approval_originator',
    name: nodes[1].props.name, props: { approvals: [['originator']], actions: nodes[1].props.actions.normalActions,
      routeRule: nodes[1].props.routeRule }, nextId: ['route'] });
  const compiled = { before: { runtime, view }, after: { runtime: next, view: baseline.next } };
  expect(() => verifyEditCompilation(baseline, compiled)).not.toThrow();
  fallback.nextId = ['end'];
  expect(() => verifyEditCompilation(baseline, compiled)).toThrow();
  fallback.nextId = ['cc'];
  child.props.approvals = ['another'];
  expect(() => verifyEditCompilation(baseline, compiled)).toThrow();
});

test('multi-approval mode edit retains other groups and verifies native mode', async () => {
  const { plan, view, runtime } = fixture();
  const b = view.schema.children[2];
  b.componentName = 'MultiApprovalNode';
  b.props.multiApproverRules = { approvalType_multi: 'all', multiRules: [{ group: 'retain' }] };
  const baseline = await plan([{ op: 'mode', nodeId: 'b', mode: 'or' }]);
  const after = clone(runtime);
  const compiled = { before: { view, runtime }, after: { view: baseline.next, runtime: after } };
  expect(() => verifyEditCompilation(baseline, compiled)).toThrow();
  after.nodes[2].props.multiApprove = 'or';
  expect(() => verifyEditCompilation(baseline, compiled)).not.toThrow();
  expect(baseline.next.schema.children[2].props.multiApproverRules.multiRules).toEqual([{ group: 'retain' }]);
});

test.each([
  [change, change], [{ ...change, value: '500' }], [{ ...change, nodeId: 'default' }], [{ ...change, ruleId: 'other' }],
  [{ ...change, operator: 'custom' }], [{ ...approval, actor: { kind: 'user', userIds: ['x', 'x'] } }],
  [{ ...approval, actor: { kind: 'directLeader', level: 0 } }], [{ ...approval, injected: true }],
  [{ ...remove, nodeId: 'start' }], [{ ...remove, nodeId: 'missing' }], [remove, { ...remove, nodeId: 'a' }],
  [{ ...add, nodeId: 'end' }], [{ ...approval, mode: 'unknown' }],
].map(patch => [patch]))('invalid or unsafe patch %# is rejected before writes', async patch => {
  const { run, services } = fixture();
  await expect(run(patch)).rejects.toMatchObject({ code: 'PROCESS_EDIT_INVALID' });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
});

test('unresolved references and missing directory members block the edit', async () => {
  const { run, view, services } = fixture();
  view.formulas.route = 'b';
  await expect(run([remove])).rejects.toMatchObject({ details: { reason: 'node_still_referenced' } });
  services.searchUsers = async () => ({ users: [] });
  await expect(run([approval])).rejects.toMatchObject({ details: { reason: 'member_unverified' } });
});

test('save timeouts do not retry or publish', async () => {
  const { run, services } = fixture();
  services.saveProcessById.mockRejectedValueOnce(new Error('lost reply'));
  const preview = await run([change]);
  await expect(run([change], { action: 'save', expect: preview.viewFingerprint }))
    .rejects.toMatchObject({ details: { retrySafe: false, remoteWrites: 2 } });
  expect(services.saveProcessById).toHaveBeenCalledTimes(1);
  expect(services.publishProcessById).not.toHaveBeenCalled();
});

test('requires a specific mode, file and fingerprint for writes', () => {
  const args = [target.appType, target.formUuid];
  expect(parseArgs([...args, '--dry-run'])).toMatchObject({ patch: [] });
  expect(() => parseArgs([...args, '--save'])).toThrow();
  expect(() => parseArgs([...args, '--dry-run', '--publish', '1'])).toThrow();
  expect(() => parseArgs([...args, '--dry-run', '--dry-run'])).toThrow();
});

test('no-op threshold edits do not create drafts and preview hashes cannot cross accounts', async () => {
  const { services } = fixture();
  const input = { ...target, patch: [{ ...change, operator: 'Bigger', value: 1000 }] };
  const source = { userId: 'member-a', corpId: 'tenant' };
  const preview = await changeApprover(source, input, services);
  expect(preview.changed).toBe(false);
  const save = { ...input, action: 'save', expect: preview.viewFingerprint };
  await expect(changeApprover(source, save, services)).resolves.toMatchObject({ remoteWrites: 0, changed: false });
  await expect(changeApprover({ ...source, userId: 'member-b' }, save, services))
    .rejects.toMatchObject({ details: { reason: 'preview_expired' } });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
});

test.each(['directLeader', 'deptLeader'])('plans %s with correct native supervisor level', async kind => {
  const { plan } = fixture();
  const result = await plan([{ op: 'approver', nodeId: 'b', actor: { kind, level: 2 } }]);
  expect(result.actors.get('b').processProps.reportLevel).toBe(2);
  expect(result.preview.changes[0].after.level).toBe('2');
});

test('invalid designer verification, wrong field or stale business definition blocks saving', async () => {
  const { run, services } = fixture();
  services.inspectProcessFields = jest.fn()
    .mockResolvedValueOnce({ designerVerified: false })
    .mockResolvedValueOnce({ designerVerified: true, processCode: 'TPROC-1', fields: [] });
  await expect(run([change])).rejects.toMatchObject({ details: { reason: 'fields_unverified' } });
  await expect(run([change])).rejects.toMatchObject({ details: { reason: 'rule_or_field_unverified' } });
  expect(services.newDraftProcess).not.toHaveBeenCalled();
});
