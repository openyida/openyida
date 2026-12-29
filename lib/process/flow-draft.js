'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { safeParseJson } = require('../core/safe-json');
const {
  compileApprovalDraftNodes,
  normalizeFormConfigInput,
  updateApprovalDraftNode,
} = require('./approval-flow-draft');
const {
  compileLogicDraftNodes,
  updateLogicDraftNode,
  validateLogicDraftGraph,
} = require('../integration/logic-flow-draft');
const { AI_EXECUTOR_COMPONENT_NAME, summarizeAiNode } = require('../integration/integration-ai-node');
const { normalizeBehaviorList } = require('./services/process-field-permissions');
const { readDesignerDraftContext, writeDraftFile } = require('../core/designer-draft');

const USAGE = [
  'Usage: openyida process draft --draft-file <canvas.json> --data-file <changesJsonOrFile> --kind <approval_flow|logic_flow> [--app-type <appType>] [--selected <nodeIds>] [--output <file>] [--summary-only]',
  '       openyida process draft --draft-file <canvas.json> --kind <approval_flow|logic_flow> (--outline | --index | --inspect <nodeIds>) [--selected <nodeIds>]',
  '       openyida process draft < request.json',
].join('\n');

const COMMON_NODES = [
  'ConditionContainer', 'ConditionNode', 'ParallelNode', 'CycleContainer', 'SendMessageNode', 'SendEmailNode',
  'GetSingleDataNode', 'GetBatchDataNode', 'AddDataNode', 'UpdateDataNode', 'DeleteDataNode',
];
const DESIGNERS = {
  approval_flow: {
    start: 'ApplyNode',
    editable: new Set([...COMMON_NODES, 'ApprovalNode', 'MultiApprovalNode', 'OperatorNode', 'CarbonNode']),
    compile: compileApprovalDraftNodes,
    update: updateApprovalDraftNode,
  },
  logic_flow: {
    start: 'StartNode',
    editable: new Set([...COMMON_NODES, 'InitiateApprovalNode', AI_EXECUTOR_COMPONENT_NAME]),
    compile: compileLogicDraftNodes,
    update: updateLogicDraftNode,
  },
};
const BOUNDARIES = new Set(['ApplyNode', 'StartNode', 'EndNode']);
const BRANCHES = new Set(['ConditionNode', 'ParallelNode']);
const DESTINATIONS = new Set([...BRANCHES, 'CycleContainer']);
const OPAQUE_PROPS = ['connectorRules', 'groovy', 'JavaScript', 'workFlowRules'];
const GLOBAL_SETTING_BOOLEAN_FIELDS = new Set([
  'enableSignature', 'stopAssociationRulesIfFailed', 'nodeMerge',
  'originatorMerge', 'allNodeMerge', 'noRecordRecall',
]);
const OPERATIONS = {
  insert: ['op', 'parentId', 'afterId', 'nodes'],
  update: ['op', 'nodeId', 'changes'],
  move: ['op', 'nodeId', 'parentId', 'afterId'],
  remove: ['op', 'nodeId'],
  replace_flow: ['op', 'nodes', 'startFormConfig', 'globalSetting'],
  update_global_setting: ['op', 'changes'],
};

class FlowDraftError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FlowDraftError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new FlowDraftError(code, message, details);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function checkFields(value, fields, label) {
  if (!isRecord(value)) {
    fail('FLOW_DRAFT_INVALID_FIELDS', `Invalid ${label} fields`);
  }
  const unknown = Object.keys(value).find(key => !fields.includes(key));
  if (unknown) {
    fail('FLOW_DRAFT_INVALID_FIELDS', `Invalid ${label} fields: unsupported "${unknown}"`, {
      field: unknown,
      allowedFields: [...fields],
    });
  }
}

function displayLabel(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (isRecord(value)) {
    const text = value.zh_CN || value.en_US || value.ja_JP || value.zh_HK || value.name || '';
    return typeof text === 'string' ? text.trim() : '';
  }
  return '';
}

function indexDraft(root, start) {
  if (root?.componentName !== 'CanvasEngine' || !Array.isArray(root.children)) {
    fail('FLOW_DRAFT_INVALID_CANVAS', 'Expected a native CanvasEngine schema');
  }
  const nodes = new Map();
  function visit(node, parent, index) {
    if (!isRecord(node) || !isId(node.id) || !isId(node.componentName)
        || (Object.hasOwn(node, 'props') && !isRecord(node.props))
        || (Object.hasOwn(node, 'children') && !Array.isArray(node.children))) {
      fail('FLOW_DRAFT_INVALID_CANVAS', 'Invalid native canvas node');
    }
    if (nodes.has(node.id)) {
      fail('FLOW_DRAFT_DUPLICATE_NODE_ID', 'Duplicate native canvas node ID', { nodeId: node.id });
    }
    const component = node.componentName;
    if (BOUNDARIES.has(component)) {
      const isStart = component === start && index === 0;
      const isEnd = component === 'EndNode' && index === root.children.length - 1;
      if (parent !== root || !(isStart || isEnd) || node.children?.length) {
        fail('FLOW_DRAFT_INVALID_BOUNDARY', 'Invalid canvas boundary node', { nodeId: node.id });
      }
    }
    if (parent && component === 'CanvasEngine') {
      fail('FLOW_DRAFT_INVALID_CANVAS', 'Unexpected nested canvas root', { nodeId: node.id });
    }
    if (parent?.componentName === 'ConditionContainer'
        && component !== 'ConditionNode'
        && !(parent.type === 'parallel' && component === 'ParallelNode')) {
      fail('FLOW_DRAFT_INVALID_BRANCH', 'Invalid canvas branch', { nodeId: node.id });
    }
    nodes.set(node.id, { node, parent, index });
    node.children?.forEach((child, position) => visit(child, node, position));
  }
  visit(root, null, 0);
  return nodes;
}

