'use strict';

const AI_EXECUTOR_COMPONENT_NAME = 'AIExecutor';
const AI_EXECUTE_TYPES = Object.freeze(['aiSingleStep', 'aiPlusAgent']);
const AI_ERROR_STRATEGIES = Object.freeze(['terminate', 'ignore', 'retry']);
const AI_OUTPUT_TYPES = Object.freeze({
  TextField: 'string',
  TextareaField: 'string',
  NumberField: 'number',
  BooleanField: 'boolean',
  DateField: 'integer',
});
const AI_OUTPUT_TYPE_ALIASES = Object.freeze({
  text: 'TextField',
  string: 'TextField',
  textfield: 'TextField',
  textarea: 'TextareaField',
  textareafield: 'TextareaField',
  number: 'NumberField',
  numberfield: 'NumberField',
  boolean: 'BooleanField',
  bool: 'BooleanField',
  booleanfield: 'BooleanField',
  date: 'DateField',
  datefield: 'DateField',
  timestamp: 'DateField',
});
const AI_LIMITS = Object.freeze({
  promptUiMaxLength: 8000,
  outputsMax: 20,
  promptVarsMax: 20,
  attachmentsMax: 10,
  builtinToolsMax: 10,
  mcpToolsMax: 10,
  maxStepsMin: 1,
  maxStepsMax: 50,
  timeoutMin: 1,
  timeoutMax: 1800,
});
const FIELD_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const TOOL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const APP_TYPE_RE = /^APP_[a-zA-Z0-9_-]{1,124}$/;
const ALLOWED_SYSTEM_INPUT_VARS = new Set(['__masterdata_form_inst_id', '__masterdata_form_uuid']);
const ATTACHMENT_COMPONENTS = new Set(['AttachmentField', 'ImageField']);
const BUILTIN_ATTACHMENT_PATHS = new Set(['hook_files']);
const NON_NODE_PROMPT_ROOTS = new Set(['hook_inputs', 'YIDA_TRIGGER_EVENT_PARAM']);
const DEFAULT_SINGLE_STEP_NAME = 'AI 大模型';
const DEFAULT_AGENT_NAME = 'AI Agent';
const DEFAULT_NO_AGENT_MESSAGE = '当前没有可用智能体，请检查组织和账号的 AI Agent 准入。';

const AGENT_KEYS = ['agents', 'profiles', 'agentOptions', 'agent_options', 'agentProfiles', 'agent_profiles'];
const GROUP_LABELS = Object.freeze({
  STANDARD: '标准',
  STANDARD_MODEL: '标准',
  ECONOMY: '经济',
  ECONOMY_MODEL: '经济',
  BASIC: '基础',
  ADVANCED: '高级',
});

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(value) {
  if (typeof value === 'string') { return value.trim(); }
  if (typeof value === 'number') { return String(value); }
  return '';
}

function parsePayload(payload) {
  if (typeof payload !== 'string') { return payload; }
  try {
    return JSON.parse(payload);
  } catch {
    return {};
  }
}

function toList(value) {
  let current = parsePayload(value);
  for (let depth = 0; depth < 3; depth += 1) {
    if (Array.isArray(current)) { return current; }
    if (!current || typeof current !== 'object') { return []; }
    const nested = [current.agents, current.profiles, current.items, current.data, current.list].find(
      (item) => item !== undefined && item !== null,
    );
    if (nested === undefined) { return []; }
    current = parsePayload(nested);
  }
  return Array.isArray(current) ? current : [];
}

function normalizeProvider(item) {
  const raw = readText(item.provider || item.executionService || item.execution_service).toUpperCase();
  return raw.includes('QODER') ? 'QODER_CLOUD' : 'YIDA_CLOUD';
}

function findAgentKey(source) {
  return AGENT_KEYS.find((key) => source && Object.prototype.hasOwnProperty.call(source, key));
}

function normalizeAutomationCatalog(payload) {
  let source = parsePayload(payload);
  if (!findAgentKey(source) && source && source.content) {
    source = parsePayload(source.content);
  }
  const key = findAgentKey(source);
  const rawAgents = key ? toList(source[key]) : [];
  const seen = new Set();
  const agents = [];
  for (const item of rawAgents) {
    if (!isRecord(item)) { continue; }
    const id = [item.id, item.agentRef, item.agent_ref, item.profileId, item.profile_id, item.ref]
      .map(readText)
      .find(Boolean);
    if (!id || seen.has(id)) { continue; }
    seen.add(id);
    const name = [item.name, item.displayName, item.display_name, item.label, item.title].map(readText).find(Boolean);
    const provider = normalizeProvider(item);
    const mcpCapability = item.supportsMcp ?? item.supports_mcp;
    agents.push({
      id,
      name: name || id,
      provider,
      supportsMcp: mcpCapability === undefined || mcpCapability === null
        ? provider === 'YIDA_CLOUD'
        : Boolean(mcpCapability),
    });
  }
  const modelCandidates = [source && source.models, source && source.modelOptions, source && source.model_options];
  const models = modelCandidates.map(toList).find((list) => list.length) || [];
  return { agents, models };
}

function normalizeModelGroup(value) {
  const raw = readText(value);
  if (!raw) { return ''; }
  return GROUP_LABELS[raw.toUpperCase()] || raw;
}

function normalizeKnownModelGroup(value) {
  const group = normalizeModelGroup(value);
  return ['标准', '经济', '高级', '基础'].includes(group) ? group : '';
}

function readModelGroup(item) {
  return normalizeModelGroup(
    item && (
      item.category ||
      item.tier ||
      item.level ||
      item.group ||
      item.modelGroup ||
      item.model_group ||
      item.modelTier ||
      item.model_tier ||
      item.serviceType ||
      item.service_type
    ),
  );
}

function readModelIcon(item) {
  return readText(item && (item.icon || item.iconUrl || item.icon_url || item.modelIcon || item.model_icon || item.logo));
}

