'use strict';

const {
  buildConditionObject,
  buildIntegrationDraftViewNodes,
} = require('./integration-spec-builder');

const FORBIDDEN_RAW_KEYS = new Set([
  'componentName', 'props', 'viewProps', 'processProps',
  'sendMessageRules', 'getData', 'addData', 'updateData',
  'deleteData', 'cycleContainerRules', 'workFlowRules',
  'connectorRules', 'groovy', 'JavaScript',
]);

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

function normalizeConditionDefaults(conditions) {
  if (!Array.isArray(conditions)) {
    return;
  }
  for (const condition of conditions) {
    if (!isRecord(condition)) {
      continue;
    }
    assertNoForbiddenRawKeys(condition, 'condition');
    if (condition.valueType === undefined && condition.formula === undefined && condition.value !== undefined) {
      condition.valueType = 'literal';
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
    normalizeConditionDefaults(node.conditions || node.dataConditions);
    if (Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        assertNoForbiddenRawKeys(branch, 'branch');
        normalizeConditionDefaults(branch.condition || branch.conditions || branch.rules);
        if (branch.nodes !== undefined) {
          sanitizeDraftNodes(branch.nodes);
        }
      }
    }
    if (Array.isArray(node.nodes)) {
      sanitizeDraftNodes(node.nodes);
    }
  }
}

function compileLogicDraftNodes(nodes, { endId, appType, formUuid } = {}) {
  if (!Array.isArray(nodes) || !nodes.length) {
    throw new Error('Expected a nonempty list of typed node configurations');
  }
  requireText(appType, 'application ID');
  validateOptionalText({ ...(formUuid !== undefined ? { formUuid } : {}), ...(endId !== undefined ? { endId } : {}) },
    ['formUuid', 'endId']);
  // The integration compiler fills and registers IDs on a private working copy.
  const typedNodes = structuredClone(nodes);
  sanitizeDraftNodes(typedNodes);
  return buildIntegrationDraftViewNodes(typedNodes, { endId, appType, formUuid });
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

function updateLogicConditionNode(node, changes) {
  const allowed = ['condition', 'conditions', 'rules', 'logic'];
  const unknown = Object.keys(changes).find(key => !allowed.includes(key));
  if (unknown) {
    throw new Error(`Invalid condition update field "${unknown}"`);
  }
  if (node.props?.conditions?.isDefault === true || node.props?.isDefault === true) {
    throw new Error('Cannot set condition rules on the default branch');
  }
  const rawConditions = changes.condition || changes.conditions || changes.rules;
  if (!Array.isArray(rawConditions) || !rawConditions.length) {
    throw new Error('Expected a nonempty list of conditions');
  }
  const logic = changes.logic || node.props?.conditions?.conditions?.condition || 'AND';
  if (!['AND', 'OR'].includes(logic)) {
    throw new Error('Condition logic must be AND or OR');
  }
  const clonedConditions = structuredClone(rawConditions);
  normalizeConditionDefaults(clonedConditions);
  const compiled = buildConditionObject(clonedConditions, logic, { aliasToNodeId: new Map() });
  require('../process/services/process-conditional-actors').nativeConditions(compiled);
  const result = structuredClone(node);
  result.props = {
    ...result.props,
    conditions: {
      ...(isRecord(result.props?.conditions) ? result.props.conditions : {}),
      isDefault: false,
      calculate: 'condition',
      conditions: compiled,
    },
  };
  return result;
}

function updateLogicDraftNode(node, changes) {
  assertNoForbiddenRawKeys(changes, 'logic-flow node update');
  if (!Object.keys(changes).length) {
    throw new Error('Expected a nonempty node update');
  }
  if (node?.componentName === 'SendMessageNode') {
    return updateSendMessageNode(node, changes);
  }
  if (node?.componentName === 'ConditionNode' || node?.componentName === 'ParallelNode') {
    return updateLogicConditionNode(node, changes);
  }
  throw new Error('This logic-flow node does not support partial updates; remove and insert a replacement node instead');
}

module.exports = { compileLogicDraftNodes, updateLogicDraftNode };