function isOpaqueNode(node, designer) {
  if (!designer.editable.has(node.componentName) && !BOUNDARIES.has(node.componentName)) {
    return true;
  }
  return OPAQUE_PROPS.some(key => Object.hasOwn(node.props || {}, key));
}

function getEditable(index, id, designer, { allowStartUpdate = false } = {}) {
  const entry = index.get(id);
  if (!entry) {
    fail('FLOW_DRAFT_NODE_NOT_FOUND', `Node "${id}" was not found in the current canvas`, { nodeId: id });
  }
  const isAllowedStart = allowStartUpdate && entry.node.componentName === 'ApplyNode';
  if ((!designer.editable.has(entry.node.componentName) && !isAllowedStart)
      || OPAQUE_PROPS.some(key => Object.hasOwn(entry.node.props || {}, key))) {
    fail('FLOW_DRAFT_NODE_UNSUPPORTED', 'The target node does not support draft edits', { nodeId: id });
  }
  return entry;
}

function checkEditableSubtree(node, index, designer) {
  getEditable(index, node.id, designer);
  node.children?.forEach(child => checkEditableSubtree(child, index, designer));
}

function getDestination(root, index, change, designer) {
  const parent = Object.hasOwn(change, 'parentId')
    ? getEditable(index, change.parentId, designer).node
    : root;
  if (parent !== root && !DESTINATIONS.has(parent.componentName)) {
    fail('FLOW_DRAFT_INVALID_DESTINATION', 'A destination must be the canvas, a condition or parallel branch, or a cycle body');
  }
  const children = parent.children || [];
  if (Object.hasOwn(change, 'afterId')) {
    const after = index.get(change.afterId);
    if (!after || after.parent !== parent || after.node.componentName === 'EndNode') {
      fail('FLOW_DRAFT_INVALID_ANCHOR', 'The insertion anchor must belong to the destination', { afterId: change.afterId });
    }
    return { parent, position: after.index + 1 };
  }
  return {
    parent,
    position: children.at(-1)?.componentName === 'EndNode' ? children.length - 1 : children.length,
  };
}

function editText(previous, value, field) {
  if (typeof value !== 'string' || (field === 'name' && !value.trim())) {
    fail('FLOW_DRAFT_INVALID_TEXT', `Invalid node ${field}`, { field });
  }
  if (previous === undefined || typeof previous === 'string') {
    return value;
  }
  if (isRecord(previous) && (previous.type === 'i18n'
      || ['zh_CN', 'en_US', 'zh_HK'].some(key => typeof previous[key] === 'string'))) {
    return { ...previous, zh_CN: value };
  }
  fail('FLOW_DRAFT_INVALID_TEXT', `Unsupported node ${field} format`, { field });
}

function isRouteTarget(node) {
  return node.componentName !== 'CanvasEngine' && !BRANCHES.has(node.componentName)
    && (node.componentName !== 'ConditionContainer' || node.type === 'parallel');
}

function approvalContext(index, start, end, boundariesOnly = false) {
  const nodeNameToIdMap = Object.create(null);
  const labels = new Map();
  for (const { node } of index.values()) {
    if (!isRouteTarget(node) || (boundariesOnly && node !== start && node !== end)) {
      continue;
    }
    nodeNameToIdMap[node.id] = node.id;
    const label = displayLabel(node.props?.name) || displayLabel(node.title);
    if (label) {
      labels.set(label, labels.has(label) ? null : node.id);
    }
  }
  for (const [node, aliases] of [
    [start, ['apply', '发起人', '发起节点']],
    [end, ['end', 'finish', '结束', '结束节点']],
  ]) {
    if (node) {
      for (const alias of aliases) {
        nodeNameToIdMap[alias] ??= node.id;
      }
    }
  }
  for (const [label, id] of labels) {
    if (id) {
      nodeNameToIdMap[label] ??= id;
    }
  }
  return { nodeNameToIdMap, existingNodeNames: [...labels.keys()] };
}

function upstreamNodes(index, parent, position) {
  const scopes = [];
  while (parent) {
    if (parent.componentName !== 'ConditionContainer') {
      scopes.unshift((parent.children || []).slice(0, position));
    }
    const entry = index.get(parent.id);
    parent = entry.parent;
    position = entry.index;
  }
  return scopes.flat();
}