function modelOptions(models) {
  const items = [];
  for (const item of Array.isArray(models) ? models : []) {
    if (!isRecord(item)) { continue; }
    const { source, serviceId, serviceName, displayName, modelCode, connections, capabilities } = item;
    const cap = isRecord(capabilities) ? capabilities : undefined;
    const parentGroup = readModelGroup(item);
    const parentIcon = readModelIcon(item);
    const description = readText(item.description || item.remark || item.desc);
    if (source === 'PLATFORM') {
      const nestedModels = [item.models, item.modelList, item.model_list, item.children].find(
        (value) => Array.isArray(value) && value.length,
      );
      if (nestedModels) {
        for (const child of nestedModels) {
          if (!isRecord(child)) { continue; }
          const childCode = readText(child.modelCode || child.model_code || child.code || child.id || child.modelId);
          const childName = [child.displayName, child.display_name, child.name, child.label, child.title, childCode]
            .map(readText)
            .find(Boolean) || childCode;
          if (!childCode) { continue; }
          const childCap = isRecord(child.capabilities) ? child.capabilities : cap;
          const childGroup = readModelGroup(child) || parentGroup || normalizeKnownModelGroup(displayName) || '标准';
          const childIcon = readModelIcon(child) || parentIcon;
          const childDescription = readText(child.description || child.remark || child.desc) || description;
          items.push({
            label: `宜搭官方模型服务 · ${childName}`,
            binding: { source, modelCode: childCode },
            ...(childCap ? { capabilities: childCap } : {}),
            displayName: childName,
            modelCode: childCode,
            source,
            serviceName: '宜搭官方模型服务',
            group: childGroup,
            ...(childIcon ? { icon: childIcon } : {}),
            ...(childDescription ? { description: childDescription } : {}),
          });
        }
        continue;
      }
      const name = displayName || modelCode;
      const group = parentGroup || normalizeKnownModelGroup(displayName) || '标准';
      items.push({
        label: `宜搭官方模型服务 · ${name}`,
        binding: { source, modelCode },
        ...(cap ? { capabilities: cap } : {}),
        displayName: name,
        modelCode,
        source,
        serviceName: '宜搭官方模型服务',
        group,
        ...(parentIcon ? { icon: parentIcon } : {}),
        ...(description ? { description } : {}),
      });
    } else if (source === 'BYOK') {
      for (const conn of Array.isArray(connections) ? connections : []) {
        if (conn && conn.status === 'ENABLED') {
          items.push({
            label: [serviceName, displayName, conn.name].filter(Boolean).join(' · '),
            binding: { source, modelCode, serviceId, connectionId: conn.id },
            ...(conn.metadata ? { metadata: conn.metadata } : {}),
            ...(cap ? { capabilities: cap } : {}),
            displayName: displayName || modelCode,
            modelCode,
            source,
            serviceName,
            group: parentGroup || '自有模型',
            ...(parentIcon ? { icon: parentIcon } : {}),
            ...(description ? { description } : {}),
          });
        }
      }
    }
  }
  return items;
}

function serviceOptions(models) {
  return modelOptions(models).map(({
    label,
    binding,
    capabilities,
    metadata,
    displayName,
    modelCode,
    source,
    serviceName,
    group,
    icon,
    description,
  }) => ({
    ...(metadata ? { metadata } : {}),
    label,
    value: JSON.stringify(binding),
    binding,
    ...(binding.source === 'BYOK' ? { connectionId: binding.connectionId } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(displayName ? { displayName } : {}),
    ...(modelCode ? { modelCode } : {}),
    ...(source ? { source } : {}),
    ...(serviceName ? { serviceName } : {}),
    ...(group ? { group } : {}),
    ...(icon ? { icon } : {}),
    ...(description ? { description } : {}),
  }));
}

function qoderModelOptions(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const id = readText(item && (item.id || item.modelId || item.modelCode));
      if (!id) { return null; }
      const name = [item.name, item.displayName, item.label, id].map(readText).find(Boolean) || id;
      const icon = readModelIcon(item);
      const description = readText(item.description || item.remark);
      return {
        label: name,
        value: id,
        displayName: name,
        modelCode: id,
        source: 'QODER',
        serviceName: 'Qoder Cloud',
        group: readModelGroup(item) || '标准',
        ...(icon ? { icon } : {}),
        ...(description ? { description } : {}),
      };
    })
    .filter(Boolean);
}

function isAiNodeType(type) {
  return type === 'aiSingleStep' || type === 'aiPlusAgent';
}

function normalizeAiExecuteType(node) {
  if (!node || typeof node !== 'object') { return null; }
  const rawType = String(node.type || node.componentName || '').trim();
  const lowered = rawType.toLowerCase();
  if (lowered === 'aisinglestep' || lowered === 'ai_single_step' || lowered === 'aimodel' || lowered === 'ai_model' || lowered === 'llm') {
    return 'aiSingleStep';
  }
  if (lowered === 'aiplusagent' || lowered === 'ai_plus_agent' || lowered === 'aiagent' || lowered === 'ai_agent') {
    return 'aiPlusAgent';
  }
  if (rawType === AI_EXECUTOR_COMPONENT_NAME && AI_EXECUTE_TYPES.includes(node.aiExecuteType)) {
    return node.aiExecuteType;
  }
  return null;
}

function validPath(value, allowSystemVars = false) {
  if (typeof value !== 'string' || !value || value.length > 1024) { return false; }
  if (allowSystemVars && ALLOWED_SYSTEM_INPUT_VARS.has(value)) { return true; }
  return value
    .split('.')
    .every((part) => (
      /^[a-zA-Z0-9_-]{1,128}$/.test(part)
      && !part.startsWith('__')
      && !['constructor', 'prototype'].includes(part)
    ));
}

function extractPromptVariables(text) {
  const paths = new Set();
  if (typeof text !== 'string') { return []; }
  text.replace(/\$\{([^}]+)\}/g, (token, varPath) => {
    paths.add(varPath);
    return token;
  });
  return Array.from(paths);
}

function objectSchema(properties) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function compilePrompt(prompt) {
  if (typeof prompt !== 'string') {
    throw new Error('AI node prompt must be a nonempty string');
  }
  if (/#[\u200b\s]*\{ai_/.test(prompt)) {
    throw new Error('AI node prompt contains unresolved placeholder #{ai_...}');
  }
  const paths = extractPromptVariables(prompt);
  if (!prompt.trim() || prompt.length > AI_LIMITS.promptUiMaxLength) {
    throw new Error(`AI node prompt is required and must be at most ${AI_LIMITS.promptUiMaxLength} characters`);
  }
  if (paths.length > AI_LIMITS.promptVarsMax || paths.some((item) => !validPath(item, true))) {
    throw new Error(`AI node prompt variables must be valid paths (at most ${AI_LIMITS.promptVarsMax})`);
  }
  const inputs = {};
  const properties = {};
  const instructions = prompt.replace(/\$\{([^}]*)\}/g, (_, varPath) => {
    const index = paths.indexOf(varPath);
    if (index < 0) {
      throw new Error('AI node prompt contains incomplete variable reference');
    }
    const alias = `input${index + 1}`;
    inputs[alias] = { mode: 'variable', value: varPath };
    properties[alias] = { type: ['string', 'number', 'boolean', 'object', 'array', 'null'] };
    return `[输入字段 ${alias}]`;
  });
  if (instructions.includes('${')) {
    throw new Error('AI node prompt contains incomplete variable reference');
  }
  if (!paths.length) {
    inputs.text = { mode: 'fixed', value: '请按执行命令处理' };
    properties.text = { type: 'string' };
  }
  return { instructions, inputs, inputSchema: objectSchema(properties) };
}

