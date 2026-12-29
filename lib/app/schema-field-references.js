'use strict';

const { normalizeSchemaFields } = require('./schema-field-resolution');
const { prepare } = require('../formula/syntax');

const items = value => Array.isArray(value) ? value : [];
const hasId = id => typeof id === 'string' && /^[a-zA-Z_][\w-]*$/.test(id);
const member = node => node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression';
const property = node => node.computed ? node.property.value : node.property.name;

// Work on the AST only. In particular, neither compile nor execute stored actions or validators.
function scanScript(source, onField, gap, validation = false, onRules, embedded = false) {
  if (!source) { return; }
  try {
    const ast = require('@babel/parser').parse(source, {
      sourceType: 'unambiguous', plugins: ['jsx', 'typescript'], allowReturnOutsideFunction: true,
    });
    require('@babel/traverse').default(ast, {
      VariableDeclarator({ node, scope }) {
        if (validation && node.id.name === 'EXPRESSION') {
          // Only inspect one static validation expression. Never invoke its Function wrapper.
          if (embedded || node.init?.type !== 'StringLiteral') { gap('dynamic_field'); }
          else { scanScript(node.init.value, onField, gap, true, null, true); }
        }
        if (!onRules || node.id.name !== 'OPENYIDA_RULES' || !scope.hasOwnBinding('openyidaApplyRules')) { return; }
        // create-form stores the normalized assignment and visibility rules as JSON.
        const rules = JSON.parse(source.slice(node.init.start, node.init.end));
        if (!Array.isArray(rules)) { gap('unparsed_business_rules'); return; }
        onRules(rules);
      },
      'CallExpression|OptionalCallExpression'(path) {
        const { node, parent, parentPath } = path;
        const { callee } = node;
        const arg = node.arguments[0];
        if (validation && callee.name === 'getFieldValue') {
          if (arg?.type === 'StringLiteral') { onField(arg.value, 'read'); }
          else if (arg?.name === 'TARGET_FIELD_ID' || (member(arg) && arg.object.name === 'CONDITION' && property(arg) === 'fieldId')) {
            // The generated validation callback uses a constant ID / condition object.
            const binding = path.scope.getBinding(arg.name || 'CONDITION');
            const init = binding?.constant && binding.path.node.init;
            if (!init) { gap('dynamic_field'); return; }
            const value = JSON.parse(source.slice(init.start, init.end));
            const id = arg.name ? value : value?.fieldId;
            if (id) { onField(id, 'read'); }
          }
          else { gap('dynamic_field'); }
          return;
        }
        if (!member(callee) || callee.object.type !== 'ThisExpression' || property(callee) !== '$') { return; }
        if (arg?.type !== 'StringLiteral') { gap('dynamic_field'); return; }
        const call = parentPath.parent;
        const operation = member(parent) && parent.object === node && call?.callee === parent && property(parent);
        if (operation === 'getValue') { onField(arg.value, 'read'); }
        else if (['setValue', 'setBehavior', 'reset', 'validate', 'show', 'hide'].includes(operation)) {
          onField(arg.value, ['setValue', 'reset'].includes(operation) ? 'write' : 'control', operation);
        } else {
          gap('unresolved_field_operation');
        }
      },
    });
  } catch {
    gap('unparsed_script');
  }
}

function extractFieldMutations(source, onField = () => {}, gap = () => {}, onRules) {
  const mutations = new Map();
  scanScript(source, (fieldId, access, operation) => {
    if (onField(fieldId, access) !== false && operation) {
      mutations.set(fieldId + ':' + operation, { fieldId, operation });
    }
  }, gap, false, onRules);
  return [...mutations.values()];
}