function danglingApprovalRoutes(index) {
  const dangling = new Map();
  for (const { node } of index.values()) {
    const routeRule = node.props?.routeRule;
    if (!isRecord(routeRule)) {
      continue;
    }
    const rules = Array.isArray(routeRule.rules) ? routeRule.rules : [];
    const invalidTargets = [routeRule.defaultNextId, ...rules.map(rule => rule?.nextId)]
      .flat().filter(isId).filter(id => {
        const target = index.get(id)?.node;
        return !target || !isRouteTarget(target);
      });
    if (invalidTargets.length) {
      dangling.set(node.id, new Set(invalidTargets));
    }
  }
  return dangling;
}

function validateApprovalRoutes(index, baseline) {
  for (const [nodeId, targets] of danglingApprovalRoutes(index)) {
    const targetId = [...targets].find(id => !baseline.get(nodeId)?.has(id));
    if (targetId) {
      fail('FLOW_DRAFT_ROUTE_TARGET_MISSING', 'A jump rule references a missing or invalid node', { nodeId, targetId });
    }
  }
}

function updateNode(entry, changes, designer, context = {}) {
  if (!isRecord(changes) || Object.keys(changes).length === 0) {
    fail('FLOW_DRAFT_EMPTY_UPDATE', 'Expected a nonempty node update');
  }
  const { name, description, ...configuration } = changes;
  if (entry.node.componentName === 'ApplyNode' && (Object.hasOwn(changes, 'name') || Object.hasOwn(changes, 'description'))) {
    fail('FLOW_DRAFT_NODE_UNSUPPORTED', 'Start node only supports formConfig updates');
  }
  const replacement = Object.keys(configuration).length > 0
    ? designer.update(entry.node, configuration, context)
    : structuredClone(entry.node);
  for (const [field, value] of [['name', name], ['description', description]]) {
    if (Object.hasOwn(changes, field)) {
      replacement.props ||= {};
      replacement.props[field] = editText(replacement.props[field], value, field);
    }
  }
  entry.parent.children[entry.index] = replacement;
  return replacement;
}

function applyGlobalSetting(result, changes) {
  if (!isRecord(changes) || Object.keys(changes).length === 0) {
    fail('FLOW_DRAFT_INVALID_GLOBAL_SETTING', 'Expected a nonempty globalSetting update');
  }
  const next = { ...(isRecord(result.globalSetting) ? result.globalSetting : {}) };
  for (const [key, value] of Object.entries(changes)) {
    if (GLOBAL_SETTING_BOOLEAN_FIELDS.has(key)) {
      if (typeof value !== 'boolean') {
        fail('FLOW_DRAFT_INVALID_GLOBAL_SETTING', `Expected boolean value for globalSetting.${key}`, { field: key });
      }
      next[key] = value;
    } else if (key === 'behaviorList') {
      if (!Array.isArray(value)) {
        fail('FLOW_DRAFT_INVALID_GLOBAL_SETTING', 'Expected array for globalSetting.behaviorList', { field: key });
      }
      next.behaviorList = normalizeBehaviorList(value);
    } else {
      fail('FLOW_DRAFT_INVALID_GLOBAL_SETTING', `Unsupported globalSetting field "${key}"`, { field: key });
    }
  }
  result.globalSetting = next;
}

function summarizeActorRules(props) {
  if (isRecord(props.multiApproverRules)) {
    const mode = props.multiApproverRules.approvalType_multi;
    const rules = Array.isArray(props.multiApproverRules.multiRules) ? props.multiApproverRules.multiRules : [];
    const descriptions = rules.map(rule => displayLabel(rule?.description) || rule?.type).filter(Boolean);
    return {
      mode: mode || undefined,
      actors: descriptions.length ? descriptions : undefined,
    };
  }
  if (isRecord(props.approverRules)) {
    const rules = props.approverRules;
    const summary = {};
    if (rules.type) { summary.actorType = rules.type; }
    const desc = displayLabel(rules.description);
    if (desc) { summary.actorSummary = desc; }
    if (Array.isArray(rules.approvals) && rules.approvals.length) {
      summary.actorIds = rules.approvals
        .map(item => (isRecord(item) ? (item.id || item.value) : item))
        .filter(Boolean)
        .slice(0, 10);
    }
    return summary;
  }
  return {};
}

function summarizeCondition(props) {
  if (props.isDefault === true) {
    return { isDefault: true };
  }
  const group = props.conditions?.conditions || props.conditions;
  const rules = Array.isArray(group?.rules) ? group.rules : [];
  if (!rules.length) {
    return {};
  }
  return {
    logic: group.condition || 'AND',
    rules: rules.slice(0, 12).map(rule => ({
      fieldId: rule.id || rule.fieldId,
      op: rule.opCode || rule.op,
      value: rule.value ?? rule.ruleValue,
    })),
  };
}

