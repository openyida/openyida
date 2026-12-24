'use strict';

const { customButtonNodes, isCustomButtonTrigger, scheduleNodes, validateTriggerSpec } = require('./integration-triggers');
const fs = require('fs');
const path = require('path');
const { generateNodeId, generateRuleGroupId, generateDataRuleId, generateButtonUuid } = require('./integration-node-ids');
const {
  mapEventTypes,
  buildTriggerCondition,
  buildDataCreateAssignments,
  buildInitiateApprovalAssignments,
  buildConnectorCallAssignments,
  buildApprovalTriggerState,
  getFirstNonNullishOwnValue,
  normalizeTypedLiteral,
  normalizeUserFields,
  resolveConnectorMode,
  validateAssignments,
} = require('./integration-process-builder');
const {
  buildAddDataChildList,
  buildSubTableAddDataChildList,
  resolveTableFieldLabel,
  listTableFieldSummaries,
  buildSubTableRelativeItem,
  assertAssignmentFieldsExist,
} = require('./integration-view-builder');
const {
  lookupConnectorPreset,
  buildConnectorRulesFromInputs,
} = require('./connector-presets');
const {
  normalizeSourceFormType,
  resolveSourceFormUuid,
  resolveDataSourceFormName,
  resolveDataSourceFormType,
  resolveDataFormItemType,
  isSubTableOriginalType,
  toRuntimeDataQueryField,
  normalizeDataQueryFieldName,
} = require('./integration-form-metadata');
const { t } = require('../core/i18n');
const { parseYidaI18n } = require('../core/yida-i18n');
const { messageRoles } = require('./integration-message-roles');
const { validateDeleteSource, validateDeleteTarget, bindDeleteViewSources } = require('./integration-data-delete');
const { retrieveMode, createMode, validateBatchNode, batchAssignments, batchSourceId,
  batchDesignerSource, isSingleFormSource } = require('./integration-batch-data');
const { buildDataRetrieveProcessNode, buildDataRetrieveViewNode, retrieveNodeName } = require('./integration-data-retrieve').createRetrieveBuilders({
  isSubTableRetrieve, isSubTableInsert, getSourceAlias, resolveAlias, normalizeDataConditions,
  configuredDescription, resolveSubTableParentFormUuidFromContext,
});
const {
  isAiNodeType,
  indexAiOutputs,
  normalizeAiNodeInput,
  buildAiViewNode,
  buildAiProcessNode,
} = require('./integration-ai-node');
const { validateLogicDraftGraph } = require('./logic-flow-draft-graph');

function readIntegrationSpec(filePath) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/u, '');
  const spec = JSON.parse(raw);
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('--spec must point to a JSON object');
  }
  return spec;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function getSpecNodes(spec) {
  return asArray(spec.nodes || spec.flow || spec.steps);
}

function getSpecEventInput(spec, fallbackEvents = ['insert']) {
  const events = Array.isArray(spec.events)
    ? spec.events
    : Array.isArray(spec.formEventTypes)
      ? spec.formEventTypes
      : fallbackEvents;
  return asArray(events).map((event) => String(event).trim()).filter(Boolean);
}

function mapSpecEventTypes(spec, fallbackEvents) {
  return spec.schedule || isCustomButtonTrigger(spec) ? [] : mapEventTypes(getSpecEventInput(spec, fallbackEvents)).map(event =>
    spec.changedFields?.length && event === 'update' ? 'targetField' : event);
}

function validateIntegrationSpec(spec, fallbackEvents = ['insert'], options = {}) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('--spec must point to a JSON object');
  }
  if (getSpecNodes(spec).length === 0) {
    throw new Error('integration spec must contain a non-empty nodes array');
  }
  validateTriggerSpec(spec, options.triggerFields);
  const customButton = isCustomButtonTrigger(spec);
  if (!spec.schedule && !customButton && mapSpecEventTypes(spec, fallbackEvents).length === 0) {
    throw new Error('integration spec must contain at least one valid event');
  }
  validateIntegrationNodes(spec, options);
}

function validateIntegrationNodes(spec, options) {
  const customButton = isCustomButtonTrigger(spec);
  let cycleCount = 0;
  visitSpecNodes(spec, node => { if (normalizeNodeType(node.type) === 'cycle' && ++cycleCount > 1) {
    throw new Error('at most one cycle per automation');
  } });
  const aliases = new Set();
  const upstreamByNode = collectUpstreamAliasMaps(spec, options.draftSources);
  function validateNodes(nodes) {
    for (const node of asArray(nodes)) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) {
        throw new Error('integration spec nodes must be objects');
      }
      const type = normalizeNodeType(node.type || node.componentName);
      validateBatchNode(node, type, upstreamByNode.get(node), normalizeNodeType);
      if (customButton && (type === 'getSelf' || type === 'dataRetrieve' && node.getSelf)
        && ((node.formUuid || node.sourceId) && resolveSourceFormUuid(node, options) !== options.formUuid
          || node.triggerField && node.triggerField !== '__masterdata_form_inst_id'
          || node.queryField && node.queryField !== 'form_inst_id'
          || node.filterType && node.filterType !== 'condition'
          || retrieveMode(node) !== 'single' || isSubTableRetrieve(node)
          || normalizeSourceFormType(node.formType) === 'process')) {
        throw new Error(t('integration_triggers.invalid', 'customButton / getSelf / form_inst_id'));
      }
      if (spec.schedule && type === 'getSelf') { throw new Error('scheduled flow has no trigger record; retrieve records explicitly'); }
      if (!['getSelf', 'dataRetrieve', 'dataCreate', 'dataUpdate', 'dataDelete', 'sendMessage', 'initiateApproval', 'connector', 'aiSingleStep', 'aiPlusAgent', 'route', 'parallel', 'cycle'].includes(type)) {
        throw new Error(`Unsupported integration spec node type: ${node.type || node.componentName}`);
      }
      const explicitAlias = node.id || node.key;
      if (explicitAlias) {
        if (aliases.has(explicitAlias)) {
          throw new Error(`Duplicate integration spec node alias: ${explicitAlias}`);
        }
        aliases.add(explicitAlias);
      }
      if (type === 'dataRetrieve') {
        if (isSubTableRetrieve(node)) {
          if (!getSourceAlias(node) || !node.subSourceId) {
            throw new Error('dataRetrieve sub_table node source and subSourceId are required');
          }
        } else if (!(node.formUuid || node.sourceId)) {
          throw new Error('dataRetrieve node formUuid is required');
        }
      }
      if (type === 'getSelf' || type === 'dataRetrieve') {
        const sourceType = resolveDeclaredSourceFormType(node);
        if (options.draftSources && !isSubTableRetrieve(node) && !sourceType.normalized) {
          throw new Error('Draft data retrieval requires a known source form type');
        }
        if (options.draftSources && type === 'getSelf' && (!options.formUuid
          || (node.formUuid || node.sourceId || options.formUuid) !== options.formUuid)) {
          throw new Error('Draft getSelf requires the bound trigger form');
        }
      }
      if (type === 'dataRetrieve' && node.filterType !== 'all' && asArray(node.conditions || node.dataConditions).length === 0) {
        throw new Error(t('integration.spec_data_retrieve_conditions_required'));
      }
      if (type === 'dataCreate') {
        if (isSubTableInsert(node)) {
          if (!getSourceAlias(node) || !node.subFormUuid) {
            throw new Error('dataCreate sub_table node source and subFormUuid are required');
          }
        } else if (!(node.formUuid || node.targetFormUuid)) {
          throw new Error('dataCreate node formUuid is required');
        }
        validateAssignments(asArray(node.assignments), 'dataCreate assignment');
        if (asArray(node.assignments).length === 0) {
          throw new Error(t('integration.spec_data_create_assignments_required'));
        }
      }
      if (type === 'dataUpdate') {
        const assignments = asArray(node.assignments || node.updateAssignments);
        validateAssignments(assignments, 'dataUpdate assignment');
        if (assignments.length === 0) {
          throw new Error(t('integration.spec_data_update_assignments_required'));
        }
        if (!(node.source || node.sourceId || node.from || node.condition)) {
          throw new Error('dataUpdate node source or condition is required');
        }
        const source = node.source || node.sourceId || node.from;
        if (options.draftSources && source) {
          const upstream = upstreamByNode.get(node).get(source);
          if (!upstream || !['getSelf', 'dataRetrieve'].includes(getNodeType(upstream))) {
            throw new Error(`dataUpdate source must be an upstream query: ${source}`);
          }
        }
      }
      if (type === 'dataDelete') {
        const source = upstreamByNode.get(node).get(node.source);
        validateDeleteSource(node, source, source && getNodeType(source), spec.triggerRecursively);
        if (options.dataSourceFormsByUuid && options.formSchemasByUuid) {
          validateDeleteTarget(node, source, options.dataSourceFormsByUuid, options.formSchemasByUuid);
        }
      }
      if (type === 'sendMessage') {
        messageRoles(node);
        if (!node.content) {
          throw new Error('sendMessage node content is required');
        }
      }
      if (type === 'initiateApproval') {
        if (!(node.formUuid || node.targetFormUuid)) {
          throw new Error(t('integration.spec_approval_form_required'));
        }
        const assignments = asArray(node.assignments || node.initiateApprovalAssignments);
        validateAssignments(assignments, 'initiateApproval assignment');
        if (assignments.length === 0) {
          throw new Error(t('integration.spec_approval_assignments_required'));
        }
        const initiator = node.initiator;
        if (!initiator || !['current_user', 'select_user'].includes(initiator.type)) {
          throw new Error(t('integration.spec_approval_initiator_type'));
        }
        if (initiator.type === 'select_user' && !initiator.value) {
          throw new Error(t('integration.spec_approval_initiator_value_required'));
        }
        if (initiator.type === 'select_user') {
          let identity;
          try {
            identity = typeof initiator.value === 'string'
              ? JSON.parse(initiator.value)
              : null;
          } catch (_error) {
            identity = null;
          }
          if (!identity || typeof identity !== 'object' || Array.isArray(identity)
            || typeof identity.id !== 'string' || !identity.id.trim()
            || identity.type !== 'employee') {
            throw new Error(t('integration.spec_approval_initiator_identity_invalid'));
          }
        }
      }
      if (type === 'connector') {
        if (!node.connectorId || !node.actionId) {
          throw new Error('connector node connectorId and actionId are required');
        }
        validateAssignments(asArray(node.assignments || node.connectorAssignments), 'connector assignment');
      }
      if (isAiNodeType(type)) {
        normalizeAiNodeInput({ ...node, type }, {
          allowEmptyModel: Boolean(options.draftSources || options.allowEmptyAiModel),
        });
      }
      if (type === 'cycle') {
        const source = upstreamByNode.get(node)?.get(node.source);
        if (!source || normalizeNodeType(source.type || source.componentName) !== 'dataRetrieve' || retrieveMode(source) !== 'batch'
          || !['continue', 'break'].includes(node.blockType || 'continue')
          || !Array.isArray(node.nodes) || !node.nodes.length) {
          throw new Error('cycle requires upstream batch dataRetrieve, nodes and blockType continue|break');
        }
        validateNodes(node.nodes);
      }
      if (['route', 'parallel'].includes(type)) {
        const branches = getSpecBranches(node);
        if (type === 'parallel' && branches.length < 2) { throw new Error('parallel requires at least two branches'); }
        if (branches.length === 0) {
          throw new Error(t('integration.spec_route_branches_required'));
        }
        const defaultCount = branches.filter((branch) => Boolean(branch.default || branch.isDefault)).length;
        if (defaultCount > 1) {
          throw new Error(`${type} node must contain at most one default branch (fallback)`);
        }
        for (const branch of branches) {
          // Parallel branches still use the main branch's condition/all
          // protocol; do not accept route expressions and silently drop them.
          if (type === 'parallel' && branch.expression !== undefined) {
            throw new Error(t('formula_v2.parallel_formula'));
          }
          if (branch.all !== undefined && (type !== 'parallel' || branch.all !== true
            || branch.default || branch.isDefault || branch.condition || branch.conditions || branch.rules)) {
            throw new Error('all:true requires a parallel branch without fallback or conditions');
          }
          if (!branch.default && !branch.isDefault && !branch.all) {
            const condition = branch.condition || branch.conditions || branch.rules;
            const rules = condition && !Array.isArray(condition)
              ? asArray(condition.rules || condition.conditions)
              : asArray(condition);
            if (branch.expression !== undefined && rules.length > 0) {
              throw new Error(t('formula_v2.branch_choose'));
            }
            if (branch.expression === undefined && rules.length === 0) {
              throw new Error('non-default route branch conditions are required');
            }
            if (rules.some(rule => rule.valueType === 'column')) {
              throw new Error(t('formula_v2.branch_formula'));
            }
          }
          validateNodes(collectBranchNodes(branch));
        }
      }
    }
  }
  validateNodes(getSpecNodes(spec));
  assertSubTableSources(spec, options.formUuid || options.triggerFormUuid);
}

