'use strict';

const { verifyBatchReadback } = require('./integration-batch-data');
const { verifyMessageRoles } = require('./integration-message-roles');
const { verifyDataDeletes } = require('./integration-data-delete');
const { projectAiExecutors } = require('./integration-ai-node');
const { queryProcessVersions, getProcessById } = require('../process/services/process-service');
const { extractPlatformView } = require('../process/services/process-view-verifier');

const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { listAllLogicflows } = require('./integration-check');
const { getLogicflowDetail } = require('./integration-api');
const { isDeepStrictEqual } = require('util');

function parseJsonObject(value) {
  if (typeof value === 'string') {
    if (!value.trim()) { return null; }
    try {
      return parseJsonObject(JSON.parse(value));
    } catch (_error) {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value;
}

function extractDetailEnvelope(response) {
  const wrapper = parseJsonObject(response);
  if (!wrapper) { return null; }
  const hasContent = Object.prototype.hasOwnProperty.call(wrapper, 'content');
  const hasSuccess = Object.prototype.hasOwnProperty.call(wrapper, 'success');
  if (hasSuccess && wrapper.success !== true) { return null; }
  if (hasSuccess && !hasContent) { return null; }
  const detail = hasContent ? parseJsonObject(wrapper.content) : wrapper;
  if (!detail || Object.keys(detail).length === 0) {
    return null;
  }
  return {
    detail,
    provenance: hasSuccess ? 'SUCCESS_CONTENT_WRAPPER' : (hasContent ? 'CONTENT_WRAPPER' : 'RAW_DETAIL_OBJECT'),
  };
}

function extractNonEmptyDetail(response) {
  const envelope = extractDetailEnvelope(response);
  return envelope && envelope.detail;
}

function projectDetailIdentity(response, detail) {
  const wrapper = parseJsonObject(response) || {};
  const projections = [
    { source: 'response', value: wrapper },
    { source: 'response.content', value: detail },
  ];
  const result = [];
  for (const projection of projections) {
    for (const field of ['processCode', 'formUuid']) {
      if (Object.prototype.hasOwnProperty.call(projection.value, field)) {
        result.push({ source: projection.source, field, value: projection.value[field] });
      }
    }
  }
  return result;
}

function readbackError(code, message, details) {
  return new CliError(message, { code, details });
}

async function readLogicflowVersion(authRef, target, status, dependencies, invalidVersion) {
  const listVersions = dependencies.queryProcessVersions || queryProcessVersions;
  const getVersion = dependencies.getProcessById || getProcessById;
  const response = await listVersions(authRef, target.appType, target.processCode, status, { pageSize: 2 });
  const versions = parseJsonObject(response?.content)?.data;
  const latest = versions?.[0];
  const processId = String(latest?.processId ?? latest?.id ?? '');
  const processVersion = Number(latest?.processVersion ?? latest?.version);
  const versionCode = latest?.processCode ?? latest?.code;
  if (response?.success !== true || !Array.isArray(versions) || versions.length !== 1
    || latest?.status && latest.status !== status || !processId
    || versionCode && versionCode !== target.processCode
    || !Number.isSafeInteger(processVersion) || processVersion < 1) {
    throw invalidVersion();
  }
  const version = { processId, processVersion };
  const view = extractPlatformView(await getVersion(authRef, { ...target, ...version }));
  if (view.bindingForm && view.bindingForm !== target.formUuid
    || view.processCode && view.processCode !== target.processCode) {
    throw invalidVersion();
  }
  return { view, ...version };
}

function readDataDeleteVersion(authRef, target, status, dependencies = {}) {
  return readLogicflowVersion(authRef, target, status, dependencies, () =>
    readbackError('INTEGRATION_READBACK_DATA_DELETE_VERSION_UNVERIFIED',
      t('integration.data_delete_readback_mismatch'), { ...target, status }));
}

async function verifyCustomButtonVersion(authRef, target, status, triggerNodeId, dependencies = {}) {
  const invalidVersion = () => readbackError('INTEGRATION_READBACK_CUSTOM_BUTTON_VERSION_UNVERIFIED',
    t('integration.readback_detail_failed', 'FormActionEvent'), { ...target, status, triggerNodeId });
  const { view, ...version } = await readLogicflowVersion(authRef, target, status, dependencies, invalidVersion);
  const starts = view.schema.children.filter(node => node?.componentName === 'StartNode');
  const start = starts[0]?.props?.start;
  if (starts.length !== 1 || starts[0].id !== triggerNodeId || start?.triggerType !== 'FormActionEvent'
    || start.formUuid !== target.formUuid || start.formEventType?.length > 0) {
    throw invalidVersion();
  }
  return version;
}

async function verifyDataDeleteVersion(authRef, target, status, expected, dependencies) {
  const { view, ...version } = await readDataDeleteVersion(authRef, target, status, dependencies);
  verifyDataDeletes(view, expected);
  return version;
}

function projectAddDataAssignments(root) {
  const projected = [];
  const seen = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) { return; }
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value.componentName === 'AddDataNode') {
      const rules = value.props && value.props.addDataRules;
      const assignments = rules && Array.isArray(rules.assignments)
        ? rules.assignments
        : [];
      projected.push({
        nodeId: value.id || '',
        assignments: assignments.map((item) => ({
          column: item.column || item.name || '',
          valueType: item.valueType || '',
          value: item.value,
        })),
      });
    }
    Object.values(value).forEach(visit);
  }
  visit(root);
  return projected.sort((left, right) => String(left.nodeId).localeCompare(String(right.nodeId)));
}

