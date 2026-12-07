'use strict';

const { normalizeSourceFormType } = require('./integration-form-metadata');
const { mapTriggerOperator } = require('./integration-process-builder');
const { buildIntegrationDraftViewNodes } = require('./integration-spec-builder');

const NODE_FIELDS = {
  sendMessage: ['title', 'content', 'messageType', 'toRoles', 'toUsers', 'userFields'],
  route: ['branches'],
  parallel: ['branches'],
  getSelf: ['formType', 'formName', 'retrieveType'],
  dataRetrieve: ['formUuid', 'formType', 'formName', 'retrieveType', 'filterType', 'conditions', 'logic'],
};
const COMMON_FIELDS = ['type', 'id', 'name', 'description'];
const BRANCH_FIELDS = ['id', 'name', 'description', 'default', 'all', 'condition', 'logic', 'nodes'];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertFields(value, allowed, label) {
  if (!isRecord(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error(`Invalid ${label} fields`);
  }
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

function validateRecipients(recipients, idKey, nameKey) {
  if (!Array.isArray(recipients)) {
    throw new Error('Expected an array of notification recipients');
  }
  for (const recipient of recipients) {
    assertFields(recipient, [idKey, nameKey], 'notification recipient');
    requireText(recipient[idKey], idKey);
    validateOptionalText(recipient, [nameKey]);
  }
}

function validateMessage(node, formUuid) {
  requireText(node.content, 'notification content');
  validateOptionalText(node, ['title']);
  if (Object.hasOwn(node, 'messageType') && node.messageType !== 'NORMAL') {
    throw new Error('Draft notifications support the NORMAL message type');
  }
  validateRecipients(node.toRoles ?? [], 'roleCode', 'roleName');
  validateRecipients(node.toUsers ?? [], 'userId', 'userName');
  if (Object.hasOwn(node, 'userFields')
    && (!Array.isArray(node.userFields) || node.userFields.some(field => !isText(field))
      || (node.userFields.length && !formUuid))) {
    throw new Error('Notification member fields require a bound form and known field IDs');
  }
}

function isConditionLiteral(value) {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}

function validateConditions(conditions, fieldKey, nameKey) {
  if (!Array.isArray(conditions) || !conditions.length) {
    throw new Error('Expected a nonempty list of conditions');
  }
  for (const condition of conditions) {
    assertFields(condition, [fieldKey, nameKey, 'componentType', 'opCode', 'valueType', 'value'], 'condition');
    requireText(condition[fieldKey], fieldKey);
    requireText(condition.componentType, 'componentType');
    validateOptionalText(condition, [nameKey]);
    const operator = mapTriggerOperator(condition.opCode);
    if (!isText(condition.opCode) || !isText(operator) || operator === condition.opCode
      || (condition.valueType !== undefined && condition.valueType !== 'literal')
      || !(isConditionLiteral(condition.value)
        || (Array.isArray(condition.value) && condition.value.length && condition.value.every(isConditionLiteral)))) {
      throw new Error('Conditions require a supported operator and an explicit literal value');
    }
  }
}

function validateLogic(logic) {
  if (logic !== undefined && !['AND', 'OR'].includes(logic)) {
    throw new Error('Condition logic must be AND or OR');
  }
}

function validateRetrieve(node, formUuid) {
  if (!normalizeSourceFormType(node.formType) || (node.retrieveType !== undefined && node.retrieveType !== 'single')) {
    throw new Error('Draft data retrieval requires a known form type and a single record');
  }
  validateOptionalText(node, ['formName']);
  if (node.type === 'getSelf') {
    requireText(formUuid, 'trigger form ID');
    return;
  }
  requireText(node.formUuid, 'source form ID');
  validateLogic(node.logic);
  const filterType = node.filterType || 'condition';
  if (filterType === 'all' && node.conditions === undefined) {
    return;
  }
  if (filterType !== 'condition') {
    throw new Error('Data retrieval needs all records or explicit literal filter conditions');
  }
  validateConditions(node.conditions, 'bFieldId', 'bFieldName');
  for (const condition of node.conditions) {
    condition.valueType = 'literal';
  }
}

function validateBranches(node, formUuid) {
  if (!Array.isArray(node.branches) || !node.branches.length) {
    throw new Error('Expected a nonempty list of branches');
  }
  for (const branch of node.branches) {
    assertFields(branch, BRANCH_FIELDS, 'branch');
    validateOptionalText(branch, ['id', 'name', 'description']);
    validateLogic(branch.logic);
    if ((branch.default !== undefined && typeof branch.default !== 'boolean')
      || (branch.all !== undefined && (node.type !== 'parallel' || branch.all !== true))
      || (branch.default && branch.all)) {
      throw new Error('Invalid default or unconditional branch');
    }
    if (branch.default || branch.all) {
      if (branch.condition !== undefined) {
        throw new Error('Default and unconditional branches do not take conditions');
      }
    } else {
      validateConditions(branch.condition, 'fieldId', 'fieldName');
    }
    if (branch.nodes !== undefined) {
      validateNodes(branch.nodes, formUuid);
    }
  }
}

function validateNodes(nodes, formUuid) {
  if (!Array.isArray(nodes)) {
    throw new Error('Expected a list of typed node configurations');
  }
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.type !== 'string' || !Object.hasOwn(NODE_FIELDS, node.type)) {
      throw new Error('Unsupported logic-flow draft node type');
    }
    assertFields(node, [...COMMON_FIELDS, ...NODE_FIELDS[node.type]], 'logic-flow draft node');
    validateOptionalText(node, ['id', 'name', 'description']);
    if (node.type === 'sendMessage') {
      validateMessage(node, formUuid);
    } else if (node.type === 'route' || node.type === 'parallel') {
      validateBranches(node, formUuid);
    } else {
      validateRetrieve(node, formUuid);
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
  validateNodes(typedNodes, formUuid);
  return buildIntegrationDraftViewNodes(typedNodes, { endId, appType, formUuid });
}

function updateLogicDraftNode(node, changes) {
  if (!isRecord(node) || node.componentName !== 'SendMessageNode') {
    throw new Error('Only message notifications support configuration updates');
  }
  assertFields(changes, ['title', 'content'], 'notification update');
  if (!Object.keys(changes).length) {
    throw new Error('Expected a notification title or content update');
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

module.exports = { compileLogicDraftNodes, updateLogicDraftNode };