function compilePromptWithAttachments(prompt, attachments) {
  if (typeof prompt !== 'string') {
    throw new Error('AI node prompt must be a nonempty string');
  }
  const paths = extractPromptVariables(prompt);
  if (!prompt.trim() || prompt.length > AI_LIMITS.promptUiMaxLength) {
    throw new Error(`AI node prompt is required and must be at most ${AI_LIMITS.promptUiMaxLength} characters`);
  }
  if (paths.length > AI_LIMITS.promptVarsMax || paths.some((item) => !validPath(item, true))) {
    throw new Error(`AI node prompt variables must be valid paths (at most ${AI_LIMITS.promptVarsMax})`);
  }
  if (/#[\u200b\s]*\{ai_/.test(prompt)) {
    throw new Error('AI node prompt contains unresolved placeholder #{ai_...}');
  }

  const attachmentMap = new Map();
  for (const item of Array.isArray(attachments) ? attachments : []) {
    if (!item || !item.path) { continue; }
    if (!item.componentName || ATTACHMENT_COMPONENTS.has(item.componentName)) {
      attachmentMap.set(item.path, item);
    }
  }
  const isAttachmentPath = (varPath) => attachmentMap.has(varPath) || BUILTIN_ATTACHMENT_PATHS.has(varPath);
  const attachmentPaths = paths.filter((varPath) => isAttachmentPath(varPath));
  if (!attachmentPaths.length) {
    return { ...compilePrompt(prompt), resourceMappings: [] };
  }
  if (attachmentPaths.length > AI_LIMITS.attachmentsMax) {
    throw new Error(`AI node supports at most ${AI_LIMITS.attachmentsMax} attachment variables`);
  }

  const regularPaths = paths.filter((varPath) => !isAttachmentPath(varPath));
  const inputs = {};
  const properties = {};
  const resourceMappings = attachmentPaths.map((varPath) => {
    const meta = attachmentMap.get(varPath);
    return {
      mode: 'variable',
      value: varPath,
      ...(meta && meta.label ? { label: meta.label } : {}),
    };
  });
  const instructions = prompt.replace(/\$\{([^}]*)\}/g, (_, varPath) => {
    if (isAttachmentPath(varPath)) {
      const meta = attachmentMap.get(varPath);
      const display = ((meta && meta.label) || (varPath === 'hook_files' ? '触发附件' : varPath)).replace(/^📎\s*/, '');
      return `[附件: ${display}]`;
    }
    const index = regularPaths.indexOf(varPath);
    if (index < 0) {
      throw new Error('AI node prompt contains incomplete variable reference');
    }
    const alias = `input${index + 1}`;
    inputs[alias] = { mode: 'variable', value: varPath };
    properties[alias] = { type: ['string', 'number', 'boolean', 'object', 'array', 'null'] };
    return `[输入字段 ${alias}]`;
  });
  if (instructions.includes('${')) {
    throw new Error('AI node prompt contains incomplete variable reference');
  }
  if (!regularPaths.length) {
    inputs.text = { mode: 'fixed', value: '请结合附带的文件按执行命令处理' };
    properties.text = { type: 'string' };
  }
  return { instructions, inputs, inputSchema: objectSchema(properties), resourceMappings };
}

function normalizeOutputComponentName(raw) {
  const value = readText(raw);
  if (!value) { return 'TextField'; }
  if (Object.prototype.hasOwnProperty.call(AI_OUTPUT_TYPES, value)) {
    return value;
  }
  return AI_OUTPUT_TYPE_ALIASES[value.toLowerCase()] || value;
}

function normalizeAiOutputs(outputs) {
  if (!Array.isArray(outputs) || outputs.length < 1 || outputs.length > AI_LIMITS.outputsMax) {
    throw new Error(`AI node outputs must contain 1 to ${AI_LIMITS.outputsMax} fields`);
  }
  const usedIds = new Set();
  const usedLabels = new Set();
  return outputs.map((item, index) => {
    if (!isRecord(item)) {
      throw new Error('Each AI node output must be an object');
    }
    const rawId = readText(item.fieldId || item.id || item.name);
    const fieldId = rawId || `field${index + 1}`;
    const label = readText(item.label || item.title || item.name || fieldId);
    const componentName = normalizeOutputComponentName(item.componentName || item.type);
    const description = readText(item.description);
    if (!FIELD_KEY_RE.test(fieldId) || !validPath(fieldId) || usedIds.has(fieldId)) {
      throw new Error(`Invalid or duplicate AI output fieldId: ${fieldId}`);
    }
    if (!Object.prototype.hasOwnProperty.call(AI_OUTPUT_TYPES, componentName)) {
      throw new Error(`Unsupported AI output componentName: ${componentName}`);
    }
    if (!label || usedLabels.has(label)) {
      throw new Error(`AI output label must be nonempty and unique: ${label || fieldId}`);
    }
    usedIds.add(fieldId);
    usedLabels.add(label);
    return {
      fieldId,
      name: fieldId,
      label,
      componentName,
      ...(description ? { description } : {}),
    };
  });
}

function compileOutputs(outputs) {
  if (!Array.isArray(outputs) || outputs.length < 1 || outputs.length > AI_LIMITS.outputsMax) {
    throw new Error(`AI node outputs must contain 1 to ${AI_LIMITS.outputsMax} fields`);
  }
  const properties = Object.create(null);
  const labels = new Set();
  for (const item of outputs) {
    const { fieldId, label, componentName, description } = item || {};
    if (
      !FIELD_KEY_RE.test(fieldId || '')
      || !validPath(fieldId)
      || properties[fieldId]
      || !Object.prototype.hasOwnProperty.call(AI_OUTPUT_TYPES, componentName)
    ) {
      throw new Error(`Invalid or duplicate AI output definition: ${fieldId || '(missing)'}`);
    }
    const trimmedLabel = readText(label);
    if (!trimmedLabel || labels.has(trimmedLabel)) {
      throw new Error(`AI output label must be nonempty and unique: ${trimmedLabel || fieldId}`);
    }
    labels.add(trimmedLabel);
    properties[fieldId] = {
      type: AI_OUTPUT_TYPES[componentName],
      title: trimmedLabel,
      description: [
        trimmedLabel,
        readText(description),
        componentName === 'DateField' ? 'Unix 时间戳，毫秒整数' : '',
      ].filter(Boolean).join('，'),
    };
  }
  return objectSchema(properties);
}

function normalizeAiModelValue(model) {
  if (model === undefined || model === null) { return ''; }
  if (typeof model === 'string') { return model.trim(); }
  if (isRecord(model)) {
    const source = readText(model.source);
    const modelCode = readText(model.modelCode);
    if (!source || !modelCode) {
      throw new Error('AI model binding object must include source and modelCode');
    }
    if (source === 'PLATFORM') {
      return JSON.stringify({ source: 'PLATFORM', modelCode });
    }
    if (source === 'BYOK') {
      const serviceId = readText(model.serviceId);
      const connectionId = readText(model.connectionId);
      if (!serviceId || !connectionId) {
        throw new Error('BYOK model binding object must include serviceId and connectionId');
      }
      return JSON.stringify({ source: 'BYOK', modelCode, serviceId, connectionId });
    }
    throw new Error(`Unsupported AI model binding source: ${source}`);
  }
  throw new Error('AI node model must be a string or model binding object');
}

// AI outputs are separate engine variables. Match complete keys because both the
// source and the field can contain underscores (including in a generated ID).
function indexAiOutputs(sources) {
  const names = new Set();
  const fields = new Map();
  for (const [alias, node] of sources) {
    const view = node?.componentName === AI_EXECUTOR_COMPONENT_NAME;
    if (view ? !isAiNodeType(node.props?.aiExecuteType) : !normalizeAiExecuteType(node)) { continue; }
    const sourceId = view ? node.id : node._nodeId;
    const outputs = view ? node.props.outputs : normalizeAiOutputs(node.outputs);
    for (const name of new Set([sourceId, alias])) {
      if (!name) { continue; }
      names.add(name);
      for (const output of Array.isArray(outputs) ? outputs : []) {
        const fieldId = output?.fieldId;
        if (!fieldId) { continue; }
        const key = `${name}_${fieldId}`;
        const prior = fields.get(key);
        const ambiguous = prior === null || (prior && (prior.sourceId !== sourceId || prior.fieldId !== fieldId));
        fields.set(key, ambiguous ? null : { sourceId, fieldId });
      }
    }
  }
  return { names, fields };
}