function normalizeLogic(logic) {
  return String(logic || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
}

function conditionCodeFor(logic) {
  return normalizeLogic(logic) === 'OR' ? '||' : '&&';
}

function getNodeAlias(node, fallback) {
  return node.id || node.key || fallback;
}

function isSubTableValue(value) {
  return String(value || '').trim().toLowerCase() === 'sub_table';
}

function isSubTableRetrieve(node = {}) {
  return isSubTableValue(node.originalType);
}

function isSubTableInsert(node = {}) {
  return isSubTableValue(node.insertType);
}

function getSourceAlias(node = {}) {
  return node.source || node.from || '';
}

const SUB_TABLE_SOURCE_TYPES = new Set(['getSelf', 'dataRetrieve']);

function getNodeType(node = {}) {
  return normalizeNodeType(node.type || node.componentName);
}

function getDeclaredAlias(node = {}) {
  return node.id || node.key || '';
}

function getSpecBranches(node) {
  return asArray(node.branches || node.conditions);
}

function collectBranchNodes(branch) {
  return branch && (branch.nodes || branch.childNodes || branch.children);
}

function indexSpecNodesByAlias(spec) {
  const byAlias = new Map();
  visitSpecNodes(spec, (node) => {
    const alias = getDeclaredAlias(node);
    if (alias && !byAlias.has(alias)) {
      byAlias.set(alias, node);
    }
  });
  return byAlias;
}

function collectUpstreamAliasMaps(spec, existingSources = new Map()) {
  const upstreamByNode = new WeakMap();
  function visit(nodes, inheritedUpstream) {
    const seen = new Map(inheritedUpstream);
    for (const node of asArray(nodes)) {
      if (!node || typeof node !== 'object') {
        continue;
      }
      upstreamByNode.set(node, new Map(seen));
      const type = getNodeType(node);
      if (type === 'cycle') { visit(node.nodes, seen); }
      if (['route', 'parallel'].includes(type)) {
        const branchUpstream = new Map(seen);
        const routeAlias = getDeclaredAlias(node);
        if (routeAlias) {
          branchUpstream.set(routeAlias, node);
        }
        for (const branch of getSpecBranches(node)) {
          visit(collectBranchNodes(branch), branchUpstream);
        }
      }
      const alias = getDeclaredAlias(node);
      if (alias) {
        seen.set(alias, node);
      }
    }
  }
  visit(getSpecNodes(spec), existingSources);
  return upstreamByNode;
}

function assertSubTableSources(spec, triggerFormUuid) {
  const nodesByAlias = indexSpecNodesByAlias(spec);
  const upstreamByNode = collectUpstreamAliasMaps(spec);
  visitSpecNodes(spec, (node) => {
    if (!isSubTableRetrieve(node) && !isSubTableInsert(node)) {
      return;
    }
    const sourceAlias = getSourceAlias(node);
    if (!sourceAlias) {
      return;
    }
    const sourceNode = nodesByAlias.get(sourceAlias);
    if (!sourceNode) {
      throw new Error(`Unknown integration spec node alias: ${sourceAlias}`);
    }
    const sourceType = getNodeType(sourceNode);
    const createdParent = isSubTableInsert(node) && isSingleFormSource(sourceNode, sourceType);
    if (!SUB_TABLE_SOURCE_TYPES.has(sourceType) && !createdParent) {
      throw new Error(
        `sub_table source must be a getSelf or dataRetrieve node: ${sourceAlias}`
      );
    }
    const upstream = upstreamByNode.get(node);
    if (!upstream || !upstream.has(sourceAlias)) {
      throw new Error(`sub_table source must be an upstream node: ${sourceAlias}`);
    }
    resolveSubTableParentFormUuidFromSource(node, sourceNode, triggerFormUuid);
  });
}

function visitSpecNodes(spec, visitor) {
  function visit(nodes) {
    for (const node of asArray(nodes)) {
      if (!node || typeof node !== 'object') {
        continue;
      }
      visitor(node);
      const type = normalizeNodeType(node.type || node.componentName);
      if (type === 'cycle') { visit(node.nodes); }
      if (['route', 'parallel'].includes(type)) {
        for (const branch of getSpecBranches(node)) {
          visit(collectBranchNodes(branch));
        }
      }
    }
  }
  visit(getSpecNodes(spec));
}

function findSpecNodeByAlias(spec, alias) {
  if (!alias) {
    return null;
  }
  let found = null;
  visitSpecNodes(spec, (node) => {
    if (!found && (node.id || node.key) === alias) {
      found = node;
    }
  });
  return found;
}

function inferSubTableParentFormUuid(sourceNode, triggerFormUuid) {
  if (!sourceNode) {
    return '';
  }
  if (getNodeType(sourceNode) === 'getSelf') {
    return triggerFormUuid || '';
  }
  return sourceNode.formUuid || sourceNode.sourceId || sourceNode.targetFormUuid || '';
}

function resolveSubTableParentFormUuidFromSource(node, sourceNode, triggerFormUuid) {
  const inferred = inferSubTableParentFormUuid(sourceNode, triggerFormUuid);
  const explicit = node.parentFormUuid ? String(node.parentFormUuid) : '';
  if (explicit && inferred && explicit !== String(inferred)) {
    throw new Error(
      `sub_table parentFormUuid must match the source form: ${explicit} != ${inferred}`
    );
  }
  return explicit || inferred || '';
}

function resolveSubTableParentFormUuid(node, spec, triggerFormUuid) {
  return resolveSubTableParentFormUuidFromSource(
    node,
    findSpecNodeByAlias(spec, getSourceAlias(node)),
    triggerFormUuid
  );
}

function resolveContextSourceNode(node, context) {
  const sourceAlias = getSourceAlias(node);
  if (!sourceAlias || !context.aliasToSpecNode) {
    return null;
  }
  return context.aliasToSpecNode.get(sourceAlias) || null;
}

function resolveSubTableParentFormUuidFromContext(node, context) {
  return resolveSubTableParentFormUuidFromSource(
    node,
    resolveContextSourceNode(node, context),
    context.formUuid
  );
}

function resolveDeclaredSourceFormType(node = {}) {
  const declarations = [
    ['formType', node.formType],
    ['sourceFormType', node.sourceFormType],
    ['originalType', node.originalType],
  ].filter(([field, value]) => value !== undefined
    && value !== null
    && String(value).trim() !== ''
    && !(field === 'originalType' && isSubTableOriginalType(value)))
    .map(([field, value]) => ({
      field,
      rawValue: value,
      normalized: normalizeSourceFormType(value),
    }));
  if (declarations.length === 0) {
    return { rawValue: undefined, normalized: '' };
  }
  const unsupported = declarations.find((declaration) => !declaration.normalized);
  if (unsupported) {
    throw new Error(`Unsupported source form type: ${unsupported.rawValue}`);
  }
  const normalizedTypes = new Set(declarations.map((declaration) => declaration.normalized));
  if (normalizedTypes.size > 1) {
    throw new Error(
      `Conflicting source form types on node: ${declarations.map((declaration) => (
        `${declaration.field}=${declaration.rawValue}`
      )).join(', ')}`
    );
  }
  return {
    rawValue: declarations[0].rawValue,
    normalized: declarations[0].normalized,
  };
}

function registerNodeId(node, context, prefix) {
  // A second compilation of the same spec still needs its own alias/output index.
  if (node._nodeId && context.nodeIdToAlias.has(node._nodeId)) {
    return node._nodeId;
  }
  const alias = getNodeAlias(node, `${prefix}_${context.generatedIndex++}`);
  const existing = context.aliasToNodeId.get(alias);
  if (existing) {
    throw new Error(`Duplicate integration spec node alias: ${alias}`);
  }
  const nodeId = node._nodeId || node.nodeId || generateNodeId();
  node._nodeId = nodeId;
  context.aliasToNodeId.set(alias, nodeId);
  context.nodeIdToAlias.set(nodeId, alias);
  if (context.aliasToSpecNode) {
    context.aliasToSpecNode.set(alias, node);
  }
  return nodeId;
}

function preRegisterSpecNodes(nodes, context) {
  for (const node of asArray(nodes)) {
    const type = normalizeNodeType(node.type || node.componentName) || 'node';
    registerNodeId(node, context, type);
    if (type === 'cycle') { preRegisterSpecNodes(node.nodes, context); }
    if (['route', 'parallel'].includes(type)) {
      for (const branch of getSpecBranches(node)) {
        registerNodeId(branch, context, 'condition');
        preRegisterSpecNodes(collectBranchNodes(branch), context);
      }
    }
  }
}

function resolveAlias(value, context) {
  if (!value) {
    return value;
  }
  const nodeId = context.aliasToNodeId.get(value) || context.draftNodeIds?.get(value);
  if (!nodeId) {
    throw new Error(`Unknown integration spec node alias: ${value}`);
  }
  return nodeId;
}

function resolveNodeRefs(value, context) {
  if (typeof value !== 'string') {
    return value;
  }
  return value.replace(/\$\{([^}.]+)\}/g, (match, alias) => {
    const nodeId = context.aliasToNodeId.get(alias) || context.draftNodeIds?.get(alias);
    if (!nodeId) {
      throw new Error(`Unknown integration spec node alias: ${alias}`);
    }
    return `\${${nodeId}}`;
  });
}