function projectSystemTokenBindings(root) {
  const projected = [];
  const seen = new Set();
  function collectBindings(rule, bindings) {
    if (!rule || typeof rule !== 'object') { return; }
    if (rule.valueType === 'Object') {
      for (const child of Array.isArray(rule.rules) ? rule.rules : []) {
        if (!child || typeof child !== 'object') { continue; }
        if (String(child.name || '').toLowerCase() === 'systemtoken') {
          bindings.push({ target: 'body.systemToken', bound: child.value !== undefined && child.value !== null && String(child.value) !== '' });
        } else { collectBindings(child, bindings); }
      }
      return;
    }
    if (String(rule.name || '').toLowerCase() === 'systemtoken') {
      const appliedRules = Array.isArray(rule.rules) ? rule.rules : [];
      bindings.push({
        target: 'body.systemToken',
        bound: appliedRules.some(item => (
          item && item.value !== undefined && item.value !== null && String(item.value) !== ''
        )),
      });
    }
    (Array.isArray(rule.childList) ? rule.childList : [])
      .forEach(child => collectBindings(child, bindings));
  }
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) { return; }
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value.componentName === 'ConnectorNode') {
      const connectorRules = value.props && value.props.connectorRules;
      const bindings = [];
      (connectorRules && Array.isArray(connectorRules.rules) ? connectorRules.rules : [])
        .forEach(rule => collectBindings(rule, bindings));
      if (bindings.length > 0) {
        projected.push({
          nodeId: value.id || '',
          connectorId: connectorRules.connectorId || '',
          actionId: connectorRules.actionId || '',
          bindings,
        });
      }
    }
    Object.values(value).forEach(visit);
  }
  visit(root);
  return projected.sort((left, right) => String(left.nodeId).localeCompare(String(right.nodeId)));
}

function projectConnectorAssignments(root) {
  const projected = [];
  const seen = new Set();

  function collectAssignments(rule, parentPath, assignments) {
    if (!rule || typeof rule !== 'object') { return; }
    const name = String(rule.name || '').trim();
    const path = parentPath && name ? `${parentPath}.${name}` : (name || parentPath);
    if (rule.valueType === 'Object') {
      for (const child of Array.isArray(rule.rules) ? rule.rules : []) {
        if (!child || typeof child !== 'object') { continue; }
        if (child.valueType === 'Object') { collectAssignments(child, path, assignments); }
        else {
          const childPath = `${path}.${child.name}`;
          const sensitive = String(child.name).toLowerCase() === 'systemtoken';
          assignments.push({ path: childPath, valueType: child.valueType || '',
            ...(sensitive ? { bound: child.value !== undefined && child.value !== null && String(child.value) !== '' } : { value: child.value }) });
        }
      }
      return;
    }
    for (const appliedRule of Array.isArray(rule.rules) ? rule.rules : []) {
      if (!appliedRule || typeof appliedRule !== 'object') { continue; }
      const sensitive = path.split('.').pop().toLowerCase() === 'systemtoken';
      assignments.push({
        path,
        valueType: appliedRule.valueType || '',
        ...(sensitive
          ? { bound: appliedRule.value !== undefined && appliedRule.value !== null && String(appliedRule.value) !== '' }
          : { value: appliedRule.value }),
      });
    }
    for (const child of Array.isArray(rule.childList) ? rule.childList : []) {
      collectAssignments(child, path, assignments);
    }
  }

  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) { return; }
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value.componentName === 'ConnectorNode') {
      const connectorRules = value.props && value.props.connectorRules;
      const assignments = [];
      for (const rule of connectorRules && Array.isArray(connectorRules.rules) ? connectorRules.rules : []) {
        collectAssignments(rule, '', assignments);
      }
      projected.push({
        nodeId: String(value.id || ''),
        connectorId: String(connectorRules && connectorRules.connectorId || ''),
        actionId: String(connectorRules && connectorRules.actionId || ''),
        connectionId: String(connectorRules && connectorRules.connectionId || ''),
        assignments: assignments.sort((left, right) => String(left.path).localeCompare(String(right.path))),
      });
    }
    Object.values(value).forEach(visit);
  }

  visit(root);
  return projected.sort((left, right) => String(left.nodeId).localeCompare(String(right.nodeId)));
}

