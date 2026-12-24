'use strict';

const { loadAuthData, triggerLogin, resolveBaseUrl } = require('../core/utils');
const { generateNodeId } = require('./integration-node-ids');
const {
  getFormSchema,
  createLogicflow,
  saveProcess,
  getAutomationAgentOptions,
  getAutomationAgentModels,
  resolveAutomationAgentNode,
} = require('./integration-api');
const {
  collectAiBuiltinToolFormUuids,
  resolveAiViewNodes,
  applyResolvedAiNodes,
  projectAiExecutors,
} = require('./integration-ai-node');
const { isCustomButtonTrigger } = require('./integration-triggers');
const { listAllLogicflows } = require('./integration-check');
const { assertAutomationCycle } = require('../process/services/process-service');
const {
  mapEventTypes,
  buildProcessJson,
  normalizeApprovalActions,
  resolveConnectorMode,
  validateAssignments,
} = require('./integration-process-builder');
const { buildViewJson } = require('./integration-view-builder');
const { projectBatchData } = require('./integration-batch-data');
const { projectDataDeletes } = require('./integration-data-delete');
const { projectMessageRoles } = require('./integration-message-roles');
const { preloadDataSchemas } = require('./integration-data-retrieve');
const { fetchFormPageList, resolveLocalizedText } = require('../app/form-navigation');
const {
  readIntegrationSpec,
  validateIntegrationSpec,
  buildSpecProcessAndViewJson,
  collectAddDataFormUuids,
  collectDataSourceFormDescriptors,
  collectBatchSourceFormUuids,
  collectInitiateApprovalFormUuids,
  hasSpecNodeType,
} = require('./integration-spec-builder');
const {
  normalizeSourceFormType,
  toRuntimeDataQueryField,
  toDesignerDataQueryField,
  normalizeDataQueryFieldName,
} = require('./integration-form-metadata');
const { t } = require('../core/i18n');
const { warn } = require('../core/chalk');
const { CliError } = require('../core/cli-error');
const {
  verifyLogicflowFinalState,
  verifyDataDeleteVersion,
  verifyCustomButtonVersion,
  projectAddDataAssignments,
  projectConnectorAssignments,
  projectSystemTokenBindings,
} = require('./integration-readback');
const {
  resolveConnectorActionSchema,
  validateConnectorAssignmentsAgainstSchema,
} = require('./integration-connector-schema');
const {
  assertNoExplicitSystemToken,
  assertTrustedYidaSystemTokenTarget,
  collectSystemTokenLocations,
  resolveYidaSystemToken,
} = require('../connector/yida-system-token');

const MAX_LOGIC_FLOW_NAME_LENGTH = 30;

// ── 参数解析 ──────────────────────────────────────────

/**
 * 从 args 数组中解析命名参数（--key value 格式）
 */
function parseFlag(args, flagName) {
  const index = args.indexOf(flagName);
  if (index !== -1 && args[index + 1]) {
    return args[index + 1];
  }
  return null;
}

/**
 * 检查 args 中是否包含某个布尔标志
 */
function hasFlag(args, flagName) {
  return args.includes(flagName);
}

function normalizeFormType(formType) {
  return String(formType || '').trim().toLowerCase();
}

async function findFormNavigationItem(authRef, appType, formUuid, getFormNavigationItems) {
  if (!formUuid) {
    return null;
  }
  const forms = getFormNavigationItems
    ? await getFormNavigationItems()
    : await fetchFormPageList(appType, authRef);
  return forms.find((item) => item && item.formUuid === formUuid) || null;
}

function getVisibleFormName(form, fallback = '') {
  if (!form || typeof form !== 'object') {
    return fallback;
  }
  return form.formName
    || form.formTitle
    || resolveLocalizedText(form.title, '')
    || fallback;
}

function buildProcessAddDataTargetError(targetForm, targetFormUuid) {
  const visibleName = getVisibleFormName(targetForm, '');
  const targetName = visibleName ? `「${visibleName}」` : targetFormUuid;
  return `${targetName} 是流程表单，不能作为“新增数据”节点的目标表单。请改用“发起审批”节点，或选择普通表单作为 --add-data-form-uuid。`;
}

function collectConnectorNodes(nodes, result = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') { continue; }
    if (String(node.type || node.componentName || '').toLowerCase().includes('connector')) {
      result.push(node);
    }
    if (String(node.type || '').toLowerCase() === 'route') {
      for (const branch of node.branches || node.conditions || []) {
        collectConnectorNodes(branch.nodes || branch.childNodes || branch.children, result);
      }
    }
  }
  return result;
}

function isSystemTokenAssignment(assignment) {
  return String(assignment && assignment.column || '').trim().toLowerCase()
    .split('.').pop() === 'systemtoken';
}

function assertNoSystemTokenAssignments(assignments, details = {}) {
  const explicit = (assignments || []).find(isSystemTokenAssignment);
  if (explicit) {
    throw new CliError('不得通过普通连接器赋值传入 systemToken；请使用安全凭据绑定。', {
      code: 'YIDA_SYSTEM_TOKEN_EXPLICIT_VALUE_FORBIDDEN',
      details: { ...details, remoteWrites: 0 },
    });
  }
}

function parseSystemTokenBinding(node) {
  const bindings = Array.isArray(node && node.secretBindings) ? node.secretBindings : [];
  if (bindings.length === 0) { return null; }
  if (bindings.length !== 1) {
    throw new CliError('当前连接器节点只允许一个 systemToken 安全凭据绑定。', {
      code: 'YIDA_SYSTEM_TOKEN_BINDING_INVALID',
      details: { remoteWrites: 0 },
    });
  }
  const binding = bindings[0] || {};
  const target = String(binding.target || binding.column || '').trim().toLowerCase();
  if (binding.provider !== 'yidaSystemToken'
    || !['systemtoken', 'body.systemtoken'].includes(target)) {
    throw new CliError('systemToken 安全凭据绑定格式无效。', {
      code: 'YIDA_SYSTEM_TOKEN_BINDING_INVALID',
      details: { remoteWrites: 0 },
    });
  }
  return binding;
}

async function injectSystemTokenAssignment(authRef, schema, assignments, appType, details = {}) {
  const locations = collectSystemTokenLocations(schema.operation || { inputs: schema.inputs });
  const actionRequiresSystemToken = locations.length > 0;
  assertNoSystemTokenAssignments(assignments, details);
  assertNoExplicitSystemToken(schema.operation || schema.inputs, details);
  if (!actionRequiresSystemToken && !appType) {
    return { assignments, resolved: false };
  }
  if (!actionRequiresSystemToken) {
    throw new CliError('连接器动作没有声明 body.systemToken。', {
      code: 'YIDA_SYSTEM_TOKEN_BODY_INPUT_REQUIRED',
      details: { ...details, remoteWrites: 0 },
    });
  }
  if (!appType) {
    throw new CliError('该宜搭 OpenAPI 动作需要安全的 systemToken 应用绑定。', {
      code: 'YIDA_SYSTEM_TOKEN_RESOLUTION_REQUIRED',
      details: { ...details, remoteWrites: 0 },
    });
  }
  assertTrustedYidaSystemTokenTarget(schema.connectorTarget, schema.operation);
  const token = await resolveYidaSystemToken(authRef, appType);
  return {
    assignments: [
      ...assignments,
      { column: 'systemToken', valueType: 'literal', value: token },
    ],
    resolved: true,
  };
}