function resolveDesignerSourceRefs(value, context) {
  if (typeof value !== 'string') {
    return value;
  }
  return value.replace(/#\{([^}/]+)\/\/([^}]+)\}/g, (match, alias, fieldId) => {
    const nodeId = context.aliasToNodeId.get(alias) || context.draftNodeIds?.get(alias);
    if (nodeId) {
      return `#{${nodeId}//${fieldId}}`;
    }
    if (context.nodeIdToAlias && context.nodeIdToAlias.has(alias)) {
      return match;
    }
    throw new Error(`Unknown integration spec node alias: ${alias}`);
  });
}

function normalizeToUsers(value, fallback = []) {
  const raw = value === undefined ? fallback : value;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((item) => {
    if (typeof item === 'string') {
      return { userId: item, userName: '' };
    }
    if (item && typeof item === 'object' && item.userId) {
      return { userId: item.userId, userName: item.userName || '' };
    }
    return null;
  }).filter(Boolean);
}

function normalizeFormulaValue(raw, context, extra = {}) {
  const object = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { value: raw };
  if (typeof object.value !== 'string' || !object.value.trim()) {
    throw new Error(t('formula_v2.expression_required'));
  }
  const result = { value: resolveNodeRefs(object.value, context) };
  const source = object.__source ?? extra.__source;
  const display = object.__display ?? extra.__display;
  if (source !== undefined) { result.__source = resolveDesignerSourceRefs(source, context); }
  if (display !== undefined) { result.__display = display; }
  const checked = require('../formula/evaluate').analyzeFormula(result.value, { context: 'automation' });
  if (!checked.ok) { throw new Error(checked.diagnostics.filter(d => d.level === 'error').map(d => d.message).join('; ')); }
  return result;
}

function normalizeDataConditions(conditions, context, sourceFormType) {
  return asArray(conditions).map((condition) => {
    const bFieldId = condition.bFieldId || condition.fieldId || condition.id;
    const conditionValue = getFirstNonNullishOwnValue(condition, ['aFieldId', 'value', 'ruleValue']);
    if (!bFieldId || !conditionValue.found) {
      throw new Error('dataRetrieve condition field and value are required');
    }
    const valueType = condition.valueType || 'processVar';
    if (!['literal', 'processVar', 'column'].includes(valueType)) {
      throw new Error(`dataRetrieve condition valueType is unsupported: ${valueType}`);
    }
    const bFieldName = condition.bFieldName || condition.fieldName || condition.name || condition.label || bFieldId;
    const runtimeFieldId = toRuntimeDataQueryField(resolveNodeRefs(bFieldId, context), sourceFormType);
    return {
      bFieldId: runtimeFieldId,
      bFieldName: normalizeDataQueryFieldName(runtimeFieldId, sourceFormType, bFieldName),
      aFieldId: valueType === 'column' ? normalizeFormulaValue(conditionValue.value, context, condition)
        : resolveNodeRefs(conditionValue.value, context),
      componentType: condition.componentType || 'TextField',
      opCode: condition.opCode || condition.op || 'Contain',
      valueType,
    };
  });
}

function normalizeTriggerConditions(conditions, context) {
  return asArray(conditions).map((condition) => {
    const fieldId = condition.fieldId || condition.id;
    if (!fieldId) {
      throw new Error('trigger or route condition field is required');
    }
    const valueType = condition.valueType || 'literal';
    if (!['literal', 'processVar', 'column'].includes(valueType)) {
      throw new Error(`condition valueType is unsupported: ${valueType}`);
    }
    return {
      fieldId: resolveNodeRefs(fieldId, context),
      fieldName: condition.fieldName || condition.name || condition.label || fieldId,
      opCode: condition.opCode || condition.op || 'Equal',
      value: valueType === 'column' ? normalizeFormulaValue(condition.value, context, condition)
        : resolveNodeRefs(condition.value, context),
      componentType: condition.componentType || 'TextField',
      valueType,
    };
  });
}

