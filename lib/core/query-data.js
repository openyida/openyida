/**
 * query-data.js - 宜搭统一数据管理命令
 *
 * 用法：
 *   openyida data <action> <resource> [参数]
 *
 * 支持的操作：
 *   query form / get form / create form / seed form / update form / delete form / query subform
 *   query process / get process / create process / seed process / update process
 *   query operation-records / execute task / query tasks
 *   query process-tasks / transfer task (administrator)
 */

'use strict';

const { DATA_COMMAND_USAGES } = require('./command-usages');

const fs = require('fs');
const path = require('path');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { createAuthRef, createYidaClient, isAuthRefReady } = require('./yida-client');
const { queryByCurrentApprover, validateApproverOptions } = require('./process-approver-query');

const { buildComponentAliasMaps } = require('../app/get-schema');
const { readFormMode } = require('../app/services/form-mode-service');
const { fetchFormPageList } = require('../app/form-navigation');
const processTasks = require('../process/process-tasks');
const { assertProcessSeedSafe } = require('../process/services/process-service');
const { assertFormUpdatePermissions, assertFormUpdatePermissionResponse } = require('./form-edit-permissions');
const { clearFormDates } = require('./form-date-clear');
const { isOmittedEmptySubformPage } = require('../app/subform-readback');
const { buildWriteContract, prepareWriteData, compareWriteData, associationValueIssue } = require('../app/form-data-contract');
const history = require('./data-history');
const nativeExcel = require('./data-native-excel');
const subformPatch = require('./data-subform-patch');

const USAGE = `openyida data - Unified Yida data CLI

Usage:
${DATA_COMMAND_USAGES.map(usage => `  ${usage}`).join('\n')}

Add --resolve-aliases when JSON keys use Yida component aliases instead of field IDs.
--verify-write preflights form and process create/update against the live schema and reads back submitted fields after one write. Unknown fields/types fail before writing; accepted writes with failed verification retain instance IDs and must not be repeated automatically.
Ordinary form updates verify record edit permission and native edit-schema field behaviors before writing. Readonly, hidden, disabled, unknown or dynamically unverifiable fields reject the entire update. Restricted subform replacements require the native editor.
To clear existing top-level DateField values, submit only those fields with JSON null. Clearing preserves the original instance form version, uses an optimistic lock and always verifies the dates, version and other returned native fields. Do not mix date clears with other updates, subform dates or a version upgrade.
Each condition uses key (field ID), componentName, type, operator and value. Query types: TextField/TextareaField/TableField TEXT; NumberField/RateField/DateField/CascadeDateField DOUBLE; RadioField/SelectField/CheckboxField/MultiSelectField/DepartmentSelectField ARRAY; EmployeeField/CascadeSelectField/CitySelectField STRING; ImageField/AttachmentField TEXT.
For ordinary form queries, DateField emptiness uses operator is/is_not and value "" (type DOUBLE).
For date ranges, query fieldId.start/fieldId.end as DateField; alias endpoints and parentId support --resolve-aliases.
Use synchronized numeric counts with eq 0/gt 0 for multi-choice options, subform rows or any filled range endpoint.
See yida-skills/references/query-condition-guide.md and sample yida-data-management empty-query.
Use --dynamic-order '{"fieldId":"+"}' for ascending order or '{"fieldId":"-"}' for descending order.
When --dynamic-order is omitted, the API does not guarantee a stable result order.
Process instance deletion is not supported. Do not guess a data delete process command or bypass the CLI with scripts/API calls.
`;


const MUTATION_DATA_COMMANDS = new Set([
  'create:form',
  'update:form',
  'delete:form',
  'create:process',
  'update:process',
  'execute:task',
  'transfer:task',
]);

function fail(message) {
  throw new CliError(message, {
    code: 'DATA_ERROR',
    usage: USAGE,
  });
}

function parseError(message) {
  throw new CliError(`参数校验失败：${message}`, {
    code: 'DATA_INVALID_ARGUMENTS',
    usage: USAGE,
  });
}

function dataError(code, message, details) {
  throw new CliError(message, {
    code,
    details,
    usage: USAGE,
  });
}

function buildDeleteTarget(appType, formUuid, formInstId) {
  return {
    type: 'formInstance',
    appType,
    formUuid,
    formInstId,
  };
}

function buildDeleteReadbackStep(target) {
  return `openyida data get form ${target.appType} --inst-id ${target.formInstId} --form-uuid ${target.formUuid} --json`;
}

function validateDataCommandBeforeAuth(action, resource, positionals, options) {
  if (history.isHistoryQuery(action, resource)) {
    history.validateArguments(resource, positionals, options);
  }
  if (Object.hasOwn(nativeExcel.COMMAND_OPTIONS, `${action} ${resource}`)) {
    nativeExcel.validateArguments(`${action} ${resource}`, positionals, options);
  }
  if (action === 'seed' && ['form', 'process'].includes(resource)) {
    require('./data-seed').validateArguments(positionals, options, resource);
  }
  if (resource === 'subform' && (action === 'update' || action === 'query' && options.complete !== undefined)) {
    subformPatch.validateArguments(action, positionals, options);
  }
  if (options.verify_write !== undefined
    && (options.verify_write !== true || !['form', 'process'].includes(resource) || !['create', 'update'].includes(action))) {
    dataError('DATA_VERIFY_WRITE_UNSUPPORTED', t('data_verify.invalid_usage'), { retrySafe: true, sideEffectState: 'none' });
  }
  if (options.current_approver !== undefined || options.count !== undefined) {
    if (action !== 'query' || resource !== 'process') {
      parseError('--current-approver / --count: data query process');
    }
    requirePositionals(positionals, 2, ['appType', 'formUuid']);
    validateApproverOptions(options);
  }
  if (action === 'delete' && resource === 'process') {
    dataError(
      'DATA_PROCESS_DELETE_UNSUPPORTED',
      t('query_data.delete_process_unsupported'),
      {
        retryable: false,
        retrySafe: false,
        sideEffectState: 'none',
        nextStep: 'stop_and_report_unsupported',
      }
    );
  }

  if (!SUPPORTED_DATA_COMMANDS.has(`${action}:${resource}`)) {
    dataError(
      'DATA_COMMAND_UNSUPPORTED',
      t('query_data.command_unsupported', action, resource),
      {
        retryable: false,
        retrySafe: false,
        sideEffectState: 'none',
        nextStep: 'openyida commands --json',
      }
    );
  }

  if ((action === 'query' && resource === 'process-tasks') || action === 'transfer') {
    processTasks.validateArguments(positionals, options, action === 'transfer');
  }

  if (MUTATION_DATA_COMMANDS.has(`${action}:${resource}`)) {
    requireOption(options, 'expect_form_name');
    requireOption(options, 'expect_form_type');
    const expectedType = resource === 'form' ? 'receipt' : 'process';
    if (String(options.expect_form_type).trim().toLowerCase() !== expectedType) {
      dataError(
        'DATA_TARGET_EXPECTATION_INVALID',
        t('query_data.target_expectation_invalid', expectedType),
        {
          expectedFormType: expectedType,
          providedFormType: options.expect_form_type,
          retryable: false,
          retrySafe: true,
          sideEffectState: 'none',
          nextStep: 'resolve_target_identity',
        }
      );
    }
    if ((action === 'update' || resource === 'task') && !options.form_uuid) {
      parseError('--form-uuid 是写前目标身份校验的必填参数');
    }
  }

  if (action !== 'delete' || resource !== 'form') {
    return;
  }

  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  requireOption(options, 'inst_id');
  const [appType, formUuid] = positionals;
  const target = buildDeleteTarget(appType, formUuid, options.inst_id);
  if (!options.confirm) {
    dataError(
      'DATA_DELETE_CONFIRMATION_REQUIRED',
      t('query_data.delete_confirmation_required'),
      {
        target,
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'query_target_then_ask_user_confirmation',
      }
    );
  }
}

function ensureSession() {
  const authRef = createAuthRef();
  if (!isAuthRefReady(authRef)) {
    fail('无法获取有效 token 登录态');
  }
  return authRef;
}

function parseCliOptions(tokens, strict = false, duplicateMessage) {
  const positionals = [];
  const options = {};

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.startsWith('--')) {
      const key = token.slice(2).replace(/-/g, '_');
      if (strict && Object.prototype.hasOwnProperty.call(options, key)) {
        parseError(duplicateMessage || t('process_tasks.arguments_invalid'));
      }
      const next = tokens[i + 1];
      if (next && !next.startsWith('--')) {
        options[key] = next;
        i += 1;
      } else {
        options[key] = true;
      }
    } else {
      positionals.push(token);
    }
  }

  return { positionals, options };
}

function clampPageSize(options, defaultSize = 20) {
  let size = Number.parseInt(options.size || `${defaultSize}`, 10);
  let page = Number.parseInt(options.page || '1', 10);

  if (!Number.isFinite(size) || size <= 0) {size = defaultSize;}
  if (size > 100) {
    console.warn(`⚠️  警告：pageSize 最大值为 100，已自动将 ${size} 截断为 100。宜搭 API 不支持超过 100 的 pageSize，超过会导致 HTTP 500 错误。`);
    size = 100;
  }
  if (!Number.isFinite(page) || page <= 0) {page = 1;}

  options.size = size;
  options.page = page;
}

function parsePositiveInt(value, defaultValue, label) {
  const parsed = Number.parseInt(value || `${defaultValue}`, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    if (label) {
      parseError(`${label} 必须是正整数`);
    }
    return defaultValue;
  }
  return parsed;
}

function requirePositionals(positionals, count, names) {
  if (positionals.length < count) {
    parseError(`缺少必填参数 ${names.join(' ')}`);
  }
}

function requireOption(options, key, flagName) {
  if (!options[key]) {
    parseError(`缺少必填参数 ${flagName || `--${key.replace(/_/g, '-')}`}`);
  }
}

function readJsonFileOption(filePath, label) {
  const resolvedPath = path.resolve(filePath);
  let content;
  try {
    content = fs.readFileSync(resolvedPath, 'utf-8');
  } catch (err) {
    parseError(`${label} 文件读取失败：${resolvedPath} (${err.message})`);
  }

  try {
    return JSON.stringify(JSON.parse(content));
  } catch (err) {
    parseError(`${label} 文件必须是合法 JSON：${resolvedPath} (${err.message})`);
  }
}

