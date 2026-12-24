'use strict';

const { CliError } = require('../core/cli-error');
const { collectAiNodeReferences } = require('./integration-ai-node');

const QUERY_COMPONENTS = new Set(['GetSingleDataNode', 'GetBatchDataNode']);

function visitConditions(group, addFormulaReferences) {
  for (const rule of Array.isArray(group?.rules) ? group.rules : []) {
    addFormulaReferences(rule?.id || rule?.fieldId);
    if (rule?.valueType === 'processVar' || rule?.valueType === 'column') {
      addFormulaReferences(rule.value);
      addFormulaReferences(rule.ruleValue?.value);
      addFormulaReferences(rule.__source || rule.ruleValue?.__source);
    }
    visitConditions(rule, addFormulaReferences);
  }
}

function collectReferences(node) {
  const references = [];
  const props = node.props || {};
  const add = (sourceId, type) => { references.push({ sourceId, type }); };
  const addFormula = value => {
    if (typeof value !== 'string') { return; }
    for (const match of value.matchAll(/\$\{([^}]+)\}\.|#\{([^}/]+)\/\/[^}]+\}/g)) {
      add(match[1] || match[2], 'node');
    }
  };
  const addAssignments = assignments => {
    for (const assignment of Array.isArray(assignments) ? assignments : []) {
      if (assignment?.valueType === 'processVar' || assignment?.valueType === 'column') {
        addFormula(assignment.value);
        addFormula(assignment.__source);
      }
    }
  };

  if (QUERY_COMPONENTS.has(node.componentName)) {
    if (props.getData?.originalType === 'sub_table') { add(props.getData.sourceId, 'single query'); }
    visitConditions(props.getData?.condition, addFormula);
  } else if (node.componentName === 'UpdateDataNode' && props.updateDataRules) {
    const rules = props.updateDataRules;
    if (rules.type === 'node' || rules.sourceId) { add(rules.sourceId, 'query'); }
    visitConditions(rules.condition, addFormula);
    addAssignments(rules.assignments);
  } else if (node.componentName === 'DeleteDataNode' && props.deleteData) {
    add(props.deleteData.sourceId, 'query');
  } else if (node.componentName === 'AddDataNode' && props.addDataRules) {
    const rules = props.addDataRules;
    if (rules.type === 'batch') { add(rules.sourceId, 'batch query'); }
    if (rules.insertType === 'sub_table') { add(rules.formUuid, 'subtable parent'); }
    addAssignments(rules.assignments);
  } else if (node.componentName === 'CycleContainer') {
    add(props.cycleContainerRules?.sourceId, 'batch query');
  } else if (node.componentName === 'ConditionNode' || node.componentName === 'ParallelNode') {
    const conditions = props.conditions;
    visitConditions(conditions?.conditions || conditions, addFormula);
    addFormula(conditions?.expression);
    addFormula(conditions?.__source);
  } else if (node.componentName === 'AIExecutor') {
    references.push(...collectAiNodeReferences(node));
  }
  return references;
}

function isCompatibleSource(node, type) {
  if (!node) { return false; }
  const component = node.componentName;
  switch (type) {
    case 'batch query': return component === 'GetBatchDataNode';
    case 'single query': return component === 'GetSingleDataNode' && node.props?.getData?.originalType !== 'sub_table';
    case 'query': return QUERY_COMPONENTS.has(component);
    case 'subtable parent': return isCompatibleSource(node, 'single query')
      || component === 'AddDataNode' && node.props?.addDataRules?.type === 'single'
        && node.props?.addDataRules?.insertType === 'form';
    default: return true;
  }
}

function inspectGraph(root) {
  const invalid = new Map();
  const cycles = new Set();
  function visit(nodes, upstream) {
    const seen = new Map(upstream);
    for (const node of nodes || []) {
      for (const { sourceId, type } of collectReferences(node)) {
        const source = typeof sourceId === 'string'
          ? seen.get(sourceId) || (sourceId.startsWith('batch_') && seen.get(sourceId.slice(6)))
          : null;
        if (!isCompatibleSource(source, type)) {
          const key = JSON.stringify([node.id, type, sourceId]);
          invalid.set(key, { nodeId: node.id, sourceId, sourceKind: type });
        }
      }
      if (node.componentName === 'ConditionContainer') {
        for (const branch of node.children || []) { visit([branch], seen); }
      } else if (['ConditionNode', 'ParallelNode', 'CycleContainer'].includes(node.componentName)) {
        if (node.componentName === 'CycleContainer') { cycles.add(node.id); }
        visit(node.children, seen);
      }
      seen.set(node.id, node);
    }
  }
  visit(root?.children, new Map());
  return { invalid, cycles };
}

function validateLogicDraftGraph(root, { baseline } = {}) {
  const candidate = inspectGraph(root);
  const previous = inspectGraph(baseline);
  if (candidate.cycles.size > 1 && [...candidate.cycles].some(id => !previous.cycles.has(id))) {
    throw new CliError('An automation can contain at most one cycle', { code: 'FLOW_DRAFT_CYCLE_LIMIT' });
  }
  for (const [key, details] of candidate.invalid) {
    if (!previous.invalid.has(key)) {
      throw new CliError(`Node "${details.nodeId}" requires an upstream ${details.sourceKind}: ${details.sourceId ?? '(missing)'}`, {
        code: 'FLOW_DRAFT_INVALID_SOURCE', details,
      });
    }
  }
}

module.exports = { validateLogicDraftGraph };