function buildConditionObject(conditions, logic, context) {
  let conditionRules = conditions;
  let conditionLogic = logic;
  if (conditions && typeof conditions === 'object' && !Array.isArray(conditions)) {
    conditionRules = conditions.rules || conditions.conditions || [];
    conditionLogic = conditions.logic || conditions.condition || logic;
  }
  const normalized = normalizeTriggerConditions(conditionRules, context);
  if (normalized.length === 0) {
    return {
      condition: normalizeLogic(conditionLogic),
      rules: [],
      ruleId: generateRuleGroupId(),
      conditionCode: conditionCodeFor(conditionLogic),
    };
  }
  return buildTriggerCondition(normalized, conditionLogic, { allowFormula: true });
}

function normalizeAssignments(assignments, context) {
  const normalizedAssignments = asArray(assignments);
  validateAssignments(normalizedAssignments, 'integration spec assignment');
  return normalizedAssignments.map((assignment) => ({
    column: assignment.column || assignment.fieldId || assignment.targetField,
    valueType: assignment.valueType || 'literal',
    ...(assignment.valueType === 'column' ? normalizeFormulaValue(assignment.value, context, assignment) : {
      value: resolveNodeRefs(assignment.value, context),
      __source: assignment.__source ? resolveDesignerSourceRefs(assignment.__source, context) : undefined,
      __display: assignment.__display,
    }),
  }));
}

function configuredDescription(node, fallback) {
  return node.description || fallback;
}

function resolveInitiator(node, context) {
  if (node.initiator && node.initiator.type === 'current_user') {
    if (!context.currentUserId) {
      throw new Error(t('integration.spec_approval_current_user_required'));
    }
    return {
      type: 'select_user',
      value: JSON.stringify({ id: context.currentUserId, label: '', type: 'employee' }),
    };
  }
  if (node.initiator && node.initiator.type === 'select_user' && node.initiator.value) {
    return node.initiator;
  }
  throw new Error(t('integration.spec_approval_initiator_missing'));
}

function buildUpdateAssignments(assignments, context) {
  return normalizeAssignments(assignments, context).map((assignment) => {
    const source = assignment.__source
      ? resolveDesignerSourceRefs(assignment.__source, context)
      : undefined;
    const result = {
      column: assignment.column,
      valueType: assignment.valueType,
      value: assignment.value,
      assignments: [],
    };
    if (assignment.__display) {
      result.__display = assignment.__display;
    }
    if (source) {
      result.__source = source;
    }
    return result;
  });
}

function buildNotificationButtons(node, context) {
  if (context.omitDefaultNotificationButton && !node.buttonUrl) {
    return [];
  }
  return [{
    name: node.buttonName || '查看详情',
    type: 'commit',
    value: node.buttonUrl || `//yidalogin.aliwork.com/${context.appType}/formDetail/${context.formUuid}?formInstId=\${formInstId}&isRenderNav=false`,
    buttonUuid: generateButtonUuid(),
  }];
}

function buildMessageProcessNode(node, nodeId, nextNodeId, context) {
  const title = resolveNodeRefs(node.title || context.defaultNotificationTitle || context.flowName, context);
  const content = resolveNodeRefs(
    node.content || context.defaultNotificationContent || '表单有新记录提交，请及时查看。',
    context
  );
  const toUsers = normalizeToUsers(node.receivers || node.toUsers, context.defaultToUsers);
  const toRoles = messageRoles(node);
  const userFields = Array.isArray(node.userFields) ? node.userFields : context.defaultUserFields;
  if (toRoles.length === 0 && toUsers.length === 0 && normalizeUserFields(userFields).length === 0) {
    throw new Error('sendMessage node requires at least one declared recipient');
  }
  return {
    name: { zh_CN: node.name || '消息通知', en_US: '' },
    description: node.description || `发送已配置通知（接收对象 ${toRoles.length + toUsers.length + normalizeUserFields(userFields).length} 类）`,
    type: 'sendMessage',
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: {
      template: { templateName: '' },
      messageType: node.messageType || 'NORMAL',
      messageInfo: {
        title,
        content,
        buttons: buildNotificationButtons(node, context),
      },
      appType: context.appType,
      toRoles,
      toUsers,
      userFields: normalizeUserFields(userFields),
    },
    childNodes: [],
  };
}

function buildMessageViewNode(node, nodeId, context) {
  const title = resolveNodeRefs(node.title || context.defaultNotificationTitle || context.flowName, context);
  const content = resolveNodeRefs(
    node.content || context.defaultNotificationContent || '表单有新记录提交，请及时查看。',
    context
  );
  const toUsers = normalizeToUsers(node.receivers || node.toUsers, context.defaultToUsers);
  const toRoles = messageRoles(node);
  const userFields = Array.isArray(node.userFields) ? node.userFields : context.defaultUserFields;
  const description = node.description
    || `发送已配置通知（接收对象 ${toRoles.length + toUsers.length + normalizeUserFields(userFields).length} 类）`;
  return {
    componentName: 'SendMessageNode',
    id: nodeId,
    props: {
      nodeName: 'SendMessageNode',
      name: node.name || '消息通知',
      description,
      sendMessageRules: {
        template: { templateName: '' },
        messageType: node.messageType || 'NORMAL',
        messageInfo: {
          title,
          content,
          buttons: buildNotificationButtons(node, context),
        },
        appType: context.appType,
        toRoles,
        toUsers,
        userFields: normalizeUserFields(userFields),
        description,
      },
    },
    title: node.name || '消息通知',
  };
}

function resolveCreateTarget(node, context) {
  if (isSubTableInsert(node)) {
    const sourceAlias = getSourceAlias(node);
    const sourceNodeId = resolveAlias(sourceAlias, context);
    const sourceNode = resolveContextSourceNode(node, context) || {};
    const parentFormUuid = resolveSubTableParentFormUuidFromContext(node, context);
    const parentFormName = resolveDataSourceFormName(sourceNode, context)
      || (parentFormUuid && context.formNamesByUuid.get(parentFormUuid))
      || sourceNode.formName
      || parentFormUuid;
    const formName = sourceNode.name
      || sourceNode.formName
      || node.formName
      || parentFormName
      || sourceAlias;
    return {
      formUuid: sourceNodeId,
      insertType: 'sub_table',
      subFormUuid: node.subFormUuid,
      sourceId: batchSourceId(node, context) || '',
      parentFormUuid,
      parentFormName,
      parentFormType: getNodeType(sourceNode) === 'dataCreate' ? 'receipt' : resolveDataSourceFormType(sourceNode, context),
      formName,
      subFormLabel: node.subSourceLabel || node.subFormLabel || node.subFormUuid,
      isSubTable: true,
    };
  }
  const formUuid = node.formUuid || node.targetFormUuid;
  return {
    formUuid,
    insertType: node.insertType || 'form',
    subFormUuid: node.subFormUuid || '',
    sourceId: batchSourceId(node, context) || node.sourceId || '',
    parentFormUuid: formUuid,
    formName: node.formName || context.formNamesByUuid.get(formUuid) || formUuid,
    isSubTable: false,
  };
}

function buildDataCreateProcessNode(node, nodeId, nextNodeId, context) {
  const target = resolveCreateTarget(node, context);
  const assignments = batchAssignments(node, normalizeAssignments(node.assignments, context), context);
  return {
    name: { zh_CN: node.name || '新增数据', en_US: '' },
    description: configuredDescription(node, t('integration.spec_desc_create', target.formName, assignments.length)),
    type: 'dataCreate',
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: {
      formUuid: target.formUuid,
      appType: context.appType,
      subFormUuid: target.subFormUuid || '',
      insertType: target.insertType,
      type: createMode(node),
      sourceId: target.sourceId,
      assignments: buildDataCreateAssignments(assignments),
    },
    childNodes: [],
  };
}