function readJsonOption(options, jsonKey, fileKey, label) {
  const jsonValue = options[jsonKey];
  const fileValue = options[fileKey];

  if (jsonValue && fileValue) {
    parseError(`${label} 不能同时使用 --${jsonKey.replace(/_/g, '-')} 和 --${fileKey.replace(/_/g, '-')}`);
  }

  if (fileValue) {
    return readJsonFileOption(fileValue, label);
  }

  if (!jsonValue) {
    return '';
  }

  try {
    JSON.parse(jsonValue);
  } catch {
    parseError(`--${jsonKey.replace(/_/g, '-')} 参数必须是合法的 JSON 字符串`);
  }

  return jsonValue;
}

function requireJsonOption(options, jsonKey, fileKey, label) {
  const value = readJsonOption(options, jsonKey, fileKey, label);
  if (!value) {
    parseError(`缺少必填参数 --${jsonKey.replace(/_/g, '-')} 或 --${fileKey.replace(/_/g, '-')}`);
  }
  return value;
}

function snakeToCamel(value) {
  const parts = value.split('_');
  return parts[0] + parts.slice(1).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
}

function buildRequestParams(session, params) {
  return {
    _api: 'nattyFetch',
    _mock: 'false',
    _stamp: `${Date.now()}`,
    ...params,
  };
}

async function sendGet(session, appType, requestPath, params) {
  return createYidaClient({ authRef: session }).get(
    requestPath,
    auth => buildRequestParams(auth, params)
  );
}

async function sendPostOnce(session, appType, requestPath, params) {
  return createYidaClient({ authRef: session }).postFormOnce(
    requestPath,
    auth => buildRequestParams(auth, params)
  );
}

function shouldResolveAliases(options) {
  return !!(options.resolve_aliases || options.resolve_alias || options.component_aliases);
}

function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

const ASSOCIATION_FORM_FIELD_PREFIX = 'associationFormField_';
const ASSOCIATION_FORM_DERIVED_ID_RE = /^associationFormField_.+_id$/;

function isAssociationFormField(fieldId, aliasContext) {
  const fieldInfo = aliasContext && aliasContext.fieldInfoById[fieldId];
  return fieldId.startsWith(ASSOCIATION_FORM_FIELD_PREFIX)
    || (fieldInfo && fieldInfo.componentName === 'AssociationFormField');
}

function throwAssociationFormValueInvalid(fieldId, index, reason, missingFields = []) {
  dataError(
    'DATA_ASSOCIATION_FORM_VALUE_INVALID',
    t('query_data.association_value_invalid', fieldId),
    {
      fieldId,
      index,
      reason,
      missingFields,
      retryable: false,
      retrySafe: true,
      sideEffectState: 'none',
      nextStep: 'provide_complete_association_form_value',
    }
  );
}

function normalizeAssociationFormFields(data, aliasContext) {
  if (!isPlainObject(data)) {
    return data;
  }

  const normalized = {};
  Object.entries(data).forEach(([fieldId, value]) => {
    if (ASSOCIATION_FORM_DERIVED_ID_RE.test(fieldId)) {
      dataError(
        'DATA_ASSOCIATION_FORM_DERIVED_FIELD_READ_ONLY',
        t('query_data.association_derived_field_read_only', fieldId),
        {
          fieldId,
          retryable: false,
          retrySafe: true,
          sideEffectState: 'none',
          nextStep: 'write_the_source_association_form_field',
        }
      );
    }

    const info = aliasContext && aliasContext.fieldInfoById[fieldId];
    if ((info?.componentName === 'TableField' || fieldId.startsWith('tableField_')) && Array.isArray(value)) {
      normalized[fieldId] = value.map(row => normalizeAssociationFormFields(row, aliasContext));
      return;
    }
    if (!isAssociationFormField(fieldId, aliasContext)) {
      normalized[fieldId] = value;
      return;
    }
    const issue = associationValueIssue(value, info || {});
    if (issue) {throwAssociationFormValueInvalid(fieldId, issue.index, issue.reason, issue.missingFields);}

    normalized[fieldId] = value.map(item => ({ ...item, subTitle: item.subTitle === undefined ? '' : item.subTitle }));
  });
  return normalized;
}

function buildFieldInfoById(schemaResult) {
  const fieldInfoById = {};
  const pages = schemaResult && schemaResult.content && schemaResult.content.pages;
  if (!Array.isArray(pages)) {
    return fieldInfoById;
  }

  function traverse(node) {
    if (!node || typeof node !== 'object') {return;}
    const props = node.props || {};
    if (props.fieldId) {
      fieldInfoById[props.fieldId] = {
        fieldId: props.fieldId,
        componentName: node.componentName || '',
        multiple: props.multiple,
        associationForm: props.associationForm,
      };
    }
    if (Array.isArray(node.children)) {
      node.children.forEach(traverse);
    }
  }

  pages.forEach((page) => {
    const trees = page && Array.isArray(page.componentsTree) ? page.componentsTree : [];
    trees.forEach(traverse);
  });
  return fieldInfoById;
}

async function fetchFormAliasContext(session, appType, formUuid) {
  const result = await createYidaClient({ authRef: session }).get(
    `/alibaba/web/${appType}/_view/query/formdesign/getFormSchema.json`,
    { formUuid, schemaVersion: 'V5' }
  );
  if (!result || result.success === false || result.__needLogin) {
    fail(`组件别名解析失败：${result ? result.errorMsg || '无法获取表单 Schema' : '无法获取表单 Schema'}`);
  }
  return {
    ...buildComponentAliasMaps(result),
    schemaResult: result,
    fieldInfoById: buildFieldInfoById(result),
    appType,
    formUuid,
  };
}

async function resolveAliasContextIfNeeded(session, appType, formUuid, options, jsonValue) {
  if ((!shouldResolveAliases(options) && !options.verify_write) || !jsonValue) {
    return null;
  }
  if (!formUuid) {
    parseError('--resolve-aliases 需要提供 formUuid；对 update/get/execute 类命令请额外传 --form-uuid <formUuid>');
  }
  return fetchFormAliasContext(session, appType, formUuid);
}

function resolveFieldRef(value, aliasContext) {
  if (!aliasContext || typeof value !== 'string') {
    return value;
  }
  return aliasContext.fieldIdByAlias[value] || value;
}

function requireKnownDataFieldRef(value, aliasContext, resolveAliases = true) {
  const fieldId = resolveAliases ? resolveFieldRef(value, aliasContext) : value;
  if (!aliasContext || aliasContext.fieldInfoById[fieldId]) {
    return fieldId;
  }
  dataError(
    'DATA_FIELD_REFERENCE_UNKNOWN',
    t('query_data.field_reference_unknown', value),
    {
      fieldRef: value,
      retryable: false,
      retrySafe: true,
      sideEffectState: 'none',
      nextStep: `openyida get-schema ${aliasContext.appType} ${aliasContext.formUuid} --field-map-json`,
    }
  );
}