function summarizeNode(node, designer, selectedSet) {
  const props = isRecord(node.props) ? node.props : {};
  const item = {
    id: node.id,
    componentName: node.componentName,
  };
  const name = displayLabel(props.name) || displayLabel(node.title);
  if (name) { item.name = name; }
  if (selectedSet.has(node.id)) { item.selected = true; }
  if (node.type) { item.type = node.type; }

  const opaque = isOpaqueNode(node, designer);
  if (opaque) {
    item.opaque = true;
    item.editable = false;
  } else if (BOUNDARIES.has(node.componentName)) {
    item.boundary = true;
  }

  Object.assign(item, summarizeActorRules(props));

  if (node.componentName === 'ConditionNode') {
    Object.assign(item, summarizeCondition(props));
  }
  if (node.componentName === 'SendMessageNode' && isRecord(props.sendMessageRules)) {
    const info = props.sendMessageRules.messageInfo || {};
    const title = typeof info.title === 'string' ? info.title : info.title?.input;
    const content = typeof info.content === 'string' ? info.content : info.content?.input;
    if (title) { item.title = String(title).slice(0, 80); }
    if (content) { item.content = String(content).slice(0, 120); }
  }
  if (node.componentName === 'StartNode' && isRecord(props.start)) {
    item.trigger = {
      type: props.start.type,
      triggerType: props.start.triggerType,
      formEventType: props.start.formEventType,
      formUuid: props.start.formUuid,
    };
  }
  if (node.componentName === AI_EXECUTOR_COMPONENT_NAME && !opaque) {
    Object.assign(item, summarizeAiNode(node));
  }
  if (isRecord(props.formConfig) && Array.isArray(props.formConfig.behaviorList) && props.formConfig.behaviorList.length) {
    item.fieldPermissionCount = props.formConfig.behaviorList.length;
  }
  if (isRecord(props.actions) && Array.isArray(props.actions.normalActions)) {
    item.actions = props.actions.normalActions
      .filter(action => action && action.hidden !== true)
      .map(action => action.action)
      .filter(Boolean);
  }
  if (Array.isArray(node.children) && node.children.length) {
    item.children = node.children.map(child => summarizeNode(child, designer, selectedSet));
  }
  return item;
}

function readFlowDraftTree(draft, kind) {
  if (typeof kind !== 'string' || !Object.hasOwn(DESIGNERS, kind) || !isRecord(draft)) {
    fail('FLOW_DRAFT_INVALID_REQUEST', 'Invalid flow draft outline request');
  }
  const designer = DESIGNERS[kind];
  const root = draft.schema;
  const index = indexDraft(root, designer.start);
  return { designer, root, index };
}

function summarizeFlowMetadata(draft, kind, root, index, selectedSet) {
  const start = root.children[0];
  const formUuid = draft.bindingForm || start?.props?.start?.formUuid || null;
  const nonBoundaryCount = Math.max(0, root.children.length - (
    (start?.componentName === DESIGNERS[kind].start ? 1 : 0)
    + (root.children.at(-1)?.componentName === 'EndNode' ? 1 : 0)
  ));
  const metadata = {
    kind,
    bindingForm: formUuid,
    isBlank: nonBoundaryCount === 0,
    nodeCount: index.size - 1,
    selectedNodeIds: [...selectedSet],
  };
  if (isRecord(draft.globalSetting) && Object.keys(draft.globalSetting).length) {
    const flags = {};
    for (const key of GLOBAL_SETTING_BOOLEAN_FIELDS) {
      if (typeof draft.globalSetting[key] === 'boolean') {
        flags[key] = draft.globalSetting[key];
      }
    }
    if (Array.isArray(draft.globalSetting.behaviorList) && draft.globalSetting.behaviorList.length) {
      flags.behaviorListCount = draft.globalSetting.behaviorList.length;
    }
    if (Object.keys(flags).length) {
      metadata.globalSetting = flags;
    }
  }
  return metadata;
}

function summarizeFlowDraft(draft, { kind, selectedNodeIds = [] } = {}) {
  const { designer, root, index } = readFlowDraftTree(draft, kind);
  const selectedSet = new Set(selectedNodeIds);
  const { globalSetting, ...metadata } = summarizeFlowMetadata(draft, kind, root, index, selectedSet);
  return {
    ...metadata,
    nodes: root.children.map(child => summarizeNode(child, designer, selectedSet)),
    ...(globalSetting ? { globalSetting } : {}),
  };
}

function describeFlowNode(node, designer, selectedSet) {
  const name = displayLabel(node.props?.name) || displayLabel(node.title);
  const opaque = isOpaqueNode(node, designer);
  return {
    id: node.id,
    componentName: node.componentName,
    ...(name ? { name: name.slice(0, 80) } : {}),
    ...(name.length > 80 ? { nameTruncated: true } : {}),
    editable: !opaque && designer.editable.has(node.componentName),
    ...(selectedSet.has(node.id) ? { selected: true } : {}),
    ...(opaque ? { opaque: true } : {}),
    ...(BOUNDARIES.has(node.componentName) ? { boundary: true } : {}),
    ...(isId(node.type) ? { type: node.type } : {}),
  };
}

function indexFlowNode(node, designer, selectedSet) {
  const { editable, ...identity } = describeFlowNode(node, designer, selectedSet);
  const children = node.children?.map(child => indexFlowNode(child, designer, selectedSet));
  return {
    ...identity,
    ...(editable ? {} : { editable: false }),
    ...(children?.length ? { children } : {}),
  };
}

function pickStringFields(source, fields) {
  const result = {};
  for (const field of fields) {
    if (isId(source?.[field])) {
      result[field] = source[field];
    }
  }
  return result;
}