async function hydrateSpecConnectorSchemas(authRef, spec) {
  const nodes = collectConnectorNodes(spec.nodes || spec.flow || spec.steps);
  let systemTokenResolved = false;
  for (const node of nodes) {
    const schema = await resolveConnectorActionSchema(authRef, {
      connectorId: node.connectorId,
      actionId: node.actionId,
      connectorMode: node.connectorMode || node.mode,
    });
    const assignments = node.assignments || node.connectorAssignments || [];
    validateConnectorAssignmentsAgainstSchema(assignments, schema.inputs, { requireRequired: false });
    const binding = parseSystemTokenBinding(node);
    const secured = await injectSystemTokenAssignment(
      authRef,
      schema,
      assignments,
      binding && binding.appType,
      { connectorId: node.connectorId, actionId: node.actionId }
    );
    validateConnectorAssignmentsAgainstSchema(secured.assignments, schema.inputs);
    node.assignments = secured.assignments;
    delete node.connectorAssignments;
    delete node.secretBindings;
    systemTokenResolved = systemTokenResolved || secured.resolved;
    node.inputs = schema.inputs;
    node.outputs = schema.outputs;
    node.schemaDescription = schema.description;
    node.openDevSchemaType = schema.openDevSchemaType;
    node.schemaVerificationLevel = schema.verificationLevel;
    if (!node.connectorName && schema.connectorName) {
      node.connectorName = schema.connectorName;
    }
  }
  return { systemTokenResolved };
}

// ── 主入口 ────────────────────────────────────────────

function buildInitiateApprovalTargetError(targetForm, targetFormUuid) {
  const visibleName = getVisibleFormName(targetForm, '');
  const targetName = visibleName ? `「${visibleName}」` : targetFormUuid;
  return `${targetName} 不是流程表单，不能作为“发起审批”节点的目标表单。请改用流程表单，或对普通表单继续使用 --add-data-form-uuid。`;
}

function applyProcessCode(processJson, viewJson, processCode) {
  processJson.props.processCode = processCode;
  function applyToProcessNodes(nodes) {
    for (const node of nodes || []) {
      if (node && node.type === 'initiateApproval' && node.props) {
        node.props.processCode = processCode;
      }
      applyToProcessNodes(node && node.childNodes);
    }
  }
  const viewNodes = viewJson && viewJson.schema && Array.isArray(viewJson.schema.children)
    ? viewJson.schema.children
    : [];
  function applyToViewNodes(nodes) {
    for (const node of nodes || []) {
      if (node && node.componentName === 'InitiateApprovalNode'
        && node.props && node.props.initiateApprovalRules) {
        node.props.initiateApprovalRules.processCode = processCode;
      }
      applyToViewNodes(node && node.children);
    }
  }
  applyToProcessNodes(processJson.nodes);
  applyToViewNodes(viewNodes);
}

function assertSpecFlagCompatibility(spec, subArgs) {
  if (!spec) {
    return;
  }
  const structuralFlags = [
    '--get-self', '--data-form-uuid', '--data-condition',
    '--add-data-form-uuid', '--add-data-assignment',
    '--initiate-approval-form-uuid', '--initiate-approval-assignment',
    '--initiate-approval-initiator-user',
    '--approval-actions', '--approval-node-ids',
    '--get-self-field', '--get-self-trigger-field', '--get-self-query-field',
    '--connector-id', '--action-id', '--connector-assignment', '--connector-system-token-app',
    '--connector-mode', '--connection-id', '--connector-connection-id',
    '--connector-name', '--connector-display-name', '--connector-icon', '--connector-inputs',
    '--trigger-condition', '--trigger-recursively',
  ];
  const mixedFlag = structuralFlags.find((flag) => subArgs.includes(flag));
  if (mixedFlag) {
    throw new CliError(t('integration.spec_mixed_structural_flag', mixedFlag), {
      code: 'INTEGRATION_SPEC_MIXED_STRUCTURAL_FLAGS',
      details: { flag: mixedFlag, remoteWrites: 0 },
    });
  }
  const hasMessageDefaults = ['--receivers', '--user-fields', '--title', '--content']
    .some((flag) => subArgs.includes(flag));
  if (hasMessageDefaults && !hasSpecNodeType(spec, 'sendMessage')) {
    throw new CliError(t('integration.spec_message_node_required'), {
      code: 'INTEGRATION_SPEC_MESSAGE_NODE_REQUIRED',
      details: { remoteWrites: 0 },
    });
  }
}

function parseAssignments(args, flagName) {
  const assignments = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] === flagName) {
      const rawAssignment = args[index + 1];
      if (!rawAssignment) {
        throw new Error(`${flagName} assignment value is required`);
      }
      const colonIndex = rawAssignment.indexOf(':');
      const secondColonIndex = rawAssignment.indexOf(':', colonIndex + 1);
      if (colonIndex === -1 || secondColonIndex === -1) {
        throw new Error(`${flagName} must use column:valueType:value format`);
      }
      const assignment = {
        column: rawAssignment.slice(0, colonIndex),
        valueType: rawAssignment.slice(colonIndex + 1, secondColonIndex),
        value: rawAssignment.slice(secondColonIndex + 1),
      };
      validateAssignments([assignment], `${flagName} assignment`);
      assignments.push(assignment);
      index++;
    }
  }
  return assignments;
}

function buildSelectUserInitiator(rawValue) {
  if (!rawValue) {
    return null;
  }
  const colonIndex = rawValue.indexOf(':');
  const id = colonIndex === -1 ? rawValue.trim() : rawValue.slice(0, colonIndex).trim();
  const label = colonIndex === -1 ? id : rawValue.slice(colonIndex + 1).trim();
  if (!id) {
    return null;
  }
  return {
    type: 'select_user',
    value: JSON.stringify({ id, label: label || id, type: 'employee' }),
  };
}