function prepareDynamicOrderJson(jsonValue, fieldContext, resolveAliases) {
  if (!jsonValue) {
    return jsonValue;
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonValue);
  } catch (err) {
    parseError(`--dynamic-order 只能处理合法 JSON：${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    parseError('--dynamic-order 必须是字段 ID 到排序方向的 JSON 对象');
  }
  const translated = {};
  Object.entries(parsed).forEach(([fieldRef, direction]) => {
    const fieldId = requireKnownDataFieldRef(fieldRef, fieldContext, resolveAliases);
    translated[fieldId] = direction;
  });
  return JSON.stringify(translated);
}

function translateSubformRows(value, aliasContext) {
  if (!Array.isArray(value)) {
    return value;
  }
  return value.map((row) => {
    if (!isPlainObject(row)) {
      return row;
    }
    return translateFormDataObject(row, aliasContext);
  });
}

function translateFormDataObject(data, aliasContext) {
  if (!isPlainObject(data)) {
    return data;
  }
  const translated = {};
  Object.entries(data).forEach(([key, value]) => {
    const fieldId = requireKnownDataFieldRef(key, aliasContext);
    const fieldInfo = aliasContext && aliasContext.fieldInfoById[fieldId];
    translated[fieldId] = fieldInfo && fieldInfo.componentName === 'TableField'
      ? translateSubformRows(value, aliasContext)
      : value;
  });
  return translated;
}

function translateSearchValue(value, aliasContext) {
  if (Array.isArray(value)) {
    return value.map(item => translateSearchValue(item, aliasContext));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const translated = {};
  const fieldRefKeys = ['key', 'field', 'fieldId', 'fieldName', 'componentId', 'tableFieldId', 'parentId'];
  const hasFieldRefKey = Object.keys(value).some(key => fieldRefKeys.indexOf(key) !== -1);
  Object.entries(value).forEach(([key, childValue]) => {
    const shouldTranslateValue = fieldRefKeys.indexOf(key) !== -1;
    const translatedKey = hasFieldRefKey ? key : resolveSearchFieldRef(key, aliasContext);
    translated[translatedKey] = shouldTranslateValue
      ? resolveSearchFieldRef(childValue, aliasContext)
      : translateSearchValue(childValue, aliasContext);
  });
  return translated;
}

function resolveSearchFieldRef(value, aliasContext) {
  const resolved = resolveFieldRef(value, aliasContext);
  if (resolved !== value || typeof value !== 'string' || !aliasContext) {
    return resolved;
  }
  const endpoint = /^(.*)\.(start|end)$/.exec(value);
  if (!endpoint) {return value;}
  const fieldId = resolveFieldRef(endpoint[1], aliasContext);
  const field = aliasContext.fieldInfoById[fieldId];
  return field && field.componentName === 'CascadeDateField'
    ? `${fieldId}.${endpoint[2]}`
    : value;
}

function translateJsonWithAliases(jsonValue, aliasContext, translator) {
  if (!aliasContext || !jsonValue) {
    return jsonValue;
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonValue);
  } catch (err) {
    parseError(`--resolve-aliases 只能处理合法 JSON：${err.message}`);
  }
  return JSON.stringify(translator(parsed, aliasContext));
}

function prepareFormMutationJson(jsonValue, aliasContext) {
  let data;
  try {
    data = JSON.parse(jsonValue);
  } catch (err) {
    parseError(`--data-json 只能处理合法 JSON：${err.message}`);
  }
  const translated = aliasContext
    ? translateFormDataObject(data, aliasContext)
    : data;
  return JSON.stringify(normalizeAssociationFormFields(translated, aliasContext));
}

function prepareVerifiedMutation(json, context, options) {
  if (!options.verify_write) {return { json: prepareFormMutationJson(json, context) };}
  let data;
  try {data = JSON.parse(json);} catch {parseError('--data-json / --data-file: JSON');}
  const contract = buildWriteContract(context.schemaResult);
  const compiled = prepareWriteData(data, contract, shouldResolveAliases(options));
  // The contract compiler already resolved scoped aliases. Do not translate canonical IDs again.
  return { json: JSON.stringify(normalizeAssociationFormFields(compiled, context)), contract };
}

async function verifyFormWrite(session, target, formInstId, payload, contract, candidateIds = []) {
  const processTarget = target.formType === 'process';
  const idKey = processTarget ? 'processInstanceId' : 'formInstId';
  const failure = (code, issues = []) => dataError(code, t(code === 'DATA_WRITE_READBACK_MISMATCH'
    ? 'data_verify.mismatch' : 'data_verify.readback_failed'), {
    target: { appType: target.appType, formUuid: target.formUuid, [idKey]: formInstId || null },
    partial: { [idKey]: formInstId || null, candidateIds: [...new Set(candidateIds)] }, issues, schemaHash: contract.schemaHash,
    mutationAccepted: true, readbackVerified: false, readbackAllowed: !!formInstId,
    retryable: false, retrySafe: false, sideEffectState: formInstId ? 'committed' : 'unknown',
    nextStep: 'readback_existing_instance_do_not_repeat_write',
  });
  if (!formInstId) {failure('DATA_WRITE_READBACK_UNVERIFIED');}
  let response;
  try {
    response = await sendGet(session, target.appType, processTarget
      ? `/dingtalk/web/${target.appType}/v1/process/getInstanceById.json`
      : `/dingtalk/web/${target.appType}/v1/form/getFormDataById.json`, { [idKey]: formInstId });
  } catch {failure('DATA_WRITE_READBACK_UNVERIFIED');}
  const record = isSuccessfulDataResponse(response) ? getFormRecordFromResult(response) : null;
  const formIds = [record?.formUuid, record?.modelUuid].filter(value => value !== undefined && value !== null && value !== '');
  if (!isPlainObject(record) || !formIds.length || formIds.some(id => id !== target.formUuid)
    || String(record[idKey] || (!processTarget && record.id) || '') !== String(formInstId)
    || processTarget && record.processCode !== target.processCode
    || record.appType !== undefined && record.appType !== target.appType) {
    failure('DATA_WRITE_READBACK_UNVERIFIED', [{ path: '$', code: 'READBACK_TARGET_UNVERIFIED' }]);
  }
  if (contract.expectedVersion !== undefined && String(record.version) !== contract.expectedVersion) {
    failure('DATA_WRITE_READBACK_MISMATCH', [{ path: '$.version', code: 'READBACK_VERSION_MISMATCH',
      expectedVersion: contract.expectedVersion, actualVersion: record.version ?? null }]);
  }
  let data = processTarget ? record.data : record.formData;
  if (typeof data === 'string') {try {data = JSON.parse(data);} catch {data = null;}}
  const expected = JSON.parse(payload);
  // Ordinary form detail may contain 50 projected rows but all native cells.
  // Only a complete, matching snapshot can extend this truncated projection.
  if (!processTarget) {
    for (const [tableId, rows] of Object.entries(expected)) {
      if (!Array.isArray(rows) || rows.length <= 50 || data?.[tableId]?.length !== 50
        || contract.fields.find(item => item.fieldId === tableId)?.componentType !== 'TableField') {continue;}
      try {
        const snapshot = await subformPatch.snapshot({
          target: { ...target, formInstId }, contract, tableId, schemaVersion: record.version,
          get: (url, params) => sendGet(session, target.appType, url, params),
        });
        if (snapshot.record.gmtModified !== record.gmtModified) {failure('DATA_WRITE_READBACK_UNVERIFIED');}
        data = { ...data, [tableId]: snapshot.projections };
      } catch {failure('DATA_WRITE_READBACK_UNVERIFIED');}
    }
  }
  let issues = compareWriteData(expected, data, contract, record.instValue);
  // Only omitted, explicitly submitted empty top-level tables need this read.
  // Preserve missing/hidden/unknown data instead of normalizing every gap to [].
  for (const issue of issues) {
    const field = contract.fields.find(item => item.fieldId === issue.fieldId && item.parentFieldId === null);
    if (issue.code !== 'READBACK_FIELD_MISSING' || field?.componentType !== 'TableField'
      || !Array.isArray(expected[field.fieldId]) || expected[field.fieldId].length
      || ['HIDDEN', 'INVISIBLE'].includes(contract.props[field.fieldId]?.behavior)) {continue;}
    let subform;
    try {
      subform = await sendGet(session, target.appType,
        `/dingtalk/web/${target.appType}/v1/form/listTableDataByFormInstIdAndTableId.json`, {
          formUuid: target.formUuid, formInstanceId: formInstId, tableFieldId: field.fieldId,
          currentPage: '1', pageSize: '1',
        });
    } catch {continue;}
    if (isOmittedEmptySubformPage(subform)) {data = { ...data, [field.fieldId]: [] };}
  }
  issues = compareWriteData(expected, data, contract, record.instValue);
  if (issues.length) {failure('DATA_WRITE_READBACK_MISMATCH', issues);}
  return { readbackVerified: true, verification: { schemaHash: contract.schemaHash,
    [idKey]: formInstId, verifiedFields: Object.keys(JSON.parse(payload)),
    ...(contract.expectedVersion !== undefined ? { instanceVersion: record.version, expectedVersion: contract.expectedVersion } : {}) } };
}

function normalizeFormDatasResult(result) {
  if (!result || !result.success) {return result;}

  const hasTopLevelData = Array.isArray(result.data);
  const hasNestedContent = result.content && (Array.isArray(result.content.data) || Array.isArray(result.content.dataList));

  if (!hasTopLevelData && hasNestedContent) {
    const content = result.content;
    return {
      ...result,
      data: Array.isArray(content.data) ? content.data : content.dataList,
      totalCount: content.totalCount !== undefined ? content.totalCount : result.totalCount,
      currentPage: content.currentPage !== undefined ? content.currentPage : result.currentPage,
      content: undefined,
    };
  }

  return result;
}

function getDeclaredTotalCount(result) {
  const value = result?.totalCount ?? result?.content?.totalCount;
  const total = typeof value === 'string' && value.trim() ? Number(value) : value;
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

function getFormDataContainer(result) {
  if (!result || !result.success) {return null;}
  const candidates = [
    result.content,
    result.data,
    result.content && result.content.data,
    result.content && result.content.formData,
  ];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') {continue;}
    if (candidate.formData && typeof candidate.formData === 'object') {
      return candidate.formData;
    }
  }

  return null;
}

async function fetchAllPages(fetchPage, options) {
  const pageSize = Math.min(parsePositiveInt(options.size, 100), 100);
  const maxPages = parsePositiveInt(options.max_pages, 1000);
  const firstPage = parsePositiveInt(options.page, 1);
  const offset = (firstPage - 1) * pageSize;
  const allData = [];
  const seenIds = new Set();
  let lastResult = null;
  let pagesFetched = 0;
  let sourceTotalCount = null;
  let reason;
  let complete = false;

  for (let page = firstPage; pagesFetched < maxPages; page++) {
    const result = normalizeFormDatasResult(await fetchPage(page, pageSize));
    lastResult = result;
    pagesFetched++;
    if (!isSuccessfulDataResponse(result)) {
      reason = 'request_failed';
      break;
    }

    const previousTotal = sourceTotalCount;
    const declaredTotal = getDeclaredTotalCount(result);
    sourceTotalCount = declaredTotal ?? sourceTotalCount;
    const data = result.data;
    if (!Array.isArray(data) || Number(result.currentPage ?? page) !== page) {
      reason = Array.isArray(data) ? 'unexpected_page' : 'invalid_page';
      break;
    }
    allData.push(...data);
    const hasDuplicate = data.some(row => {
      const id = normalizeResourceId(row?.formInstId ?? row?.rowId ?? row?.id ?? row);
      if (id === null) {return false;}
      if (seenIds.has(id)) {return true;}
      seenIds.add(id);
      return false;
    });

    const expectedCount = sourceTotalCount === null ? null : Math.max(0, sourceTotalCount - offset);
    if (hasDuplicate) {reason = 'duplicate_record';}
    else if (declaredTotal !== null && previousTotal !== null && declaredTotal !== previousTotal) {
      reason = 'source_total_changed';
    } else if (expectedCount !== null && allData.length > expectedCount) {reason = 'source_total_mismatch';}
    else if (allData.length === expectedCount && declaredTotal !== null) {complete = true;}
    else if (data.length < pageSize || allData.length === expectedCount) {
      reason = declaredTotal === null ? 'source_total_unavailable' : 'premature_end';
    }
    if (reason || complete) {break;}
  }

  return {
    ...lastResult,
    data: allData,
    totalCount: getDeclaredTotalCount(lastResult) || allData.length,
    sourceTotalCount,
    fetchedCount: allData.length,
    complete,
    ...(!complete && { incompleteReason: reason || 'max_pages_reached' }),
    currentPage: firstPage,
    pageSize,
    pagesFetched,
  };
}

async function hydrateTruncatedSubforms(result, context) {
  if (!context || !context.formUuid || !context.formInstId || context.disabled) {
    return result;
  }

  const formData = getFormDataContainer(result);
  if (!formData) {return result;}

  const hydrated = [];
  const incomplete = [];
  const { session, appType, formUuid, formInstId, options } = context;
  const requestPath = `/dingtalk/web/${appType}/v1/form/listTableDataByFormInstIdAndTableId.json`;
  for (const [fieldId, value] of Object.entries(formData)) {
    if (!/^tableField_/.test(fieldId)) {continue;}
    if (!Array.isArray(value) || value.length < 50) {continue;}
    if (value.length > 0 && !value.every(item => item && typeof item === 'object')) {continue;}

    const subformResult = await fetchAllPages((page, size) => sendGet(session, appType, requestPath, {
      formUuid, formInstanceId: formInstId, tableFieldId: fieldId, currentPage: String(page), pageSize: String(size),
    }), { ...options, page: 1 });
    const { data: rows, complete, fetchedCount, sourceTotalCount, incompleteReason } = subformResult;
    if (!complete) {
      incomplete.push({
        fieldId, originalCount: value.length, fetchedCount, sourceTotalCount, complete, incompleteReason,
      });
      continue;
    }
    if (rows.length > value.length) {
      formData[fieldId] = rows;
      hydrated.push({
        fieldId,
        originalCount: value.length,
        hydratedCount: rows.length,
      });
    }
  }

  const target = result.content && typeof result.content === 'object' ? result.content : result;
  if (hydrated.length) {target._openyidaHydratedSubforms = hydrated;}
  if (incomplete.length) {target._openyidaIncompleteSubforms = incomplete;}

  return result;
}

function hasDataErrorCode(result) {
  const errorCode = result && result.errorCode;
  return errorCode !== undefined && errorCode !== null && errorCode !== '' && errorCode !== 0 && errorCode !== '0';
}

function isSuccessfulDataResponse(result) {
  return !!(result && result.success === true && !hasDataErrorCode(result));
}

function printResult(result) {
  if (isSuccessfulDataResponse(result)) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const payload = result || { success: false, errorMsg: '未知错误' };
  throw new CliError(payload.errorMsg || '数据请求失败', {
    code: 'DATA_API_ERROR',
    details: payload,
  });
}

function printFormDatasResult(result) {
  printResult(normalizeFormDatasResult(result));
}

function normalizeResourceId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  return value.trim();
}

function normalizeCreateResult(result, resourceType, idKey) {
  if (!result || result.success !== true) {
    return result;
  }

  const rootId = normalizeResourceId(result[idKey]);
  const contentId = normalizeResourceId(
    result.content && typeof result.content === 'object'
      ? result.content[idKey]
      : result.content
  );
  const idsConflict = rootId && contentId && rootId !== contentId;
  const id = idsConflict ? null : (rootId || contentId);

  if (!id) {
    return {
      ...result,
      resource: null,
      idVerified: false,
    };
  }

  return {
    ...result,
    [idKey]: id,
    resource: { type: resourceType, id },
    idVerified: true,
  };
}

async function queryForm(positionals, options, session) {
  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  const [appType, formUuid] = positionals;
  clampPageSize(options, options.all ? 100 : 20);
  const rawSearchJson = readJsonOption(options, 'search_json', 'search_file', '查询条件');
  const resolveAliases = shouldResolveAliases(options);
  const fieldContext = options.dynamic_order
    ? await fetchFormAliasContext(session, appType, formUuid)
    : await resolveAliasContextIfNeeded(session, appType, formUuid, options, rawSearchJson);
  const aliasContext = resolveAliases ? fieldContext : null;
  const searchJson = translateJsonWithAliases(rawSearchJson, aliasContext, translateSearchValue);
  const dynamicOrder = prepareDynamicOrderJson(options.dynamic_order, fieldContext, resolveAliases);

  let result;
  if (options.inst_id) {
    result = await sendGet(session, appType, `/dingtalk/web/${appType}/v1/form/getFormDataById.json`, {
      formInstId: options.inst_id,
    });
    result = await hydrateTruncatedSubforms(result, {
      session,
      appType,
      formUuid,
      formInstId: options.inst_id,
      disabled: !!options.no_hydrate_subforms,
      options,
    });
  } else if (options.all) {
    result = await fetchAllPages((page, size) => {
      const params = {
        formUuid,
        appType,
        currentPage: String(page),
        pageSize: String(size),
      };
      if (searchJson) {
        params.searchFieldJson = searchJson;
      }
      for (const key of ['originator_id', 'create_from', 'create_to', 'modified_from', 'modified_to', 'dynamic_order']) {
        if (options[key]) {
          params[snakeToCamel(key)] = key === 'dynamic_order' ? dynamicOrder : options[key];
        }
      }
      const requestPath = options.ids_only
        ? `/dingtalk/web/${appType}/v1/form/searchFormDataIds.json`
        : `/dingtalk/web/${appType}/v1/form/searchFormDatas.json`;
      return sendGet(session, appType, requestPath, params);
    }, options);
  } else {
    const params = {
      formUuid,
      appType,
      currentPage: String(options.page),
      pageSize: String(options.size),
    };
    if (searchJson) {
      params.searchFieldJson = searchJson;
    }
    for (const key of ['originator_id', 'create_from', 'create_to', 'modified_from', 'modified_to', 'dynamic_order']) {
      if (options[key]) {
        params[snakeToCamel(key)] = key === 'dynamic_order' ? dynamicOrder : options[key];
      }
    }
    const requestPath = options.ids_only
      ? `/dingtalk/web/${appType}/v1/form/searchFormDataIds.json`
      : `/dingtalk/web/${appType}/v1/form/searchFormDatas.json`;
    result = await sendGet(session, appType, requestPath, params);
  }

  printFormDatasResult(result);
}

async function getForm(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'inst_id');
  const [appType] = positionals;
  const result = await sendGet(session, appType, `/dingtalk/web/${appType}/v1/form/getFormDataById.json`, {
    formInstId: options.inst_id,
  });
  printResult(await hydrateTruncatedSubforms(result, {
    session,
    appType,
    formUuid: options.form_uuid,
    formInstId: options.inst_id,
    disabled: !!options.no_hydrate_subforms,
    options,
  }));
}

async function requireVerifiedFormMode(session, appType, formUuid) {
  let mode;
  try {
    mode = await readFormMode(session, { appType, formUuid });
  } catch (error) {
    const refreshFailure = error?.details?.refreshFailure;
    dataError(
      'DATA_FORM_MODE_UNVERIFIED',
      t('query_data.form_mode_unverified', formUuid),
      {
        causeCode: error && error.code || 'FORM_MODE_READ_FAILED',
        ...(refreshFailure ? { refreshFailure } : {}),
      }
    );
  }

  const isReceipt = mode && mode.mode === 'receipt' &&
    !Object.prototype.hasOwnProperty.call(mode, 'processCode');
  const isProcess = mode && mode.mode === 'process' &&
    typeof mode.processCode === 'string' && mode.processCode.trim() !== '';

  if (!isReceipt && !isProcess) {
    dataError(
      'DATA_FORM_MODE_UNVERIFIED',
      t('query_data.form_mode_unverified', formUuid),
      { causeCode: 'FORM_MODE_RESULT_INVALID' }
    );
  }

  return isProcess
    ? { mode: 'process', processCode: mode.processCode.trim() }
    : { mode: 'receipt' };
}

function normalizeTargetFormType(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'form' || normalized === 'normal-form') {return 'receipt';}
  if (normalized === 'process-form' || normalized === 'workflow') {return 'process';}
  return normalized;
}

async function requireExpectedFormTarget(session, appType, formUuid, options) {
  const expected = {
    appType,
    formUuid,
    formName: String(options.expect_form_name || '').trim(),
    formType: normalizeTargetFormType(options.expect_form_type),
  };
  let forms;
  try {
    forms = await fetchFormPageList(appType, session);
  } catch (error) {
    const refreshFailure = error?.details?.refreshFailure;
    dataError(
      'DATA_TARGET_IDENTITY_UNVERIFIED',
      t('query_data.target_identity_unverified', formUuid),
      {
        expected,
        causeCode: error && error.code || 'FORM_LIST_READ_FAILED',
        ...(refreshFailure ? { refreshFailure } : {}),
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'resolve_target_identity',
      }
    );
  }

  const matches = (Array.isArray(forms) ? forms : [])
    .filter(form => form && String(form.formUuid || '') === String(formUuid));
  const nameCandidates = (Array.isArray(forms) ? forms : [])
    .filter(form => form && String(form.formName || '').trim() === expected.formName)
    .slice(0, 10)
    .map(form => ({
      formUuid: form.formUuid,
      formName: String(form.formName || '').trim(),
      formType: normalizeTargetFormType(form.formType),
    }));
  const target = matches.length === 1 ? matches[0] : null;
  const observed = target
    ? {
      appType,
      formUuid: target.formUuid,
      formName: String(target.formName || '').trim(),
      formType: normalizeTargetFormType(target.formType),
    }
    : null;

  if (!target || observed.formName !== expected.formName || observed.formType !== expected.formType) {
    dataError(
      'DATA_TARGET_IDENTITY_MISMATCH',
      t('query_data.target_identity_mismatch', formUuid),
      {
        expected,
        observed,
        candidateCount: matches.length,
        nameCandidates,
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'stop_and_resolve_target_identity',
      }
    );
  }
  return observed;
}

function requireInstanceTarget(record, expected, instanceId, idKeys) {
  const observedInstanceId = normalizeResourceId(
    idKeys.map(key => record && record[key]).find(Boolean)
  );
  const observedFormUuid = normalizeResourceId(record && (record.formUuid || record.modelUuid));
  if (!record || observedInstanceId !== normalizeResourceId(instanceId)
    || observedFormUuid !== normalizeResourceId(expected.formUuid)) {
    dataError(
      'DATA_INSTANCE_TARGET_MISMATCH',
      t('query_data.instance_target_mismatch', instanceId, expected.formUuid),
      {
        expected: { ...expected, instanceId: normalizeResourceId(instanceId) },
        observed: { instanceId: observedInstanceId, formUuid: observedFormUuid },
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'stop_and_resolve_target_identity',
      }
    );
  }
}

async function readProcessInstance(session, appType, processInstanceId) {
  const result = await sendGet(
    session,
    appType,
    `/dingtalk/web/${appType}/v1/process/getInstanceById.json`,
    { processInstanceId }
  );
  const record = getFormRecordFromResult(result);
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    dataError(
      'DATA_INSTANCE_TARGET_UNVERIFIED',
      t('query_data.instance_target_unverified', processInstanceId),
      {
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'resolve_target_identity',
      }
    );
  }
  return record;
}

async function createForm(positionals, options, session) {
  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  const dataJson = requireJsonOption(options, 'data_json', 'data_file', '数据');
  const [appType, formUuid] = positionals;
  const target = await requireExpectedFormTarget(session, appType, formUuid, options);
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, formUuid, options, dataJson);
  const prepared = prepareVerifiedMutation(dataJson, aliasContext, options);
  const params = {
    appType,
    formUuid,
    formDataJson: prepared.json,
  };
  if (options.dept_id) {params.deptId = options.dept_id;}

  const formMode = await requireVerifiedFormMode(session, appType, formUuid);
  if (formMode.mode === 'process') {
    dataError(
      'DATA_TARGET_IDENTITY_MISMATCH',
      t('query_data.target_identity_mismatch', formUuid),
      {
        expected: target,
        observed: { ...target, formType: 'process', processCode: formMode.processCode },
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'use_data_create_process',
      }
    );
  }

  const response = await sendPostOnce(session, appType, `/dingtalk/web/${appType}/v1/form/saveFormData.json`, params);
  return printMutationCreate(session, target, response, prepared);
}

async function printMutationCreate(session, target, response, prepared) {
  const isProcess = target.formType === 'process';
  const key = isProcess ? 'processInstanceId' : 'formInstId';
  const result = normalizeCreateResult(response, isProcess ? 'processInstance' : 'formInstance', key);
  if (!prepared.contract || !isSuccessfulDataResponse(response)) {return printResult(result);}
  const candidates = [normalizeResourceId(response[key]), normalizeResourceId(isPlainObject(response.content)
    ? response.content[key] : response.content)].filter(Boolean);
  const verified = await verifyFormWrite(session, target, result.idVerified ? result[key] : null, prepared.json, prepared.contract, candidates);
  printResult({ ...result, ...verified });
}

async function seedForm(positionals, options, session, resource = 'form') {
  const [appType, formUuid] = positionals;
  const isProcess = resource === 'process';
  const target = { appType, formUuid, ...(isProcess ? { formType: 'process', processCode: options.process_code } : {}) };
  const idKey = isProcess ? 'processInstanceId' : 'formInstId';
  let aliasContext;
  printResult(await require('./data-seed').run({
    appType, formUuid, options, resource,
    identity: { baseUrl: session.baseUrl, corpId: session.corpId, userId: session.userId },
    prepare: async () => {
      const [, mode] = await Promise.all([
        requireExpectedFormTarget(session, appType, formUuid, { ...options, expect_form_type: isProcess ? 'process' : 'receipt' }),
        requireVerifiedFormMode(session, appType, formUuid),
      ]);
      if (mode.mode !== (isProcess ? 'process' : 'receipt') || isProcess && mode.processCode !== options.process_code) {
        dataError('DATA_TARGET_IDENTITY_MISMATCH', t('query_data.target_identity_mismatch', formUuid), { target });
      }
      aliasContext = await fetchFormAliasContext(session, appType, formUuid);
      return buildWriteContract(aliasContext.schemaResult);
    },
    normalize: data => normalizeAssociationFormFields(data, aliasContext),
    beforeWrite: isProcess ? () => assertProcessSeedSafe(session, target) : undefined,
    write: async data => {
      const response = await sendPostOnce(session, appType, isProcess
        ? `/dingtalk/web/${appType}/v1/process/startInstance.json`
        : `/dingtalk/web/${appType}/v1/form/saveFormData.json`, {
        appType, formUuid, formDataJson: JSON.stringify(data),
        ...(isProcess ? { processCode: options.process_code } : {}),
      });
      if (!isSuccessfulDataResponse(response)) {
        dataError('DATA_API_ERROR', response?.errorMsg || t('data_seed.failed', 'DATA_API_ERROR'));
      }
      return { ...normalizeCreateResult(response, isProcess ? 'processInstance' : 'formInstance', idKey),
        candidateIds: [normalizeResourceId(response[idKey]), normalizeResourceId(isPlainObject(response.content)
          ? response.content[idKey] : response.content)].filter(Boolean) };
    },
    verify: (id, data, contract) => verifyFormWrite(session, target, id, JSON.stringify(data), contract),
  }));
}

async function updateForm(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'inst_id');
  if (options.use_latest_version !== undefined && !['y', 'n'].includes(options.use_latest_version)) {
    dataError('DATA_FORM_UPGRADE_CHOICE_INVALID', t('data_upgrade.invalid_choice'));
  }
  const upgradeRequested = options.use_latest_version === 'y';
  // An explicit version upgrade must always prove both the data and version.
  options = { ...options, verify_write: !!options.verify_write || upgradeRequested };
  const dataJson = requireJsonOption(options, 'data_json', 'data_file', '数据');
  const [appType] = positionals;
  const target = await requireExpectedFormTarget(session, appType, options.form_uuid, options);
  const preflight = await sendGet(session, appType, `/dingtalk/web/${appType}/v1/form/getFormDataById.json`, {
    formInstId: options.inst_id,
  });
  const updateTarget = { appType, formUuid: options.form_uuid, formInstId: options.inst_id };
  assertFormUpdatePermissionResponse(preflight, updateTarget);
  const record = getFormRecordFromResult(preflight);
  requireInstanceTarget(record, target, options.inst_id, ['formInstId']);
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, options.form_uuid, options, dataJson);
  const prepared = prepareVerifiedMutation(dataJson, aliasContext, options);
  const editContext = await assertFormUpdatePermissions({
    get: (requestPath, query) => sendGet(session, appType, requestPath, query),
    appType, formUuid: options.form_uuid, formInstId: options.inst_id,
    data: JSON.parse(prepared.json),
  });
  const cleared = await clearFormDates({
    data: JSON.parse(prepared.json), record, editContext, target: updateTarget, upgradeRequested,
    isSuccessfulResponse: isSuccessfulDataResponse,
    get: (requestPath, query) => sendGet(session, appType, requestPath, query),
    post: (requestPath, values) => sendPostOnce(session, appType, requestPath, values),
  });
  if (cleared) { return printResult(cleared); }
  if (!upgradeRequested) {
    const storedValue = value => {
      try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
    };
    const components = storedValue(record.instValue);
    // formData alone can omit empty values. Only use a readable instance
    // component inventory to identify fields absent from the historical form.
    if (Array.isArray(components) && components.some(component => component?.fieldId)) {
      const addedFields = [];
      const unverifiedTables = [];
      const sameVersion = /^\d+$/.test(String(record.version))
        && String(record.version) === String(editContext?.schema?.version);
      const inspectFields = (patch, inventory, observed, prefix = '') => {
        const byId = new Map(inventory.filter(component => component?.fieldId).map(component => [component.fieldId, component]));
        for (const [fieldId, value] of Object.entries(patch)) {
          const fieldPath = prefix ? `${prefix}.${fieldId}` : fieldId;
          if (!byId.has(fieldId) && !Object.hasOwn(observed || {}, fieldId)) {
            // Empty tables can be omitted from both native projections. The
            // editable schema identifies the table; only equal versions prove
            // its columns are also part of this historical instance.
            if (editContext?.fields?.get(fieldId)?.componentName === 'TableField' && Array.isArray(value)) {
              if (value.length && !sameVersion) { unverifiedTables.push(fieldPath); }
              continue;
            }
            addedFields.push(fieldPath);
            continue;
          }
          const component = byId.get(fieldId);
          if (component?.componentName !== 'TableField' || !Array.isArray(value) || !value.length) { continue; }
          const rows = storedValue(component.fieldData?.value);
          const readable = Array.isArray(rows) && rows.every(row => Array.isArray(row)
            && row.every(cell => isPlainObject(cell) && typeof cell.fieldId === 'string' && cell.fieldId));
          const children = readable ? rows.flat() : [];
          if (!children.length) {
            // An empty old table has no stored column inventory. Equal native
            // versions prove its fields already exist; otherwise require choice.
            if (!sameVersion) { unverifiedTables.push(fieldPath); }
            continue;
          }
          const oldRows = storedValue(observed?.[fieldId]);
          const oldValues = Array.isArray(oldRows) ? Object.assign({}, ...oldRows.filter(isPlainObject)) : {};
          value.forEach((row, index) => inspectFields(row, children, oldValues, `${fieldPath}[${index}]`));
        }
      };
      inspectFields(JSON.parse(prepared.json), components, storedValue(record.formData));
      if (addedFields.length) {
        dataError('DATA_FORM_UPGRADE_CHOICE_REQUIRED', t('data_upgrade.choice_required'), {
          target: updateTarget, fields: addedFields, retrySafe: true, sideEffectState: 'none',
        });
      }
      if (unverifiedTables.length) {
        dataError('DATA_FORM_UPGRADE_CHOICE_UNVERIFIED', t('data_upgrade.subform_choice_unverified'), {
          target: updateTarget, fields: unverifiedTables, retrySafe: true, sideEffectState: 'none',
        });
      }
    }
  } else {
    const info = await sendGet(session, appType, `/dingtalk/web/${appType}/query/formdesign/getFormSchemaInfo.json`, {
      formUuid: options.form_uuid,
    });
    const version = info?.content?.version;
    if (info?.success !== true || version === undefined || version === null
      || !/^\d+$/.test(String(version)) || String(editContext?.schema?.version) !== String(version)
      || !/^\d+$/.test(String(record.gmtModified))
      || prepared.contract.fields.some(field => {
        const editable = editContext?.fields?.get(field.fieldId);
        return editable && editable.componentName !== field.componentType;
      })) {
      dataError('DATA_FORM_UPGRADE_VERSION_UNVERIFIED', t('data_upgrade.version_unverified'), {
        target: updateTarget, retrySafe: true, sideEffectState: 'none',
      });
    }
    // The native data-map converter skips null values. Reject that intent
    // before sending a mutation rather than silently omitting a requested clear.
    const nullFields = [];
    const findNulls = (values, parent = null, prefix = '') => {
      for (const [fieldId, value] of Object.entries(values)) {
        const field = prepared.contract.fields.find(item => item.fieldId === fieldId && item.parentFieldId === parent);
        const path = prefix ? `${prefix}.${fieldId}` : fieldId;
        if (value === null) { nullFields.push(path); }
        else if (field?.componentType === 'TableField') {
          value.forEach((row, index) => findNulls(row, fieldId, `${path}[${index}]`));
        }
      }
    };
    findNulls(JSON.parse(prepared.json));
    if (nullFields.length) {
      dataError('DATA_FORM_UPGRADE_NULL_UNSUPPORTED', t('data_upgrade.null_unsupported'), {
        target: updateTarget, fields: nullFields, retrySafe: true, sideEffectState: 'none',
      });
    }
    prepared.contract.expectedVersion = String(version);
  }
  const params = upgradeRequested ? {
    formUuid: options.form_uuid,
    formInstId: options.inst_id,
    version: prepared.contract.expectedVersion,
    gmtModified: String(record.gmtModified),
    dataMap: prepared.json,
  } : {
    formInstId: options.inst_id,
    updateFormDataJson: prepared.json,
  };
  if (!upgradeRequested && options.use_latest_version) {params.useLatestVersion = options.use_latest_version;}
  // Explicit upgrades use the native single-record edit contract, whose
  // version and optimistic lock are explicit. Never fall back or replay.
  const endpoint = upgradeRequested ? 'query/formdata/editFormDataByDataMap.json' : 'v1/form/updateFormData.json';
  const upgradeFailure = {
    target: updateTarget, partial: { formInstId: options.inst_id },
    retrySafe: false, sideEffectState: 'unknown', readbackAllowed: true,
    nextStep: `openyida data get form ${appType} --inst-id ${options.inst_id} --form-uuid ${options.form_uuid} --json`,
  };
  let result;
  try {
    result = await sendPostOnce(session, appType, `/dingtalk/web/${appType}/${endpoint}`, params);
  } catch (error) {
    if (!upgradeRequested) { throw error; }
    dataError('DATA_FORM_UPGRADE_WRITE_UNVERIFIED', t('data_upgrade.write_unverified'), {
      ...upgradeFailure, ...(error.code ? { causeCode: error.code } : {}),
    });
  }
  assertFormUpdatePermissionResponse(result, updateTarget, 'write');
  if (upgradeRequested && !isSuccessfulDataResponse(result)) {
    dataError('DATA_API_ERROR', result?.errorMsg || t('data_upgrade.write_unverified'), {
      ...result, ...upgradeFailure,
    });
  }
  if (options.verify_write && isSuccessfulDataResponse(result)) {
    const verified = await verifyFormWrite(session, target, options.inst_id, prepared.json, prepared.contract);
    return printResult({ ...result, formInstId: options.inst_id, ...verified });
  }
  printResult(result);
}

function getFormRecordFromResult(result) {
  if (!isSuccessfulDataResponse(result)) {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(result, 'content')) {
    return result.content;
  }
  return result;
}

function buildDeleteSummary(record) {
  return {
    title: typeof record.title === 'string' ? record.title.slice(0, 120) : '',
    gmtModified: record.gmtModified || null,
  };
}

function throwDeleteResultUnknown(target, options = {}) {
  dataError(
    'DATA_DELETE_RESULT_UNKNOWN',
    t('query_data.delete_result_unknown', target.formInstId),
    {
      target,
      deleted: false,
      mutationAccepted: options.mutationAccepted,
      readbackVerified: false,
      status: 'RESULT_UNKNOWN',
      retryable: false,
      retrySafe: false,
      sideEffectState: 'unknown',
      readbackAllowed: true,
      nextStep: buildDeleteReadbackStep(target),
      causeCode: options.causeCode || 'DELETE_RESULT_UNKNOWN',
    }
  );
}

async function deleteForm(positionals, options, session) {
  const [appType, formUuid] = positionals;
  const formInstId = options.inst_id;
  const target = buildDeleteTarget(appType, formUuid, formInstId);
  await requireExpectedFormTarget(session, appType, formUuid, options);
  const requestPath = `/dingtalk/web/${appType}/v1/form/getFormDataById.json`;
  const readTarget = () => sendGet(session, appType, requestPath, { formInstId });

  const preflight = await readTarget();
  if (!isSuccessfulDataResponse(preflight)) {
    dataError(
      'DATA_DELETE_PREFLIGHT_FAILED',
      t('query_data.delete_preflight_failed', formInstId),
      {
        target,
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: buildDeleteReadbackStep(target),
        causeCode: preflight && preflight.errorCode || 'READ_FAILED',
      }
    );
  }

  const record = getFormRecordFromResult(preflight);
  if (record === null) {
    printResult({
      success: true,
      deleted: true,
      alreadyAbsent: true,
      mutationPerformed: false,
      readbackVerified: true,
      retryable: false,
      sideEffectState: 'none',
      status: 'ALREADY_ABSENT',
      target,
      appType,
      formUuid,
      formInstId,
    });
    return;
  }

  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    dataError(
      'DATA_DELETE_TARGET_UNVERIFIED',
      t('query_data.delete_target_unverified', formInstId),
      {
        target,
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: buildDeleteReadbackStep(target),
      }
    );
  }

  const observedInstId = normalizeResourceId(record.formInstId);
  const observedFormUuid = normalizeResourceId(record.formUuid || record.modelUuid);
  if (observedInstId !== formInstId || observedFormUuid !== formUuid) {
    dataError(
      'DATA_DELETE_TARGET_MISMATCH',
      t('query_data.delete_target_mismatch', formInstId, formUuid),
      {
        target,
        observed: {
          formInstId: observedInstId,
          formUuid: observedFormUuid,
        },
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'stop_and_confirm_target_identity',
      }
    );
  }

  let deletion;
  try {
    deletion = await sendPostOnce(
      session,
      appType,
      `/dingtalk/web/${appType}/query/formdata/deleteFormData.json`,
      { formInstId }
    );
  } catch (error) {
    throwDeleteResultUnknown(target, {
      causeCode: error && error.code || 'DELETE_TRANSPORT_FAILED',
    });
  }

  if (!isSuccessfulDataResponse(deletion)) {
    throwDeleteResultUnknown(target, {
      mutationAccepted: false,
      causeCode: deletion && deletion.errorCode || 'DELETE_REJECTED_OR_UNKNOWN',
    });
  }

  let readback;
  try {
    readback = await readTarget();
  } catch (error) {
    throwDeleteResultUnknown(target, {
      mutationAccepted: true,
      causeCode: error && error.code || 'DELETE_READBACK_FAILED',
    });
  }
  if (!isSuccessfulDataResponse(readback)) {
    throwDeleteResultUnknown(target, {
      mutationAccepted: true,
      causeCode: readback && readback.errorCode || 'DELETE_READBACK_FAILED',
    });
  }

  if (getFormRecordFromResult(readback) !== null) {
    dataError(
      'DATA_DELETE_READBACK_MISMATCH',
      t('query_data.delete_readback_mismatch', formInstId),
      {
        target,
        deleted: false,
        mutationAccepted: true,
        readbackVerified: false,
        status: 'SEMANTIC_FAILURE',
        retryable: false,
        retrySafe: false,
        sideEffectState: 'unknown',
        readbackAllowed: true,
        nextStep: buildDeleteReadbackStep(target),
      }
    );
  }

  printResult({
    success: true,
    deleted: true,
    alreadyAbsent: false,
    mutationPerformed: true,
    mutationAccepted: true,
    readbackVerified: true,
    retryable: false,
    sideEffectState: 'committed',
    status: 'DELETED',
    target,
    summary: buildDeleteSummary(record),
    appType,
    formUuid,
    formInstId,
  });
}

async function completeSubform([appType, formUuid], options, session, update) {
  const formInstId = options.inst_id;
  const target = update ? await requireExpectedFormTarget(session, appType, formUuid, options) : { appType, formUuid };
  const { mode } = await requireVerifiedFormMode(session, appType, formUuid);
  printResult(await subformPatch.run({
    target: { ...target, formInstId }, options, mode,
    patch: update ? JSON.parse(readJsonFileOption(options.data_file, '--data-file')) : undefined,
    identity: { baseUrl: session.baseUrl, corpId: session.corpId, userId: session.userId },
    get: (url, params) => sendGet(session, appType, url, params),
    post: (url, params) => sendPostOnce(session, appType, url, params),
  }));
}

async function querySubform(positionals, options, session) {
  if (options.complete) {return completeSubform(positionals, options, session, false);}
  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  requireOption(options, 'inst_id');
  requireOption(options, 'table_field_id');
  clampPageSize(options, 10);
  const [appType, formUuid] = positionals;
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, formUuid, options, options.table_field_id);
  const params = {
    formUuid,
    formInstanceId: options.inst_id,
    tableFieldId: resolveFieldRef(options.table_field_id, aliasContext),
    currentPage: String(options.page),
    pageSize: String(options.size),
  };
  printResult(await sendGet(session, appType, `/dingtalk/web/${appType}/v1/form/listTableDataByFormInstIdAndTableId.json`, params));
}

async function queryProcess(positionals, options, session) {
  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  const byApprover = options.current_approver !== undefined;
  if (!byApprover) {clampPageSize(options, 10);}
  const [appType, formUuid] = positionals;
  const params = {
    formUuid,
    currentPage: String(options.page),
    pageSize: String(options.size),
  };
  const rawSearchJson = readJsonOption(options, 'search_json', 'search_file', '查询条件');
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, formUuid, options, rawSearchJson);
  const searchJson = translateJsonWithAliases(rawSearchJson, aliasContext, translateSearchValue);
  if (searchJson) {
    params.searchFieldJson = searchJson;
  }
  for (const key of ['task_id', 'instance_status', 'approved_result', 'originator_id', 'create_from', 'create_to', 'modified_from', 'modified_to']) {
    if (options[key]) {params[snakeToCamel(key)] = options[key];}
  }
  if (byApprover) {
    printResult(await queryByCurrentApprover({
      appType, formUuid, options, params,
      request: (requestPath, query) => sendGet(session, appType, requestPath, query),
      identity: () => JSON.stringify([session.baseUrl, session.corpId, session.userId]),
    }));
    return;
  }
  const requestPath = options.ids_only
    ? `/dingtalk/web/${appType}/v1/process/getInstanceIds.json`
    : `/dingtalk/web/${appType}/v1/process/getInstances.json`;
  printResult(await sendGet(session, appType, requestPath, params));
}

async function getProcess(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'process_inst_id');
  const [appType] = positionals;
  printResult(await sendGet(session, appType, `/dingtalk/web/${appType}/v1/process/getInstanceById.json`, {
    processInstanceId: options.process_inst_id,
  }));
}

async function requireProcessBinding(session, target, processCode) {
  const { appType, formUuid } = target;
  const formMode = await requireVerifiedFormMode(session, appType, formUuid);
  if (formMode.mode !== 'process' || formMode.processCode !== processCode) {
    dataError(
      'DATA_TARGET_IDENTITY_MISMATCH',
      t('query_data.target_identity_mismatch', formUuid),
      {
        expected: { ...target, processCode },
        observed: { ...target, formType: formMode.mode, processCode: formMode.processCode || null },
        retryable: false,
        retrySafe: true,
        sideEffectState: 'none',
        nextStep: 'stop_and_resolve_target_identity',
      }
    );
  }
  return { ...target, processCode };
}

async function writeProcessOnce(session, target, endpoint, params, prepared) {
  try {
    return await sendPostOnce(session, target.appType, `/dingtalk/web/${target.appType}/v1/process/${endpoint}.json`, params);
  } catch (error) {
    if (!prepared.contract) {throw error;}
    const processInstanceId = params.processInstanceId || null;
    dataError('DATA_WRITE_UNVERIFIED', t('data_verify.write_unverified'), {
      target, partial: { processInstanceId }, retrySafe: false, sideEffectState: 'unknown',
      readbackAllowed: !!processInstanceId, causeCode: error.code,
      nextStep: processInstanceId ? 'readback_existing_instance_do_not_repeat_write' : 'inspect_unknown_write_do_not_repeat_create',
    });
  }
}

async function createProcess(positionals, options, session) {
  requirePositionals(positionals, 2, ['appType', 'formUuid']);
  requireOption(options, 'process_code');
  const dataJson = requireJsonOption(options, 'data_json', 'data_file', '数据');
  const [appType, formUuid] = positionals;
  const target = await requireExpectedFormTarget(session, appType, formUuid, options);
  const verifiedTarget = await requireProcessBinding(session, target, options.process_code);
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, formUuid, options, dataJson);
  const prepared = prepareVerifiedMutation(dataJson, aliasContext, options);
  const params = { processCode: options.process_code, formUuid, formDataJson: prepared.json };
  if (options.dept_id) {params.deptId = options.dept_id;}
  const response = await writeProcessOnce(session, verifiedTarget, 'startInstance', params, prepared);
  return printMutationCreate(session, verifiedTarget, response, prepared);
}

async function updateProcess(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'process_inst_id');
  const dataJson = requireJsonOption(options, 'data_json', 'data_file', '数据');
  const [appType] = positionals;
  const target = await requireExpectedFormTarget(session, appType, options.form_uuid, options);
  const record = await readProcessInstance(session, appType, options.process_inst_id);
  requireInstanceTarget(
    record,
    target,
    options.process_inst_id,
    ['processInstanceId', 'processInstId', 'instanceId']
  );
  if (options.verify_write && ((record.appType !== undefined && record.appType !== appType)
    || [record.formUuid, record.modelUuid].some(id => id && id !== target.formUuid))) {
    dataError('DATA_INSTANCE_TARGET_MISMATCH', t('query_data.instance_target_mismatch', options.process_inst_id, target.formUuid),
      { expected: target, retrySafe: true, sideEffectState: 'none' });
  }
  const writeTarget = options.verify_write ? await requireProcessBinding(session, target, record.processCode) : target;
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, options.form_uuid, options, dataJson);
  const prepared = prepareVerifiedMutation(dataJson, aliasContext, options);
  const result = await writeProcessOnce(session, writeTarget, 'updateInstance', {
    processInstanceId: options.process_inst_id, updateFormDataJson: prepared.json,
  }, prepared);
  if (!prepared.contract || !isSuccessfulDataResponse(result)) {return printResult(result);}
  const verified = await verifyFormWrite(session, writeTarget, options.process_inst_id, prepared.json, prepared.contract);
  printResult({ ...result, processInstanceId: options.process_inst_id, ...verified });
}

async function queryOperationRecords(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'process_inst_id');
  const [appType] = positionals;
  printResult(await sendGet(session, appType, `/dingtalk/web/${appType}/v1/process/getOperationRecords.json`, {
    processInstanceId: options.process_inst_id,
  }));
}

async function executeTask(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  for (const key of ['task_id', 'process_inst_id', 'out_result', 'remark']) {
    requireOption(options, key);
  }
  const [appType] = positionals;
  const target = await requireExpectedFormTarget(session, appType, options.form_uuid, options);
  const record = await readProcessInstance(session, appType, options.process_inst_id);
  requireInstanceTarget(
    record,
    target,
    options.process_inst_id,
    ['processInstanceId', 'processInstId', 'instanceId']
  );
  const params = {
    taskId: options.task_id,
    procInstId: options.process_inst_id,
    outResult: options.out_result,
    remark: options.remark,
  };
  const dataJson = readJsonOption(options, 'data_json', 'data_file', '数据');
  const aliasContext = await resolveAliasContextIfNeeded(session, appType, options.form_uuid, options, dataJson);
  if (dataJson) {params.formDataJson = prepareFormMutationJson(dataJson, aliasContext);}
  if (options.no_execute_expressions) {params.noExecuteExpressions = options.no_execute_expressions;}
  printResult(await sendPostOnce(session, appType, `/dingtalk/web/${appType}/v1/task/executeTask.json`, params));
}

async function queryTasks(positionals, options, session) {
  requirePositionals(positionals, 1, ['appType']);
  requireOption(options, 'type');
  const filterOptions = {
    keyword: 'keyword', process_codes: 'processCodes', instance_status: 'instanceStatus', originators: 'originators',
    instance_create_from: 'instanceCreateFrom', instance_create_to: 'instanceCreateTo',
    task_create_from: 'taskCreateFrom', task_create_to: 'taskCreateTo',
    task_finish_from: 'taskFinishFrom', task_finish_to: 'taskFinishTo',
    carbon_create_from: 'carbonCreateFrom', carbon_create_to: 'carbonCreateTo',
  };
  const allowed = ['type', 'transport', 'page', 'size', 'normalized', 'json', ...Object.keys(filterOptions)];
  const invalid = Object.keys(options).find(key => !allowed.includes(key));
  if (invalid || positionals.length !== 1) { parseError(t('task_center.invalid_spec', invalid || 'arguments')); }
  const [appType] = positionals;
  const contract = require('../task-center/contract');
  if (!['todo', 'created', 'done', 'submitted', 'cc'].includes(options.type)) {
    parseError('--type 仅支持 todo|created|done|submitted|cc');
  }
  let request;
  try {
    request = contract.request(options.type, {
      appType, transport: options.transport, page: options.page, pageSize: options.size === undefined ? 10 : options.size,
      ...Object.fromEntries(Object.entries(filterOptions).filter(([key]) => options[key] !== undefined).map(([key, field]) => [field, options[key]])),
    });
  } catch (error) {
    throw new CliError(t('task_center.invalid_spec', error.field || error.code), { code: error.code || 'TASK_QUERY_INVALID' });
  }
  const result = await sendGet(session, appType, request.path, request.params);
  const normalized = options.normalized || request.transport === 'app-query' ? contract.normalize(result, {
    kind: request.kind, appType, transport: request.transport, page: options.page === undefined ? 1 : Number(options.page),
    pageSize: options.size === undefined ? 10 : Number(options.size),
  }) : null;
  printResult(options.normalized ? { success: true, content: normalized } : result);
}

async function transferProcessTask(positionals, options, session) {
  const [appType] = positionals;
  const target = await requireExpectedFormTarget(session, appType, options.form_uuid, options);
  const record = await readProcessInstance(session, appType, options.process_inst_id);
  requireInstanceTarget(record, target, options.process_inst_id,
    ['processInstanceId', 'processInstId', 'instanceId']);
  const instanceStatus = record.processInstanceStatus || record.instanceStatus;
  if (instanceStatus && instanceStatus !== 'RUNNING') {
    dataError('DATA_PROCESS_TASK_NOT_RUNNING', t('process_tasks.not_running'), {
      retryable: false, retrySafe: true, sideEffectState: 'none',
    });
  }
  printResult(await require('../process/runtime-action').execute(session, {
    appType, formUuid: options.form_uuid, processInstanceId: options.process_inst_id, apply: options.apply,
    input: { action: 'transfer', manager: true, taskId: options.task_id,
      users: [options.to_user_id], remark: options.remark || '转交' },
  }));
}

async function excelTarget(session, appType, formUuid, expectedName) {
  const mode = await requireVerifiedFormMode(session, appType, formUuid);
  if (mode.mode !== 'receipt') {dataError('DATA_EXCEL_INVALID_ARGUMENTS', t('data_excel.arguments'));}
  return expectedName
    ? requireExpectedFormTarget(session, appType, formUuid, { expect_form_name: expectedName, expect_form_type: 'receipt' })
    : { appType, formUuid, formType: 'receipt' };
}

async function importExcel([appType, formUuid], options, session) {
  const target = await excelTarget(session, appType, formUuid, options.expect_form_name);
  const context = await fetchFormAliasContext(session, appType, formUuid);
  printResult(await nativeExcel.importForm(target, options, session, context.fieldInfoById));
}

const EXCEL_FILTER_CONTRACT = {
  TEXT: { fields: ['TextField', 'TextareaField'], operators: ['eq', 'like'] },
  DOUBLE: { fields: ['NumberField', 'DateField'], operators: ['eq', 'gt', 'ge', 'lt', 'le', 'between'] },
  ARRAY: { fields: ['RadioField', 'SelectField', 'CheckboxField', 'MultiSelectField'], operators: ['eq', 'contains'] },
};

function isVerifiedExcelCondition(rule, fieldInfo) {
  if (!isPlainObject(rule) || typeof rule.key !== 'string' || !Object.hasOwn(fieldInfo, rule.key)
    || rule.componentName !== fieldInfo[rule.key].componentName || rule.parentId) {return false;}
  const contract = Object.hasOwn(EXCEL_FILTER_CONTRACT, rule.type) && EXCEL_FILTER_CONTRACT[rule.type];
  if (!contract || !contract.fields.includes(rule.componentName)) {return false;}
  if (rule.operator === 'is' || rule.operator === 'is_not') {return rule.value === '';}
  if (!contract.operators.includes(rule.operator)) {return false;}
  if (rule.type === 'DOUBLE') {
    return rule.operator === 'between'
      ? Array.isArray(rule.value) && rule.value.length === 2 && rule.value.every(Number.isFinite)
      : Number.isFinite(rule.value);
  }
  return rule.type === 'ARRAY' && Array.isArray(rule.value)
    ? rule.value.length > 0 && rule.value.every(value => typeof value === 'string' && value.length > 0)
    : typeof rule.value === 'string' && rule.value.length > 0;
}

async function readExcelExportSelection(target, options, session, context) {
  const raw = readJsonOption(options, 'search_json', 'search_file', '查询条件');
  if (!raw) {return undefined;}
  const resolveAliases = shouldResolveAliases(options);
  const translated = translateJsonWithAliases(raw, resolveAliases ? context : null, translateSearchValue);
  const conditions = JSON.parse(translated);
  if (!Array.isArray(conditions) || !conditions.length || conditions.some(rule => !isVerifiedExcelCondition(rule, context.fieldInfoById))) {
    dataError('DATA_EXCEL_INVALID_ARGUMENTS', t('data_excel.arguments'), { option: 'search_json' });
  }
  const { appType, formUuid } = target;
  const result = await fetchAllPages((page, size) => sendGet(session, appType,
    `/dingtalk/web/${appType}/v1/form/searchFormDataIds.json`, {
      formUuid, appType, currentPage: String(page), pageSize: String(size), searchFieldJson: translated,
    }), { page: 1, size: 100, max_pages: 10 });
  if (result.success !== true || result.complete !== true || !Array.isArray(result.data)
    || result.data.some(id => typeof id !== 'string' || !/^FINST[-_][A-Za-z0-9_-]+$/.test(id))) {
    dataError('DATA_EXCEL_SELECTION_UNVERIFIED', t('data_excel.selection'), {
      target, selectedCount: result.fetchedCount, reason: result.incompleteReason, sideEffectState: 'none',
    });
  }
  return result.data;
}

async function exportExcel([appType, formUuid], options, session) {
  const target = await excelTarget(session, appType, formUuid);
  const context = await fetchFormAliasContext(session, appType, formUuid);
  const columns = options.columns.split(',').map(value => requireKnownDataFieldRef(value.trim(), context, shouldResolveAliases(options)));
  if (columns.length !== new Set(columns).size) {dataError('DATA_EXCEL_INVALID_ARGUMENTS', t('data_excel.arguments'), { option: 'columns' });}
  const selection = await readExcelExportSelection(target, options, session, context);
  printResult(await nativeExcel.exportForm(target, options, session, columns, selection));
}

async function queryReceiptHistory([appType, formUuid], options, session) {
  const mode = await requireVerifiedFormMode(session, appType, formUuid);
  if (mode.mode !== 'receipt') {history.fail('TARGET_UNVERIFIED');}
  const target = { appType, formUuid, formType: 'receipt' };
  if (!options.inst_id) {return printResult(await history.queryModifyTask(session, target, options));}
  const formInstId = options.inst_id;
  let response;
  try {
    response = await sendGet(session, appType, `/dingtalk/web/${appType}/v1/form/getFormDataById.json`, { formInstId });
  } catch {history.fail('REQUEST_FAILED');}
  const record = getFormRecordFromResult(response);
  if (!record) {
    history.fail(String(response?.errorCode) === '000006' ? 'FORBIDDEN' : 'REQUEST_FAILED');
  }
  if (record.appType && record.appType !== appType || record.modelUuid && record.modelUuid !== formUuid) {
    history.fail('TARGET_UNVERIFIED');
  }
  requireInstanceTarget(record, target, formInstId, ['formInstId', 'id']);
  printResult(await history.queryHistory(session, { ...target, formInstId }, options));
}

function excelTask(handler) {
  return async ([appType, formUuid], options, session) => {
    const target = await excelTarget(session, appType, formUuid);
    printResult(await handler(target, options, session));
  };
}

const batchActions = ['batch-create', 'batch-update', 'batch-delete'];

function batchForm(action) {
  return async ([appType, formUuid], options, session) => {
    const { readEditableFields } = require('./form-edit-permissions');
    const { run } = require('./data-batch');
    const url = endpoint => `/dingtalk/web/${appType}/${endpoint}.json`;
    const request = (path, params) => sendGet(session, appType, path, params);
    const get = (endpoint, params) => request(url(endpoint), params);
    let context;
    const ctx = {
      action, appType, formUuid, options, request, get, session, ok: result =>
        isSuccessfulDataResponse(result) && !result.__needLogin && !result.__csrfExpired,
      identity: { baseUrl: session.baseUrl, corpId: session.corpId, userId: session.userId },
      prepare: async () => {
        ctx.target = await requireExpectedFormTarget(session, appType, formUuid, options);
        const mode = await requireVerifiedFormMode(session, appType, formUuid);
        if (mode.mode !== 'receipt') { dataError('DATA_TARGET_IDENTITY_MISMATCH', t('query_data.target_identity_mismatch', formUuid)); }
        context = await fetchFormAliasContext(session, appType, formUuid);
        ctx.contract = buildWriteContract(context.schemaResult);
        const runtime = await get('query/formdata/getFormSchema', { formUuid });
        ctx.fields = readEditableFields(runtime, ctx.target);
        ctx.version = String(runtime.content.version);
        if (!/^\d+$/.test(ctx.version)) { dataError('DATA_BATCH_VERSION_UNKNOWN', t('data_batch.failed', 'VERSION_UNKNOWN')); }
      },
      normalize: data => normalizeAssociationFormFields(data, context),
      validCondition: rule => isVerifiedExcelCondition(rule, context.fieldInfoById),
      query: (conditions, limit) => fetchAllPages(async (page, size) => {
        const result = await get('v1/form/searchFormDataIds', {
          formUuid, appType, currentPage: String(page), pageSize: String(size), searchFieldJson: JSON.stringify(conditions),
        });
        const total = getDeclaredTotalCount(result);
        if (total === null || total > limit || Number(result?.content?.currentPage ?? result?.currentPage) !== page) {
          dataError('DATA_BATCH_INCOMPLETE_SELECTION', t('data_batch.failed', 'INCOMPLETE_SELECTION'), { total, limit, page });
        }
        return result;
      }, { page: 1, size: 100, max_pages: Math.ceil(limit / 100) }),
      post: (endpoint, params) => sendPostOnce(session, appType, url(endpoint), params),
      created: result => normalizeCreateResult(result, 'formInstance', 'formInstId'),
    };
    printResult(await run(ctx));
  };
}

const DATA_HANDLERS = Object.freeze({
  'batch-create form': batchForm('batch-create'),
  'batch-update form': batchForm('batch-update'),
  'batch-delete form': batchForm('batch-delete'),
  'query form': queryForm,
  'query form-history': queryReceiptHistory,
  'query modify-task': queryReceiptHistory,
  'get form': getForm,
  'import form': importExcel,
  'export form': exportExcel,
  'query import-task': excelTask(nativeExcel.queryImportTask),
  'query export-task': excelTask(nativeExcel.queryExportTask),
  'download export-task': excelTask(nativeExcel.downloadExportTask),
  'create form': createForm,
  'seed form': seedForm,
  'seed process': (positionals, options, session) => seedForm(positionals, options, session, 'process'),
  'update form': updateForm,
  'delete form': deleteForm,
  'query subform': querySubform,
  'update subform': (args, options, session) => completeSubform(args, options, session, true),
  'query process': queryProcess,
  'get process': getProcess,
  'create process': createProcess,
  'update process': updateProcess,
  'query operation-records': queryOperationRecords,
  'execute task': executeTask,
  'query tasks': queryTasks,
  'query process-tasks': async (positionals, options, session) => printResult(await processTasks.queryProcessTasks(
    createYidaClient({ authRef: session }), positionals[0], options.process_inst_id)),
  'transfer task': transferProcessTask,
});
const SUPPORTED_DATA_COMMANDS = new Set(Object.keys(DATA_HANDLERS).map(path => path.replace(' ', ':')));

async function run(args) {
  if (args.some(arg => arg.startsWith('--verify-write='))) {
    dataError('DATA_VERIFY_WRITE_UNSUPPORTED', t('data_verify.invalid_usage'), { retrySafe: true, sideEffectState: 'none' });
  }
  if (args.length < 2) {
    parseError('缺少必填参数 action 或 resource');
  }

  if (batchActions.includes(args[0]) && args[1] === 'form') {
    const batch = parseCliOptions(args.slice(2), true, t('data_batch.failed', 'DUPLICATE_OPTION'));
    require('./data-batch').validateArguments(args[0], batch.positionals, batch.options);
    return DATA_HANDLERS[`${args[0]} form`](batch.positionals, batch.options, ensureSession());
  }

  const action = args[0];
  const resource = args[1];
  const historyQuery = history.isHistoryQuery(action, resource);
  const strict = historyQuery || resource === 'subform' || action === 'transfer' || action === 'seed' || (action === 'query' && resource === 'process-tasks')
    || Object.hasOwn(nativeExcel.COMMAND_OPTIONS, `${action} ${resource}`);
  const { positionals, options } = parseCliOptions(args.slice(2), strict,
    historyQuery ? t('data_history.invalid_arguments')
      : resource === 'subform' ? t('data_subform.blocked', 'duplicate_argument')
        : action === 'seed' ? t('data_seed.failed', 'DATA_SEED_INVALID_ARGUMENTS')
          : Object.hasOwn(nativeExcel.COMMAND_OPTIONS, `${action} ${resource}`) ? t('data_excel.arguments') : undefined);

  if (
    action === 'query' &&
    /^APP_[A-Za-z0-9_-]+$/.test(resource) &&
    /^FORM(?:_|-)[A-Za-z0-9_-]+$/.test(positionals[0] || '')
  ) {
    const suggestion = `openyida data query form ${resource} ${positionals[0]}`;
    dataError(
      'DATA_RESOURCE_REQUIRED',
      t('query_data.resource_required', suggestion),
      { suggestion }
    );
  }

  validateDataCommandBeforeAuth(action, resource, positionals, options);

  const session = ensureSession();

  return DATA_HANDLERS[`${action} ${resource}`](positionals, options, session);
}

module.exports = { run, getSupportedDataCommandPaths: () => Object.keys(DATA_HANDLERS) };