function inspectConditions(condition, isDefault) {
  if (isDefault === true || condition?.isDefault === true) {
    return { isDefault: true };
  }
  if (condition?.calculate === 'all') {
    return { calculate: 'all' };
  }
  const group = condition?.conditions || condition;
  if (!Array.isArray(group?.rules)) {
    return undefined;
  }
  return {
    logic: isId(group.condition) ? group.condition : 'AND',
    ruleCount: group.rules.length,
    rules: group.rules.slice(0, 12).map(rule => {
      const value = isRecord(rule) && Object.hasOwn(rule, 'value') ? rule.value : rule?.ruleValue;
      const valueIsCompact = value === null || typeof value === 'boolean' || Number.isFinite(value)
        || (typeof value === 'string' && value.length <= 120);
      return {
        ...pickStringFields({
          fieldId: rule?.id || rule?.fieldId,
          op: rule?.opCode || rule?.op,
          valueType: rule?.valueType,
        }, ['fieldId', 'op', 'valueType']),
        ...(valueIsCompact ? { value } : value !== undefined ? { valueOmitted: true } : {}),
        ...(Array.isArray(rule?.rules) ? { nestedRuleCount: rule.rules.length } : {}),
      };
    }),
  };
}

function inspectFlowNode(entry, root, designer, selectedSet) {
  const item = {
    ...describeFlowNode(entry.node, designer, selectedSet),
    parentId: entry.parent === root ? null : entry.parent.id,
    position: entry.index,
  };
  if (item.opaque) {
    return item;
  }
  const props = entry.node.props || {};
  const details = {};
  const actor = summarizeActorRules(props);
  Object.assign(details, pickStringFields(actor, ['mode', 'actorType', 'actorSummary']));
  for (const field of ['actors', 'actorIds']) {
    if (Array.isArray(actor[field])) {
      details[field] = actor[field].filter(isId).slice(0, 10);
    }
  }
  if (Array.isArray(props.multiApproverRules?.multiRules)) {
    details.actorRuleCount = props.multiApproverRules.multiRules.length;
  }
  if (Array.isArray(props.approverRules?.approvals)) {
    details.actorIdCount = props.approverRules.approvals.length;
  }
  if (BRANCHES.has(item.componentName)) {
    const condition = inspectConditions(props.conditions, props.isDefault);
    if (condition) {
      details.condition = condition;
    }
  }
  if (item.componentName === 'StartNode' && isRecord(props.start)) {
    details.trigger = pickStringFields(props.start, ['type', 'triggerType', 'formEventType', 'formUuid']);
  }
  if (item.componentName === 'SendMessageNode' && isRecord(props.sendMessageRules?.messageInfo)) {
    const info = props.sendMessageRules.messageInfo;
    const title = displayLabel(info.title?.input ?? info.title);
    const content = displayLabel(info.content?.input ?? info.content);
    details.message = {
      title: title.slice(0, 80),
      content: content.slice(0, 120),
      ...(title.length > 80 || content.length > 120 ? { truncated: true } : {}),
    };
  }
  if (item.componentName === AI_EXECUTOR_COMPONENT_NAME) {
    const aiSummary = summarizeAiNode(entry.node);
    if (Object.keys(aiSummary).length) {
      details.ai = aiSummary;
    }
  }
  if (isRecord(props.routeRule)) {
    const rules = Array.isArray(props.routeRule.rules) ? props.routeRule.rules : [];
    const targetIds = [...new Set(rules.flatMap(rule => rule?.nextId).filter(isId))];
    details.route = {
      ...pickStringFields(props.routeRule, ['defaultNextId']),
      ruleCount: rules.length,
      targetCount: targetIds.length,
      targetIds: targetIds.slice(0, 24),
    };
  }
  const data = props.getData || props.updateDataRules || props.addDataRules || props.deleteData
    || props.cycleContainerRules || props.initiateApprovalRules;
  if (isRecord(data)) {
    details.data = pickStringFields(data, [
      'type', 'sourceId', 'sourceType', 'subSourceId', 'originalType', 'formUuid', 'subFormUuid',
      'filterType', 'insertType', 'blockType', 'processCode',
    ]);
    if (Number.isFinite(data.quantity)) {
      details.data.quantity = data.quantity;
    }
    const condition = inspectConditions(data.condition);
    if (condition) {
      details.data.condition = condition;
    }
    if (Array.isArray(data.assignments)) {
      details.data.assignmentCount = data.assignments.length;
      details.data.assignmentFieldIds = [...new Set(data.assignments.map(item => item?.column || item?.fieldId)
        .filter(isId))].slice(0, 24);
    }
  }
  if (Array.isArray(props.formConfig?.behaviorList)) {
    details.fieldPermissionCount = props.formConfig.behaviorList.length;
  }
  if (Array.isArray(props.actions?.normalActions)) {
    const actions = props.actions.normalActions
      .filter(action => action && action.hidden !== true)
      .map(action => action.action).filter(isId);
    details.actionCount = actions.length;
    details.actions = actions.slice(0, 24);
  }
  return Object.keys(details).length ? { ...item, details } : item;
}