async function verifyLogicflowFinalState(authRef, input, dependencies = {}) {
  const listAll = dependencies.listAllLogicflows || listAllLogicflows;
  const getDetail = dependencies.getLogicflowDetail || getLogicflowDetail;
  const flows = await listAll(authRef, input.appType, {
    pageSize: 50,
    formUuid: input.formUuid,
  });
  const matches = flows.filter((flow) => (
    flow
      && flow.processCode === input.processCode
      && flow.formUuid === input.formUuid
  ));
  if (matches.length !== 1) {
    throw readbackError(
      'INTEGRATION_READBACK_EXACT_MATCH_FAILED',
      t('integration.readback_exact_match_failed', input.processCode),
      { processCode: input.processCode, formUuid: input.formUuid, exactMatchCount: matches.length }
    );
  }

  const flow = matches[0];
  const actualType = flow.eventType ?? flow.flowType;
  if (input.expectedCustomButton && String(actualType) !== '6') {
    throw readbackError('INTEGRATION_READBACK_CUSTOM_BUTTON_TYPE_MISMATCH',
      t('integration.readback_detail_failed', 'type 6 / FormActionEvent'),
      { processCode: input.processCode, formUuid: input.formUuid, actualType });
  }
  if (input.expectedStatus && flow.status !== input.expectedStatus) {
    throw readbackError(
      'INTEGRATION_READBACK_STATUS_MISMATCH',
      t('integration.readback_status_mismatch', input.expectedStatus, flow.status || '<empty>'),
      {
        processCode: input.processCode,
        formUuid: input.formUuid,
        expectedStatus: input.expectedStatus,
        actualStatus: flow.status || '',
      }
    );
  }

  let response;
  try {
    response = await getDetail(authRef, {
      appType: input.appType,
      formUuid: input.formUuid,
      processCode: input.processCode,
    });
  } catch (error) {
    throw readbackError(
      'INTEGRATION_READBACK_DETAIL_UNVERIFIED',
      t('integration.readback_detail_failed', error.message),
      { processCode: input.processCode, formUuid: input.formUuid }
    );
  }
  const detailEnvelope = extractDetailEnvelope(response);
  if (!detailEnvelope) {
    throw readbackError(
      'INTEGRATION_READBACK_DETAIL_UNVERIFIED',
      t('integration.readback_detail_empty', input.processCode),
      { processCode: input.processCode, formUuid: input.formUuid }
    );
  }
  const { detail } = detailEnvelope;

  const identityProjection = projectDetailIdentity(response, detail);
  for (const identity of identityProjection) {
    const expected = input[identity.field];
    if (String(identity.value) !== String(expected)) {
      throw readbackError(
        'INTEGRATION_READBACK_DETAIL_IDENTITY_MISMATCH',
        t('integration.readback_detail_identity_mismatch', identity.field),
        {
          processCode: input.processCode,
          formUuid: input.formUuid,
          source: identity.source,
          field: identity.field,
          expected,
          actual: identity.value,
        }
      );
    }
  }

  const batchDataProjection = verifyBatchReadback(detail, input.expectedBatchData);
  const messageRoleProjection = verifyMessageRoles(detail, input.expectedMessageRoles);
  let addDataAssignmentProjection = 'NOT_REQUESTED';
  if (Array.isArray(input.expectedAddDataAssignments) && input.expectedAddDataAssignments.length > 0) {
    const actualAddDataAssignments = projectAddDataAssignments(detail);
    if (!isDeepStrictEqual(actualAddDataAssignments, input.expectedAddDataAssignments)) {
      throw readbackError(
        'INTEGRATION_READBACK_ASSIGNMENTS_MISMATCH',
        t('integration.readback_assignments_mismatch'),
        {
          processCode: input.processCode,
          formUuid: input.formUuid,
          expectedNodeCount: input.expectedAddDataAssignments.length,
          actualNodeCount: actualAddDataAssignments.length,
        }
      );
    }
    addDataAssignmentProjection = 'EXACT';
  }

  let systemTokenBindingProjection = 'NOT_REQUESTED';
  if (Array.isArray(input.expectedSystemTokenBindings) && input.expectedSystemTokenBindings.length > 0) {
    const actualBindings = projectSystemTokenBindings(detail);
    if (!isDeepStrictEqual(actualBindings, input.expectedSystemTokenBindings)) {
      throw readbackError(
        'INTEGRATION_READBACK_SYSTEM_TOKEN_BINDING_MISMATCH',
        '集成自动化远端回读未确认 systemToken 服务端绑定。',
        {
          processCode: input.processCode,
          formUuid: input.formUuid,
          expectedNodeCount: input.expectedSystemTokenBindings.length,
          actualNodeCount: actualBindings.length,
        }
      );
    }
    systemTokenBindingProjection = 'EXACT';
  }

  let connectorAssignmentProjection = 'NOT_REQUESTED';
  if (Array.isArray(input.expectedConnectorAssignments) && input.expectedConnectorAssignments.length > 0) {
    const actualConnectorAssignments = projectConnectorAssignments(detail);
    if (!isDeepStrictEqual(actualConnectorAssignments, input.expectedConnectorAssignments)) {
      throw readbackError(
        'INTEGRATION_READBACK_CONNECTOR_ASSIGNMENTS_MISMATCH',
        t('integration.readback_connector_assignments_mismatch'),
        {
          processCode: input.processCode,
          formUuid: input.formUuid,
          expectedNodeCount: input.expectedConnectorAssignments.length,
          actualNodeCount: actualConnectorAssignments.length,
        }
      );
    }
    connectorAssignmentProjection = 'EXACT';
  }

  let aiExecutorProjection = 'NOT_REQUESTED';
  if (Array.isArray(input.expectedAiExecutors) && input.expectedAiExecutors.length > 0) {
    const actualAiExecutors = projectAiExecutors(detail);
    if (!isDeepStrictEqual(actualAiExecutors, input.expectedAiExecutors)) {
      throw readbackError(
        'INTEGRATION_READBACK_AI_EXECUTORS_MISMATCH',
        '集成自动化远端回读未确认 AI 节点配置一致。',
        {
          processCode: input.processCode,
          formUuid: input.formUuid,
          expectedNodeCount: input.expectedAiExecutors.length,
          actualNodeCount: actualAiExecutors.length,
        }
      );
    }
    aiExecutorProjection = 'EXACT';
  }

  const dataDeleteVersion = input.expectedDataDeletes?.length
    ? await verifyDataDeleteVersion(authRef, {
      appType: input.appType, formUuid: input.formUuid, processCode: input.processCode,
    }, 'PUBLISHED', input.expectedDataDeletes, dependencies)
    : undefined;

  const customButtonVersion = input.expectedCustomButton
    ? await verifyCustomButtonVersion(authRef, input, 'PUBLISHED', input.expectedCustomButton, dependencies)
    : undefined;

  return {
    verificationLevel: 'PLATFORM_LIST_EXACT_DETAIL_PRESENT',
    processCode: input.processCode,
    formUuid: input.formUuid,
    status: flow.status,
    exactMatchCount: 1,
    detailReadback: true,
    detailProvenance: detailEnvelope.provenance,
    detailIdentityProjection: identityProjection.length > 0 ? 'MATCHED_IF_PRESENT' : 'NOT_PRESENT',
    addDataAssignmentProjection,
    batchDataProjection,
    messageRoleProjection,
    systemTokenBindingProjection,
    connectorAssignmentProjection,
    aiExecutorProjection,
    ...(dataDeleteVersion ? { dataDeleteVersion, dataDeleteProjection: 'EXACT' } : {}),
    ...(customButtonVersion ? { customButtonVersion } : {}),
    detailKeys: Object.keys(detail).sort(),
  };
}

module.exports = {
  extractNonEmptyDetail,
  extractDetailEnvelope,
  projectDetailIdentity,
  projectAddDataAssignments,
  projectConnectorAssignments,
  projectAiExecutors,
  readDataDeleteVersion,
  verifyDataDeleteVersion,
  verifyCustomButtonVersion,
  projectSystemTokenBindings,
  verifyLogicflowFinalState,
};
