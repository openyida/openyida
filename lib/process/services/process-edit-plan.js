'use strict';

const { isDeepStrictEqual } = require('node:util');
const { CliError } = require('../../core/cli-error');
const { t } = require('../../core/i18n');
const { buildApproverConfig, buildApprovalNode, buildConditionRules } = require('./process-compiler');

function invalid(reason, nodeId) {
  throw new CliError(t('process_change_approver.edit_invalid'), {
    code: 'PROCESS_EDIT_INVALID', details: { reason, nodeId, remoteWrites: 0 },
  });
}

function checkKeys(object, keys) {
  if (!object || typeof object !== 'object' || Array.isArray(object)
      || Object.keys(object).some(k => !keys.includes(k))) { invalid('invalid_patch_keys'); }
}

function text(value) {
  return typeof value === 'string' && !!value.trim() && value.trim() === value;
}

function indexNodes(children, index = new Map(), path = []) {
  if (!Array.isArray(children)) { invalid('invalid_children'); }
  for (const node of children) {
    if (!text(node?.id) || index.has(node.id)) { invalid('missing_or_duplicate_node_id'); }
    index.set(node.id, { node, path, siblings: children });
    if (node.children) { indexNodes(node.children, index, [...path, node.id]); }
  }
  return index;
}

function summarize(node, path) {
  const props = node.props || {};
  const rule = props.approverRules;
  const conditions = props.conditions?.conditions;
  return {
    nodeId: node.id, path, type: node.componentName, name: props.name?.zh_CN || props.name,
    ...(Array.isArray(conditions?.rules) ? { logic: conditions.condition, rules: conditions.rules.map(item => ({
      ruleId: item.ruleId, fieldId: item.id, op: item.opCode, value: item.value,
    })) } : {}),
    ...(rule ? { actorType: rule.type, userIds: Array.isArray(rule.approvals) ? rule.approvals.map(item => item?.id) : undefined,
      mode: rule.multiApproverType || rule['approvalType_' + rule.type],
      level: rule.supervisorLevel || rule.directSupervisorLevel } : {}),
    ...(props.multiApproverRules ? { mode: props.multiApproverRules.approvalType_multi } : {}),
  };
}

async function resolveActor(actor, services, authRef, carbon) {
  if (actor === 'originator') { return { kind: 'originator' }; }
  if (actor?.kind === 'user') {
    checkKeys(actor, ['kind', 'userIds']);
    const ids = actor.userIds;
    if (!Array.isArray(ids) || !ids.length || !ids.every(text) || new Set(ids).size !== ids.length) {
      invalid('unique_member_ids_required');
    }
    const users = [];
    for (const id of ids) {
      const response = await services.searchUsers({ keyword: id, size: 50 }, authRef);
      const matches = response.users.filter(user => String(user.userId) === id);
      if (matches.length !== 1 || !text(matches[0].userName)) { invalid('member_unverified'); }
      users.push({ id, label: matches[0].userName });
    }
    return { kind: 'user', users };
  }
  checkKeys(actor, ['kind', 'level']);
  if (carbon || !['directLeader', 'deptLeader'].includes(actor.kind)
    || !Number.isSafeInteger(actor.level) || actor.level < 1) { invalid('invalid_actor'); }
  return actor;
}

function changeCondition(node, op, fields) {
  checkKeys(op, ['op', 'nodeId', 'ruleId', 'operator', 'value']);
  const wrapper = node.props?.conditions;
  const group = wrapper?.conditions;
  if (node.componentName !== 'ConditionNode' || node.props.isDefault || wrapper?.isDefault
    || wrapper?.calculate !== 'condition' || !Array.isArray(group?.rules) || !text(op.ruleId)) {
    invalid('literal_condition_required', op.nodeId);
  }
  const matches = group.rules.filter(r => r.ruleId === op.ruleId);
  const rule = matches[0];
  if (matches.length !== 1 || rule.ruleType !== 'rule_text' || rule.valueType !== 'literal'
    || rule.extValue !== 'value' || !fields.some(f => f.fieldId === rule.id && f.componentName === rule.componentType)) {
    invalid('rule_or_field_unverified', op.nodeId);
  }
  const numeric = rule.componentType === 'NumberField';
  const allowed = numeric ? ['Equal', 'NotEqual', 'Bigger', 'BiggerOrEqual', 'Lesser', 'LesserOrEqual']
    : ['Equal', 'NotEqual', 'Contains', 'NotContain'];
  const operator = op.operator ?? rule.opCode;
  if (!allowed.includes(operator) || (numeric ? !Number.isFinite(op.value)
    : rule.componentType !== 'TextField' || !text(op.value))) { invalid('literal_type_or_operator_mismatch', op.nodeId); }
  const next = buildConditionRules([{ op: operator, value: op.value }]).rules[0];
  Object.assign(rule, { op: next.op, opCode: next.opCode, value: op.value, ruleValue: op.value });
}