function resolveAiPromptRefs(text, aliasLookup, aiOutputs) {
  if (typeof text !== 'string') { return text; }
  const resolveObject = (match, alias, rest) => {
    if (aiOutputs?.names.has(alias)) {
      throw new Error(`AI output "${alias}" requires \${${alias}_<fieldId>}`);
    }
    const nodeId = aliasLookup?.(alias);
    return nodeId ? `\${${nodeId}.${rest}}` : match;
  };
  // Only object-valued sources such as data queries use a dotted path.
  const resolved = text.replace(/\$\{([^}.]+)\}\.([a-zA-Z0-9_.-]+)/g, resolveObject);
  return resolved.replace(/\$\{([^}]+)\}/g, (match, path) => {
    const dot = path.indexOf('.');
    if (dot > 0) { return resolveObject(match, path.slice(0, dot), path.slice(dot + 1)); }
    if (!aiOutputs) { return match; }
    const output = aiOutputs.fields.get(path);
    if (output === null) { throw new Error(`Ambiguous AI output: ${path}`); }
    if (output) { return `\${${output.sourceId}_${output.fieldId}}`; }
    for (const name of aiOutputs.names) {
      if (path.startsWith(name + '_')) { throw new Error(`Unknown AI output: ${path}`); }
    }
    return match;
  });
}

function resolveAiAttachmentPath(rawPath, aliasLookup) {
  let value = readText(rawPath);
  if (!value) { return ''; }
  const wrapped = value.match(/^\$\{([^}]+)\}$/);
  if (wrapped) { value = wrapped[1]; }
  const splitMatch = value.match(/^\$\{([^}.]+)\}\.([a-zA-Z0-9_.-]+)$/);
  if (splitMatch) {
    const nodeId = aliasLookup ? aliasLookup(splitMatch[1]) : null;
    return `${nodeId || splitMatch[1]}.${splitMatch[2]}`;
  }
  const dotIndex = value.indexOf('.');
  if (dotIndex > 0 && aliasLookup) {
    const head = value.slice(0, dotIndex);
    const rest = value.slice(dotIndex + 1);
    const nodeId = aliasLookup(head);
    if (nodeId) { return `${nodeId}.${rest}`; }
  }
  return value;
}

function normalizeAttachments(attachments, aliasLookup) {
  if (attachments === undefined || attachments === null) { return []; }
  if (!Array.isArray(attachments)) {
    throw new Error('AI node attachments must be an array');
  }
  if (attachments.length > AI_LIMITS.attachmentsMax) {
    throw new Error(`AI node supports at most ${AI_LIMITS.attachmentsMax} attachments`);
  }
  return attachments.map((item) => {
    if (typeof item === 'string') {
      const resolved = resolveAiAttachmentPath(item, aliasLookup);
      if (!validPath(resolved, true)) {
        throw new Error(`Invalid AI attachment variable path: ${item}`);
      }
      return { path: resolved };
    }
    if (!isRecord(item)) {
      throw new Error('Each AI attachment must be a path string or object');
    }
    const resolved = resolveAiAttachmentPath(item.path || item.fieldId, aliasLookup);
    if (!validPath(resolved, true)) {
      throw new Error(`Invalid AI attachment variable path: ${item.path || '(missing)'}`);
    }
    const componentName = readText(item.componentName);
    if (componentName && !ATTACHMENT_COMPONENTS.has(componentName)) {
      throw new Error(`Unsupported AI attachment componentName: ${componentName}`);
    }
    const label = readText(item.label);
    return {
      path: resolved,
      ...(label ? { label } : {}),
      ...(componentName ? { componentName } : {}),
    };
  });
}

function normalizeBuiltinFormType(raw) {
  const value = readText(raw).toLowerCase();
  if (!value) { return ''; }
  if (value === 'form' || value === 'receipt' || value === 'normal') { return 'FORM'; }
  if (value === 'process' || value === 'process_form') { return 'PROCESS'; }
  throw new Error(`Unsupported builtin tool formType: ${raw}`);
}

function normalizeBuiltinTools(builtinTools, { formMetaByUuid } = {}) {
  if (builtinTools === undefined || builtinTools === null) { return []; }
  if (!Array.isArray(builtinTools)) {
    throw new Error('AI node builtinTools must be an array');
  }
  if (builtinTools.length > AI_LIMITS.builtinToolsMax) {
    throw new Error(`AI node supports at most ${AI_LIMITS.builtinToolsMax} builtinTools`);
  }
  const seenToolIds = new Set();
  return builtinTools.map((tool, index) => {
    if (!isRecord(tool)) {
      throw new Error('Each builtin tool must be an object');
    }
    const toolId = readText(tool.toolId || tool.id) || `bt_${index + 1}`;
    if (!TOOL_ID_RE.test(toolId) || seenToolIds.has(toolId)) {
      throw new Error(`Invalid or duplicate builtin toolId: ${toolId}`);
    }
    seenToolIds.add(toolId);
    const toolType = readText(tool.toolType || tool.type) || 'yida_query_data';
    if (toolType !== 'yida_query_data') {
      throw new Error(`Unsupported builtin toolType: ${toolType}`);
    }
    const rawConfig = isRecord(tool.config) ? tool.config : tool;
    const formUuid = readText(rawConfig.formUuid);
    if (!formUuid) {
      throw new Error('Builtin tool yida_query_data requires config.formUuid');
    }
    const meta = formMetaByUuid && formMetaByUuid.get(formUuid);
    const formName = readText(rawConfig.formName) || (meta && readText(meta.formName)) || '';
    const formType = normalizeBuiltinFormType(rawConfig.formType || (meta && meta.formType));
    const processStatusScope = readText(rawConfig.processStatusScope).toUpperCase();
    if (processStatusScope && !['ALL', 'COMPLETED'].includes(processStatusScope)) {
      throw new Error(`Unsupported processStatusScope: ${rawConfig.processStatusScope}`);
    }
    let maxRowsLimit;
    if (rawConfig.maxRowsLimit !== undefined && rawConfig.maxRowsLimit !== null && rawConfig.maxRowsLimit !== '') {
      if (!Number.isInteger(rawConfig.maxRowsLimit) || rawConfig.maxRowsLimit < 1) {
        throw new Error('Builtin tool maxRowsLimit must be a positive integer');
      }
      maxRowsLimit = rawConfig.maxRowsLimit;
    }
    const name = readText(tool.name) || (formName ? `查询数据 · ${formName}` : '查询数据');
    const description = readText(tool.description);
    return {
      toolId,
      toolType,
      name,
      ...(description ? { description } : {}),
      config: {
        formUuid,
        ...(formName ? { formName } : {}),
        ...(formType ? { formType } : {}),
        ...(formType === 'PROCESS' && processStatusScope ? { processStatusScope } : {}),
        ...(maxRowsLimit !== undefined ? { maxRowsLimit } : {}),
        filterMode: 'AI_AUTO',
        fieldMode: 'AI_AUTO',
      },
    };
  });
}