function readFlowDraftView(draft, { kind, selectedNodeIds, inspectIds }) {
  const { designer, root, index } = readFlowDraftTree(draft, kind);
  const selectedSet = new Set(selectedNodeIds.filter(id => id !== root.id && index.has(id)));
  const missingSelectedNodeIds = [...new Set(selectedNodeIds)].filter(id => !selectedSet.has(id));
  const selection = missingSelectedNodeIds.length ? { missingSelectedNodeIds } : {};
  const metadata = summarizeFlowMetadata(draft, kind, root, index, selectedSet);
  const bindingForm = isId(metadata.bindingForm) ? metadata.bindingForm : null;

  if (inspectIds) {
    const nodes = [];
    const missingIds = [];
    for (const id of inspectIds) {
      const entry = index.get(id);
      if (entry?.parent) {
        nodes.push(inspectFlowNode(entry, root, designer, selectedSet));
      } else {
        missingIds.push(id);
      }
    }
    return { inspection: { kind, bindingForm, nodes, missingIds, ...selection } };
  }

  const nodes = root.children.map(node => indexFlowNode(node, designer, selectedSet));
  return { index: { ...metadata, bindingForm, ...selection, nodes } };
}

function applyFlowDraft(request, { includeOutline = true } = {}) {
  checkFields(request, ['kind', 'appType', 'draft', 'selectedNodeIds', 'changes'], 'flow draft request');
  const { kind, appType, draft, selectedNodeIds = [], changes } = request;
  if (typeof kind !== 'string' || !Object.hasOwn(DESIGNERS, kind) || !isRecord(draft)
      || (appType !== undefined && !isId(appType))
      || !Array.isArray(selectedNodeIds) || !selectedNodeIds.every(isId)
      || !Array.isArray(changes) || changes.length < 1 || changes.length > 256) {
    fail('FLOW_DRAFT_INVALID_REQUEST', 'Invalid flow draft request');
  }
  const designer = DESIGNERS[kind];
  const result = structuredClone(draft);
  const root = result.schema;
  let index = indexDraft(root, designer.start);
  const isApproval = kind === 'approval_flow';
  const baselineApprovalRoutes = isApproval ? danglingApprovalRoutes(index) : null;
  const usedIds = new Set(index.keys());
  const selected = new Set(selectedNodeIds);
  if (selected.has(root.id) || [...selected].some(id => !index.has(id))) {
    fail('FLOW_DRAFT_UNKNOWN_SELECTED_NODE', 'Unknown selected node ID');
  }
  const startNode = () => root.children[0]?.componentName === designer.start ? root.children[0] : undefined;
  const end = root.children.at(-1)?.componentName === 'EndNode' ? root.children.at(-1) : undefined;
  const compileContext = { endId: end?.id, appType, formUuid: result.bindingForm || startNode()?.props?.start?.formUuid };
  const diffSummary = [];

  const reserveTreeIds = (node) => {
    if (usedIds.has(node.id)) {
      fail('FLOW_DRAFT_DUPLICATE_NODE_ID', 'A generated node ID was already used in this draft', { nodeId: node.id });
    }
    usedIds.add(node.id);
    node.children?.forEach(reserveTreeIds);
  };

  for (const change of changes) {
    const op = change?.op;
    if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) {
      fail('FLOW_DRAFT_UNSUPPORTED_OP', 'Unsupported flow draft operation');
    }
    checkFields(change, OPERATIONS[op], 'flow draft operation');
    if (['nodeId', 'afterId', 'parentId'].some(key => Object.hasOwn(change, key) && !isId(change[key]))) {
      fail('FLOW_DRAFT_INVALID_REFERENCE', 'Invalid flow draft node reference');
    }

    if (op === 'update_global_setting') {
      applyGlobalSetting(result, change.changes);
      diffSummary.push({ op: 'update_global_setting', fields: Object.keys(change.changes) });
      continue;
    }

    if (op === 'update') {
      const entry = getEditable(index, change.nodeId, designer, { allowStartUpdate: isApproval });
      const context = isApproval
        ? approvalContext(index, startNode(), end)
        : { ...compileContext, upstreamNodes: upstreamNodes(index, entry.parent, entry.index) };
      const updated = updateNode(entry, change.changes, designer, context);
      diffSummary.push({
        op: 'update',
        nodeId: change.nodeId,
        name: displayLabel(updated.props?.name),
        fields: Object.keys(change.changes),
      });
      index = indexDraft(root, designer.start);
      continue;
    }

    const start = startNode();
    if (!start || !end) {
      fail('FLOW_DRAFT_BOUNDARY_REQUIRED', 'Structural edits require native start and end nodes');
    }

    if (op === 'replace_flow') {
      if (!Array.isArray(change.nodes) || !change.nodes.length) {
        fail('FLOW_DRAFT_INVALID_REQUEST', 'replace_flow requires a non-empty nodes array', { field: 'nodes' });
      }
      root.children.slice(1, -1).forEach(node => checkEditableSubtree(node, index, designer));
      const context = isApproval ? approvalContext(index, start, end, true) : { upstreamNodes: [start] };
      const newNodes = designer.compile(change.nodes, { ...compileContext, ...context });
      newNodes.forEach(reserveTreeIds);
      const nextStart = structuredClone(start);
      if (Object.hasOwn(change, 'startFormConfig')) {
        if (!isApproval) {
          fail('FLOW_DRAFT_INVALID_FIELDS', 'startFormConfig is only supported for approval_flow', { field: 'startFormConfig' });
        }
        getEditable(index, start.id, designer, { allowStartUpdate: true });
        nextStart.props = {
          ...(nextStart.props || {}),
          formConfig: normalizeFormConfigInput(change.startFormConfig),
        };
      }
      if (Object.hasOwn(change, 'globalSetting')) {
        applyGlobalSetting(result, change.globalSetting);
      }
      root.children = [nextStart, ...newNodes, end];
      diffSummary.push({
        op: 'replace_flow',
        nodeCount: newNodes.length,
        nodeNames: newNodes.map(node => displayLabel(node.props?.name) || node.componentName),
      });
      index = indexDraft(root, designer.start);
      continue;
    }

    if (op === 'insert') {
      const { parent, position } = getDestination(root, index, change, designer);
      const context = isApproval ? approvalContext(index, start, end) : { upstreamNodes: upstreamNodes(index, parent, position) };
      const newNodes = designer.compile(change.nodes, { ...compileContext, ...context });
      newNodes.forEach(reserveTreeIds);
      parent.children ||= [];
      parent.children.splice(position, 0, ...newNodes);
      diffSummary.push({
        op: 'insert',
        parentId: parent === root ? null : parent.id,
        afterId: change.afterId || null,
        nodeIds: newNodes.map(node => node.id),
        nodeNames: newNodes.map(node => displayLabel(node.props?.name) || node.componentName),
      });
      index = indexDraft(root, designer.start);
      continue;
    }

    const { node, parent, index: position } = getEditable(index, change.nodeId, designer);
    if (BRANCHES.has(node.componentName)) {
      fail('FLOW_DRAFT_BRANCH_UNSUPPORTED', 'Branch items are edited through their condition or parallel block', { nodeId: change.nodeId });
    }
    checkEditableSubtree(node, index, designer);
    if (op === 'move') {
      const destination = getDestination(root, index, change, designer);
      if (change.afterId === node.id || includesNode(node, destination.parent.id)) {
        fail('FLOW_DRAFT_INVALID_MOVE', 'A node cannot be moved into itself or its descendants', { nodeId: change.nodeId });
      }
      parent.children.splice(position, 1);
      destination.parent.children ||= [];
      const offset = destination.parent === parent && position < destination.position ? 1 : 0;
      destination.parent.children.splice(destination.position - offset, 0, node);
      diffSummary.push({
        op: 'move',
        nodeId: node.id,
        name: displayLabel(node.props?.name),
        parentId: destination.parent === root ? null : destination.parent.id,
        afterId: change.afterId || null,
      });
    } else {
      parent.children.splice(position, 1);
      diffSummary.push({
        op: 'remove',
        nodeId: node.id,
        name: displayLabel(node.props?.name),
      });
    }
    index = indexDraft(root, designer.start);
  }

  if (isApproval) {
    validateApprovalRoutes(index, baselineApprovalRoutes);
  } else {
    validateLogicDraftGraph(root, { baseline: draft.schema });
  }

  return {
    ok: true,
    draft: result,
    ...(includeOutline ? {
      outline: summarizeFlowDraft(result, { kind, selectedNodeIds: selectedNodeIds.filter(id => index.has(id)) }),
    } : {}),
    diffSummary,
  };
}

