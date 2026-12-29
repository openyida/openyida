'use strict';

const {
  buildConditionObject,
  buildIntegrationDraftViewNodes,
  collectBranchNodes,
  getSpecBranches,
  normalizeNodeType,
} = require('./integration-spec-builder');
const { nativeConditions } = require('../process/services/process-conditional-actors');
const { parseYidaI18n } = require('../core/yida-i18n');
const { validateLogicDraftGraph } = require('./logic-flow-draft-graph');
const { AI_EXECUTOR_COMPONENT_NAME, updateAiDraftNode, indexAiOutputs } = require('./integration-ai-node');

const FORBIDDEN_RAW_KEYS = new Set([
  'componentName', 'props', 'viewProps', 'processProps',
  'sendMessageRules', 'getData', 'addData', 'updateData',
  'deleteData', 'cycleContainerRules', 'workFlowRules',
  'connectorRules', 'groovy', 'JavaScript', 'aiPlusConfig',
]);
const VALUELESS_OPERATORS = new Set(['ExistValue', 'NotExistValue', 'HasValue', 'NoValue']);
const QUERY_COMPONENTS = new Set(['GetSingleDataNode', 'GetBatchDataNode']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function requireText(value, label) {
  if (!isText(value)) {
    throw new Error(`${label} must be a nonempty string`);
  }
}

function validateOptionalText(value, fields) {
  for (const field of fields) {
    if (Object.hasOwn(value, field)) {
      requireText(value[field], field);
    }
  }
}

function assertNoForbiddenRawKeys(value, label) {
  if (!isRecord(value)) {
    throw new Error(`Expected an object for ${label}`);
  }
  const forbidden = Object.keys(value).find(key => FORBIDDEN_RAW_KEYS.has(key));
  if (forbidden) {
    throw new Error(`Unsupported raw native field "${forbidden}" in ${label}`);
  }
}

function normalizeDraftConditions(input, { retrieve = false } = {}) {
  if (input === undefined) { return; }
  const conditions = Array.isArray(input) ? input : input?.rules || input?.conditions;
  if (!Array.isArray(conditions) || (retrieve && !Array.isArray(input))) {
    throw new Error('Expected a list of conditions');
  }
  if (!Array.isArray(input)) { assertNoForbiddenRawKeys(input, 'condition group'); }
  for (const condition of conditions) {
    assertNoForbiddenRawKeys(condition, 'condition');
    const value = retrieve ? condition.aFieldId ?? condition.value ?? condition.ruleValue : condition.value;
    const op = condition.opCode || condition.op;
    if ((value === undefined || value === null) && (retrieve || !VALUELESS_OPERATORS.has(op))) {
      throw new Error('A binary condition requires an explicit right-hand value');
    }
    if (retrieve && condition.valueType === undefined && (condition.aFieldId ?? undefined) === undefined
        && condition.value !== undefined) {
      condition.valueType = typeof value === 'string' && /^\$\{[^}]+\}\./.test(value) ? 'processVar' : 'literal';
    }
  }
}

function sanitizeDraftNodes(nodes) {
  if (!Array.isArray(nodes)) {
    throw new Error('Expected a list of typed node configurations');
  }
  for (const node of nodes) {
    assertNoForbiddenRawKeys(node, 'logic-flow draft node');
    if (!isText(node.type)) {
      throw new Error('Logic-flow draft node requires a supported type');
    }
    const type = normalizeNodeType(node.type);
    if (type === 'dataRetrieve') { normalizeDraftConditions(node.conditions || node.dataConditions, { retrieve: true }); }
    if (type === 'dataUpdate') { normalizeDraftConditions(node.condition); }
    if (type === 'route' || type === 'parallel') {
      for (const branch of getSpecBranches(node)) {
        assertNoForbiddenRawKeys(branch, 'branch');
        normalizeDraftConditions(branch.condition || branch.conditions || branch.rules);
        const children = collectBranchNodes(branch);
        if (children !== undefined) { sanitizeDraftNodes(children); }
      }
    }
    if (type === 'cycle' && node.nodes !== undefined) { sanitizeDraftNodes(node.nodes); }
  }
}

function indexUpstreamNodes(upstreamNodes) {
  const ids = new Map(upstreamNodes.map(node => [node.id, node]));
  const names = new Map();
  for (const node of upstreamNodes) {
    const name = node.props?.name || node.title;
    const text = typeof name === 'string' ? name : name?.zh_CN || name?.en_US;
    const label = typeof text === 'string' ? text.trim() : '';
    if (label && !ids.has(label)) { names.set(label, names.has(label) ? null : node); }
  }
  return new Map([...ids, ...[...names].filter(([, node]) => node)]);
}

function draftLabel(id, ...values) {
  for (const value of values) {
    const text = parseYidaI18n(value);
    if (isText(text) && text.trim() !== id) { return text.trim(); }
  }
  return '';
}

function draftFormNames(upstreamNodes, appType) {
  const names = new Map();
  for (const { componentName, props } of upstreamNodes) {
    const start = componentName === 'StartNode' && props?.start;
    const query = QUERY_COMPONENTS.has(componentName) && props?.getData;
    const target = query?.targetItem;
    const form = start || target?.formItem;
    if (!form?.formUuid || [form, query, target].some(item => item?.appType && item.appType !== appType)) { continue; }
    if (query && (query.sourceId !== form.formUuid || query.originalType === 'sub_table')) { continue; }
    const title = start ? draftLabel(form.formUuid, start.formTitle, start.formName)
      : draftLabel(form.formUuid, form.title, target.label);
    if (title && !names.has(form.formUuid)) {
      names.set(form.formUuid, title);
    }
  }
  return names;
}