function normalizeMcpTools(mcpTools) {
  if (mcpTools === undefined || mcpTools === null) { return []; }
  if (!Array.isArray(mcpTools)) {
    throw new Error('AI node mcpTools must be an array');
  }
  if (mcpTools.length > AI_LIMITS.mcpToolsMax) {
    throw new Error(`AI node supports at most ${AI_LIMITS.mcpToolsMax} mcpTools`);
  }
  return mcpTools.map((tool) => {
    if (!isRecord(tool)) {
      throw new Error('Each MCP tool must be an object');
    }
    const connectorId = readText(tool.connectorId);
    const actionId = readText(tool.actionId);
    const contractHash = readText(tool.contractHash);
    if (!connectorId || !actionId || !contractHash) {
      throw new Error('Each MCP tool requires connectorId, actionId and contractHash');
    }
    const timeoutMs = tool.timeoutMs === undefined ? 30000 : tool.timeoutMs;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
      throw new Error('MCP tool timeoutMs must be a positive integer');
    }
    const connectionId = readText(tool.connectionId);
    const extra = {};
    for (const key of ['toolName', 'connectorName', 'connectionName', 'description']) {
      if (readText(tool[key])) { extra[key] = readText(tool[key]); }
    }
    return {
      connectorId,
      actionId,
      contractHash,
      timeoutMs,
      ...(connectionId ? { connectionId } : {}),
      ...extra,
    };
  });
}

function normalizeOpenYidaConfig(openYida) {
  if (openYida === undefined || openYida === null) { return undefined; }
  if (!isRecord(openYida)) {
    throw new Error('AI node openYida config must be an object');
  }
  const scope = readText(openYida.scope);
  if (!['CURRENT_APP', 'SELECTED_APPS'].includes(scope)) {
    throw new Error('AI node openYida.scope must be CURRENT_APP or SELECTED_APPS');
  }
  const appTypes = Array.isArray(openYida.appTypes) ? openYida.appTypes.map(readText).filter(Boolean) : [];
  if ((scope === 'SELECTED_APPS') !== (appTypes.length > 0)
    || appTypes.length > 20
    || new Set(appTypes).size !== appTypes.length
    || appTypes.some((id) => !APP_TYPE_RE.test(id))) {
    throw new Error('AI node openYida.appTypes must contain 1 to 20 unique APP_ IDs when scope is SELECTED_APPS');
  }
  return {
    scope,
    appTypes,
    ...(isRecord(openYida.labels) ? { labels: openYida.labels } : {}),
  };
}

function normalizeAiNodeInput(node, { allowEmptyModel = false, aliasLookup = null, aiOutputs, formMetaByUuid = null } = {}) {
  const aiExecuteType = normalizeAiExecuteType(node);
  if (!aiExecuteType) {
    throw new Error(`Unsupported AI node type: ${node && (node.type || node.componentName)}`);
  }
  const agentMode = aiExecuteType === 'aiPlusAgent';
  const rawPrompt = node.prompt !== undefined
    ? node.prompt
    : (isRecord(node.promptConfig) ? node.promptConfig.userPrompt : undefined);
  const rawAttachments = node.attachments !== undefined
    ? node.attachments
    : (isRecord(node.promptConfig) ? node.promptConfig.attachments : undefined);
  const userPrompt = resolveAiPromptRefs(typeof rawPrompt === 'string' ? rawPrompt : '', aliasLookup, aiOutputs);
  const attachments = normalizeAttachments(rawAttachments, aliasLookup);
  compilePromptWithAttachments(userPrompt, attachments);

  const outputs = normalizeAiOutputs(node.outputs);
  compileOutputs(outputs);

  const model = normalizeAiModelValue(node.model);
  if (!allowEmptyModel && !model) {
    throw new Error('AI node model is required (discover real models via openyida integration ai-options <appType> --json)');
  }

  const timeoutSeconds = node.timeoutSeconds === undefined ? 120 : node.timeoutSeconds;
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < AI_LIMITS.timeoutMin || timeoutSeconds > AI_LIMITS.timeoutMax) {
    throw new Error(`AI node timeoutSeconds must be an integer between ${AI_LIMITS.timeoutMin} and ${AI_LIMITS.timeoutMax}`);
  }

  const errorStrategy = node.errorStrategy === undefined ? 'terminate' : readText(node.errorStrategy);
  if (!AI_ERROR_STRATEGIES.includes(errorStrategy)) {
    throw new Error(`AI node errorStrategy must be one of: ${AI_ERROR_STRATEGIES.join(', ')}`);
  }

  const maxSteps = node.maxSteps === undefined ? 10 : node.maxSteps;
  if (!Number.isInteger(maxSteps) || maxSteps < AI_LIMITS.maxStepsMin || maxSteps > AI_LIMITS.maxStepsMax) {
    throw new Error(`AI node maxSteps must be an integer between ${AI_LIMITS.maxStepsMin} and ${AI_LIMITS.maxStepsMax}`);
  }

  const builtinTools = normalizeBuiltinTools(node.builtinTools, { formMetaByUuid });
  const mcpTools = normalizeMcpTools(node.mcpTools);
  const openYida = normalizeOpenYidaConfig(node.openYida);
  const agentRef = agentMode ? (readText(node.agentRef) || 'official') : undefined;

  if (!agentMode) {
    if (readText(node.agentRef)) {
      throw new Error('aiSingleStep node does not support agentRef');
    }
    if (builtinTools.length > 0) {
      throw new Error('aiSingleStep node does not support builtinTools; use aiPlusAgent instead');
    }
    if (mcpTools.length > 0) {
      throw new Error('aiSingleStep node does not support mcpTools; use aiPlusAgent instead');
    }
    if (openYida) {
      throw new Error('aiSingleStep node does not support openYida; use aiPlusAgent instead');
    }
  }

  const defaultName = agentMode ? DEFAULT_AGENT_NAME : DEFAULT_SINGLE_STEP_NAME;
  const name = readText(node.name) || defaultName;
  const description = readText(node.description) || userPrompt.slice(0, 60);

  return {
    name,
    description,
    aiExecuteType,
    outputs,
    aiPlusConfig: {
      ...(agentMode ? { agentRef } : {}),
      model,
      promptConfig: {
        userPrompt,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
      builtinTools,
      mcpTools,
      ...(openYida ? { openYida } : {}),
      maxSteps,
      timeoutSeconds,
      errorStrategy,
    },
  };
}

function makeAliasLookup(context) {
  if (!context) { return null; }
  return (alias) => (
    (context.aliasToNodeId && context.aliasToNodeId.get(alias))
    || (context.draftNodeIds && context.draftNodeIds.get(alias))
    || null
  );
}