function analyzeFieldReferences(appType, formUuid, content) {
  const evidence = [];
  const gaps = [];
  const fields = new Map();
  const local = { appType, formUuid };
  function gap(path, reason) { gaps.push({ path, reason }); }

  // A bare ID can refer to a subtable child. A duplicate is ambiguous even if labels differ.
  for (const field of normalizeSchemaFields({ content })) {
    const { fieldId, path } = field;
    if (fields.has(fieldId)) {
      fields.set(fieldId, null);
      gap('pages', 'duplicate_field_id');
    } else { fields.set(fieldId, path.slice(0, -1)); }
  }

  function record(owner, path, kind, fieldId, access = 'read', resource = local, tableId = null) {
    if (!hasId(fieldId) || !hasId(resource.formUuid) || !hasId(resource.appType)) {
      gap(path, 'missing_binding'); return false;
    }
    if ((owner.ownerFieldId && fields.get(owner.ownerFieldId) === null)
      || owner.ownerTablePath.some(id => !fields.get(id))) {
      gap(path, 'ambiguous_owner'); return false;
    }
    const isLocal = resource.formUuid === formUuid && resource.appType === appType;
    if (isLocal && (!fields.get(fieldId) || fields.get(fieldId).some(id => !fields.get(id)))) {
      gap(path, fields.has(fieldId) ? 'ambiguous_field' : 'unknown_field');
      return false;
    }
    const tablePath = isLocal ? fields.get(fieldId) : tableId ? [tableId] : null;
    if (tableId && tablePath.at(-1) !== tableId) { gap(path, 'table_mismatch'); return false; }
    evidence.push({ ...owner, path, kind, access, ...resource, fieldId, tablePath });
    return true;
  }

  function formula(value, owner, path, kind = 'formula') {
    if (!value) { return; }
    const source = typeof value === 'string' ? value : value.expression || value.source || value.formula || value.value;
    if (typeof source !== 'string' || !source) {
      if (source || items(value).length || items(value.data).length || Object.values(value.event || {}).some(list => items(list).length)) {
        gap(path, 'unparsed_formula');
      }
      return;
    }
    try {
      const { code, refs } = prepare(source);
      const expression = require('@babel/parser').parseExpression(code);
      require('@babel/types').traverseFast(expression, node => {
        if (node.type !== 'Identifier' || !refs.has(node.name)) { return; }
        const ref = refs.get(node.name);
        if (ref.nodeReference || ref.path.includes('//')) { gap(path, 'unresolved_formula_scope'); }
        else { record(owner, path, kind, ref.fieldId); }
      });
    } catch {
      gap(path, 'unparsed_formula');
    }
  }

  function script(value, owner, path, kind) {
    scanScript(value, (fieldId, access) => record(owner, path, kind, fieldId, access),
      reason => gap(path, reason), kind === 'validation');
  }

  function association(props, owner, path) {
    const config = props.associationForm || props.associationFormConfig;
    if (!config) { return; }
    const remote = { appType: config.appType || appType, formUuid: config.formUuid || config.targetFormUuid || config.formId };
    const key = props.associationForm ? 'associationForm' : 'associationFormConfig';
    record(owner, path + '.' + key + '.mainFieldId', 'association', config.mainFieldId, 'read', remote);
    if (config.subFieldId) {
      record(owner, path + '.' + key + '.subFieldId', 'association', config.subFieldId, 'read', remote);
    }
    items(config.customTableFields).forEach((field, i) => {
      record(owner, path + '.' + key + '.customTableFields[' + i + ']', 'association', field?.fieldId || field, 'read', remote);
    });
    items(props.orderConfig).forEach((rule, i) => {
      record(owner, path + '.orderConfig[' + i + '].fieldId', 'association', rule?.fieldId, 'read', remote);
    });
    if (items(config.linkageFields).length) { gap(path + '.' + key + '.linkageFields', 'unparsed_linkage'); }
    items(props.dataFilterRules?.rules).forEach((rule, i) => {
      const at = path + '.dataFilterRules.rules[' + i + ']';
      record(owner, at + '.id', 'association', rule?.id, 'read', remote);
      if (rule?.extValue === 'field') { record(owner, at + '.ruleValue', 'association', rule.ruleValue); }
    });
    function fill(rules, at, tableId) {
      items(rules).forEach((rule, i) => {
        const binding = at + '[' + i + ']';
        record(owner, binding, 'association', rule?.sourceFieldId || rule?.source, 'read', remote, tableId);
        record(owner, binding, 'association', rule?.targetFieldId || rule?.target, 'write');
      });
    }
    const filling = props.dataFillingRules;
    fill(filling?.mainRules, path + '.dataFillingRules.mainRules');
    items(filling?.tableRules).forEach((table, i) => {
      const at = path + '.dataFillingRules.tableRules[' + i + ']';
      const bound = record(owner, at + '.tableId', 'association', table?.tableId, 'read', remote);
      fill(table?.rules, at + '.rules', bound ? table.tableId : null);
      if (table?.filters) { gap(at + '.filters', 'unparsed_filter'); }
    });
  }

  function linkage(value, owner, path) {
    if (!value) { return; }
    const data = value.data;
    if (!data?.formId) { gap(path, 'unparsed_linkage'); return; }
    const remote = { appType: data.appType || appType, formUuid: data.formId };
    record(owner, path + '.data.otherLinkageFieldId', 'linkage', data.otherLinkageFieldId, 'read', remote);
    items(data.conditions?.rules).forEach((rule, i) => {
      const at = path + '.data.conditions.rules[' + i + ']';
      record(owner, at + '.otherFieldId', 'linkage', rule?.otherFieldId, 'read', remote);
      record(owner, at + '.innerFieldId', 'linkage', rule?.innerFieldId);
    });
  }

  function validators(rules, owner, path) {
    items(rules).forEach((rule, i) => {
      const at = path + '[' + i + ']';
      if (rule?.param?.type === 'js') {
        if (rule.param.source) { script(rule.param.source, owner, at + '.param.source', 'validation'); }
        else { gap(at, 'missing_source'); }
      } else if (rule?.source || rule?.formula) {
        formula(rule.source || rule.formula, owner, at, 'validation');
      } else if (rule?.rule || rule?.type === 'customValidate') { gap(at, 'unparsed_validation'); }
    });
  }

  function visit(node, path, tablePath = []) {
    if (!node) { return; }
    const props = node.props || {};
    const owner = { ownerFieldId: hasId(props.fieldId) ? props.fieldId : null, ownerTablePath: tablePath };
    const at = path + '.props';
    const complex = props.complexValue;
    formula(props.formula, owner, at + '.formula');
    if (complex?.complexType !== 'linkage' && complex?.formula !== props.formula) {
      formula(complex?.formula, owner, at + '.complexValue.formula');
    }
    formula(props.defaultDataSource?.formula, owner, at + '.defaultDataSource.formula');
    items(props.serialNumberRule).forEach((rule, i) => {
      if (rule?.ruleType === 'form') { record(owner, at + '.serialNumberRule[' + i + '].formField', 'formula', rule.formField); }
    });
    association(props, owner, at);
    linkage(props.linkage, owner, at + '.linkage');
    if (!props.linkage && complex?.complexType === 'linkage') {
      linkage(complex.formula, owner, at + '.complexValue.formula');
    }
    linkage(props.dataSourceLinkage, owner, at + '.dataSourceLinkage');
    validators(props.validation, owner, at + '.validation');
    validators(props.validators, owner, at + '.validators');
    for (const [location, config] of [[at, props], [path + '.lifeCycles', node.lifeCycles]]) {
      for (const [key, action] of Object.entries(config || {})) {
        if (!hasId(key) || action?.type !== 'JSExpression') { continue; }
        if (action.value) { script(action.value, owner, location + '.' + key + '.value', 'script'); }
        else { gap(location + '.' + key, 'missing_source'); }
      }
    }
    if (items(props.associationRules).length) { gap(at + '.associationRules', 'unparsed_business_rules'); }
    const nested = node.componentName === 'TableField' ? tablePath.concat(owner.ownerFieldId) : tablePath;
    items(node.children).forEach((child, i) => visit(child, path + '.children[' + i + ']', nested));
  }

  if (!items(content.pages).length) { gap('pages', 'missing_schema'); }
  items(content.pages).forEach((page, i) => {
    if (!items(page?.componentsTree).length) { gap('pages[' + i + ']', 'missing_schema'); }
    items(page?.componentsTree).forEach((node, j) => visit(node, 'pages[' + i + '].componentsTree[' + j + ']'));
  });
  const owner = { ownerFieldId: null, ownerTablePath: [] };
  validators(content.validators, owner, 'validators');
  validators(content.config?.validators, owner, 'config.validators');
  const actions = content.actions || {};
  const at = 'actions.module.source';
  if (!actions.module?.source && (actions.module?.compiled || items(actions.list).length)) {
    gap('actions.module', 'missing_source');
  }
  const fieldMutations = extractFieldMutations(actions.module?.source,
    (id, access) => record(owner, at, 'script', id, access), reason => gap(at, reason), rules => {
      rules.forEach((rule, i) => {
        const path = at + '.OPENYIDA_RULES[' + i + ']';
        const sources = new Set([rule.sourceFieldId, rule.condition?.fieldId, rule.fromFieldId,
          ...Object.values(rule.templateFields || {})].filter(Boolean));
        for (const id of sources) { record(owner, path, 'linkage', id); }
        if (rule.targetFieldId) { record(owner, path, 'linkage', rule.targetFieldId, 'write'); }
        for (const id of items(rule.targetFieldIds)) { record(owner, path, 'linkage', id, 'control'); }
        if (rule.expression) { gap(path, 'dynamic_field'); }
      });
    });
  return { fieldReferences: { evidence, gaps }, fieldMutations };
}

module.exports = { analyzeFieldReferences, extractFieldMutations };
