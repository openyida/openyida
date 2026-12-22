'use strict';

const { isDeepStrictEqual } = require('node:util');
const { publishedConfig, assertSameRevision, blocked } = require('./runtime');

function field(fields, id) {
  const matches = [];
  function visit(nodes) {
    for (const node of nodes || []) {
      if (node.props?.fieldId === id) { matches.push(node); }
      if (node.componentName !== 'TableField' && Array.isArray(node.children)) { visit(node.children); }
    }
  }
  visit(fields);
  if (matches.length !== 1) { blocked('FIELD_NOT_FOUND'); }
  return matches[0];
}

function assertId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z][\w-]*$/.test(id)) { blocked('INVALID_FIELD'); }
}

// Native linkage uses all dimensions. Matching only one key would pick an arbitrary inventory row.
function applyLinkage(fields, operation, config) {
  const { fieldId, metricId, match } = operation;
  assertId(fieldId);
  assertId(metricId);
  if (!match || Array.isArray(match) || typeof match !== 'object' || !config.aggregatedFields.length
    || Object.keys(match).length !== config.aggregatedFields.length
    || config.formulaFields.filter(f => f.id === metricId).length !== 1) { blocked('INVALID_MAPPING'); }
  const target = field(fields, fieldId);
  if (target.componentName !== 'NumberField') { blocked('INVALID_FIELD'); }
  const { appType, formUuid } = config;
  const rules = config.aggregatedFields.map(({ id, componentName }) => {
    assertId(id);
    const localId = match[id];
    assertId(localId);
    if (!Object.hasOwn(match, id) || localId === fieldId || !['TextField', 'NumberField'].includes(componentName)
      || field(fields, localId).componentName !== componentName) { blocked('INVALID_MAPPING'); }
    return { ruleId: 'item-' + id, innerFieldId: localId, innerFieldType: componentName, otherFieldId: id, op: 'eq' };
  });
  if (new Set(rules.map(r => r.innerFieldId)).size !== rules.length) { blocked('INVALID_MAPPING'); }
  const comparisons = rules.map(r => `QUERYEQ("${r.otherFieldId}",#{${r.innerFieldId}})`);
  const value = `FETCHDISTINCTDATA("${formUuid}","${metricId}",false,QUERYAND(${comparisons.join(',')}))`;
  const linkage = {
    data: {
      appType, formId: formUuid, conditions: { condition: 'AND', ruleId: 'group-' + fieldId, rules },
      innerLinkageFieldId: fieldId, otherLinkageFieldId: metricId, tableFieldLinkages: [],
      linkageProp: 'linkage', deduplication: false,
    },
    event: { onChange: rules.map(rule => ({
      fieldId: rule.innerFieldId, id: 'assign', __from__: 'linkage',
      params: { target: fieldId, prop: 'linkage', value, type: 'formula', appType },
    })) },
  };
  const props = target.props;
  const complexValue = { complexType: 'linkage', formula: linkage };
  if (props.valueType === 'linkage' && isDeepStrictEqual(props.linkage, linkage)
      && isDeepStrictEqual(props.complexValue, complexValue)) { return; }
  const occupied = v => v !== null && v !== undefined && v !== '';
  if (props.linkage || props.formula || occupied(props.value) || occupied(props.complexValue?.value)
    || props.complexValue?.formula || (props.valueType && props.valueType !== 'custom')
    || (props.complexValue?.complexType && props.complexValue.complexType !== 'custom')) {
    blocked('FIELD_OCCUPIED');
  }
  Object.assign(props, { valueType: 'linkage', linkage, complexValue });
}

async function prepareLinkage(authRef, appType, formUuid, fields, operations) {
  const op = operations[0];
  if (operations.length !== 1 || op.sourceFormUuid === formUuid ||
    Object.keys(op).some(k => !['action', 'sourceFormUuid', 'metricId', 'fieldId', 'match'].includes(k))) {
    blocked('INVALID_MAPPING');
  }
  const source = await publishedConfig(authRef, appType, op.sourceFormUuid);
  applyLinkage(fields, op, source);
  return async () => {
    const fresh = await publishedConfig(authRef, appType, op.sourceFormUuid);
    assertSameRevision(source, fresh);
  };
}

module.exports = { applyLinkage, prepareLinkage };