function buildAiViewNode(node, nodeId, context = {}) {
  const normalized = normalizeAiNodeInput(node, {
    allowEmptyModel: Boolean(context.allowEmptyAiModel),
    aliasLookup: makeAliasLookup(context),
    aiOutputs: context.aiOutputs,
    formMetaByUuid: context.aiToolFormsByUuid || null,
  });
  return {
    componentName: AI_EXECUTOR_COMPONENT_NAME,
    id: nodeId,
    title: normalized.name,
    props: {
      nodeName: AI_EXECUTOR_COMPONENT_NAME,
      name: normalized.name,
      description: normalized.description,
      aiExecuteType: normalized.aiExecuteType,
      outputs: normalized.outputs,
      aiPlusConfig: normalized.aiPlusConfig,
    },
  };
}

function buildAiProcessNode(node, nodeId, nextNodeId, context = {}) {
  const viewNode = buildAiViewNode(node, nodeId, context);
  const resolved = context.aiResolvedByNodeId && context.aiResolvedByNodeId.get(nodeId);
  if (!resolved) {
    throw new Error(`AI node "${nodeId}" must be resolved via automationAgent/resolve.json before building processJson`);
  }
  const title = viewNode.props.name;
  return {
    name: typeof title === 'object' ? title : { zh_CN: title, en_US: '' },
    description: viewNode.props.description || '',
    type: AI_EXECUTOR_COMPONENT_NAME,
    nodeId,
    prevId: '',
    nextId: [nextNodeId],
    props: {
      aiExecuteType: resolved.aiExecuteType,
      aiPlusConfig: resolved.aiPlusConfig,
      outputs: resolved.outputs,
    },
    childNodes: [],
  };
}

async function resolveAiNodeWithCatalog(viewProps, { catalog, fetchQoderModels, resolveNode }) {
  const { aiExecuteType, outputs, aiPlusConfig: cfg } = viewProps || {};
  if (!AI_EXECUTE_TYPES.includes(aiExecuteType)) {
    throw new Error(`Unsupported AI execute type: ${aiExecuteType}`);
  }
  if (!isRecord(cfg)) {
    throw new Error('AI node is missing aiPlusConfig');
  }
  const agentMode = aiExecuteType === 'aiPlusAgent';
  const { agentRef, model, maxSteps, timeoutSeconds, errorStrategy } = cfg;
  const mcpTools = Array.isArray(cfg.mcpTools) ? cfg.mcpTools : [];
  const builtinTools = Array.isArray(cfg.builtinTools) ? cfg.builtinTools : [];

  const agents = (catalog && Array.isArray(catalog.agents)) ? catalog.agents : [];
  const agent = agentMode ? agents.find((item) => item.id === agentRef) : null;
  if (agentMode && !agents.length) {
    throw new Error(DEFAULT_NO_AGENT_MESSAGE);
  }
  if (agentMode && !agent) {
    throw new Error(`Agent "${agentRef}" is unavailable in current catalog`);
  }
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < AI_LIMITS.timeoutMin || timeoutSeconds > AI_LIMITS.timeoutMax) {
    throw new Error(`AI node timeoutSeconds must be between ${AI_LIMITS.timeoutMin} and ${AI_LIMITS.timeoutMax}`);
  }
  if (!AI_ERROR_STRATEGIES.includes(errorStrategy)) {
    throw new Error(`AI node errorStrategy is invalid: ${errorStrategy}`);
  }

  const promptConfig = isRecord(cfg.promptConfig) ? cfg.promptConfig : {};
  const { instructions, inputSchema, inputs, resourceMappings } = compilePromptWithAttachments(
    promptConfig.userPrompt,
    promptConfig.attachments,
  );
  const outputSchema = compileOutputs(outputs);
  const taskType = agentMode ? 'agent' : 'model_once';
  const definition = { taskType, instructions, inputSchema, outputSchema, timeoutSeconds };
  if (agent) { definition.agentRef = agent.id; }

  if (mcpTools.length && (!agent || !agent.supportsMcp || mcpTools.length > AI_LIMITS.mcpToolsMax)) {
    throw new Error('Selected agent does not support configured mcpTools');
  }
  if (builtinTools.length) {
    if (!agent || !['YIDA_CLOUD', 'QODER_CLOUD'].includes(agent.provider)) {
      throw new Error('Selected agent does not support builtinTools');
    }
    if (builtinTools.length > AI_LIMITS.builtinToolsMax) {
      throw new Error(`AI node supports at most ${AI_LIMITS.builtinToolsMax} builtinTools`);
    }
    const seenToolIds = new Set();
    for (const tool of builtinTools) {
      if (!tool || !TOOL_ID_RE.test(tool.toolId || '') || seenToolIds.has(tool.toolId)) {
        throw new Error(`Invalid or duplicate builtin toolId: ${tool && tool.toolId}`);
      }
      seenToolIds.add(tool.toolId);
      if (tool.toolType !== 'yida_query_data' || !tool.config || !tool.config.formUuid) {
        throw new Error('Builtin tool yida_query_data requires config.formUuid');
      }
    }
  }

  if (agent && agent.provider === 'QODER_CLOUD') {
    const qoderResult = await fetchQoderModels(agent.id);
    const qoderItems = qoderResult && Array.isArray(qoderResult.items) ? qoderResult.items : [];
    if (!qoderItems.some((item) => item && item.id === model)) {
      throw new Error(`Qoder model "${model}" is unavailable for agent "${agent.id}"`);
    }
    definition.providerModel = model;
  } else {
    if (agent && agent.provider !== 'YIDA_CLOUD') {
      throw new Error(`Agent provider "${agent.provider}" does not support automation`);
    }
    const modelOptionsList = serviceOptions((catalog && catalog.models) || []);
    const matched = modelOptionsList.find((item) => item.value === model);
    if (!matched) {
      throw new Error(`Model "${model}" is unavailable in current catalog`);
    }
    definition.model = JSON.parse(matched.value);
    if (agent) {
      if (!Number.isInteger(maxSteps) || maxSteps < AI_LIMITS.maxStepsMin || maxSteps > AI_LIMITS.maxStepsMax) {
        throw new Error(`AI node maxSteps must be between ${AI_LIMITS.maxStepsMin} and ${AI_LIMITS.maxStepsMax}`);
      }
      definition.agentConfig = { maxSteps, tools: [], mcpTools: [] };
    }
  }

  if (cfg.openYida) {
    const normalizedOpenYida = normalizeOpenYidaConfig(cfg.openYida);
    if (!agent) {
      throw new Error('openYida config is only supported on aiPlusAgent');
    }
    definition.agentConfig = {
      ...definition.agentConfig,
      openYida: {
        policyProfile: 'DATA_READER',
        scope: normalizedOpenYida.scope,
        appTypes: normalizedOpenYida.appTypes,
      },
    };
  }

  if (mcpTools.length) {
    definition.agentConfig = {
      ...definition.agentConfig,
      mcpTools: mcpTools.map(({ connectorId, actionId, contractHash, timeoutMs, connectionId }) => ({
        connectorId,
        actionId,
        contractHash,
        timeoutMs,
        ...(connectionId ? { connectionId } : {}),
      })),
    };
  }

  if (builtinTools.length) {
    definition.agentConfig = {
      ...definition.agentConfig,
      builtinTools: builtinTools.map((tool) => ({
        toolId: tool.toolId,
        toolType: tool.toolType,
        name: tool.name || '查询数据',
        ...(readText(tool.description) ? { description: readText(tool.description) } : {}),
        config: {
          formUuid: String(tool.config.formUuid).trim(),
          ...(tool.config.formName ? { formName: tool.config.formName } : {}),
          ...(tool.config.formType ? { formType: tool.config.formType } : {}),
          ...(tool.config.formType === 'PROCESS' && tool.config.processStatusScope
            ? { processStatusScope: tool.config.processStatusScope }
            : {}),
          ...(typeof tool.config.maxRowsLimit === 'number' && Number.isInteger(tool.config.maxRowsLimit)
            ? { maxRowsLimit: tool.config.maxRowsLimit }
            : {}),
          filterMode: 'AI_AUTO',
          fieldMode: 'AI_AUTO',
        },
      })),
    };
  }

  const binding = await resolveNode(definition);
  if (
    !binding
    || !binding.config
    || !binding.config.snapshot
    || !binding.config.keyId
    || binding.taskType !== taskType
    || binding.timeoutSeconds !== timeoutSeconds
  ) {
    throw new Error('AI node resolve did not return a valid signed snapshot');
  }

  return {
    aiExecuteType,
    aiPlusConfig: {
      taskType,
      config: { keyId: binding.config.keyId, snapshot: binding.config.snapshot },
      timeoutSeconds,
      executionMode: 'TASK',
      inputs,
      ...(resourceMappings.length ? { resourceMappings } : {}),
      errorStrategy,
    },
    outputs: outputs.map(({ fieldId, label, componentName }) => ({
      fieldId,
      name: fieldId,
      label,
      componentName,
    })),
  };
}