function buildDataCreateViewNode(node, nodeId, context) {
  const target = resolveCreateTarget(node, context);
  const schemaComponents = context.formSchemasByUuid.get(target.parentFormUuid) || [];
  const inputChildList = target.isSubTable
    ? buildSubTableAddDataChildList(schemaComponents, target.subFormUuid)
    : buildAddDataChildList(schemaComponents);
  const columnList = inputChildList.filter((item) => item.componentName !== 'TableField');
  const normalizedAssignments = batchAssignments(node, normalizeAssignments(node.assignments, context), context);
  const offlineWithoutSchema = context.allowMissingFormSchema && !target.isSubTable
    && !context.formSchemasByUuid.has(target.parentFormUuid);
  if (!offlineWithoutSchema) {
    assertAssignmentFieldsExist(normalizedAssignments, columnList);
  }
  const inputOptionMap = {};
  inputChildList.forEach((item) => {
    inputOptionMap[item.fieldId] = item.componentOption || '[]';
  });
  const columnOptionMap = {};
  columnList.forEach((item) => {
    columnOptionMap[item.fieldId] = item.componentOption || '[]';
  });
  const assignmentRules = normalizedAssignments.map((assignment, index) => {
    const matchedField = columnList.find((item) => item.fieldId === assignment.column);
    const label = matchedField ? matchedField.label : assignment.column;
    let componentName = matchedField?.componentName || 'TextField';
    let value = assignment.value;
    if (offlineWithoutSchema) {
      const explicitType = node.assignments[index].componentType;
      componentName = explicitType || (/^textField_/i.test(assignment.column) ? 'TextField' : null);
      if (!['TextField', 'NumberField'].includes(componentName)) {
        throw new Error(`Draft field ${assignment.column} requires supported component metadata`);
      }
      value = normalizeTypedLiteral(assignment.valueType, value, componentName);
      if (assignment.valueType === 'literal' && (componentName === 'NumberField'
        ? typeof value !== 'number' || !Number.isFinite(value) : typeof value !== 'string')) {
        throw new Error(`Draft field ${assignment.column} requires a value compatible with ${componentName}`);
      }
    }
    return {
      name: assignment.column,
      componentName,
      valueType: assignment.valueType,
      value,
      ...(assignment.__display ? { __display: assignment.__display } : {}),
      ...(assignment.__source ? { __source: batchDesignerSource(node, resolveDesignerSourceRefs(assignment.__source, context), context) } : {}),
      required: false,
      ruleId: generateDataRuleId(),
      componentOption: matchedField && matchedField.componentOption ? matchedField.componentOption : '[]',
      label,
      valueLabel: label,
      componentProps: {
        defaultDataSource: {},
        relateAppType: '',
        relateOrderEnable: false,
        relateOrderConfig: [],
      },
    };
  });
  const description = node.description
    || (target.isSubTable
      ? `在 [${target.formName}] 中新增数据`
      : `在[${target.formName}]中新增 ${assignmentRules.length} 个字段`);
  const addDataRules = {
    description,
    formUuid: target.formUuid,
    appType: context.appType,
    insertType: target.insertType,
    type: createMode(node),
    subFormUuid: target.subFormUuid || '',
    sourceId: target.sourceId,
    assignments: assignmentRules,
    inputs: { childList: inputChildList, componentOptionMap: inputOptionMap },
    rules: {
      childList: columnList,
      componentOptionMap: columnOptionMap,
      ruleId: generateDataRuleId(),
      rules: assignmentRules,
    },
  };
  if (target.isSubTable) {
    const tableFields = listTableFieldSummaries(schemaComponents);
    const parentFormName = target.parentFormName || target.formName;
    const targetItem = {
      deep: 0,
      value: target.formUuid,
      label: target.formName,
      appType: context.appType,
      appName: '',
    };
    if (target.parentFormUuid) {
      targetItem.formItem = {
        formType: resolveDataFormItemType(target.parentFormType),
        advanceProc: 'n',
        formUuid: target.parentFormUuid,
        title: parentFormName,
        fields: null,
        hasTableField: tableFields.length > 0 ? true : null,
      };
      addDataRules.formItem = targetItem.formItem;
    }
    addDataRules.targetItem = targetItem;
    addDataRules.crossForm = targetItem;
    addDataRules.relativeItem = buildSubTableRelativeItem(
      target.subFormUuid,
      resolveTableFieldLabel(schemaComponents, target.subFormUuid, target.subFormLabel)
    );
    addDataRules.relativeList = [addDataRules.relativeItem];
    addDataRules.subFormItem = addDataRules.relativeItem;
    addDataRules.subFormName = addDataRules.relativeItem.label;
  }
  return {
    componentName: 'AddDataNode',
    id: nodeId,
    props: {
      nodeName: 'AddDataNode',
      name: node.name || '新增数据',
      description,
      addDataRules,
    },
    title: node.name || '新增数据',
  };
}

function buildDataUpdateRules(node, context) {
  const sourceId = resolveAlias(node.source || node.sourceId || node.from, context) || '';
  const updateType = node.updateType || node.updateMode || (sourceId ? 'node' : 'condition');
  const condition = node.condition
    ? buildConditionObject(node.condition, node.logic, context)
    : {};
  return {
    type: updateType,
    sourceId,
    subSourceId: node.subSourceId || '',
    condition,
    subCondition: node.subCondition || {},
    assignments: buildUpdateAssignments(node.assignments || node.updateAssignments, context),
    noneOperation: node.noneOperation || 'ignored',
    rulesFilter: node.rulesFilter || [],
    tableRulesFilter: node.tableRulesFilter || [],
  };
}

function buildDataUpdateProcessNode(node, nodeId, nextNodeId, context) {
  const assignments = asArray(node.assignments || node.updateAssignments);
  return {
    name: { zh_CN: node.name || '更新数据', en_US: '' },
    description: configuredDescription(node, t('integration.spec_desc_update', assignments.length)),
    type: 'dataUpdate',
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: buildDataUpdateRules(node, context),
    childNodes: [],
  };
}

function buildDataUpdateViewNode(node, nodeId, context) {
  const rules = buildDataUpdateRules(node, context);
  // A draft can refer to a query in this batch or one already on the canvas.
  const source = context.draftSources && rules.type === 'node' && !rules.subSourceId
    ? context.aliasToSpecNode.get(context.nodeIdToAlias.get(rules.sourceId)) || context.draftSources.get(rules.sourceId)
    : null;
  return {
    componentName: 'UpdateDataNode',
    id: nodeId,
    props: {
      nodeName: 'UpdateDataNode',
      name: node.name || '更新数据',
      description: configuredDescription(node, source
        ? `在 [${retrieveNodeName(source)}] 中更新数据`
        : t('integration.spec_desc_update', asArray(node.assignments || node.updateAssignments).length)),
      updateDataRules: rules,
    },
    title: node.name || '更新数据',
  };
}

function buildInitiateApprovalProcessNode(node, nodeId, nextNodeId, context) {
  const formUuid = node.formUuid || node.targetFormUuid;
  const formName = node.formName || context.formNamesByUuid.get(formUuid) || formUuid;
  const normalizedAssignments = normalizeAssignments(node.assignments || node.initiateApprovalAssignments, context);
  const schemaComponents = context.formSchemasByUuid.get(formUuid);
  if (schemaComponents) {
    assertAssignmentFieldsExist(normalizedAssignments, buildAddDataChildList(schemaComponents));
  }
  const assignments = buildInitiateApprovalAssignments(
    normalizedAssignments,
    { includeRequired: false }
  );
  const description = configuredDescription(node, t('integration.spec_desc_approval', formName, assignments.length));
  return {
    name: { zh_CN: node.name || '发起审批', en_US: 'Initiate approval', type: 'i18n' },
    description,
    type: 'initiateApproval',
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: {
      type: 'single',
      initiator: resolveInitiator(node, context),
      assignments,
      formUuid,
      processCode: context.processCode,
      formTitle: '',
      appType: context.appType,
      description,
    },
    childNodes: [],
  };
}

function buildInitiateApprovalViewNode(node, nodeId, context) {
  const processNode = buildInitiateApprovalProcessNode(node, nodeId, nodeId, context);
  return {
    componentName: 'InitiateApprovalNode',
    id: nodeId,
    props: {
      nodeName: 'InitiateApprovalNode',
      name: processNode.name,
      description: processNode.description,
      initiateApprovalRules: {
        ...processNode.props,
        assignments: processNode.props.assignments.map((assignment) => ({ ...assignment, required: false })),
      },
      signAction: 'one_by_one',
      nodeError: '',
    },
    title: node.name || '发起审批',
  };
}

function buildConnectorProcessNode(node, nodeId, nextNodeId, context) {
  const connectorMode = resolveConnectorMode(node.connectorId, node.connectorMode || node.mode);
  const connectionId = node.connectionId || node.connection || '';
  return {
    name: { zh_CN: node.name || '连接器', en_US: '' },
    description: node.description || '请选择连接器',
    type: connectorMode === 5 ? 'httpConnector' : 'innerConnector',
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: {
      inputs: {
        url: '',
        method: '',
        body: '',
        connection: connectionId,
        connectionId,
        connectorMode,
        connectorId: node.connectorId,
        actionId: node.actionId,
        assignments: buildConnectorCallAssignments(normalizeAssignments(node.assignments || node.connectorAssignments, context),
          new Map(), connectorMode === 5 ? node.inputs : []),
      },
    },
    childNodes: [],
  };
}

