'use strict';

const { buildProcessDraftNodes, ProcessCompilerError } = require('./services/process-compiler');

const ACTOR_FIELD = {
  approval: 'approver',
  multiApproval: 'approver',
  operator: 'executor',
  carbon: 'receiver',
};
const NATIVE_ACTOR_NODES = {
  ApprovalNode: 'approval',
  MultiApprovalNode: 'multiApproval',
  OperatorNode: 'operator',
  CarbonNode: 'carbon',
};
const APPROVAL_MODES = ['all', 'or', 'oneByOne'];
const APPROVER_FIELDS = {
  originator: [],
  user: ['users'],
  role: ['roles'],
  deptLeader: ['source', 'level', 'needLeaderReplace', 'ignoreNoLeaderDept'],
  directLeader: ['source', 'level', 'needDeptLeaderReplace'],
};
const CONDITION_OPERATORS = new Set([
  'Equal', 'NotEqual', 'Contains', 'NotContain', 'IsEmpty', 'IsNotEmpty',
  'GreaterThan', 'GreaterThanOrEqual', 'LessThan', 'LessThanOrEqual',
  'Bigger', 'BiggerOrEqual', 'Lesser', 'LesserOrEqual', 'In', 'NotIn',
]);

function invalid(message) {
  throw new ProcessCompilerError('PROCESS_DRAFT_INVALID', message);
}

function isNonemptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertShape(value, fields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !fields.includes(key))) {
    invalid(`Unsupported fields in ${label}`);
  }
}

function assertApprovalMode(mode) {
  if (mode !== undefined && !APPROVAL_MODES.includes(mode)) {
    invalid('Expected the approval mode to be all, or, or oneByOne');
  }
}

function assertActors(actors, field) {
  if (!Array.isArray(actors) || !actors.length) {
    invalid(`Expected a non-empty list of ${field} with real identifiers`);
  }
  const fields = ['id', 'name', 'label', ...(field === 'roles' ? ['roleType'] : [])];
  for (const actor of actors) {
    if (isNonemptyString(actor)) {
      continue;
    }
    assertShape(actor, fields, `${field} entry`);
    if (!isNonemptyString(actor.id) || fields.some(key => actor[key] !== undefined && !isNonemptyString(actor[key]))) {
      invalid(`Expected valid identifiers and labels in ${field}`);
    }
  }
}

function assertApprover(approver) {
  if (approver === 'originator') {
    return;
  }
  const type = approver?.type || approver?.kind;
  const fields = typeof type === 'string' && Object.hasOwn(APPROVER_FIELDS, type) && APPROVER_FIELDS[type];
  if (!fields || (approver.type !== undefined && approver.kind !== undefined)) {
    invalid('Expected a typed approver with explicit personnel configuration');
  }
  assertShape(approver, ['type', 'kind', 'multiApproverType', ...fields], 'approver');
  assertApprovalMode(approver.multiApproverType);
  if (type === 'user' || type === 'role') {
    const field = type === 'user' ? 'users' : 'roles';
    assertActors(approver[field], field);
  }
  if ((approver.source !== undefined && approver.source !== 'originator') ||
      (approver.level !== undefined && (!Number.isSafeInteger(approver.level) || approver.level < 1)) ||
      ['needLeaderReplace', 'ignoreNoLeaderDept', 'needDeptLeaderReplace'].some(
        key => approver[key] !== undefined && typeof approver[key] !== 'boolean'
      )) {
    invalid('Expected a manager of the originator and a positive integer level');
  }
}