function includesNode(node, id) {
  return node.id === id || Boolean(node.children?.some(child => includesNode(child, id)));
}

function readJsonArgOrFile(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) {
    fail('FLOW_DRAFT_INVALID_REQUEST', USAGE);
  }
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return safeParseJson(trimmed);
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    fail('FLOW_DRAFT_FILE_NOT_FOUND', `Input file not found: ${resolved}`);
  }
  return safeParseJson(fs.readFileSync(resolved, 'utf8'));
}

async function readStdinRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) {
      fail('FLOW_DRAFT_TOO_LARGE', 'Flow draft input exceeds 4 MiB');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail('FLOW_DRAFT_INVALID_JSON', 'Expected a flow draft JSON request on standard input');
  }
}

// 以宿主发送时的单选为准，只检查这批操作开始前已存在的节点。
function checkApprovalUpdateTarget(draft, changes, selectedNodeId) {
  const otherUpdates = changes.filter(change => change?.op === 'update' && change.nodeId !== selectedNodeId);
  if (!otherUpdates.length) {
    return;
  }
  const index = indexDraft(draft?.schema, DESIGNERS.approval_flow.start);
  const mismatch = otherUpdates.find(change => index.has(change.nodeId));
  if (!mismatch) {
    return;
  }
  const selected = index.get(selectedNodeId)?.node;
  if (!selected || selected === draft.schema) {
    fail('FLOW_DRAFT_UNKNOWN_SELECTED_NODE', 'The selected node is no longer available. Select it again.', { selectedNodeId });
  }
  const name = displayLabel(selected.props?.name) || displayLabel(selected.title);
  fail('FLOW_DRAFT_SELECTION_MISMATCH',
    'No changes written. Use --inspect with details.selectedNodeId, then retry with that ID as update.nodeId.', {
      selectedNodeId, selectedNodeName: name.slice(0, 80), targetNodeId: mismatch.nodeId,
    });
}