function buildConnectorViewNode(node, nodeId, context) {
  const connectorMode = resolveConnectorMode(node.connectorId, node.connectorMode || node.mode);
  const connectionId = node.connectionId || node.connection || '';
  let normalizedInputs = Array.isArray(node.inputs) ? node.inputs : [];
  let normalizedOutputs = Array.isArray(node.outputs) ? node.outputs : [];
  let presetDescription = node.schemaDescription || '';
  let presetSchemaType = node.openDevSchemaType || 'normal';
  const hasDiscoveredSchema = ['PLATFORM_READ_ONLY_DISCOVERY', 'FIXED_PROVEN_PRESET', 'FIXED_CONTRACT_FIXTURE']
    .includes(node.schemaVerificationLevel);
  if (!hasDiscoveredSchema) {
    const preset = lookupConnectorPreset(node.connectorId, node.actionId);
    if (preset && preset.inputs && preset.inputs.length > 0) {
      normalizedInputs = preset.inputs;
      normalizedOutputs = preset.outputs || [];
      presetDescription = preset.description || '';
      presetSchemaType = preset.openDevSchemaType || 'normal';
    } else {
      const error = new Error(t('integration.connector_schema_unverified', node.connectorId, node.actionId));
      error.code = 'INTEGRATION_CONNECTOR_SCHEMA_UNVERIFIED';
      throw error;
    }
  }
  const assignments = normalizeAssignments(node.assignments || node.connectorAssignments, context);
  const connectorRulesArray = buildConnectorRulesFromInputs(normalizedInputs, assignments);
  const connectorDisplayName = node.name || '连接器';
  return {
    componentName: 'ConnectorNode',
    id: nodeId,
    props: {
      nodeName: 'ConnectorNode',
      connectorRules: {
        allStepCounts: 2,
        currentStep: 1,
        connectorId: node.connectorId,
        connectionId,
        actionId: node.actionId,
        connector: {
          config: null,
          connectorCorpId: '',
          connectorId: node.connectorId,
          connectorName: node.connectorName || node.connectorId,
          containTriggers: null,
          description: connectorDisplayName,
          iconUrl: node.icon || '',
          mode: connectorMode,
          connectorMode,
          displayName: connectorDisplayName,
          name: connectorDisplayName,
          orgId: 0,
          prioirty: 0,
          subscribed: null,
          underControl: null,
        },
        inputs: normalizedInputs,
        outputs: normalizedOutputs,
        url: '',
        method: '',
        body: '',
        rules: connectorRulesArray,
        description: presetDescription || connectorDisplayName,
        openDevSchemaType: presetSchemaType,
        totalLevel: 0,
        categoryListMap: {},
        selectedCategoryList: [],
        integrationObjectPath: [],
        integrationObjectName: '',
      },
      name: connectorDisplayName,
      description: node.description || '请选择连接器',
      step: 0,
      status: 'edit',
    },
    title: connectorDisplayName,
  };
}

function buildRouteNode(node, nodeId, exitNodeId, context) {
  const branches = getSpecBranches(node);
  const conditionIds = [];
  const conditionProcessNodes = [];
  const conditionViewNodes = [];
  let hasDefault = false;

  branches.forEach((branch, index) => {
    const branchNode = { ...branch, id: branch.id || branch.name || `branch_${index + 1}` };
    const branchId = registerNodeId(branchNode, context, 'condition');
    conditionIds.push(branchId);

    const childResult = buildSpecNodeList(collectBranchNodes(branch), exitNodeId, context);
    const isDefault = Boolean(branch.default || branch.isDefault);
    hasDefault = hasDefault || isDefault;
    const priority = isDefault ? 2147483647 : (branch.priority || index + 1);
    const branchName = branch.name || (isDefault ? '其他情况' : '条件');
    const formula = !isDefault && branch.expression !== undefined
      ? normalizeFormulaValue(branch.expression, context, branch) : null;
    const conditionObject = isDefault || formula
      ? null
      : buildConditionObject(branch.condition || branch.conditions || branch.rules, branch.logic || branch.conditionLogic, context);
    const nextId = childResult.processNodes.length > 0 ? childResult.processNodes[0].nodeId : exitNodeId;

    const props = {
      priority,
      isDefault,
    };
    if (!isDefault) {
      if (formula) { props.expression = formula.value; }
      else { props.conditions = conditionObject; }
      props.calculate = formula ? 'expression' : 'condition';
    }

    conditionProcessNodes.push({
      name: { zh_CN: branchName, en_US: branchName },
      description: branch.description || '',
      type: 'condition',
      nodeId: branchId,
      prevId: nodeId,
      nextId: [nextId],
      props,
      childNodes: childResult.processNodes,
    });

    const viewProps = isDefault
      ? {
        isDefault: true,
        priority,
        buttons: [{ name: '关闭' }],
        name: { zh_CN: branchName, en_US: branchName },
        description: branch.description || '',
      }
      : {
        name: { zh_CN: branchName, en_US: branchName },
        description: branch.description || '',
        conditions: {
          calculate: formula ? 'expression' : 'condition',
          conditions: conditionObject,
          ...(formula ? { expression: formula.value, __source: formula.__source, __display: formula.__display } : {}),
          isDefault: false,
          priority,
          description: branch.description || branchName,
        },
      };
    const viewNode = {
      componentName: 'ConditionNode',
      id: branchId,
      props: viewProps,
    };
    if (childResult.viewNodes.length > 0) {
      viewNode.children = childResult.viewNodes;
    }
    conditionViewNodes.push(viewNode);
  });

  if (!hasDefault) {
    const defaultId = generateNodeId();
    conditionIds.push(defaultId);
    conditionProcessNodes.push({
      name: { zh_CN: '其他情况', en_US: 'Other situations' },
      description: '',
      type: 'condition',
      nodeId: defaultId,
      prevId: nodeId,
      nextId: [exitNodeId],
      props: {
        priority: 2147483647,
        isDefault: true,
      },
      childNodes: [],
    });
    conditionViewNodes.push({
      componentName: 'ConditionNode',
      id: defaultId,
      props: {
        isDefault: true,
        priority: 2147483647,
        buttons: [{ name: '关闭' }],
        name: { zh_CN: '其他情况', en_US: 'Other situations' },
        description: '',
      },
    });
  }

  return {
    processNode: {
      name: { zh_CN: node.name || '条件分支', en_US: node.name || 'Condition' },
      description: node.description || '',
      type: 'route',
      nodeId,
      prevId: '',
      nextId: conditionIds,
      props: { outgoingType: node.outgoingType || 'priority' },
      childNodes: conditionProcessNodes,
    },
    viewNode: {
      componentName: 'ConditionContainer',
      id: nodeId,
      props: {},
      title: node.name || '条件分支',
      children: conditionViewNodes,
    },
  };
}

function normalizeNodeType(type) {
  const normalized = String(type || '').toLowerCase();
  const mapping = {
    getself: 'getSelf',
    'get-self': 'getSelf',
    getdata: 'dataRetrieve',
    dataretrieve: 'dataRetrieve',
    dataretrievenode: 'dataRetrieve',
    getbatchdata: 'dataRetrieve',
    getbatchdatanode: 'dataRetrieve',
    createdata: 'dataCreate',
    adddata: 'dataCreate',
    datacreate: 'dataCreate',
    updatedata: 'dataUpdate',
    dataupdate: 'dataUpdate',
    datadelete: 'dataDelete',
    deletedatanode: 'dataDelete',
    message: 'sendMessage',
    sendmessage: 'sendMessage',
    initiateapproval: 'initiateApproval',
    approval: 'initiateApproval',
    connector: 'connector',
    innerconnector: 'connector',
    aisinglestep: 'aiSingleStep',
    ai_single_step: 'aiSingleStep',
    aimodel: 'aiSingleStep',
    ai_model: 'aiSingleStep',
    llm: 'aiSingleStep',
    aiplusagent: 'aiPlusAgent',
    ai_plus_agent: 'aiPlusAgent',
    aiagent: 'aiPlusAgent',
    ai_agent: 'aiPlusAgent',
    cycle: 'cycle',
    foreach: 'cycle',
    parallel: 'parallel',
    route: 'route',
    condition: 'route',
  };
  return mapping[normalized] || type;
}