function setMode(node, mode) {
  const props = node.props || {};
  if (!['all', 'or'].includes(mode)) { invalid('invalid_approval_mode', node.id); }
  if (node.componentName === 'MultiApprovalNode' && props.multiApproverRules) {
    props.multiApproverRules.approvalType_multi = mode;
  } else if (node.componentName === 'ApprovalNode' && props.approverRules?.type === 'ext_target_approval') {
    props.approverRules.multiApproverType = mode;
    props.approverRules.approvalType_ext_target_approval = mode;
  } else { invalid('unsupported_mode_target', node.id); }
}

async function applyChange(entry, op, context) {
  const { node, siblings } = entry;
  const { services, authRef, fields, newId, actors } = context;
  const id = node.id;
  if (op.op === 'condition') {
    changeCondition(node, op, fields);
  } else if (op.op === 'mode') {
    checkKeys(op, ['op', 'nodeId', 'mode']);
    setMode(node, op.mode);
  } else if (op.op === 'removeApproval') {
    checkKeys(op, ['op', 'nodeId']);
    if (node.componentName !== 'ApprovalNode' || node.children?.length) { invalid('not_a_leaf_approval', id); }
    siblings.splice(siblings.indexOf(node), 1);
    return null;
  } else if (op.op === 'insertApprovalAfter') {
    checkKeys(op, ['op', 'nodeId', 'name', 'actor', 'mode']);
    if (!['ApplyNode', 'ApprovalNode', 'CarbonNode', 'OperatorNode'].includes(node.componentName)
      || !text(op.name)) { invalid('invalid_insertion', id); }
    const approver = await resolveActor(op.actor, services, authRef, false);
    if (Object.hasOwn(op, 'mode')) { approver.approvalMode = op.mode; }
    actors.set(newId, buildApproverConfig({ type: 'approval', approver }));
    const added = buildApprovalNode({ _nodeId: newId, name: op.name, type: 'approval', approver }, '', {}).viewNode;
    if (Object.hasOwn(op, 'mode')) { setMode(added, op.mode); }
    siblings.splice(siblings.indexOf(node) + 1, 0, added);
    return added;
  } else if (op.op === 'approver' || op.op === 'carbon') {
    const carbon = op.op === 'carbon';
    checkKeys(op, carbon ? ['op', 'nodeId', 'actor'] : ['op', 'nodeId', 'actor', 'mode']);
    const current = node.props?.approverRules;
    if (node.componentName !== (carbon ? 'CarbonNode' : 'ApprovalNode') || !current || node.props.multiApproverRules
      || !['ext_target_approval', 'ext_target_approval_originator', 'ext_target_direct_leader',
        'ext_target_dept_leader'].includes(current.type)) { invalid('actor_target_mismatch', id); }
    const actor = await resolveActor(op.actor, services, authRef, carbon);
    const mode = op.mode || current.multiApproverType || current['approvalType_' + current.type] || 'all';
    const config = buildApproverConfig({ type: carbon ? 'carbon' : 'approval',
      approver: { ...actor, approvalMode: mode } });
    actors.set(id, config);
    node.props.approverRules = config.approverRules;
    if (Object.hasOwn(op, 'mode')) { setMode(node, op.mode); }
  } else {
    invalid('unknown_operation', id);
  }
  return node;
}

async function planEdit(authRef, identity, view, patch, services, fingerprint) {
  const next = JSON.parse(JSON.stringify(view));
  const index = indexNodes(next.schema.children);
  const preview = { success: true, ...identity, remoteWrites: 0, verificationLevel: 'EDIT_PREVIEW_VERIFIED',
    changes: [] };
  if (!patch.length) {
    preview.nodes = Array.from(index.values(), ({ node, path }) => summarize(node, path));
  }
  let fields;
  if (patch.some(op => op?.op === 'condition')) {
    const inspection = await services.inspectProcessFields(authRef, identity);
    if (!inspection.designerVerified || inspection.processCode !== identity.processCode) { invalid('fields_unverified'); }
    fields = inspection.fields;
  }
  const actors = new Map();
  const visited = new Set();
  for (const op of patch) {
    const entry = index.get(op?.nodeId);
    if (!entry || visited.has(op.nodeId)) { invalid('unknown_or_duplicate_target', op?.nodeId); }
    visited.add(op.nodeId);
    const newId = op.op === 'insertApprovalAfter' ? 'node_oc' + fingerprint({ ...identity, op }, view).slice(0, 16) : null;
    const before = summarize(entry.node, entry.path);
    const after = await applyChange(entry, op, { services, authRef, fields, newId, actors });
    preview.changes.push({ op: op.op, before, after: after && summarize(after, entry.path) });
  }
  const resultIndex = indexNodes(next.schema.children);
  if (patch.some(op => op.op === 'removeApproval')) {
    if (![...resultIndex.values()].some(({ node }) => ['ApprovalNode', 'MultiApprovalNode'].includes(node.componentName))) {
      invalid('last_approval');
    }
    for (const op of patch.filter(item => item.op === 'removeApproval')) {
      if (JSON.stringify(next).includes(JSON.stringify(op.nodeId))) { invalid('node_still_referenced', op.nodeId); }
    }
  }
  preview.changed = !isDeepStrictEqual(view, next);
  // A preview is valid only for this user, tenant, published revision and resolved changes.
  const subject = { origin: authRef.baseUrl, corpId: authRef.corpId, userId: authRef.userId };
  preview.viewFingerprint = fingerprint({ ...identity, subject, patch, planned: next }, view);
  return { identity, view, next, preview, actors };
}