function compileLogicDraftNodes(nodes, { endId, appType, formUuid, upstreamNodes = [] } = {}) {
  if (!Array.isArray(nodes) || !nodes.length) {
    throw new Error('Expected a nonempty list of typed node configurations');
  }
  requireText(appType, 'application ID');
  validateOptionalText({ ...(formUuid !== undefined ? { formUuid } : {}), ...(endId !== undefined ? { endId } : {}) },
    ['formUuid', 'endId']);
  // The integration compiler fills and registers IDs on a private working copy.
  const typedNodes = structuredClone(nodes);
  sanitizeDraftNodes(typedNodes);
  const upstreamByAlias = indexUpstreamNodes(upstreamNodes);
  const draftSources = new Map([...upstreamByAlias].filter(([, node]) => QUERY_COMPONENTS.has(node.componentName))
    .map(([alias, node]) => [alias, {
      type: 'dataRetrieve',
      name: draftLabel(node.id, node.props?.title, node.props?.name, node.title),
      retrieveType: node.componentName === 'GetBatchDataNode' ? 'batch' : 'single',
      originalType: node.props?.getData?.originalType,
    }]));
  return buildIntegrationDraftViewNodes(typedNodes, {
    endId, appType, formUuid, draftSources, upstreamByAlias,
    draftFormNames: draftFormNames(upstreamNodes, appType),
    draftNodeIds: new Map([...upstreamByAlias].map(([alias, node]) => [alias, node.id])),
  });
}

function updateSendMessageNode(node, changes) {
  const allowed = ['title', 'content'];
  const unknown = Object.keys(changes).find(key => !allowed.includes(key));
  if (unknown) {
    throw new Error(`Invalid notification update field "${unknown}"`);
  }
  const result = structuredClone(node);
  const message = result.props?.sendMessageRules?.messageInfo;
  if (!isRecord(message)) {
    throw new Error('The notification has no existing message settings');
  }
  for (const [key, value] of Object.entries(changes)) {
    requireText(value, key);
    const previous = message[key];
    if (typeof previous === 'string' || (key === 'title' && previous === undefined)) {
      message[key] = value;
    } else if (isRecord(previous) && typeof previous.input === 'string') {
      message[key] = { ...previous, input: value };
    } else {
      throw new Error('The notification uses an unsupported message value');
    }
  }
  return result;
}

function updateLogicConditionNode(node, changes, upstreamNodes) {
  const allowed = ['condition', 'conditions', 'rules', 'logic'];
  const unknown = Object.keys(changes).find(key => !allowed.includes(key));
  if (unknown) {
    throw new Error(`Invalid condition update field "${unknown}"`);
  }
  if (node.props?.conditions?.isDefault === true || node.props?.isDefault === true) {
    throw new Error('Cannot set condition rules on the default branch');
  }
  const rawConditions = changes.condition || changes.conditions || changes.rules;
  const rules = Array.isArray(rawConditions) ? rawConditions : rawConditions?.rules || rawConditions?.conditions;
  if (!Array.isArray(rules) || !rules.length) {
    throw new Error('Expected a nonempty list of conditions');
  }
  const group = isRecord(node.props?.conditions) ? node.props.conditions : {};
  const logic = changes.logic ?? rawConditions.logic ?? rawConditions.condition ?? group.conditions?.condition ?? group.condition ?? 'AND';
  if (!['AND', 'OR'].includes(logic)) {
    throw new Error('Condition logic must be AND or OR');
  }
  const clonedConditions = structuredClone(rawConditions);
  normalizeDraftConditions(clonedConditions);
  const aliasToNodeId = new Map([...indexUpstreamNodes(upstreamNodes)].map(([alias, source]) => [alias, source.id]));
  const clonedRules = Array.isArray(clonedConditions) ? clonedConditions : clonedConditions.rules || clonedConditions.conditions;
  const compiled = buildConditionObject(clonedRules, logic, { aliasToNodeId });
  if (node.componentName === 'ParallelNode') { nativeConditions(compiled); }
  const result = structuredClone(node);
  const previous = isRecord(result.props?.conditions) ? result.props.conditions : {};
  ['expression', '__source', '__display', 'rules', 'ruleId', 'condition', 'conditionCode'].forEach(key => { delete previous[key]; });
  result.props = { ...result.props, conditions: { ...previous, isDefault: false, calculate: 'condition', conditions: compiled } };
  return result;
}

function updateLogicDraftNode(node, changes, { upstreamNodes = [] } = {}) {
  assertNoForbiddenRawKeys(changes, 'logic-flow node update');
  if (!Object.keys(changes).length) {
    throw new Error('Expected a nonempty node update');
  }
  if (node?.componentName === 'SendMessageNode') {
    return updateSendMessageNode(node, changes);
  }
  if (node?.componentName === 'ConditionNode' || node?.componentName === 'ParallelNode') {
    return updateLogicConditionNode(node, changes, upstreamNodes);
  }
  if (node?.componentName === AI_EXECUTOR_COMPONENT_NAME) {
    const upstream = indexUpstreamNodes(upstreamNodes);
    return updateAiDraftNode(node, changes, {
      aliasLookup: (alias) => upstream.get(alias)?.id,
      aiOutputs: indexAiOutputs(upstream),
      allowEmptyModel: true,
    });
  }
  throw new Error('This logic-flow node does not support partial updates; remove and insert a replacement node instead');
}

module.exports = { compileLogicDraftNodes, updateLogicDraftNode, validateLogicDraftGraph };