function collectAiViewNodes(nodes, result = []) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!isRecord(node)) { continue; }
    if (node.componentName === AI_EXECUTOR_COMPONENT_NAME) {
      result.push(node);
    }
    if (Array.isArray(node.children)) {
      collectAiViewNodes(node.children, result);
    }
  }
  return result;
}

async function resolveAiViewNodes(authRef, { appType, viewNodes, api }) {
  const aiNodes = collectAiViewNodes(viewNodes);
  const resolvedByNodeId = new Map();
  if (!aiNodes.length) {
    return resolvedByNodeId;
  }
  const cache = { agents: null, models: null, qoderModels: new Map() };
  const getAgents = async () => {
    if (!cache.agents) {
      const payload = await api.getAutomationAgentOptions(authRef, { appType, scope: 'agents' });
      cache.agents = normalizeAutomationCatalog(payload).agents;
    }
    return cache.agents;
  };
  const getModels = async () => {
    if (!cache.models) {
      const payload = await api.getAutomationAgentOptions(authRef, { appType, scope: 'models' });
      cache.models = normalizeAutomationCatalog(payload).models;
    }
    return cache.models;
  };
  const fetchQoderModels = async (agentRef) => {
    if (!cache.qoderModels.has(agentRef)) {
      const data = await api.getAutomationAgentModels(authRef, { appType, agentRef });
      cache.qoderModels.set(agentRef, data);
    }
    return cache.qoderModels.get(agentRef);
  };

  for (const viewNode of aiNodes) {
    const props = viewNode.props || {};
    const catalog = { agents: [], models: [] };
    if (props.aiExecuteType === 'aiPlusAgent') {
      catalog.agents = await getAgents();
      const selected = catalog.agents.find((agent) => agent.id === (props.aiPlusConfig && props.aiPlusConfig.agentRef));
      if (!selected || selected.provider === 'YIDA_CLOUD') {
        catalog.models = await getModels();
      }
    } else {
      catalog.models = await getModels();
    }
    const resolved = await resolveAiNodeWithCatalog(props, {
      catalog,
      fetchQoderModels,
      resolveNode: (definition) => api.resolveAutomationAgentNode(authRef, { appType, definition }),
    });
    resolvedByNodeId.set(viewNode.id, resolved);
  }
  return resolvedByNodeId;
}

function applyResolvedAiNodes(processJson, resolvedByNodeId) {
  function visit(nodes) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!isRecord(node)) { continue; }
      if (node.type === AI_EXECUTOR_COMPONENT_NAME) {
        const resolved = resolvedByNodeId && resolvedByNodeId.get(node.nodeId);
        if (resolved) {
          node.props = {
            aiExecuteType: resolved.aiExecuteType,
            aiPlusConfig: resolved.aiPlusConfig,
            outputs: resolved.outputs,
          };
        }
        const cfg = node.props && node.props.aiPlusConfig && node.props.aiPlusConfig.config;
        if (!cfg || !cfg.snapshot || !cfg.keyId) {
          throw new Error(`AI node "${node.nodeId}" is missing a resolved signed snapshot`);
        }
      }
      if (Array.isArray(node.childNodes)) {
        visit(node.childNodes);
      }
    }
  }
  visit(processJson && processJson.nodes);
  return processJson;
}

const ALLOWED_AI_UPDATE_FIELDS = new Set([
  'aiExecuteType', 'agentRef', 'model', 'prompt', 'attachments',
  'outputs', 'builtinTools', 'mcpTools', 'openYida',
  'maxSteps', 'timeoutSeconds', 'errorStrategy',
]);

function updateAiDraftNode(node, changes, { aliasLookup = null, aiOutputs, allowEmptyModel = true } = {}) {
  const unknown = Object.keys(changes).find((key) => !ALLOWED_AI_UPDATE_FIELDS.has(key));
  if (unknown) {
    throw new Error(`Invalid AI node update field "${unknown}"`);
  }
  const props = isRecord(node.props) ? node.props : {};
  const existingCfg = isRecord(props.aiPlusConfig) ? props.aiPlusConfig : {};
  const existingPromptConfig = isRecord(existingCfg.promptConfig) ? existingCfg.promptConfig : {};
  const nextType = Object.hasOwn(changes, 'aiExecuteType') ? changes.aiExecuteType : props.aiExecuteType;
  const mergedInput = {
    type: nextType,
    name: typeof props.name === 'string' ? props.name : (props.name && (props.name.zh_CN || props.name.en_US)) || '',
    description: typeof props.description === 'string' ? props.description : '',
    agentRef: Object.hasOwn(changes, 'agentRef')
      ? changes.agentRef
      : (nextType === 'aiPlusAgent' ? existingCfg.agentRef : undefined),
    model: Object.hasOwn(changes, 'model') ? changes.model : existingCfg.model,
    prompt: Object.hasOwn(changes, 'prompt') ? changes.prompt : existingPromptConfig.userPrompt,
    attachments: Object.hasOwn(changes, 'attachments') ? changes.attachments : existingPromptConfig.attachments,
    outputs: Object.hasOwn(changes, 'outputs') ? changes.outputs : props.outputs,
    builtinTools: Object.hasOwn(changes, 'builtinTools')
      ? changes.builtinTools
      : (nextType === 'aiPlusAgent' ? existingCfg.builtinTools : []),
    mcpTools: Object.hasOwn(changes, 'mcpTools')
      ? changes.mcpTools
      : (nextType === 'aiPlusAgent' ? existingCfg.mcpTools : []),
    openYida: Object.hasOwn(changes, 'openYida')
      ? changes.openYida
      : (nextType === 'aiPlusAgent' ? existingCfg.openYida : undefined),
    maxSteps: Object.hasOwn(changes, 'maxSteps') ? changes.maxSteps : existingCfg.maxSteps,
    timeoutSeconds: Object.hasOwn(changes, 'timeoutSeconds') ? changes.timeoutSeconds : existingCfg.timeoutSeconds,
    errorStrategy: Object.hasOwn(changes, 'errorStrategy') ? changes.errorStrategy : existingCfg.errorStrategy,
  };
  const normalized = normalizeAiNodeInput(mergedInput, { allowEmptyModel, aliasLookup, aiOutputs });
  const result = structuredClone(node);
  result.props = {
    ...result.props,
    aiExecuteType: normalized.aiExecuteType,
    outputs: normalized.outputs,
    aiPlusConfig: normalized.aiPlusConfig,
  };
  return result;
}

