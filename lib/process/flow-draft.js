'use strict';

const { compileApprovalDraftNodes, updateApprovalDraftNode } = require('./approval-flow-draft');
const { compileLogicDraftNodes, updateLogicDraftNode } = require('../integration/logic-flow-draft');

const COMMON_NODES = [
  'ConditionContainer', 'ConditionNode', 'ParallelNode', 'SendMessageNode', 'SendEmailNode',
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
    editable: new Set([...COMMON_NODES, 'InitiateApprovalNode']),
    compile: compileLogicDraftNodes,
    update: updateLogicDraftNode,
  },
};
const BOUNDARIES = new Set(['ApplyNode', 'StartNode', 'EndNode']);
const BRANCHES = new Set(['ConditionNode', 'ParallelNode']);
const OPAQUE_PROPS = ['connectorRules', 'groovy', 'JavaScript', 'workFlowRules'];
const OPERATIONS = {
  insert: ['op', 'parentId', 'afterId', 'nodes'],
  update: ['op', 'nodeId', 'changes'],
  move: ['op', 'nodeId', 'parentId', 'afterId'],
  remove: ['op', 'nodeId'],
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function checkFields(value, fields, label) {
  if (!isRecord(value) || Object.keys(value).some(key => !fields.includes(key))) {
    throw new Error(`Invalid ${label} fields`);
  }
}

function indexDraft(root, start) {
  if (root?.componentName !== 'CanvasEngine' || !Array.isArray(root.children)) {
    throw new Error('Expected a native CanvasEngine schema');
  }
  const nodes = new Map();
  function visit(node, parent, index) {
    if (!isRecord(node) || !isId(node.id) || !isId(node.componentName)
        || (Object.hasOwn(node, 'props') && !isRecord(node.props))
        || (Object.hasOwn(node, 'children') && !Array.isArray(node.children))) {
      throw new Error('Invalid native canvas node');
    }
    if (nodes.has(node.id)) {
      throw new Error('Duplicate native canvas node ID');
    }
    const component = node.componentName;
    if (BOUNDARIES.has(component)) {
      const isStart = component === start && index === 0;
      const isEnd = component === 'EndNode' && index === root.children.length - 1;
      if (parent !== root || !(isStart || isEnd) || node.children?.length) {
        throw new Error('Invalid canvas boundary node');
      }
    }
    if (parent && component === 'CanvasEngine') {
      throw new Error('Unexpected nested canvas root');
    }
    if (parent?.componentName === 'ConditionContainer'
        && component !== 'ConditionNode'
        && !(parent.type === 'parallel' && component === 'ParallelNode')) {
      throw new Error('Invalid canvas branch');
    }
    nodes.set(node.id, { node, parent, index });
    node.children?.forEach((child, position) => visit(child, node, position));
  }
  visit(root, null, 0);
  return nodes;
}

function getEditable(index, id, designer) {
  const entry = index.get(id);
  if (!entry || !designer.editable.has(entry.node.componentName)
      || OPAQUE_PROPS.some(key => Object.hasOwn(entry.node.props || {}, key))) {
    throw new Error('The target node does not support draft edits');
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
  if (parent !== root && !BRANCHES.has(parent.componentName)) {
    throw new Error('A destination must be the canvas or a condition or parallel branch');
  }
  const children = parent.children || [];
  if (Object.hasOwn(change, 'afterId')) {
    const after = index.get(change.afterId);
    if (!after || after.parent !== parent || after.node.componentName === 'EndNode') {
      throw new Error('The insertion anchor must belong to the destination');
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
    throw new Error(`Invalid node ${field}`);
  }
  if (previous === undefined || typeof previous === 'string') {
    return value;
  }
  if (isRecord(previous) && (previous.type === 'i18n'
      || ['zh_CN', 'en_US', 'zh_HK'].some(key => typeof previous[key] === 'string'))) {
    return { ...previous, zh_CN: value };
  }
  throw new Error(`Unsupported node ${field} format`);
}

function updateNode(entry, changes, designer) {
  if (!isRecord(changes) || Object.keys(changes).length === 0) {
    throw new Error('Expected a nonempty node update');
  }
  const { name, description, ...configuration } = changes;
  const replacement = Object.keys(configuration).length > 0
    ? designer.update(entry.node, configuration)
    : entry.node;
  for (const [field, value] of [['name', name], ['description', description]]) {
    if (Object.hasOwn(changes, field)) {
      replacement.props ||= {};
      replacement.props[field] = editText(replacement.props[field], value, field);
    }
  }
  entry.parent.children[entry.index] = replacement;
}

function applyFlowDraft(request) {
  checkFields(request, ['kind', 'appType', 'draft', 'selectedNodeIds', 'changes'], 'flow draft request');
  const { kind, appType, draft, selectedNodeIds = [], changes } = request;
  if (typeof kind !== 'string' || !Object.hasOwn(DESIGNERS, kind) || !isRecord(draft)
      || (appType !== undefined && !isId(appType))
      || !Array.isArray(selectedNodeIds) || !selectedNodeIds.every(isId)
      || !Array.isArray(changes) || changes.length < 1 || changes.length > 256) {
    throw new Error('Invalid flow draft request');
  }
  const designer = DESIGNERS[kind];
  const result = structuredClone(draft);
  const root = result.schema;
  let index = indexDraft(root, designer.start);
  const usedIds = new Set(index.keys());
  const selected = new Set(selectedNodeIds);
  if (selected.has(root.id) || [...selected].some(id => !index.has(id))) {
    throw new Error('Unknown selected node ID');
  }
  const end = root.children.at(-1);
  const endId = end?.componentName === 'EndNode' ? end.id : undefined;
  const start = root.children[0];
  const formUuid = result.bindingForm || start?.props?.start?.formUuid;

  for (const change of changes) {
    const op = change?.op;
    if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) {
      throw new Error('Unsupported flow draft operation');
    }
    checkFields(change, OPERATIONS[op], 'flow draft operation');
    if (['nodeId', 'afterId', 'parentId'].some(key => Object.hasOwn(change, key) && !isId(change[key]))) {
      throw new Error('Invalid flow draft node reference');
    }
    if (selected.size && (op !== 'update' || !selected.has(change.nodeId))) {
      throw new Error('Only selected nodes can be updated');
    }
    if (op === 'update') {
      updateNode(getEditable(index, change.nodeId, designer), change.changes, designer);
      index = indexDraft(root, designer.start);
      continue;
    }
    if (start?.componentName !== designer.start || !endId) {
      throw new Error('Structural edits require native start and end nodes');
    }
    if (op === 'insert') {
      const { parent, position } = getDestination(root, index, change, designer);
      const newNodes = designer.compile(change.nodes, { endId, appType, formUuid });
      const reserveId = (node) => {
        if (usedIds.has(node.id)) {
          throw new Error('A generated node ID was already used in this draft');
        }
        usedIds.add(node.id);
        node.children?.forEach(reserveId);
      };
      newNodes.forEach(reserveId);
      parent.children ||= [];
      parent.children.splice(position, 0, ...newNodes);
      index = indexDraft(root, designer.start);
      continue;
    }
    const { node, parent, index: position } = getEditable(index, change.nodeId, designer);
    if (BRANCHES.has(node.componentName)) {
      throw new Error('Branch items are edited through their condition or parallel block');
    }
    checkEditableSubtree(node, index, designer);
    if (op === 'move') {
      const destination = getDestination(root, index, change, designer);
      if (change.afterId === node.id || includesNode(node, destination.parent.id)) {
        throw new Error('A node cannot be moved into itself or its descendants');
      }
      parent.children.splice(position, 1);
      destination.parent.children ||= [];
      const offset = destination.parent === parent && position < destination.position ? 1 : 0;
      destination.parent.children.splice(destination.position - offset, 0, node);
    } else {
      parent.children.splice(position, 1);
    }
    index = indexDraft(root, designer.start);
  }
  return { draft: result };
}

function includesNode(node, id) {
  return node.id === id || Boolean(node.children?.some(child => includesNode(child, id)));
}

async function run() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      throw new Error('Flow draft input exceeds 1 MiB');
    }
    chunks.push(chunk);
  }
  let request;
  try {
    request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Expected a flow draft JSON request on standard input');
  }
  process.stdout.write(`${JSON.stringify(applyFlowDraft(request))}\n`);
}

module.exports = { applyFlowDraft, run };