function buildSpecNode(node, nextNodeId, context) {
  const type = normalizeNodeType(node.type || node.componentName);
  const nodeId = registerNodeId(node, context, type || 'node');
  if (type === 'getSelf' || type === 'dataRetrieve') {
    const retrieveNode = { ...node, type, retrieveType: retrieveMode(node) };
    return {
      processNode: buildDataRetrieveProcessNode(retrieveNode, nodeId, nextNodeId, context),
      viewNode: buildDataRetrieveViewNode(retrieveNode, nodeId, context),
    };
  }
  if (type === 'dataCreate') {
    return {
      processNode: buildDataCreateProcessNode(node, nodeId, nextNodeId, context),
      viewNode: buildDataCreateViewNode(node, nodeId, context),
    };
  }
  if (type === 'dataUpdate') {
    return {
      processNode: buildDataUpdateProcessNode(node, nodeId, nextNodeId, context),
      viewNode: buildDataUpdateViewNode(node, nodeId, context),
    };
  }
  if (type === 'dataDelete') {
    const sourceId = context.aliasToNodeId.get(node.source);
    const title = node.name || t('integration.data_delete_name');
    const props = { type: 'node', sourceId };
    return {
      processNode: {
        name: { zh_CN: title, en_US: '' }, description: node.description || '',
        type, nodeId, prevId: '', nextId: [nextNodeId], props, childNodes: [],
      },
      viewNode: {
        componentName: 'DeleteDataNode', id: nodeId, title,
        props: { nodeName: 'DeleteDataNode', name: title, description: node.description || '',
          deleteData: { ...props, subSourceId: '' } },
      },
    };
  }
  if (type === 'sendMessage') {
    return {
      processNode: buildMessageProcessNode(node, nodeId, nextNodeId, context),
      viewNode: buildMessageViewNode(node, nodeId, context),
    };
  }
  if (type === 'initiateApproval') {
    return {
      processNode: buildInitiateApprovalProcessNode(node, nodeId, nextNodeId, context),
      viewNode: buildInitiateApprovalViewNode(node, nodeId, context),
    };
  }
  if (type === 'connector') {
    return {
      processNode: buildConnectorProcessNode(node, nodeId, nextNodeId, context),
      viewNode: buildConnectorViewNode(node, nodeId, context),
    };
  }
  if (isAiNodeType(type)) {
    const aiNode = { ...node, type };
    const viewNode = buildAiViewNode(aiNode, nodeId, context);
    const processNode = (context.draftOnly || context.deferAiResolve)
      ? {
        name: { zh_CN: viewNode.props.name, en_US: '' },
        description: viewNode.props.description || '',
        type: 'AIExecutor',
        nodeId,
        prevId: '',
        nextId: [nextNodeId],
        props: {
          aiExecuteType: viewNode.props.aiExecuteType,
          outputs: viewNode.props.outputs,
        },
        childNodes: [],
      }
      : buildAiProcessNode(aiNode, nodeId, nextNodeId, context);
    return { processNode, viewNode };
  }
  if (type === 'parallel') {
    return require('./integration-control').buildParallel(node, nodeId, nextNodeId, context, {
      buildList: buildSpecNodeList, buildConditions: buildConditionObject,
      getBranches: getSpecBranches, getBranchNodes: collectBranchNodes });
  }
  if (type === 'cycle') {
    return require('./integration-control').buildCycle(node, nodeId, nextNodeId, context, {
      buildList: buildSpecNodeList, resolveAlias });
  }
  if (type === 'route') {
    return buildRouteNode(node, nodeId, nextNodeId, context);
  }
  throw new Error(`Unsupported integration spec node type: ${node.type || node.componentName}`);
}

function buildSpecNodeList(nodes, exitNodeId, context) {
  const normalizedNodes = asArray(nodes);
  const processNodes = [];
  const viewNodes = [];
  for (let index = normalizedNodes.length - 1; index >= 0; index--) {
    const node = normalizedNodes[index];
    const nextNodeId = processNodes.length > 0 ? processNodes[0].nodeId : exitNodeId;
    const built = buildSpecNode(node, nextNodeId, context);
    processNodes.unshift(built.processNode);
    viewNodes.unshift(built.viewNode);
  }
  return { processNodes, viewNodes };
}

function buildStartNodes(spec, context, triggerNodeId, firstNodeId) {
  validateTriggerSpec(spec);
  if (spec.schedule) { return scheduleNodes(spec.schedule, triggerNodeId, firstNodeId); }
  if (isCustomButtonTrigger(spec)) { return customButtonNodes(context.formUuid, triggerNodeId, firstNodeId); }
  const formEventTypes = mapSpecEventTypes(spec, context.defaultFormEventTypes);
  if (formEventTypes.length === 0) {
    throw new Error('integration spec must contain at least one valid event');
  }
  const triggerConditions = asArray(spec.triggerConditions);
  const triggerConditionObject = triggerConditions.length > 0
    ? buildTriggerCondition(normalizeTriggerConditions(triggerConditions, context), spec.triggerConditionLogic || 'AND')
    : null;
  const approvalTrigger = buildApprovalTriggerState(
    formEventTypes,
    asArray(spec.approvalActions),
    asArray(spec.approvalNodeIds)
  );
  const processNode = {
    name: {
      en_US: 'Form event trigger',
      zh_CN: '表单事件触发',
      type: 'i18n',
    },
    description: '',
    type: 'trigger',
    nodeId: triggerNodeId,
    prevId: '',
    nextId: [firstNodeId],
    props: {
      inputs: {
        formEventType: formEventTypes,
        formEventField: (spec.changedFields || []).join(','),
        formUuid: context.formUuid,
        conditions: triggerConditionObject,
        activityAction: approvalTrigger.approvalActions,
        triggerFormEventRecursively: Boolean(spec.triggerRecursively),
        activityId: approvalTrigger.approvalNodeIds,
        activityTask: approvalTrigger.activityTask,
      },
      triggerType: 'FormEvent',
    },
    childNodes: [],
  };
  const viewNode = {
    componentName: 'StartNode',
    id: triggerNodeId,
    props: {
      nodeName: 'StartNode',
      name: {
        en_US: 'Form event trigger',
        zh_CN: '表单事件触发',
        type: 'i18n',
      },
      nodeError: '',
      start: {
        examineApproveType: approvalTrigger.examineApproveType,
        formEventType: approvalTrigger.startFormEventTypes,
        formEventField: (spec.changedFields || []).join(','),
        dataFilterType: triggerConditions.length > 0 ? 'byRule' : 'all',
        fieldType: 'all',
        conditions: triggerConditionObject || {
          condition: 'AND',
          rules: [
            {
              id: '',
              op: '等于',
              operators: [],
              componentType: 'TextField',
            },
          ],
        },
        formUuid: context.formUuid,
        triggerType: 'FormEvent',
        type: 'form',
        triggerFormEventRecursively: Boolean(spec.triggerRecursively),
        examineApproveNode: approvalTrigger.isApprovalNodeEvent
          ? (approvalTrigger.approvalNodeIds[0] || '')
          : '',
        examineApproveActiveList: approvalTrigger.approvalActions,
        examineApproveActiveTask: approvalTrigger.activityTask,
      },
    },
  };
  return { processNode, viewNode, formEventTypes };
}

function buildFinishNodes(endNodeId) {
  return {
    processNode: {
      name: { en_US: 'end', zh_CN: '结束', type: 'i18n' },
      description: '',
      type: 'finish',
      nodeId: endNodeId,
      prevId: '',
      nextId: [],
      props: {},
      childNodes: [],
    },
    viewNode: {
      componentName: 'EndNode',
      id: endNodeId,
      props: {
        name: { en_US: 'end', zh_CN: '结束', type: 'i18n' },
      },
    },
  };
}

function createIntegrationBuildContext(options, spec) {
  const context = {
    appType: options.appType,
    formUuid: options.formUuid,
    flowName: options.flowName || '',
    defaultFormEventTypes: options.formEventTypes || ['insert'],
    formEventTypes: mapSpecEventTypes(spec, options.formEventTypes || ['insert']),
    defaultFormType: options.dataFormType || options.formType || '',
    defaultFormName: options.dataFormName || options.dataSourceFormName || options.formName || '',
    dataSourceForm: options.dataSourceForm || null,
    dataSourceFormsByUuid: options.dataSourceFormsByUuid || new Map(),
    defaultNotificationTitle: options.notificationTitle,
    defaultNotificationContent: options.notificationContent,
    defaultToUsers: options.toUsers || [],
    defaultUserFields: options.userFields || [],
    formSchemasByUuid: options.formSchemasByUuid || new Map(),
    formNamesByUuid: options.formNamesByUuid || new Map(),
    aiToolFormsByUuid: options.aiToolFormsByUuid || new Map(),
    aiResolvedByNodeId: options.aiResolvedByNodeId || null,
    deferAiResolve: Boolean(options.deferAiResolve),
    allowEmptyAiModel: Boolean(options.allowEmptyAiModel),
    currentUserId: options.currentUserId || '',
    processCode: options.processCode,
    aliasToNodeId: new Map(),
    nodeIdToAlias: new Map(),
    aliasToSpecNode: new Map(),
    generatedIndex: 1,
    batchParentFormUuid: node => resolveSubTableParentFormUuidFromContext(node, context),
  };
  return context;
}