function parseCliArgs(args, env = process.env) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        'draft-file': { type: 'string' },
        'data-file': { type: 'string' },
        kind: { type: 'string' },
        'app-type': { type: 'string' },
        selected: { type: 'string' },
        outline: { type: 'boolean', default: false },
        index: { type: 'boolean', default: false },
        inspect: { type: 'string' },
        output: { type: 'string' },
        'summary-only': { type: 'boolean', default: false },
      },
      strict: true,
    }));
  } catch {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', USAGE);
  }
  // 设计器草稿模式下，宿主声明的草稿文件、设计器类型、应用和选中节点作为默认值，
  // 草稿文件同时是默认输出，多次调用持续完善同一个本地候选。
  const designer = readDesignerDraftContext(env);
  if (designer && !Object.hasOwn(DESIGNERS, designer.kind)) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', `Designer draft mode is editing a ${designer.kind}; use "openyida create-form draft" instead.`);
  }
  if (designer && isId(values.kind) && values.kind !== designer.kind) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', `Designer draft mode is bound to ${designer.kind}.`);
  }
  const draftFile = isId(values['draft-file']) ? values['draft-file'] : designer?.draftFile;
  const dataFile = values['data-file'];
  const kind = isId(values.kind) ? values.kind : designer?.kind;
  const appType = isId(values['app-type']) ? values['app-type'] : designer?.appType;
  const scopedRead = values.index || values.inspect !== undefined;
  const readingModes = [values.outline, values.index, values.inspect !== undefined].filter(Boolean);
  const summaryOnly = values['summary-only'];
  if (readingModes.length > 1 || (readingModes.length > 0 && summaryOnly)
      || (scopedRead && (dataFile !== undefined || values.output !== undefined))) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', 'Use one read mode without --data-file, --output or --summary-only.');
  }
  const inspectIds = values.inspect?.split(',').map(id => id.trim());
  if (inspectIds?.some(id => !isId(id))) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', '--inspect requires a comma-separated list of node IDs.');
  }
  const output = isId(values.output) ? values.output : designer?.draftFile;
  if (summaryOnly && !output) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', '--summary-only requires an output file.');
  }
  if (!isId(draftFile) || !isId(kind)) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', USAGE);
  }
  const explicitSelected = isId(values.selected)
    ? values.selected.split(',').map(item => item.trim()).filter(Boolean)
    : null;
  const draft = readJsonArgOrFile(draftFile);
  if (values.outline) {
    // 宿主的选中节点只用于在大纲中标注指代；编辑时不默认带入，避免节点被删除后后续调用失败。
    return { mode: 'outline', kind, draft, selectedNodeIds: explicitSelected || designer?.selectedNodeIds || [] };
  }
  if (values.index || inspectIds) {
    return {
      mode: 'view',
      kind,
      draft,
      selectedNodeIds: explicitSelected || designer?.selectedNodeIds || [],
      inspectIds: inspectIds && [...new Set(inspectIds)],
    };
  }
  const selectedNodeIds = explicitSelected || [];
  if (!isId(dataFile)) {
    fail('FLOW_DRAFT_INVALID_ARGUMENTS', USAGE);
  }
  const changes = readJsonArgOrFile(dataFile);
  if (designer?.kind === 'approval_flow' && designer.selectedNodeIds.length === 1 && Array.isArray(changes)) {
    checkApprovalUpdateTarget(draft, changes, designer.selectedNodeIds[0]);
  }
  return {
    mode: 'apply',
    output,
    summaryOnly,
    request: {
      kind,
      ...(isId(appType) ? { appType } : {}),
      draft,
      ...(selectedNodeIds.length ? { selectedNodeIds } : {}),
      changes,
    },
  };
}

async function run(args = [], { env = process.env } = {}) {
  try {
    if (!Array.isArray(args) || args.length === 0) {
      if (readDesignerDraftContext(env)) {
        fail('FLOW_DRAFT_INVALID_ARGUMENTS', USAGE);
      }
      const request = await readStdinRequest();
      const output = applyFlowDraft(request);
      process.stdout.write(`${JSON.stringify(output)}\n`);
      return;
    }
    const parsed = parseCliArgs(args, env);
    if (parsed.mode === 'outline') {
      const output = { ok: true, outline: summarizeFlowDraft(parsed.draft, { kind: parsed.kind, selectedNodeIds: parsed.selectedNodeIds }) };
      process.stdout.write(`${JSON.stringify(output)}\n`);
      return;
    }
    if (parsed.mode === 'view') {
      process.stdout.write(`${JSON.stringify({ ok: true, ...readFlowDraftView(parsed.draft, parsed) })}\n`);
      return;
    }
    const result = applyFlowDraft(parsed.request, { includeOutline: !parsed.summaryOnly });
    if (!parsed.output) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }
    // 候选写入文件，标准输出只保留大纲和差异摘要，避免完整 Schema 进入智能体上下文。
    const { draft: candidate, ...summary } = result;
    const written = writeDraftFile(parsed.output, candidate);
    process.stdout.write(`${JSON.stringify({ ...summary, output: written })}\n`);
  } catch (error) {
    const payload = {
      ok: false,
      code: error?.code || 'FLOW_DRAFT_FAILED',
      message: error?.message || 'Flow draft transformation failed',
      ...(isRecord(error?.details) && Object.keys(error.details).length ? { details: error.details } : {}),
    };
    process.stdout.write(`${JSON.stringify(payload)}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  FlowDraftError,
  applyFlowDraft,
  run,
  summarizeFlowDraft,
};