async function run(args) {
  // 兼容两种调用方式：
  // 1) bin/yida.js 路由层已吃掉 `create`，传入 [appType, formUuid, flowName, ...]
  // 2) 直接调用 run(['create', appType, formUuid, flowName, ...])（向后兼容历史测试）
  const arg0 = args[0];

  if (!arg0 || arg0 === '--help' || arg0 === '-h') {
    warn(t('integration.create_usage'));
    warn('');
    warn(t('integration.create_args_title'));
    warn(t('integration.create_arg_app_type'));
    warn(t('integration.create_arg_form_uuid'));
    warn(t('integration.create_arg_flow_name'));
    warn('');
    warn(t('integration.create_options_title'));
    warn(t('integration.create_opt_process_code'));
    warn(t('integration.create_opt_replace'));
    warn(t('integration.create_opt_receivers'));
    warn(t('integration.create_opt_title'));
    warn(t('integration.create_opt_content'));
    warn(t('integration.create_opt_events'));
    warn(t('integration.create_opt_trigger_condition'));
    warn(t('integration.create_opt_spec'));
    warn(t('integration.create_opt_data_form_uuid'));
    warn(t('integration.create_opt_data_condition'));
    warn(t('integration.create_opt_get_self'));
    warn(t('integration.create_opt_get_self_field'));
    warn(t('integration.create_opt_get_self_query_field'));
    warn(t('integration.create_opt_add_data_form_uuid'));
    warn(t('integration.create_opt_add_data_assignment'));
    warn(t('integration.create_opt_initiate_approval_form_uuid'));
    warn(t('integration.create_opt_initiate_approval_initiator_user'));
    warn(t('integration.create_opt_initiate_approval_assignment'));
    warn(t('integration.create_opt_connector_mode'));
    warn(t('integration.create_opt_connection_id'));
    warn(t('integration.create_opt_connector_system_token_app'));
    warn(t('integration.create_opt_connector_display_name'));
    warn(t('integration.create_opt_publish'));
    warn('');
    warn(t('integration.create_examples_title'));
    warn(t('integration.create_example1'));
    warn(t('integration.create_example2'));
    process.exit(0);
  }

  // 兼容历史调用：首参数为 'create' 时跳过
  const subArgs = arg0 === 'create' ? args.slice(1) : args;
  const appType = subArgs[0];
  const formUuid = subArgs[1];
  const flowName = subArgs[2];

  if (!appType || !formUuid || !flowName) {
    warn(t('integration.create_missing_args'));
    warn(t('integration.create_usage'));
    process.exit(1);
  }

  const flowNameLength = Array.from(String(flowName)).length;
  if (flowNameLength > MAX_LOGIC_FLOW_NAME_LENGTH) {
    throw new CliError(
      t('integration.create_flow_name_too_long', MAX_LOGIC_FLOW_NAME_LENGTH, flowNameLength),
      {
        code: 'INTEGRATION_FLOW_NAME_TOO_LONG',
        details: {
          maxLength: MAX_LOGIC_FLOW_NAME_LENGTH,
          actualLength: flowNameLength,
        },
      }
    );
  }

  // 解析可选参数
  const processCodeInput = parseFlag(subArgs, '--process-code');
  const allowFullReplacement = hasFlag(subArgs, '--replace');
  if (processCodeInput && !allowFullReplacement) {
    throw new CliError(t('integration.create_replace_required'), {
      code: 'INTEGRATION_FULL_REPLACEMENT_REQUIRES_REPLACE',
      details: {
        processCode: processCodeInput,
        operation: 'full replacement',
        remoteWrites: 0,
      },
    });
  }
  const receiversRaw = parseFlag(subArgs, '--receivers') || '';
  const userFieldsRaw = parseFlag(subArgs, '--user-fields') || '';
  const notificationTitle = parseFlag(subArgs, '--title') || flowName;
  const notificationContent = parseFlag(subArgs, '--content') || '表单有新记录提交，请及时查看。';
  const eventsRaw = parseFlag(subArgs, '--events') || 'insert';
  const approvalActionsRaw = parseFlag(subArgs, '--approval-actions') || '';
  const approvalNodeIdsRaw = parseFlag(subArgs, '--approval-node-ids') || '';
  const specPath = parseFlag(subArgs, '--spec');
  const triggerRecursively = hasFlag(subArgs, '--trigger-recursively');
  const getSelf = hasFlag(subArgs, '--get-self');
  const getSelfTriggerField = parseFlag(subArgs, '--get-self-field')
    || parseFlag(subArgs, '--get-self-trigger-field')
    || '__masterdata_form_inst_id';
  const getSelfQueryFieldOverride = parseFlag(subArgs, '--get-self-query-field');
  const shouldPublish = hasFlag(subArgs, '--publish');
  let integrationSpec = null;
  if (specPath) {
    try {
      integrationSpec = readIntegrationSpec(specPath);
    } catch (error) {
      throw new CliError(`读取 --spec 失败：${error.message}`, {
        code: 'INTEGRATION_SPEC_READ_FAILED',
      });
    }
  }

  const customButtonTrigger = isCustomButtonTrigger(integrationSpec);
  if (customButtonTrigger && hasFlag(subArgs, '--events')) {
    throw new CliError(t('integration_triggers.invalid', 'trigger.type: customButton / --events'), {
      code: 'INTEGRATION_TRIGGER_INVALID', details: { remoteWrites: 0 },
    });
  }
  const receiverUserIds = receiversRaw
    ? receiversRaw.split(',').map((id) => id.trim()).filter(Boolean)
    : [];
  const toUsers = receiverUserIds.map((userId) => ({ userId, userName: '' }));
  const userFields = userFieldsRaw
    ? userFieldsRaw.split(',').map((id) => id.trim()).filter(Boolean)
    : [];

  const formEventTypes = customButtonTrigger ? [] : mapEventTypes(
    eventsRaw.split(',').map((event) => event.trim()).filter(Boolean)
  );
  let getSelfQueryField = getSelfQueryFieldOverride || (
    formEventTypes.includes('processFinish') || formEventTypes.includes('activityTask')
      ? 'pid'
      : 'form_inst_id'
  );
  const approvalActions = normalizeApprovalActions(approvalActionsRaw
    ? approvalActionsRaw.split(',').map((item) => item.trim()).filter(Boolean)
    : []);
  const approvalNodeIds = approvalNodeIdsRaw
    ? approvalNodeIdsRaw.split(',').map((item) => item.trim()).filter(Boolean)
    : [];

  if (!customButtonTrigger && formEventTypes.length === 0) {
    warn(t('integration.create_invalid_events'));
    process.exit(1);
  }

  if (integrationSpec) {
    try {
      validateIntegrationSpec(integrationSpec, formEventTypes, { formUuid });
    } catch (error) {
      if (error.code === 'INTEGRATION_DATA_DELETE_INVALID') { throw error; }
      throw new CliError(`读取 --spec 失败：${error.message}`, {
        code: 'INTEGRATION_SPEC_INVALID',
        ...(customButtonTrigger ? { details: { remoteWrites: 0 } } : {}),
      });
    }
  }

  if (formEventTypes.includes('processFinish') && approvalActions.length === 0) {
    warn('审批事件触发时必须传入 --approval-actions agree,disagree,terminated 中的至少一项');
    process.exit(1);
  }

  if (formEventTypes.includes('activityTask') && approvalActions.length === 0) {
    warn('审批节点事件触发时必须传入 --approval-actions agree,disagree,terminated 中的至少一项');
    process.exit(1);
  }

  if (formEventTypes.includes('activityTask') && approvalNodeIds.length === 0) {
    warn('审批节点事件触发时必须传入 --approval-node-ids node_xxx[,node_yyy]');
    process.exit(1);
  }

  if (receiverUserIds.length === 0) {
    warn(t('integration.create_no_receivers'));
  }

  // 解析获取单条数据节点参数
  const dataFormUuid = getSelf ? formUuid : (parseFlag(subArgs, '--data-form-uuid') || null);

  // --data-condition 支持多次传入，格式：bFieldId:bFieldName:aFieldId[:componentType[:opCode[:valueType]]]
  const dataConditions = [];
  if (getSelf) {
    dataConditions.push({
      bFieldId: getSelfQueryField,
      bFieldName: '表单实例ID',
      aFieldId: getSelfTriggerField,
      componentType: 'TextField',
      opCode: 'Equal',
      valueType: 'processVar',
    });
  }
  for (let index = 0; index < subArgs.length; index++) {
    if (subArgs[index] === '--data-condition') {
      if (!subArgs[index + 1]) {
        throw new Error('--data-condition value is required');
      }
      const parts = subArgs[index + 1].split(':');
      if (parts.length < 3 || !parts[0] || !parts[2]) {
        throw new Error('--data-condition must include target field, name, and source value');
      }
      if (!['literal', 'processVar', 'column'].includes(parts[5] || 'processVar')) {
        throw new Error(`data condition valueType is unsupported: ${parts[5]}`);
      }
      dataConditions.push({
        bFieldId: parts[0],
        bFieldName: parts[1],
        aFieldId: parts[2],
        componentType: parts[3] || 'TextField',
        opCode: parts[4] || 'Contain',
        valueType: parts[5] || 'processVar',
      });
      index++;
    }
  }

  // --trigger-condition 支持多次传入，格式：fieldId:fieldName:opCode:value[:componentType[:valueType]]
  const triggerConditions = [];
  for (let index = 0; index < subArgs.length; index++) {
    if (subArgs[index] === '--trigger-condition') {
      if (!subArgs[index + 1]) {
        throw new Error('--trigger-condition value is required');
      }
      const parts = subArgs[index + 1].split(':');
      if (parts.length < 4 || !parts[0]) {
        throw new Error('--trigger-condition must include field, name, operator, and value');
      }
      if (!['literal', 'processVar', 'column'].includes(parts[5] || 'literal')) {
        throw new Error(`trigger condition valueType is unsupported: ${parts[5]}`);
      }
      triggerConditions.push({
        fieldId: parts[0],
        fieldName: parts[1],
        opCode: parts[2],
        value: parts[3],
        componentType: parts[4] || 'TextField',
        valueType: parts[5] || 'literal',
      });
      index++;
    }
  }

  // 解析新增数据节点参数
  const addDataFormUuid = parseFlag(subArgs, '--add-data-form-uuid') || null;

  // --add-data-assignment 支持多次传入，格式：目标字段ID:valueType:value
  // valueType 可选：processVar（引用触发表单字段）、literal（固定值）、column（公式）
  const addDataAssignments = parseAssignments(subArgs, '--add-data-assignment');

  const initiateApprovalFormUuid = parseFlag(subArgs, '--initiate-approval-form-uuid') || null;
  const initiateApprovalInitiator = buildSelectUserInitiator(
    parseFlag(subArgs, '--initiate-approval-initiator-user') || ''
  );
  const initiateApprovalAssignments = parseAssignments(subArgs, '--initiate-approval-assignment');

  if (initiateApprovalFormUuid && !initiateApprovalInitiator) {
    warn('发起审批节点必须提供 --initiate-approval-initiator-user userId[:name]，用于指定流程发起人。');
    process.exit(1);
  }

  // 解析连接器调用节点参数（可选）
  // --connector-id G-CONN-xxx：连接器 ID
  // --action-id    G-ACT-xxx ：动作 ID
  // --connector-name <str>    ：连接器中文名（画布显示用，缺省"连接器"）
  // --connector-icon <url>    ：连接器图标 URL（缺省空）
  // --connector-inputs 已禁用：调用方文件不能作为平台 schema 证据。
  // --connector-assignment column:valueType:value（可多次）
  //    valueType：processVar（引用触发表单字段 ID 或系统变量如 form_inst_modifier）/ literal（字面量）
  const connectorIdArg = parseFlag(subArgs, '--connector-id') || null;
  const actionIdArg = parseFlag(subArgs, '--action-id') || null;
  const connectorNameArg = parseFlag(subArgs, '--connector-name') || '';
  const connectorDisplayNameArg = parseFlag(subArgs, '--connector-display-name') || connectorNameArg;
  const connectorModeArg = resolveConnectorMode(connectorIdArg, parseFlag(subArgs, '--connector-mode') || '');
  const connectionIdArg = parseFlag(subArgs, '--connection-id')
    || parseFlag(subArgs, '--connector-connection-id')
    || '';
  const connectorIconArg = parseFlag(subArgs, '--connector-icon') || '';
  const connectorInputsPath = parseFlag(subArgs, '--connector-inputs') || null;

  let connectorInputsJson = [];
  if (connectorInputsPath) {
    throw new CliError(t('integration.connector_schema_file_unverified'), {
      code: 'INTEGRATION_CONNECTOR_SCHEMA_UNVERIFIED',
      details: { remoteWrites: 0 },
    });
  }

  const connectorAssignments = parseAssignments(subArgs, '--connector-assignment');
  const connectorSystemTokenApp = parseFlag(subArgs, '--connector-system-token-app') || null;

  assertSpecFlagCompatibility(integrationSpec, subArgs);

  const hasConnectorCallNode = Boolean(connectorIdArg && actionIdArg);
  if ((connectorIdArg && !actionIdArg) || (!connectorIdArg && actionIdArg)) {
    throw new Error('--connector-id 与 --action-id 必须同时提供');
  }
  if (hasConnectorCallNode && String(connectorIdArg).startsWith('Http_') && connectorModeArg !== 5) {
    warn('⚠️  connectorId 以 Http_ 开头，但 connectorMode 不是 5，右侧配置面板可能无法加载 HTTP 连接器详情');
  }
  if (hasConnectorCallNode && connectorModeArg === 5 && !connectionIdArg) {
    warn('⚠️  HTTP 连接器建议提供 --connection-id，否则右侧配置面板可能无法加载连接实例详情');
  }
  // 消息通知节点可选：receivers 或 user-fields 任一有值时生成
  const hasMessageNode = receiverUserIds.length > 0 || userFields.length > 0;

  // 生成节点 ID（顺序：canvasId, triggerNodeId, [dataNodeId], [addDataNodeId], [connectorCallNodeId], [messageNodeId], endNodeId）
  const canvasId = generateNodeId();
  const triggerNodeId = generateNodeId();
  const dataNodeId = dataFormUuid ? generateNodeId() : null;
  const addDataNodeId = addDataFormUuid ? generateNodeId() : null;
  const initiateApprovalNodeId = initiateApprovalFormUuid ? generateNodeId() : null;
  const connectorCallNodeId = hasConnectorCallNode ? generateNodeId() : null;
  const messageNodeId = hasMessageNode ? generateNodeId() : null;
  const endNodeId = generateNodeId();

  const SEP = '='.repeat(50);
  warn(SEP);
  warn(t('integration.create_title'));
  warn(SEP);
  warn(t('integration.create_app_type', appType));
  warn(t('integration.create_form_uuid', formUuid));
  warn(t('integration.create_flow_name', flowName));
  warn(processCodeInput ? t('integration.create_mode_update') : t('integration.create_mode_new'));
  if (processCodeInput) {
    warn(t('integration.create_process_code', processCodeInput));
  }
  warn(t('integration.create_events', customButtonTrigger ? 'FormActionEvent' : formEventTypes.join(', ')));
  if (approvalActions.length > 0) {
    warn(`审批动作: ${approvalActions.join(', ')}`);
  }
  if (approvalNodeIds.length > 0) {
    warn(`审批节点: ${approvalNodeIds.join(', ')}`);
  }
  if (triggerRecursively) {
    warn('允许自动触发: true');
  }
  if (triggerConditions.length > 0) {
    warn(`触发过滤条件: ${triggerConditions.length}`);
  }
  if (integrationSpec) {
    const specNodes = Array.isArray(integrationSpec.nodes || integrationSpec.flow || integrationSpec.steps)
      ? (integrationSpec.nodes || integrationSpec.flow || integrationSpec.steps).length
      : 0;
    warn(`结构化编排: ${specPath} (${specNodes} 个顶层节点)`);
  }
  warn(t('integration.create_receivers', receiverUserIds.length > 0 ? receiverUserIds.join(', ') : t('integration.create_receivers_empty')));
  warn(t('integration.create_notify_title', notificationTitle));
  warn(t('integration.create_notify_content', notificationContent));
  if (dataFormUuid) {
    warn(t('integration.create_data_form', dataFormUuid));
    warn(t('integration.create_data_conditions', String(dataConditions.length)));
    if (getSelf) {
      warn(t('integration.create_get_self_summary', getSelfQueryField, getSelfTriggerField));
    }
  }
  if (initiateApprovalFormUuid) {
    warn(`发起审批目标表单: ${initiateApprovalFormUuid}`);
    warn(`发起审批字段赋值: ${initiateApprovalAssignments.length}`);
  }
  warn(shouldPublish ? t('integration.create_op_mode_publish') : t('integration.create_op_mode_draft'));

  // Step 1: 读取登录态
  let totalSteps = 1; // 登录
  if (!processCodeInput) {
    totalSteps++;
  } // 新建 logicflow
  if (addDataFormUuid) {
    totalSteps++;
  } // 获取目标表单 Schema
  const specAddDataFormUuids = integrationSpec
    ? collectAddDataFormUuids(integrationSpec, formUuid).filter((uuid) => uuid !== addDataFormUuid)
    : [];
  const specDirectAddDataFormUuids = integrationSpec
    ? collectAddDataFormUuids(integrationSpec, formUuid, { kind: 'direct' })
    : [];
  const specSubTableParentFormUuids = integrationSpec
    ? collectAddDataFormUuids(integrationSpec, formUuid, { kind: 'sub_table' })
    : [];
  const specInitiateApprovalFormUuids = integrationSpec
    ? collectInitiateApprovalFormUuids(integrationSpec).filter((uuid) => uuid !== initiateApprovalFormUuid)
    : [];
  totalSteps += specAddDataFormUuids.length;
  totalSteps += specInitiateApprovalFormUuids.length;
  totalSteps++;                         // 保存/发布
  if (shouldPublish) {
    totalSteps++;
  }
  let currentStep = 0;
  const step = (label) => {
    currentStep++;
    warn(t('integration.create_step', String(currentStep), String(totalSteps), label));
  };

  step(t('integration.create_step_login'));
  let authData = loadAuthData();
  if (!authData) {
    warn(t('integration.create_no_cache'));
    authData = await triggerLogin();
  }

  const authRef = {
    baseUrl: resolveBaseUrl(authData),
    authData,
    authMode: authData.auth_mode || '',
    authSource: authData.auth_source || '',
    corpId: authData.corp_id || '',
    userId: authData.user_id || '',
  };
  warn(t('integration.create_login_ok', authRef.baseUrl));

  let connectorOutputsJson = [];
  let connectorSchemaDescription = '';
  let connectorSchemaType = 'normal';
  let connectorSchemaVerificationLevel = '';
  let systemTokenResolved = false;
  if (hasConnectorCallNode) {
    const schema = await resolveConnectorActionSchema(authRef, {
      connectorId: connectorIdArg,
      actionId: actionIdArg,
      connectorMode: connectorModeArg,
    });
    validateConnectorAssignmentsAgainstSchema(connectorAssignments, schema.inputs, { requireRequired: false });
    const secured = await injectSystemTokenAssignment(
      authRef,
      schema,
      connectorAssignments,
      connectorSystemTokenApp,
      { connectorId: connectorIdArg, actionId: actionIdArg }
    );
    validateConnectorAssignmentsAgainstSchema(secured.assignments, schema.inputs);
    connectorAssignments.splice(0, connectorAssignments.length, ...secured.assignments);
    systemTokenResolved = secured.resolved;
    connectorInputsJson = schema.inputs;
    connectorOutputsJson = schema.outputs;
    connectorSchemaDescription = schema.description;
    connectorSchemaType = schema.openDevSchemaType;
    connectorSchemaVerificationLevel = schema.verificationLevel;
  }
  if (integrationSpec) {
    const securedSpec = await hydrateSpecConnectorSchemas(authRef, integrationSpec);
    systemTokenResolved = securedSpec.systemTokenResolved;
  }

  let formNavigationItemsPromise = null;
  const getFormNavigationItems = () => {
    if (!formNavigationItemsPromise) {
      formNavigationItemsPromise = fetchFormPageList(appType, authRef).catch((error) => {
        formNavigationItemsPromise = null;
        throw error;
      });
    }
    return formNavigationItemsPromise;
  };

  if (customButtonTrigger) {
    const form = await findFormNavigationItem(authRef, appType, formUuid, getFormNavigationItems);
    if (normalizeSourceFormType(form?.formType) !== 'receipt') {
      throw new CliError(t('integration_triggers.invalid', `FormActionEvent / ${formUuid}`), {
        code: 'INTEGRATION_CUSTOM_BUTTON_FORM_INVALID', details: { appType, formUuid, remoteWrites: 0 },
      });
    }
    if (processCodeInput) {
      const flows = await listAllLogicflows(authRef, appType, { formUuid, flowTypes: ['6'] });
      const matches = flows.filter(flow => flow.processCode === processCodeInput && flow.formUuid === formUuid
        && String(flow.eventType ?? flow.flowType) === '6');
      if (matches.length !== 1) {
        throw new CliError(t('integration_triggers.invalid', `type 6 / ${processCodeInput}`), {
          code: 'INTEGRATION_CUSTOM_BUTTON_FLOW_INVALID',
          details: { appType, formUuid, processCode: processCodeInput, remoteWrites: 0 },
        });
      }
    }
  }

  const addDataTargetUuids = Array.from(new Set([
    ...(addDataFormUuid ? [addDataFormUuid.toString()] : []),
    ...specAddDataFormUuids.map((uuid) => uuid.toString()),
  ]));
  const directAddDataTargetUuidSet = new Set([
    ...(addDataFormUuid ? [addDataFormUuid.toString()] : []),
    ...specDirectAddDataFormUuids.map((uuid) => uuid.toString()),
  ]);
  const subTableParentFormUuidSet = new Set(
    specSubTableParentFormUuids.map((uuid) => uuid.toString())
  );
  const addDataTargetFormsByUuid = new Map();
  for (const targetFormUuid of addDataTargetUuids) {
    let targetForm;
    try {
      targetForm = await findFormNavigationItem(authRef, appType, targetFormUuid, getFormNavigationItems);
    } catch (error) {
      throw new Error(`获取目标表单信息失败，无法确认 ${targetFormUuid} 是否为普通表单: ${error.message}`);
    }
    const targetFormType = normalizeFormType(targetForm && targetForm.formType);
    const isSubTableOnlyParent = subTableParentFormUuidSet.has(targetFormUuid)
      && !directAddDataTargetUuidSet.has(targetFormUuid);
    if (targetFormType !== 'receipt' && !(isSubTableOnlyParent && targetFormType === 'process')) {
      const errorMessage = targetFormType === 'process'
        ? buildProcessAddDataTargetError(targetForm, targetFormUuid)
        : `无法确认 ${targetFormUuid} 是普通表单，已停止创建“新增数据”节点。`;
      warn(errorMessage);
      warn(SEP);
      console.log(JSON.stringify({
        success: false,
        code: 'ADD_DATA_TARGET_IS_PROCESS_FORM',
        error: errorMessage,
        appType,
        formUuid,
        targetFormUuid,
        targetFormType: targetForm ? targetForm.formType : '',
      }));
      process.exit(1);
    }
    addDataTargetFormsByUuid.set(targetFormUuid, targetForm);
  }
  const addDataTargetForm = addDataFormUuid
    ? addDataTargetFormsByUuid.get(addDataFormUuid.toString())
    : null;

  const sourceFormDescriptors = integrationSpec
    ? collectDataSourceFormDescriptors(integrationSpec, formUuid)
    : (dataFormUuid ? [{ formUuid: dataFormUuid.toString() }] : []);
  const dataSourceFormsByUuid = new Map();
  // Source metadata is part of the write preflight. Never silently downgrade an
  // unverified source to a receipt; a spec may continue only with a validated
  // explicit formType (and uses its declared name as the designer title).
  for (const descriptor of sourceFormDescriptors) {
    const explicitType = normalizeSourceFormType(descriptor.formType);
    let dataSourceForm;
    let navigationReadSuccessfully = false;
    try {
      dataSourceForm = await findFormNavigationItem(
        authRef,
        appType,
        descriptor.formUuid,
        getFormNavigationItems,
      );
      navigationReadSuccessfully = true;
    } catch (error) {
      if (!explicitType) {
        throw new Error(t('integration.create_source_form_fetch_failed', error.message));
      }
      dataSourceForm = {
        formUuid: descriptor.formUuid,
        formName: descriptor.formName || descriptor.formUuid,
        formType: explicitType,
      };
    }

    if (navigationReadSuccessfully && !dataSourceForm) {
      throw new Error(t('integration.create_source_form_not_found', descriptor.formUuid));
    }

    const rawRemoteFormType = dataSourceForm && dataSourceForm.formType !== undefined
      && dataSourceForm.formType !== null
      ? String(dataSourceForm.formType).trim()
      : '';
    const remoteFormType = normalizeSourceFormType(rawRemoteFormType);
    if (navigationReadSuccessfully && (!rawRemoteFormType || !remoteFormType)) {
      throw new Error(
        dataSourceForm && rawRemoteFormType
          ? t('integration.create_source_form_type_invalid', dataSourceForm.formType)
          : t('integration.create_source_form_type_unknown')
      );
    }
    if (explicitType && remoteFormType && explicitType !== remoteFormType) {
      throw new Error(t(
        'integration.create_source_form_type_mismatch',
        descriptor.formType,
        dataSourceForm.formType,
      ));
    }
    const sourceFormType = remoteFormType || explicitType;
    if (!dataSourceForm || !sourceFormType) {
      const reason = dataSourceForm
        ? `表单类型“${dataSourceForm.formType || '未知'}”无法确认`
        : `导航中未找到表单 ${descriptor.formUuid}`;
      if (!explicitType) {
        throw new Error(t('integration.create_source_form_fetch_failed', reason));
      }
      dataSourceForm = {
        formUuid: descriptor.formUuid,
        formName: descriptor.formName || descriptor.formUuid,
        formType: explicitType,
      };
    }
    dataSourceFormsByUuid.set(String(descriptor.formUuid), {
      ...dataSourceForm,
      formUuid: String(descriptor.formUuid),
      formType: sourceFormType,
      metadataVerified: navigationReadSuccessfully,
      formName: dataSourceForm.formName || descriptor.formName || descriptor.formUuid,
    });
  }

  const dataSourceForm = dataFormUuid
    ? dataSourceFormsByUuid.get(String(dataFormUuid))
    : null;
  if (dataSourceForm && getSelf && !getSelfQueryFieldOverride) {
    getSelfQueryField = normalizeSourceFormType(dataSourceForm.formType) === 'process'
      ? 'pid'
      : 'form_inst_id';
    dataConditions[0].bFieldId = getSelfQueryField;
    dataConditions[0].bFieldName = getSelfQueryField === 'pid' ? '流程实例ID' : '表单实例ID';
  }
  if (dataSourceForm) {
    for (const condition of dataConditions) {
      if (!condition) {
        continue;
      }
      const runtimeFieldId = toRuntimeDataQueryField(condition.bFieldId, dataSourceForm.formType);
      condition.bFieldId = runtimeFieldId;
      condition.bFieldName = normalizeDataQueryFieldName(
        runtimeFieldId,
        dataSourceForm.formType,
        condition.bFieldName,
      );
    }
  }
  const viewDataConditions = dataConditions.map((condition) => {
    if (!condition) {
      return condition;
    }
    const designerFieldId = toDesignerDataQueryField(
      condition.bFieldId,
      dataSourceForm && dataSourceForm.formType,
    );
    return designerFieldId === condition.bFieldId
      ? condition
      : { ...condition, bFieldId: designerFieldId };
  });

  const initiateApprovalTargetUuids = Array.from(new Set([
    ...(initiateApprovalFormUuid ? [initiateApprovalFormUuid.toString()] : []),
    ...specInitiateApprovalFormUuids.map((uuid) => uuid.toString()),
  ]));
  const initiateApprovalTargetFormsByUuid = new Map();
  for (const targetFormUuid of initiateApprovalTargetUuids) {
    let targetForm = null;
    try {
      targetForm = await findFormNavigationItem(authRef, appType, targetFormUuid, getFormNavigationItems);
    } catch (error) {
      warn(`获取发起审批目标表单信息失败: ${error.message}`);
    }
    if (normalizeFormType(targetForm && targetForm.formType) !== 'process') {
      const errorMessage = buildInitiateApprovalTargetError(targetForm, targetFormUuid);
      warn(errorMessage);
      warn(SEP);
      console.log(JSON.stringify({
        success: false,
        code: 'INITIATE_APPROVAL_TARGET_NOT_PROCESS_FORM',
        error: errorMessage,
        appType,
        formUuid,
        targetFormUuid,
        targetFormType: targetForm ? targetForm.formType : '',
      }));
      process.exit(1);
    }
    initiateApprovalTargetFormsByUuid.set(targetFormUuid, targetForm);
  }
  const initiateApprovalTargetForm = initiateApprovalFormUuid
    ? initiateApprovalTargetFormsByUuid.get(initiateApprovalFormUuid.toString())
    : null;
  const formNamesByUuid = new Map();
  for (const [uuid, form] of [...addDataTargetFormsByUuid, ...initiateApprovalTargetFormsByUuid]) {
    formNamesByUuid.set(uuid, getVisibleFormName(form, uuid));
  }
  if (integrationSpec) {
    try {
      const triggerForm = await findFormNavigationItem(authRef, appType, formUuid, getFormNavigationItems);
      formNamesByUuid.set(formUuid, getVisibleFormName(triggerForm, formUuid));
    } catch (_error) {
      formNamesByUuid.set(formUuid, formUuid);
    }
  }

  // 新建模式先使用占位 code 完成双 JSON 构建；首个远端写成功后只替换已知 processCode 字段。
  let processCode = processCodeInput || '__OPENYIDA_PREFLIGHT_PROCESS_CODE__';

  // 构建节点 ID 列表（顺序：trigger, [dataRetrieve], [addData], [connectorCall], [message], end）
  const processNodeIds = [triggerNodeId];
  if (dataNodeId) {
    processNodeIds.push(dataNodeId);
  }
  if (addDataNodeId) {
    processNodeIds.push(addDataNodeId);
  }
  if (initiateApprovalNodeId) {
    processNodeIds.push(initiateApprovalNodeId);
  }
  if (connectorCallNodeId) {
    processNodeIds.push(connectorCallNodeId);
  }
  if (messageNodeId) {
    processNodeIds.push(messageNodeId);
  }
  processNodeIds.push(endNodeId);

  // viewJson 节点 ID 列表（canvasId 开头）
  const viewNodeIds = [canvasId, triggerNodeId];
  if (dataNodeId) {
    viewNodeIds.push(dataNodeId);
  }
  if (addDataNodeId) {
    viewNodeIds.push(addDataNodeId);
  }
  if (initiateApprovalNodeId) {
    viewNodeIds.push(initiateApprovalNodeId);
  }
  if (connectorCallNodeId) {
    viewNodeIds.push(connectorCallNodeId);
  }
  if (messageNodeId) {
    viewNodeIds.push(messageNodeId);
  }
  viewNodeIds.push(endNodeId);

  // 若有新增数据节点，获取目标表单 Schema（用于 viewJson 中的 inputs/rules 字段）
  let addDataFormSchema = [];
  const formSchemasByUuid = new Map();
  if (addDataFormUuid) {
    try {
      warn(t('integration.create_step_get_schema'));
      addDataFormSchema = await getFormSchema(authRef, { appType, formUuid: addDataFormUuid.toString() });
      formSchemasByUuid.set(addDataFormUuid.toString(), addDataFormSchema);
      warn(t('integration.create_get_schema_ok', String(addDataFormSchema.length)));
    } catch (error) {
      throw new Error(`获取目标表单 Schema 失败，已停止远端写入: ${error.message}`);
    }
  }
  await preloadDataSchemas({ authRef, appType, schemas: formSchemasByUuid, getFormSchema,
    formUuids: [...specAddDataFormUuids, ...collectBatchSourceFormUuids(integrationSpec || {}, formUuid),
      ...collectDataSourceFormDescriptors(integrationSpec || {}, formUuid).map(source => source.formUuid)],
    onRead: uuid => step(`获取 ${uuid} 表单 Schema`),
    onLoaded: length => warn(t('integration.create_get_schema_ok', String(length))),
  });
  for (const specFormUuid of specInitiateApprovalFormUuids) {
    if (formSchemasByUuid.has(specFormUuid.toString())) {
      continue;
    }
    try {
      step(t('integration.spec_get_process_schema', specFormUuid));
      const schema = await getFormSchema(authRef, { appType, formUuid: specFormUuid.toString() });
      formSchemasByUuid.set(specFormUuid.toString(), schema);
      warn(t('integration.create_get_schema_ok', String(schema.length)));
    } catch (error) {
      throw new Error(t('integration.spec_get_process_schema_failed', specFormUuid, error.message));
    }
  }

  const aiToolFormsByUuid = new Map();
  const aiBuiltinToolFormUuids = integrationSpec ? collectAiBuiltinToolFormUuids(integrationSpec) : [];
  for (const toolFormUuid of aiBuiltinToolFormUuids) {
    let toolForm = null;
    try {
      toolForm = await findFormNavigationItem(authRef, appType, toolFormUuid, getFormNavigationItems);
    } catch (error) {
      throw new CliError(`获取 AI 内置查询工具表单信息失败：${error.message}`, {
        code: 'INTEGRATION_AI_BUILTIN_TOOL_FORM_FETCH_FAILED',
        details: { appType, formUuid: toolFormUuid, remoteWrites: 0 },
      });
    }
    if (!toolForm) {
      throw new CliError(`AI 内置查询工具指定的表单 ${toolFormUuid} 不属于当前应用 ${appType}`, {
        code: 'INTEGRATION_AI_BUILTIN_TOOL_FORM_NOT_FOUND',
        details: { appType, formUuid: toolFormUuid, remoteWrites: 0 },
      });
    }
    const normalizedToolFormType = normalizeSourceFormType(toolForm.formType);
    if (!['receipt', 'process'].includes(normalizedToolFormType)) {
      throw new CliError(`AI 内置查询工具仅支持当前应用内的普通表单或流程表单：${toolFormUuid}`, {
        code: 'INTEGRATION_AI_BUILTIN_TOOL_FORM_UNSUPPORTED',
        details: { appType, formUuid: toolFormUuid, formType: toolForm.formType || '', remoteWrites: 0 },
      });
    }
    aiToolFormsByUuid.set(toolFormUuid, {
      formUuid: toolFormUuid,
      formName: getVisibleFormName(toolForm, toolFormUuid),
      formType: normalizedToolFormType === 'process' ? 'PROCESS' : 'FORM',
    });
  }

  // 构建 json 和 viewJson 参数
  let processJson;
  let viewJson;
  let outputFormEventTypes = formEventTypes;
  let specNodeIdMap = null;

  if (integrationSpec) {
    const hasAiNodes = hasSpecNodeType(integrationSpec, 'aiSingleStep') || hasSpecNodeType(integrationSpec, 'aiPlusAgent');
    const built = buildSpecProcessAndViewJson({
      spec: integrationSpec,
      processCode,
      formUuid,
      appType,
      flowName,
      formEventTypes,
      notificationTitle,
      notificationContent,
      toUsers,
      userFields,
      formSchemasByUuid,
      dataSourceFormsByUuid,
      formNamesByUuid,
      aiToolFormsByUuid,
      deferAiResolve: hasAiNodes,
      currentUserId: authRef.userId,
    });
    processJson = built.processJson;
    viewJson = built.viewJson;
    outputFormEventTypes = built.formEventTypes;
    specNodeIdMap = built.nodeIdMap;

    if (hasAiNodes) {
      try {
        const aiResolvedByNodeId = await resolveAiViewNodes(authRef, {
          appType,
          viewNodes: viewJson.schema.children,
          api: {
            getAutomationAgentOptions,
            getAutomationAgentModels,
            resolveAutomationAgentNode,
          },
        });
        applyResolvedAiNodes(processJson, aiResolvedByNodeId);
      } catch (error) {
        throw new CliError(`AI 节点配置校验失败：${error.message}`, {
          code: 'INTEGRATION_AI_NODE_RESOLVE_FAILED',
          details: { appType, formUuid, remoteWrites: 0 },
        });
      }
    }
  } else {
    processJson = buildProcessJson({
      processCode,
      formUuid,
      appType,
      formEventTypes,
      notificationTitle,
      notificationContent,
      toUsers,
      userFields,
      nodeIds: processNodeIds,
      addDataFormUuid: addDataFormUuid ?? undefined,
      addDataAssignments,
      addDataFormSchema,
      initiateApprovalFormUuid: initiateApprovalFormUuid ?? undefined,
      initiateApprovalFormName: getVisibleFormName(initiateApprovalTargetForm, ''),
      initiateApprovalInitiator,
      initiateApprovalAssignments,
      dataFormUuid: dataFormUuid ?? undefined,
      dataFormType: dataSourceForm ? dataSourceForm.formType : undefined,
      dataFormName: dataSourceForm ? dataSourceForm.formName : undefined,
      dataSourceFormsByUuid,
      dataConditions,
      hasMessageNode,
      approvalActions,
      approvalNodeIds,
      triggerRecursively,
      triggerConditions,
      connectorId: connectorIdArg,
      actionId: actionIdArg,
      connectorAssignments,
      connectorDescription: connectorNameArg || undefined,
      connectorInputs: connectorInputsJson,
      connectorMode: connectorModeArg,
      connectionId: connectionIdArg,
    });

    viewJson = buildViewJson({
      processCode,
      formUuid,
      formEventTypes,
      notificationTitle,
      notificationContent,
      toUsers,
      userFields,
      appType,
      nodeIds: viewNodeIds,
      addDataFormUuid: addDataFormUuid ?? undefined,
      addDataAssignments,
      addDataFormSchema,
      addDataFormName: getVisibleFormName(addDataTargetForm, ''),
      initiateApprovalFormUuid: initiateApprovalFormUuid ?? undefined,
      initiateApprovalFormName: getVisibleFormName(initiateApprovalTargetForm, ''),
      initiateApprovalInitiator,
      initiateApprovalAssignments,
      dataFormUuid: dataFormUuid ?? undefined,
      dataFormType: dataSourceForm ? dataSourceForm.formType : undefined,
      dataFormName: dataSourceForm ? dataSourceForm.formName : undefined,
      dataSourceFormsByUuid,
      dataConditions,
      viewDataConditions,
      hasMessageNode,
      approvalActions,
      approvalNodeIds,
      triggerRecursively,
      triggerConditions,
      connectorId: connectorIdArg,
      actionId: actionIdArg,
      connectorAssignments,
      connectorName: connectorNameArg,
      connectorDisplayName: connectorDisplayNameArg,
      connectorIcon: connectorIconArg,
      connectorInputs: connectorInputsJson,
      connectorOutputs: connectorOutputsJson,
      connectorSchemaDescription,
      connectorSchemaType,
      connectorSchemaVerificationLevel,
      connectorMode: connectorModeArg,
      connectionId: connectionIdArg,
    });
  }

  if (integrationSpec?.changedFields) {
    const triggerFields = await getFormSchema(authRef, { appType, formUuid });
    require('./integration-triggers').validateTriggerSpec(integrationSpec, triggerFields);
  }

  await assertAutomationCycle(authRef, { appType, processCode, processJson, viewJson });
  const expectedDataDeletes = projectDataDeletes(viewJson);
  const hasDataDelete = expectedDataDeletes.length > 0;
  const customButtonNodeId = customButtonTrigger ? viewJson.schema.children[0].id : null;
  function customButtonWriteError(stage, reason) {
    const messageKeys = { create: 'integration.create_new_flow_failed', save: 'integration.create_save_failed',
      publish: 'integration.create_publish_warn' };
    return new CliError(t(messageKeys[stage], reason), {
      code: 'INTEGRATION_CUSTOM_BUTTON_WRITE_UNVERIFIED',
      details: { appType, formUuid, flowName, processCode: stage === 'create' ? null : processCode,
        stage, writeOutcome: 'unverified', retryable: false },
    });
  }

  // 所有参数、目标资源、Schema 与双 JSON 均已成功预检，至此才允许首个远端写入。
  if (!processCodeInput) {
    step(t('integration.create_step_new_flow'));
    try {
      const type = customButtonTrigger ? '6' : integrationSpec?.schedule ? '3' : '1';
      processCode = await createLogicflow(authRef, { appType, formUuid, flowName, type,
        ...(customButtonTrigger ? { oneShot: true } : {}) });
      warn(t('integration.create_new_flow_ok', processCode));
    } catch (error) {
      if (customButtonTrigger) { throw customButtonWriteError('create', error.message); }
      warn(t('integration.create_new_flow_failed', error.message));
      warn(SEP);
      console.log(JSON.stringify({ success: false, error: error.message }));
      process.exit(1);
    }
    applyProcessCode(processJson, viewJson, processCode);
  }

  // 保存逻辑流（草稿）
  step(t('integration.create_step_save'));
  const saveResponse = await saveProcess(authRef, {
    appType,
    formUuid,
    processCode,
    processJson,
    viewJson,
    isOnline: false,
    ...(hasDataDelete || customButtonTrigger ? { oneShot: true } : {}),
  }).catch(error => { throw customButtonTrigger ? customButtonWriteError('save', error.message) : error; });

  if (!saveResponse || !saveResponse.success) {
    const errorMsg = saveResponse
      ? saveResponse.errorMsg || JSON.stringify(saveResponse)
      : '请求失败';
    if (customButtonTrigger) { throw customButtonWriteError('save', errorMsg); }
    warn(t('integration.create_save_failed', errorMsg));
    warn(SEP);
    console.log(JSON.stringify({ success: false, error: errorMsg }));
    process.exit(1);
  }
  warn(t('integration.create_save_ok'));
  if (hasDataDelete) {
    try {
      await verifyDataDeleteVersion(authRef, { appType, formUuid, processCode }, 'SAVED', expectedDataDeletes);
    } catch (error) {
      throw new CliError(error.message, {
        code: 'INTEGRATION_DRAFT_DATA_DELETE_UNVERIFIED',
        details: { appType, formUuid, processCode, savedAsDraft: true, published: false, causeCode: error.code },
      });
    }
  }

  let customButtonDraftVersion;
  if (customButtonTrigger) {
    try {
      customButtonDraftVersion = await verifyCustomButtonVersion(authRef, { appType, formUuid, processCode }, 'SAVED', customButtonNodeId);
    } catch (error) {
      throw new CliError(error.message, {
        code: 'INTEGRATION_DRAFT_CUSTOM_BUTTON_UNVERIFIED',
        details: { appType, formUuid, processCode, savedAsDraft: true, published: false, causeCode: error.code },
      });
    }
  }

  async function captureUpdateBaseline() {
    try { return await require('./integration-baseline').recordBaseline(authRef,
      { appType, formUuid, processCode }, processJson, viewJson, specNodeIdMap || {}); }
    catch (error) { return { available: false, reason: error.message }; }
  }

  // 发布逻辑流（可选）
  if (shouldPublish) {
    step(t('integration.create_step_publish'));
    const publishResponse = await saveProcess(authRef, {
      appType,
      formUuid,
      processCode,
      processJson,
      viewJson,
      isOnline: true,
      ...(hasDataDelete || customButtonTrigger ? { oneShot: true } : {}),
    }).catch(error => { throw customButtonTrigger ? customButtonWriteError('publish', error.message) : error; });

    if (!publishResponse || !publishResponse.success) {
      const errorMsg = publishResponse
        ? publishResponse.errorMsg || JSON.stringify(publishResponse)
        : '请求失败';
      if (customButtonTrigger) { throw customButtonWriteError('publish', errorMsg); }
      warn(t('integration.create_publish_warn', errorMsg));
      warn(t('integration.create_publish_draft_hint'));
      warn(SEP);
      console.log(JSON.stringify({
        success: false,
        published: false,
        publishRequested: true,
        savedAsDraft: true,
        processCode,
        flowName,
        appType,
        formUuid,
        error: `发布失败：${errorMsg}，已保存为草稿`,
      }));
      throw new CliError(`发布失败：${errorMsg}，已保存为草稿`, {
        code: 'INTEGRATION_PUBLISH_FAILED',
        details: {
          published: false,
          publishRequested: true,
          savedAsDraft: true,
          processCode,
          flowName,
          appType,
          formUuid,
        },
      });
    }

    let verification;
    try {
      const expectedAddDataAssignments = projectAddDataAssignments(viewJson);
      const expectedConnectorAssignments = projectConnectorAssignments(viewJson);
      const expectedBatchData = projectBatchData(viewJson);
      const expectedMessageRoles = projectMessageRoles(viewJson);
      const expectedAiExecutors = projectAiExecutors(viewJson);
      const expectedSystemTokenBindings = systemTokenResolved
        ? projectSystemTokenBindings(viewJson)
        : [];
      verification = await verifyLogicflowFinalState(authRef, {
        appType,
        formUuid,
        processCode,
        expectedStatus: 'y',
        ...(customButtonTrigger ? { expectedCustomButton: customButtonNodeId } : {}),
        ...(hasDataDelete ? { expectedDataDeletes } : {}),
        ...(expectedBatchData.length > 0 ? { expectedBatchData } : {}),
        ...(expectedMessageRoles.some(node => node.roles.length) ? { expectedMessageRoles } : {}),
        ...(expectedAddDataAssignments.length > 0 ? { expectedAddDataAssignments } : {}),
        ...(expectedConnectorAssignments.length > 0 ? { expectedConnectorAssignments } : {}),
        ...(expectedAiExecutors.length > 0 ? { expectedAiExecutors } : {}),
        ...(expectedSystemTokenBindings.length > 0 ? { expectedSystemTokenBindings } : {}),
      });
    } catch (error) {
      const errorMsg = t('integration.publish_readback_unverified', error.message);
      console.log(JSON.stringify({
        success: false,
        published: null,
        publishRequested: true,
        savedAsDraft: true,
        processCode,
        flowName,
        appType,
        formUuid,
        verificationLevel: 'UNVERIFIED',
        error: errorMsg,
      }));
      throw new CliError(errorMsg, {
        code: 'INTEGRATION_PUBLISH_READBACK_UNVERIFIED',
        details: {
          published: null,
          publishRequested: true,
          savedAsDraft: true,
          processCode,
          flowName,
          appType,
          formUuid,
          causeCode: error.code || 'INTEGRATION_READBACK_FAILED',
        },
      });
    }

    const updateSupport = await captureUpdateBaseline();
    warn(t('integration.create_published_ok'));
    warn('\n' + SEP);
    warn(t('integration.create_done_published'));
    warn(t('integration.create_process_code', processCode));
    warn(t('integration.create_flow_name', flowName));
    warn(SEP);
    console.log(JSON.stringify({
      success: true,
      published: true,
      updateSupport,
      controlPlaneVerified: true,
      runtimeVerified: false,
      requiresRuntimeVerification: true,
      processCode,
      flowName,
      appType,
      formUuid,
      formEventTypes: outputFormEventTypes,
      ...(customButtonTrigger ? { triggerType: 'customButton', customButtonDraftVersion } : {}),
      specNodeIdMap,
      verificationLevel: verification.verificationLevel,
      verification,
      ...(systemTokenResolved ? {
        systemTokenResolved: true,
        systemTokenBoundServerSide: true,
        credentialExposed: false,
      } : {}),
    }));
    return;
  }

  const updateSupport = await captureUpdateBaseline();
  // 仅保存草稿的输出
  warn('\n' + SEP);
  warn(t('integration.create_done_draft'));
  warn(t('integration.create_process_code', processCode));
  warn(t('integration.create_flow_name', flowName));
  warn(t('integration.create_draft_hint'));
  warn(SEP);
  console.log(JSON.stringify({
    success: true,
    published: false,
    updateSupport,
    processCode,
    flowName,
    appType,
    formUuid,
    formEventTypes: outputFormEventTypes,
    ...(customButtonTrigger ? { triggerType: 'customButton', customButtonDraftVersion } : {}),
    specNodeIdMap,
    ...(systemTokenResolved ? {
      systemTokenResolved: true,
      systemTokenBoundServerSide: true,
      credentialExposed: false,
    } : {}),
  }));
}

module.exports = { run };