function buildSpecProcessAndViewJson(options) {
  const spec = options.spec || {};
  validateIntegrationSpec(spec, options.formEventTypes || ['insert'], {
    formUuid: options.formUuid,
    dataSourceFormsByUuid: options.dataSourceFormsByUuid,
    formSchemasByUuid: options.formSchemasByUuid,
  });
  const nodes = getSpecNodes(spec);
  // Validate all source declarations, including duplicate UUIDs, before any
  // caller can serialize the generated payload for a remote write.
  collectDataSourceFormDescriptors(spec, options.formUuid);

  const context = createIntegrationBuildContext(options, spec);
  const canvasId = options.canvasId || generateNodeId();
  const triggerNodeId = options.triggerNodeId || generateNodeId();
  const endNodeId = options.endNodeId || generateNodeId();

  preRegisterSpecNodes(nodes, context);
  context.aiOutputs = indexAiOutputs(context.aliasToSpecNode);
  const middle = buildSpecNodeList(nodes, endNodeId, context);
  const firstNodeId = middle.processNodes.length > 0 ? middle.processNodes[0].nodeId : endNodeId;
  const start = buildStartNodes(spec, context, triggerNodeId, firstNodeId);
  const finish = buildFinishNodes(endNodeId);

  const built = {
    processJson: {
      props: {
        allowWithdraw: true,
        allowCollaboration: true,
        allowTemporaryStorage: true,
        processCode: options.processCode,
      },
      nodes: [start.processNode, ...middle.processNodes, finish.processNode],
    },
    viewJson: {
      schema: {
        componentName: 'CanvasEngine',
        id: canvasId,
        props: {},
        children: [start.viewNode, ...middle.viewNodes, finish.viewNode],
      },
      globalSetting: {},
    },
    formEventTypes: start.formEventTypes,
    nodeIdMap: Object.fromEntries(context.aliasToNodeId.entries()),
  };
  bindDeleteViewSources(built.viewJson);
  if (context.aiOutputs.names.size) {
    validateLogicDraftGraph(built.viewJson.schema, { aiOnly: true });
  }
  return built;
}

function buildIntegrationDraftViewNodes(nodes, {
  endId, appType, formUuid, draftNodeIds, draftSources, draftFormNames = new Map(), upstreamByAlias = new Map(),
} = {}) {
  const spec = { nodes };
  visitSpecNodes(spec, node => {
    if (getNodeType(node) === 'dataDelete') {
      throw new Error(`Unsupported logic-flow draft node type: ${node.type}`);
    }
  });
  validateIntegrationNodes(spec, { formUuid, draftSources });
  for (const source of collectDataSourceFormDescriptors(spec, formUuid)) {
    const name = parseYidaI18n(source.formName);
    if (typeof name === 'string' && name.trim() && name.trim() !== source.formUuid) {
      draftFormNames.set(source.formUuid, name.trim());
    }
  }
  const context = createIntegrationBuildContext({ appType, formUuid }, spec);
  context.omitDefaultNotificationButton = !formUuid;
  context.allowMissingFormSchema = true;
  context.draftOnly = true;
  context.allowEmptyAiModel = true;
  context.draftNodeIds = draftNodeIds;
  context.draftSources = draftSources;
  context.draftFormNames = draftFormNames;
  context.aiToolFormsByUuid = new Map(
    Array.from(draftFormNames.entries()).map(([uuid, formName]) => [uuid, { formUuid: uuid, formName }])
  );
  preRegisterSpecNodes(nodes, context);
  context.aiOutputs = indexAiOutputs([...upstreamByAlias, ...context.aliasToSpecNode]);
  return buildSpecNodeList(nodes, endId, context).viewNodes;
}

function collectDataSourceFormDescriptors(spec, triggerFormUuid) {
  const result = new Map();

  function visit(nodes) {
    for (const node of asArray(nodes)) {
      if (!node || typeof node !== 'object') {
        continue;
      }
      const type = normalizeNodeType(node.type || node.componentName);
      if (type === 'getSelf' || type === 'dataRetrieve') {
        const declaredType = resolveDeclaredSourceFormType(node);
        const formUuid = resolveSourceFormUuid({ ...node, type }, { formUuid: triggerFormUuid });
        if (formUuid) {
          const key = String(formUuid);
          const existing = result.get(key) || { formUuid: key };
          if (declaredType.normalized) {
            if (existing.formType
              && normalizeSourceFormType(existing.formType) !== declaredType.normalized) {
              throw new Error(
                `Conflicting source form types for ${key}: ${existing.formType} and ${declaredType.rawValue}`
              );
            }
            existing.formType = declaredType.normalized;
          }
          if (node.formName || node.sourceFormName || node.dataFormName) {
            existing.formName = node.formName || node.sourceFormName || node.dataFormName;
          }
          result.set(key, existing);
        }
      }
      if (type === 'cycle') { visit(node.nodes); }
      if (['route', 'parallel'].includes(type)) {
        for (const branch of asArray(node.branches || node.conditions)) {
          visit(branch && (branch.nodes || branch.childNodes || branch.children));
        }
      }
    }
  }

  visit(getSpecNodes(spec));
  return Array.from(result.values());
}

function collectAddDataFormUuids(spec, triggerFormUuid, options = {}) {
  const kind = options.kind || 'all';
  const result = new Set();
  visitSpecNodes(spec, (node) => {
    const type = normalizeNodeType(node.type || node.componentName);
    if (type !== 'dataCreate') {
      return;
    }
    if (isSubTableInsert(node)) {
      if (kind === 'direct') {
        return;
      }
      const parentFormUuid = resolveSubTableParentFormUuid(node, spec, triggerFormUuid);
      if (parentFormUuid) {
        result.add(parentFormUuid);
      }
      return;
    }
    if (kind === 'sub_table') {
      return;
    }
    const formUuid = node.formUuid || node.targetFormUuid;
    if (formUuid) {
      result.add(formUuid);
    }
  });
  return Array.from(result);
}

function collectBatchSourceFormUuids(spec, triggerFormUuid) {
  const result = new Set();
  visitSpecNodes(spec, node => {
    if (getNodeType(node) !== 'dataRetrieve' || retrieveMode(node) !== 'batch') { return; }
    const formUuid = isSubTableRetrieve(node)
      ? resolveSubTableParentFormUuid(node, spec, triggerFormUuid)
      : node.formUuid || node.sourceId;
    if (formUuid) { result.add(formUuid); }
  });
  return [...result];
}

function collectInitiateApprovalFormUuids(spec) {
  const result = new Set();
  function visit(nodes) {
    for (const node of asArray(nodes)) {
      const type = normalizeNodeType(node.type || node.componentName);
      if (type === 'initiateApproval') {
        const formUuid = node.formUuid || node.targetFormUuid;
        if (formUuid) {
          result.add(formUuid);
        }
      }
      if (type === 'cycle') { visit(node.nodes); }
      if (['route', 'parallel'].includes(type)) {
        for (const branch of asArray(node.branches || node.conditions)) {
          visit(branch.nodes || branch.childNodes || branch.children);
        }
      }
    }
  }
  visit(getSpecNodes(spec));
  return Array.from(result);
}

function hasSpecNodeType(spec, expectedType) {
  let found = false;
  function visit(nodes) {
    for (const node of asArray(nodes)) {
      const type = normalizeNodeType(node.type || node.componentName);
      if (type === expectedType) {
        found = true;
      }
      if (!found && type === 'cycle') {
        visit(node.nodes);
      }
      if (!found && ['route', 'parallel'].includes(type)) {
        for (const branch of asArray(node.branches || node.conditions)) {
          visit(branch.nodes || branch.childNodes || branch.children);
        }
      }
    }
  }
  visit(getSpecNodes(spec));
  return found;
}

module.exports = {
  readIntegrationSpec,
  validateIntegrationSpec,
  buildConditionObject,
  collectBranchNodes,
  getSpecBranches,
  normalizeNodeType,
  buildSpecProcessAndViewJson,
  buildIntegrationDraftViewNodes,
  collectAddDataFormUuids,
  collectDataSourceFormDescriptors,
  collectBatchSourceFormUuids,
  collectInitiateApprovalFormUuids,
  hasSpecNodeType,
  _private: {
    getSpecNodes,
    mapSpecEventTypes,
    normalizeNodeType,
    resolveNodeRefs,
    resolveDesignerSourceRefs,
    buildSpecNodeList,
    buildDataUpdateRules,
  },
};