// Check both native compilations independently of the designer view. Collapse
// inserted/removed leaf approvals to compare the original edges and node order.
function runtimeIndex(nodes, index = new Map()) {
  for (const node of nodes) {
    if (!text(node.nodeId) || index.has(node.nodeId)) { invalid('runtime_node_not_unique'); }
    index.set(node.nodeId, { node, siblings: nodes });
    runtimeIndex(node.childNodes || [], index);
  }
  return index;
}

function collapse(index, id) {
  const { node, siblings } = index.get(id);
  if (node.type !== 'approval' || node.childNodes?.length || node.nextId?.length !== 1) {
    invalid('runtime_approval_not_linear', id);
  }
  let inbound = 0;
  for (const entry of index.values()) {
    if (entry.node.nextId?.includes(id)) {
      inbound++;
      entry.node.nextId = entry.node.nextId.map(next => next === id ? node.nextId[0] : next);
    }
  }
  if (!inbound) { invalid('runtime_approval_unreachable', id); }
  siblings.splice(siblings.indexOf(node), 1);
  index.delete(id);
}

function checkActor(node, config) {
  if (node.approvalType !== config.approvalType) { invalid('runtime_actor_type', node.nodeId); }
  if (node.type === 'carbon') {
    if (!Array.isArray(node.props.params)) { invalid('runtime_receiver', node.nodeId); }
    const receivers = node.props.params.filter(item => item.key === 'receiver');
    if (receivers.length !== 1 || !isDeepStrictEqual(receivers[0].value, config.carbonReceiver)) {
      invalid('runtime_receiver', node.nodeId);
    }
  } else if (node.type !== 'approval' || !isDeepStrictEqual(node.props.approvals, config.approvals)
    || Object.entries(config.processProps).some(([key, value]) => !isDeepStrictEqual(node.props[key], value))) {
    invalid('runtime_actor', node.nodeId);
  }
}

function clearActor(node) {
  delete node.approvalType;
  if (node.type === 'carbon') {
    node.props.params = node.props.params.filter(item => item.key !== 'receiver');
  } else {
    const props = node.props;
    delete props.approvals;
    delete props.multiApprove;
    delete props.key;
    delete props.userIdVar;
    delete props.reportLevel;
    delete props.ignoreNoLeaderDept;
    delete props.needLeaderReplace;
    delete props.needDeptLeaderReplace;
  }
}

function verifyEditCompilation(baseline, { before, after }) {
  if (!isDeepStrictEqual(before.view, baseline.view) || !isDeepStrictEqual(after.view, baseline.next)) {
    invalid('native_designer_mismatch');
  }
  const prior = JSON.parse(JSON.stringify(before.runtime));
  const updated = JSON.parse(JSON.stringify(after.runtime));
  const oldIndex = runtimeIndex(prior.nodes);
  const index = runtimeIndex(updated.nodes);
  const view = indexNodes(after.view.schema.children);
  for (const change of baseline.preview.changes) {
    const id = change.before.nodeId;
    const source = oldIndex.get(id)?.node;
    const target = index.get(change.after?.nodeId)?.node;
    if (!source || (change.after && !target)) { invalid('runtime_node_missing', id); }
    if (change.op === 'removeApproval') {
      if (index.has(id)) { invalid('runtime_removal_mismatch', id); }
      collapse(oldIndex, id);
    } else if (change.op === 'insertApprovalAfter') {
      if (!isDeepStrictEqual(index.get(id)?.node.nextId, [target.nodeId])) { invalid('runtime_insertion_mismatch', id); }
      const expected = view.get(target.nodeId).node.props;
      const actions = expected.actions.normalActions.map(action => action.action);
      if (!isDeepStrictEqual(target.name, expected.name) || !isDeepStrictEqual(target.props.routeRule, expected.routeRule)
        || !isDeepStrictEqual(target.props.actions?.map(action => action.action), actions)) {
        invalid('runtime_inserted_node_mismatch', target.nodeId);
      }
      checkActor(target, baseline.actors.get(target.nodeId));
      collapse(index, target.nodeId);
    } else if (change.op === 'mode') {
      if (target.props.multiApprove !== change.after.mode) { invalid('runtime_mode', id); }
      source.props.multiApprove = change.after.mode;
    } else if (change.op === 'condition') {
      source.props.conditions = view.get(id).node.props.conditions.conditions;
    } else {
      if (target.type !== (change.op === 'carbon' ? 'carbon' : 'approval')) { invalid('runtime_target_type', id); }
      checkActor(target, baseline.actors.get(id));
      clearActor(source);
      clearActor(target);
    }
  }
  if (!isDeepStrictEqual(prior, updated)) { invalid('native_runtime_mismatch'); }
}

module.exports = { invalid, planEdit, verifyEditCompilation };
