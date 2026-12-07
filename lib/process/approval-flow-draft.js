'use strict';

const {
  GENERIC_NODE_CONFIGS,
  buildConditionRules,
  buildProcessDraftNodes,
  buildRouteRule,
  normalizeNodeType,
  ProcessCompilerError,
} = require('./services/process-compiler');
const { buildNodeActions } = require('./services/process-actions');
const { normalizeBehaviorList } = require('./services/process-field-permissions');

const ACTOR_FIELD = {
  approval: 'approver',
  multiApproval: 'approver',
  operator: 'executor',
  carbon: 'receiver',
};
const BLOCKED_GENERIC_NODES = new Set(['ConnectorNode', 'GroovyNode', 'JavaScriptNode', 'AINode']);
const NATIVE_ACTOR_NODES = {
  ApprovalNode: 'approval',
  MultiApprovalNode: 'multiApproval',
  OperatorNode: 'operator',
  CarbonNode: 'carbon',
};
const APPROVAL_MODES = ['all', 'or', 'oneByOne'];
const CONDITION_OPERATORS = new Set([
  'Equal', 'NotEqual', 'Contains', 'NotContain', 'IsEmpty', 'IsNotEmpty',
  'GreaterThan', 'GreaterThanOrEqual', 'LessThan', 'LessThanOrEqual',
  'Bigger', 'BiggerOrEqual', 'Lesser', 'LesserOrEqual', 'In', 'NotIn',
]);
// Raw native keys that must never bypass the compiler.
const FORBIDDEN_RAW_KEYS = new Set([
  'componentName', 'props', 'viewProps', 'processProps',
  'approverRules', 'multiApproverRules', 'approverConfig',
  'approvalType', 'approvals', 'connectorRules', 'groovy',
  'JavaScript', 'workFlowRules',
]);
const APPROVER_FIELDS = {
  originator: [],
  user: ['users'],
  role: ['roles'],
  deptLeader: ['source', 'level', 'needLeaderReplace', 'ignoreNoLeaderDept'],
  directLeader: ['source', 'level', 'needDeptLeaderReplace'],
  formField: ['fieldId', 'field', 'fields', 'fieldIds', 'sourceFieldId', 'memberFieldId'],
  selfSelect: ['multi', 'multiple', 'optional', 'users', 'roles', 'scope', 'rangeType', 'selectRange'],
  conditional: ['branches', 'conditions', 'rules', 'default', 'defaultApprover', 'otherwise'],
};