function summarizeAiNode(node) {
  const props = isRecord(node && node.props) ? node.props : {};
  const cfg = isRecord(props.aiPlusConfig) ? props.aiPlusConfig : {};
  const summary = {};
  if (props.aiExecuteType) { summary.aiExecuteType = props.aiExecuteType; }
  if (cfg.agentRef) { summary.agentRef = cfg.agentRef; }
  if (typeof cfg.model === 'string' && cfg.model) {
    summary.model = cfg.model.slice(0, 120);
  }
  const prompt = cfg.promptConfig && typeof cfg.promptConfig.userPrompt === 'string'
    ? cfg.promptConfig.userPrompt.trim()
    : '';
  if (prompt) {
    summary.promptPreview = prompt.slice(0, 120);
  }
  if (Array.isArray(props.outputs) && props.outputs.length) {
    summary.outputs = props.outputs.slice(0, 20).map((item) => ({
      fieldId: item.fieldId || item.name,
      label: item.label,
      componentName: item.componentName,
    }));
  }
  if (Array.isArray(cfg.builtinTools) && cfg.builtinTools.length) {
    summary.builtinTools = cfg.builtinTools.slice(0, 10).map((tool) => ({
      toolId: tool.toolId,
      toolType: tool.toolType,
      name: tool.name,
      formUuid: tool.config && tool.config.formUuid,
    }));
  }
  if (Array.isArray(cfg.mcpTools) && cfg.mcpTools.length) {
    summary.mcpTools = cfg.mcpTools.slice(0, 10).map((tool) => ({
      connectorId: tool.connectorId,
      actionId: tool.actionId,
      ...(tool.toolName ? { toolName: tool.toolName } : {}),
    }));
  }
  if (cfg.errorStrategy) { summary.errorStrategy = cfg.errorStrategy; }
  if (Number.isInteger(cfg.timeoutSeconds)) { summary.timeoutSeconds = cfg.timeoutSeconds; }
  return summary;
}

function collectAiNodeReferences(node, outputFields) {
  const props = isRecord(node && node.props) ? node.props : {};
  const promptConfig = isRecord(props.aiPlusConfig && props.aiPlusConfig.promptConfig)
    ? props.aiPlusConfig.promptConfig
    : {};
  const references = [];
  const addPathRef = (varPath) => {
    const output = outputFields?.get(varPath);
    if (output) {
      references.push({ ...output, type: 'AI output' });
      return;
    }
    if (typeof varPath !== 'string' || !varPath.includes('.')) { return; }
    const head = varPath.slice(0, varPath.indexOf('.'));
    if (!head || NON_NODE_PROMPT_ROOTS.has(head)) { return; }
    references.push({ sourceId: head, type: 'node' });
  };
  for (const varPath of extractPromptVariables(promptConfig.userPrompt || '')) {
    addPathRef(varPath);
  }
  for (const attachment of Array.isArray(promptConfig.attachments) ? promptConfig.attachments : []) {
    if (attachment && typeof attachment.path === 'string') {
      addPathRef(attachment.path);
    }
  }
  return references;
}

function collectAiBuiltinToolFormUuids(spec) {
  const uuids = new Set();
  function visit(nodes) {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!isRecord(node)) { continue; }
      if (normalizeAiExecuteType(node) === 'aiPlusAgent' && Array.isArray(node.builtinTools)) {
        for (const tool of node.builtinTools) {
          const cfg = isRecord(tool && tool.config) ? tool.config : tool;
          const formUuid = readText(cfg && cfg.formUuid);
          if (formUuid) { uuids.add(formUuid); }
        }
      }
      if (Array.isArray(node.nodes)) { visit(node.nodes); }
      for (const branch of Array.isArray(node.branches || node.conditions) ? (node.branches || node.conditions) : []) {
        if (isRecord(branch)) {
          visit(branch.nodes || branch.childNodes || branch.children);
        }
      }
    }
  }
  visit(spec && (spec.nodes || spec.flow || spec.steps));
  return Array.from(uuids);
}

function projectAiExecutors(root) {
  const projected = [];
  const seen = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) { return; }
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value.componentName === AI_EXECUTOR_COMPONENT_NAME) {
      const props = isRecord(value.props) ? value.props : {};
      const cfg = isRecord(props.aiPlusConfig) ? props.aiPlusConfig : {};
      projected.push({
        nodeId: String(value.id || ''),
        aiExecuteType: String(props.aiExecuteType || ''),
        agentRef: props.aiExecuteType === 'aiPlusAgent' ? String(cfg.agentRef || '') : '',
        outputIds: (Array.isArray(props.outputs) ? props.outputs : [])
          .map((item) => String((item && (item.fieldId || item.name)) || ''))
          .filter(Boolean),
        builtinToolFormUuids: (Array.isArray(cfg.builtinTools) ? cfg.builtinTools : [])
          .map((tool) => String((tool && tool.config && tool.config.formUuid) || ''))
          .filter(Boolean),
        mcpToolCount: Array.isArray(cfg.mcpTools) ? cfg.mcpTools.length : 0,
      });
    }
    Object.values(value).forEach(visit);
  }
  visit(root);
  return projected.sort((left, right) => left.nodeId.localeCompare(right.nodeId));
}

module.exports = {
  AI_EXECUTOR_COMPONENT_NAME,
  AI_EXECUTE_TYPES,
  AI_ERROR_STRATEGIES,
  AI_OUTPUT_TYPES,
  AI_LIMITS,
  ALLOWED_AI_UPDATE_FIELDS,
  normalizeAutomationCatalog,
  serviceOptions,
  qoderModelOptions,
  isAiNodeType,
  normalizeAiExecuteType,
  validPath,
  extractPromptVariables,
  compilePrompt,
  compilePromptWithAttachments,
  normalizeAiOutputs,
  indexAiOutputs,
  compileOutputs,
  normalizeAiModelValue,
  normalizeAiNodeInput,
  buildAiViewNode,
  buildAiProcessNode,
  resolveAiNodeWithCatalog,
  resolveAiViewNodes,
  applyResolvedAiNodes,
  updateAiDraftNode,
  summarizeAiNode,
  collectAiNodeReferences,
  collectAiBuiltinToolFormUuids,
  projectAiExecutors,
};