function isConditionScalar(value) {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function assertCondition(rule) {
  assertShape(rule, ['fieldId', 'fieldName', 'componentType', 'op', 'value'], 'branch rule');
  if (!isNonemptyString(rule.fieldId) || !isNonemptyString(rule.componentType) ||
      (rule.fieldName !== undefined && !isNonemptyString(rule.fieldName)) ||
      !CONDITION_OPERATORS.has(rule.op)) {
    invalid('Expected a known branch operator and explicit form-field ID and component type');
  }
  if (rule.value === undefined && ['IsEmpty', 'IsNotEmpty'].includes(rule.op)) {
    return;
  }
  if (!isConditionScalar(rule.value) && !(Array.isArray(rule.value) && rule.value.every(isConditionScalar))) {
    invalid('Expected a literal value in the branch rule');
  }
}

function assertBranches(branches, conditional) {
  if (!Array.isArray(branches) || branches.length < (conditional ? 1 : 2)) {
    invalid('Expected at least one condition or two parallel branches');
  }
  for (const branch of branches) {
    assertShape(branch, ['name', 'description', 'rules', 'logic', 'childNodes'], 'branch');
    if (!isNonemptyString(branch.name) ||
        (branch.description !== undefined && typeof branch.description !== 'string') ||
        (branch.logic !== undefined && !['AND', 'OR'].includes(branch.logic))) {
      invalid('Expected a branch name and AND or OR condition logic');
    }
    if (conditional || branch.rules !== undefined) {
      if (!Array.isArray(branch.rules) || !branch.rules.length) {
        invalid('Expected a non-empty list of branch rules');
      }
      branch.rules.forEach(assertCondition);
    }
    if (branch.childNodes !== undefined) {
      assertNodes(branch.childNodes);
    }
  }
}

function assertNodes(nodes) {
  if (!Array.isArray(nodes)) {
    invalid('Expected an array of approval flow nodes');
  }
  for (const node of nodes) {
    const type = node?.type;
    const actorField = typeof type === 'string' && Object.hasOwn(ACTOR_FIELD, type) && ACTOR_FIELD[type];
    if (!actorField && type !== 'route' && type !== 'parallel') {
      invalid('Unsupported approval flow node type');
    }
    const fields = actorField ? [actorField, ...(type === 'multiApproval' ? ['mode'] : [])]
      : type === 'route' ? ['conditions'] : ['branches'];
    assertShape(node, ['type', 'name', 'description', ...fields], 'approval flow node');
    if ((node.name !== undefined && !isNonemptyString(node.name)) ||
        (node.description !== undefined && typeof node.description !== 'string')) {
      invalid('Expected node name and description to be text');
    }
    if (actorField) {
      assertApprover(node[actorField]);
      assertApprovalMode(node.mode);
    } else {
      assertBranches(node[fields[0]], type === 'route');
    }
  }
}

function compileApprovalDraftNodes(nodes, { endId } = {}) {
  assertNodes(nodes);
  return buildProcessDraftNodes(nodes, endId);
}

function updateApprovalDraftNode(node, changes) {
  const component = node?.componentName;
  if (!Object.hasOwn(NATIVE_ACTOR_NODES, component)) {
    invalid('This node does not support approval personnel edits');
  }
  const type = NATIVE_ACTOR_NODES[component];
  const actorField = ACTOR_FIELD[type];
  const multiple = type === 'multiApproval';
  assertShape(changes, multiple ? [actorField, 'mode'] : [actorField], 'approval node changes');
  const currentMultiRules = node.props?.multiApproverRules;
  if (multiple && !Object.hasOwn(changes, actorField) && Object.hasOwn(changes, 'mode')) {
    assertApprovalMode(changes.mode);
    if (!Array.isArray(currentMultiRules?.multiRules) || currentMultiRules.multiRules.length === 0) {
      invalid('Changing the approval mode requires existing approval personnel rules');
    }
    const candidate = structuredClone(node);
    candidate.props.multiApproverRules.approvalType_multi = changes.mode;
    return candidate;
  }
  const definition = { type, [actorField]: changes[actorField] };
  if (multiple) {
    definition.mode = changes.mode ?? currentMultiRules?.approvalType_multi;
  }
  const [compiled] = compileApprovalDraftNodes([definition]);
  const key = multiple ? 'multiApproverRules' : 'approverRules';
  const candidate = structuredClone(node);
  candidate.props = { ...candidate.props, [key]: compiled.props[key] };
  return candidate;
}

module.exports = { compileApprovalDraftNodes, updateApprovalDraftNode };