function invalid(message, details = {}) {
  throw new ProcessCompilerError('PROCESS_DRAFT_INVALID', message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonemptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function assertNoForbiddenRawKeys(value, label) {
  if (!isRecord(value)) {
    invalid(`Expected an object for ${label}`);
  }
  const forbidden = Object.keys(value).find(key => FORBIDDEN_RAW_KEYS.has(key));
  if (forbidden) {
    invalid(`Unsupported raw native field "${forbidden}" in ${label}`, { field: forbidden });
  }
}

function assertShape(value, fields, label) {
  assertNoForbiddenRawKeys(value, label);
  const unknown = Object.keys(value).find(key => !fields.includes(key));
  if (unknown) {
    invalid(`Unsupported field "${unknown}" in ${label}`, { field: unknown });
  }
}

function assertApprovalMode(mode) {
  if (mode !== undefined && !APPROVAL_MODES.includes(mode)) {
    invalid('Expected the approval mode to be all, or, or oneByOne', { field: 'mode' });
  }
}

function assertActors(actors, field) {
  if (!Array.isArray(actors) || !actors.length) {
    invalid(`Expected a non-empty list of ${field} with real identifiers`, { field });
  }
  const fields = ['id', 'name', 'label', ...(field === 'roles' ? ['roleType'] : [])];
  for (const actor of actors) {
    if (isNonemptyString(actor)) {
      continue;
    }
    assertShape(actor, fields, `${field} entry`);
    if (!isNonemptyString(actor.id) || fields.some(key => actor[key] !== undefined && !isNonemptyString(actor[key]))) {
      invalid(`Expected valid identifiers and labels in ${field}`, { field });
    }
  }
}

function assertApprover(approver) {
  if (approver === 'originator') {
    return;
  }
  if (!isRecord(approver)) {
    invalid('Expected a typed approver with explicit personnel configuration', { field: 'approver' });
  }
  assertNoForbiddenRawKeys(approver, 'approver');
  const type = approver.type || approver.kind;
  const fields = typeof type === 'string' && Object.hasOwn(APPROVER_FIELDS, type) && APPROVER_FIELDS[type];
  if (!fields || (approver.type !== undefined && approver.kind !== undefined)) {
    invalid('Expected a typed approver with explicit personnel configuration', { field: 'approver' });
  }
  assertShape(approver, ['type', 'kind', 'multiApproverType', 'description', ...fields], 'approver');
  assertApprovalMode(approver.multiApproverType);
  if (type === 'user' || type === 'role') {
    const field = type === 'user' ? 'users' : 'roles';
    assertActors(approver[field], field);
  }
  if (type === 'deptLeader' || type === 'directLeader') {
    if ((approver.source !== undefined && !isNonemptyString(approver.source)) ||
        (approver.level !== undefined && (!Number.isSafeInteger(approver.level) || approver.level < 1)) ||
        ['needLeaderReplace', 'ignoreNoLeaderDept', 'needDeptLeaderReplace'].some(
          key => approver[key] !== undefined && typeof approver[key] !== 'boolean'
        )) {
      invalid('Expected a valid leader source and a positive integer level', { field: 'approver' });
    }
  }
  if (type === 'formField') {
    const candidate = approver.fieldId || approver.field || approver.sourceFieldId || approver.memberFieldId;
    const list = approver.fields || approver.fieldIds;
    if (!isNonemptyString(candidate) && !(Array.isArray(list) && list.length && list.every(isNonemptyString))) {
      invalid('Expected a form member fieldId for formField approver', { field: 'approver' });
    }
  }
  if (type === 'conditional') {
    const branches = approver.branches || approver.conditions || approver.rules;
    if (!Array.isArray(branches) || !branches.length) {
      invalid('Expected non-empty branches for conditional approver', { field: 'approver' });
    }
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
    invalid('Expected a known branch operator and explicit form-field ID and component type', { field: 'rules' });
  }
  if (rule.value === undefined && ['IsEmpty', 'IsNotEmpty'].includes(rule.op)) {
    return;
  }
  if (!isConditionScalar(rule.value) && !(Array.isArray(rule.value) && rule.value.every(isConditionScalar))) {
    invalid('Expected a literal value in the branch rule', { field: 'rules' });
  }
}

function normalizeFormConfigInput(input) {
  const list = Array.isArray(input)
    ? input
    : (isRecord(input) && Array.isArray(input.behaviorList) ? input.behaviorList : null);
  if (!list) {
    invalid('Expected formConfig.behaviorList or fieldPermissions array', { field: 'formConfig' });
  }
  const normalized = normalizeBehaviorList(list);
  return { behaviorList: normalized };
}

function assertFormConfig(node) {
  if (node.formConfig !== undefined) {
    normalizeFormConfigInput(node.formConfig);
  }
  if (node.fieldPermissions !== undefined) {
    normalizeFormConfigInput(node.fieldPermissions);
  }
}

function assertActions(actions) {
  if (actions === undefined) {
    return;
  }
  if (!isRecord(actions) && !Array.isArray(actions)) {
    invalid('Expected actions to be an object or action list', { field: 'actions' });
  }
}

function assertRouteRules(routeRules) {
  if (routeRules === undefined) {
    return;
  }
  if (!Array.isArray(routeRules)) {
    invalid('Expected routeRules to be an array', { field: 'routeRules' });
  }
}

function assertBranches(branches, conditional) {
  if (!Array.isArray(branches) || branches.length < (conditional ? 1 : 2)) {
    invalid('Expected at least one condition or two parallel branches', { field: conditional ? 'conditions' : 'branches' });
  }
  for (const branch of branches) {
    assertShape(branch, ['name', 'description', 'rules', 'logic', 'childNodes'], 'branch');
    if (!isNonemptyString(branch.name) ||
        (branch.description !== undefined && typeof branch.description !== 'string') ||
        (branch.logic !== undefined && !['AND', 'OR'].includes(branch.logic))) {
      invalid('Expected a branch name and AND or OR condition logic', { field: 'branch' });
    }
    if (conditional || branch.rules !== undefined) {
      if (!Array.isArray(branch.rules) || !branch.rules.length) {
        invalid('Expected a non-empty list of branch rules', { field: 'rules' });
      }
      branch.rules.forEach(assertCondition);
    }
    if (branch.childNodes !== undefined) {
      assertNodes(branch.childNodes);
    }
  }
}

function getOfficialComponentFields(node) {
  const canonical = normalizeNodeType(node);
  if (!canonical || BLOCKED_GENERIC_NODES.has(canonical) || !Object.hasOwn(GENERIC_NODE_CONFIGS, canonical)) {
    return null;
  }
  const config = GENERIC_NODE_CONFIGS[canonical];
  return [
    ...(config.propKeys || []),
    ...Object.keys(config.propAliases || {}),
    ...(canonical === 'CycleContainer' ? ['childNodes', 'nodes'] : []),
  ];
}

function assertNodes(nodes) {
  if (!Array.isArray(nodes)) {
    invalid('Expected an array of approval flow nodes', { field: 'nodes' });
  }
  for (const node of nodes) {
    assertNoForbiddenRawKeys(node, 'approval flow node');
    const type = node?.type;
    const actorField = typeof type === 'string' && Object.hasOwn(ACTOR_FIELD, type) && ACTOR_FIELD[type];
    const officialFields = !actorField && typeof type === 'string' ? getOfficialComponentFields(node) : null;
    if (!actorField && !officialFields && type !== 'route' && type !== 'parallel') {
      invalid('Unsupported approval flow node type', { field: 'type' });
    }
    const extraFields = actorField
      ? [
        actorField,
        ...(type === 'multiApproval' ? ['mode', 'approvalMode'] : []),
        ...(type !== 'carbon' ? ['formConfig', 'fieldPermissions', 'actions', 'routeRules'] : ['formConfig', 'fieldPermissions']),
      ]
      : officialFields
        ? officialFields
        : type === 'route' ? ['conditions'] : ['branches'];
    assertShape(node, ['type', 'name', 'description', ...extraFields], 'approval flow node');
    if ((node.name !== undefined && !isNonemptyString(node.name)) ||
        (node.description !== undefined && typeof node.description !== 'string')) {
      invalid('Expected node name and description to be text', { field: 'name' });
    }
    if (actorField) {
      assertApprover(node[actorField]);
      assertApprovalMode(node.mode ?? node.approvalMode);
      assertFormConfig(node);
      assertActions(node.actions);
      assertRouteRules(node.routeRules);
    } else if (officialFields) {
      if (node.childNodes !== undefined) {
        assertNodes(node.childNodes);
      }
      if (node.nodes !== undefined) {
        assertNodes(node.nodes);
      }
    } else {
      assertBranches(node[extraFields[0]], type === 'route');
    }
  }
}

function compileApprovalDraftNodes(nodes, { endId, nodeNameToIdMap } = {}) {
  assertNodes(nodes);
  return buildProcessDraftNodes(nodes, endId, nodeNameToIdMap || {});
}

function updateConditionNode(node, changes) {
  assertShape(changes, ['rules', 'logic'], 'condition node changes');
  if (node.props?.isDefault === true) {
    invalid('Cannot set condition rules on the default branch', { field: 'rules' });
  }
  if (changes.logic !== undefined && !['AND', 'OR'].includes(changes.logic)) {
    invalid('Condition logic must be AND or OR', { field: 'logic' });
  }
  if (!Array.isArray(changes.rules) || !changes.rules.length) {
    invalid('Expected a non-empty list of branch rules', { field: 'rules' });
  }
  changes.rules.forEach(assertCondition);
  const existing = node.props?.conditions || {};
  const logic = changes.logic || existing.conditions?.condition || 'AND';
  const compiled = buildConditionRules(changes.rules, logic);
  const candidate = structuredClone(node);
  candidate.props = {
    ...candidate.props,
    conditions: {
      ...existing,
      calculate: 'condition',
      isDefault: false,
      conditions: {
        condition: compiled.condition || logic,
        rules: compiled.rules || [],
        ruleId: compiled.ruleId,
        conditionCode: compiled.conditionCode || (logic === 'OR' ? '||' : '&&'),
      },
    },
  };
  return candidate;
}

function updateApprovalDraftNode(node, changes, { nodeNameToIdMap = {} } = {}) {
  const component = node?.componentName;
  if (component === 'ConditionNode') {
    return updateConditionNode(node, changes);
  }
  if (component === 'ApplyNode') {
    assertShape(changes, ['formConfig', 'fieldPermissions'], 'start node changes');
    const formConfig = normalizeFormConfigInput(changes.formConfig ?? changes.fieldPermissions);
    const candidate = structuredClone(node);
    candidate.props = { ...candidate.props, formConfig };
    return candidate;
  }
  if (!Object.hasOwn(NATIVE_ACTOR_NODES, component)) {
    invalid('This node does not support approval configuration edits', { field: 'nodeId' });
  }
  const type = NATIVE_ACTOR_NODES[component];
  const actorField = ACTOR_FIELD[type];
  const multiple = type === 'multiApproval';
  const allowed = [
    actorField,
    ...(multiple ? ['mode', 'approvalMode'] : []),
    'formConfig',
    'fieldPermissions',
    ...(type !== 'carbon' ? ['actions', 'routeRules'] : []),
  ];
  assertShape(changes, allowed, 'approval node changes');

  const candidate = structuredClone(node);
  candidate.props = { ...candidate.props };

  const hasActor = Object.hasOwn(changes, actorField);
  const requestedMode = changes.mode ?? changes.approvalMode;
  const hasMode = Object.hasOwn(changes, 'mode') || Object.hasOwn(changes, 'approvalMode');

  if (hasActor || hasMode) {
    const currentMultiRules = candidate.props.multiApproverRules;
    if (multiple && !hasActor && hasMode) {
      assertApprovalMode(requestedMode);
      if (!Array.isArray(currentMultiRules?.multiRules) || currentMultiRules.multiRules.length === 0) {
        invalid('Changing the approval mode requires existing approval personnel rules', { field: 'mode' });
      }
      candidate.props.multiApproverRules = {
        ...currentMultiRules,
        approvalType_multi: requestedMode,
      };
    } else if (hasActor) {
      const definition = { type, [actorField]: changes[actorField] };
      if (multiple) {
        definition.mode = requestedMode ?? currentMultiRules?.approvalType_multi;
      }
      const [compiled] = compileApprovalDraftNodes([definition]);
      const key = multiple ? 'multiApproverRules' : 'approverRules';
      candidate.props[key] = compiled.props[key];
      if (compiled.props.description) {
        candidate.props.description = compiled.props.description;
      }
    }
  }

  if (Object.hasOwn(changes, 'formConfig') || Object.hasOwn(changes, 'fieldPermissions')) {
    candidate.props.formConfig = normalizeFormConfigInput(changes.formConfig ?? changes.fieldPermissions);
  }

  if (Object.hasOwn(changes, 'actions')) {
    assertActions(changes.actions);
    const displayName = typeof candidate.props.name === 'string'
      ? candidate.props.name
      : (candidate.props.name?.zh_CN || '审批人');
    const built = buildNodeActions(changes.actions, {}, displayName);
    candidate.props.actions = built.viewActions;
  }

  if (Object.hasOwn(changes, 'routeRules')) {
    assertRouteRules(changes.routeRules);
    candidate.props.routeRule = buildRouteRule(changes.routeRules, candidate.id, nodeNameToIdMap);
  }

  return candidate;
}

module.exports = {
  compileApprovalDraftNodes,
  normalizeFormConfigInput,
  updateApprovalDraftNode,
};
