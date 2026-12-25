'use strict';

const fs = require('fs');
const { createYidaClient } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { CliError } = require('../core/cli-error');
const { assertAutomationCycle, queryProcessVersions, getProcessById } = require('../process/services/process-service');
const { extractPlatformView } = require('../process/services/process-view-verifier');
const { projectDataDeletes, verifyDataDeletes } = require('./integration-data-delete');

/**
 * integration-api.js - 集成&自动化相关宜搭 API 调用封装
 *
 * 包含：
 *   - getFormSchema：获取目标表单字段 Schema
 *   - saveProcess：保存/发布逻辑流
 *   - createLogicflow：新建逻辑流绑定关系
 *   - listLogicflows：查询应用内逻辑流列表（支持关键字/表单/状态筛选）
 *   - listFormLogicflows：查询单个表单下的逻辑流列表
 *   - listLogicflowLogs：查询逻辑流运行日志（支持状态筛选）
 *   - listLogicflowDetailLogs：查询一次运行的节点日志详情
 *   - switchLogicflow：开启或关闭逻辑流
 *   - getLogicflowDetail：按 processCode 读取逻辑流设计详情
 */

/**
 * 获取目标表单的字段 Schema 列表
 * 接口地址：GET /alibaba/web/{appType}/_view/query/formdesign/getFormSchema.json?formUuid=xxx&schemaVersion=V5
 */
async function getFormSchema(authRef, params) {
  const { appType, formUuid } = params;
  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/_view/query/formdesign/getFormSchema.json?formUuid=${formUuid}&schemaVersion=V5`,
    null
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`获取表单 Schema 失败：${errorMsg}`);
  }

  // content 是 JSON 字符串，需要解析
  let schemaContent = response.content;
  if (typeof schemaContent === 'string') {
    try {
      schemaContent = JSON.parse(schemaContent);
    } catch (parseError) {
      throw new Error(`解析表单 Schema 失败：${parseError.message}，原始内容：${schemaContent}`);
    }
  }

  // V5 Schema 结构：pages[].componentsTree[0].children
  // 遍历所有 pages（支持 Tab 布局多页面表单），递归提取字段组件（跳过布局容器）
  const pages = schemaContent && Array.isArray(schemaContent.pages) ? schemaContent.pages : [];

  if (pages.length === 0) {
    return [];
  }

  const fieldComponents = [];
  const layoutTypes = new Set([
    'Container', 'Card', 'Tab', 'TabPane', 'Grid', 'GridColumn',
    'Fieldset', 'Section', 'Collapse', 'CollapsePanel',
  ]);

  function collectFields(children) {
    for (const child of children) {
      if (!child || typeof child !== 'object') {
        continue;
      }
      const componentName = child.componentName || '';
      const isContainer = layoutTypes.has(componentName)
        || /Container$/.test(componentName)
        || componentName === 'RootContent';
      if (child.props && child.props.fieldId && !isContainer) {
        fieldComponents.push(child);
      }
      if (Array.isArray(child.children)) {
        collectFields(child.children);
      }
    }
  }

  for (const page of pages) {
    const rootNode = page.componentsTree && page.componentsTree[0];
    if (rootNode && Array.isArray(rootNode.children)) {
      collectFields(rootNode.children);
    }
  }

  return fieldComponents;
}

/**
 * 调用 saveProcess 接口保存或发布逻辑流
 * 接口地址：POST /alibaba/web/{appType}/query/simpleProcess/saveProcess.json
 */
async function saveProcess(authRef, params) {
  const { appType, formUuid, processCode, processJson, viewJson, isOnline } = params;
  return createYidaClient({ authRef })[params.oneShot ? 'postFormOnce' : 'postForm'](
    `/alibaba/web/${appType}/query/simpleProcess/saveProcess.json`,
    {
      formUuid,
      isLogic: 'true',
      isOnline: String(isOnline),
      json: JSON.stringify(processJson),
      needReportLine: 'y',
      processCode,
      viewJson: JSON.stringify(viewJson),
    }
  );
}

/**
 * 调用 createLogicflow 接口新建逻辑流绑定关系，获取宜搭分配的真实 processCode
 * 接口地址：POST /alibaba/web/{appType}/query/formLogicflowBinding/createLogicflow.json
 */
async function createLogicflow(authRef, params) {
  const { appType, formUuid, flowName, type = '1' } = params;
  const response = await createYidaClient({ authRef })[params.oneShot ? 'postFormOnce' : 'postForm'](
    `/alibaba/web/${appType}/query/formLogicflowBinding/createLogicflow.json`,
    {
      _locale_time_zone_offset: '28800000',
      name: flowName,
      type: String(type),
      formUuid,
    }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`新建逻辑流失败：${errorMsg}`);
  }

  const processCode = response.content && response.content.processCode;
  if (!processCode) {
    throw new Error(`新建逻辑流成功但未返回 processCode，响应：${JSON.stringify(response)}`);
  }
  return processCode;
}

/**
 * 查询应用内所有逻辑流（自动化）列表，支持按关键字/表单/状态筛选
 * 接口地址：GET /alibaba/web/{appType}/query/appLogicflowBinding/listflow.json
 */
async function listLogicflows(authRef, params) {
  const {
    appType,
    key = '',
    formUuid = '',
    status = '',
    type = '1',
    pageIndex = 1,
    pageSize = 10,
  } = params;

  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/appLogicflowBinding/listflow.json`,
    () => {
      const stamp = Date.now();
      return {
        _api: 'Connector.getListflow',
        _mock: 'false',
        _locale_time_zone_offset: '28800000',
        type,
        key,
        appType,
        formUuid,
        status,
        pageIndex: String(pageIndex),
        pageSize: String(pageSize),
        _stamp: String(stamp),
      };
    },
    { silentStatus: true }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`查询逻辑流列表失败：${errorMsg}`);
  }

  const content = response.content || {};
  // 返回结构：data 为按表单分组的列表，每组含 flowList；totalCount 为表单组数
  return {
    data: content.data || [],
    totalCount: content.totalCount || 0,
    hasMore: content.hasMore || false,
  };
}

/**
 * 查询单个表单下的逻辑流列表。
 *
 * 应用级列表接口会按表单分组，分组内默认只带前几条 flowList。
 * 前端点击分组里的「加载更多」时，会改用本接口继续拉取该表单下的自动化。
 */
async function listFormLogicflows(authRef, params) {
  const {
    appType,
    key = '',
    formUuid = '',
    status = '',
    type = '1',
    pageIndex = 1,
    pageSize = 10,
  } = params;

  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/formLogicflowBinding/listflow.json`,
    () => {
      const stamp = Date.now();
      return {
        _api: 'Connector.getTriggerList',
        _mock: 'false',
        _locale_time_zone_offset: '28800000',
        type,
        key,
        appType,
        formUuid,
        status,
        pageIndex: String(pageIndex),
        pageSize: String(pageSize),
        _stamp: String(stamp),
      };
    },
    { silentStatus: true }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`查询表单逻辑流列表失败：${errorMsg}`);
  }

  const content = response.content || {};
  return {
    data: content.data || [],
    totalCount: content.totalCount || 0,
    hasMore: content.hasMore || false,
  };
}

/**
 * 查询逻辑流（自动化）运行日志，支持按执行状态筛选。
 *
 * 前端「运行日志」抽屉使用同一接口：
 *   GET /alibaba/web/{appType}/query/formLogicflowBinding/listLog.json
 *
 * 状态枚举来自前端：
 *   3 = 执行成功
 *   2 = 执行异常
 *   0 = 执行中
 */
async function listLogicflowLogs(authRef, params) {
  const {
    appType,
    processCode,
    dateType = 'modifyTime',
    status,
    formInstId,
    procInstId,
    startTime,
    endTime,
    pageIndex = 1,
    pageSize = 10,
  } = params;

  if (!appType) {
    throw new Error('查询逻辑流运行日志失败：缺少 appType');
  }
  if (!processCode) {
    throw new Error('查询逻辑流运行日志失败：缺少 processCode');
  }

  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/formLogicflowBinding/listLog.json`,
    () => {
      const stamp = Date.now();
      const queryParams = {
        _api: 'Connector.listLog',
        _mock: 'false',
        _locale_time_zone_offset: '28800000',
        dateType,
        processCode,
        pageIndex: String(pageIndex),
        pageSize: String(pageSize),
        _stamp: String(stamp),
      };

      if (status !== undefined && status !== null && status !== '') {
        queryParams.status = String(status);
      }
      if (formInstId) {
        queryParams.formInstId = formInstId;
      }
      if (procInstId) {
        queryParams.procInstId = procInstId;
      }
      if (startTime !== undefined && startTime !== null && startTime !== '') {
        queryParams.startTime = String(startTime);
      }
      if (endTime !== undefined && endTime !== null && endTime !== '') {
        queryParams.endTime = String(endTime);
      }

      return queryParams;
    },
    { silentStatus: true }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`查询逻辑流运行日志失败：${errorMsg}`);
  }

  const content = response.content || {};
  return {
    data: content.data || [],
    totalCount: content.totalCount || 0,
    currentPage: content.currentPage || pageIndex,
    hasMore: content.hasMore || false,
  };
}

/**
 * 读取一次集成自动化运行的节点详情。此平台接口尚未公开，参数契约来自只读实测。
 */
async function listLogicflowDetailLogs(authRef, params) {
  const { appType, procInstId, pageIndex, pageSize } = params;
  if (!appType || !procInstId) {
    throw new Error(t('integration_detail_log.missing_args'));
  }
  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${encodeURIComponent(appType)}/query/formLogicflowBinding/listDetailLog.json`,
    () => ({
      _api: 'Connector.listDetailLog',
      procInstId,
      pageIndex: String(pageIndex),
      pageSize: String(pageSize),
    }),
    { silentStatus: true }
  );
  if (!response || response.success !== true) {
    throw new Error(t('integration_detail_log.api_failed', response && response.errorMsg || 'unknown'));
  }
  const content = response.content;
  // The platform may omit the list in a zero-record response.
  if (content?.totalCount === 0 && (content.data === null || content.data === undefined)) {
    return { ...content, data: [] };
  }
  if (!content || !Array.isArray(content.data) || !Number.isSafeInteger(content.totalCount) || content.totalCount < 0) {
    throw new Error(t('integration_detail_log.invalid_response'));
  }
  return content;
}

/** Read the published version that enabling a flow will activate. */
async function readPublishedAutomationView(authRef, target) {
  return (await readPublishedAutomation(authRef, target)).view;
}

async function readPublishedAutomation(authRef, target) {
  try {
    const result = await queryProcessVersions(authRef, target.appType, target.processCode, 'PUBLISHED', { pageSize: 1 });
    const content = typeof result?.content === 'string' ? JSON.parse(result.content) : result?.content;
    const version = content?.data?.[0];
    const processId = version?.processId ?? version?.id;
    if (result?.success !== true || !processId || (version.version ?? '') === ''
      || (version.code && version.code !== target.processCode) || (version.status && version.status !== 'PUBLISHED')) {
      throw new Error('published version missing');
    }
    const response = await getProcessById(authRef, { ...target, processId, processVersion: version.version });
    const view = extractPlatformView(response);
    if (view.schema.children.length === 0) { throw new Error('published definition missing'); }
    return { view, version };
  } catch {
    throw new CliError(t('workflow_cycle.published_unverified'), {
      code: 'WORKFLOW_CYCLE_PUBLISHED_UNVERIFIED', details: { remoteWrites: 0 },
    });
  }
}

/**
 * 开启或关闭逻辑流（自动化）
 * 接口地址：POST /alibaba/web/{appType}/query/formLogicflowBinding/switchflow.json
 */
async function switchLogicflow(authRef, params) {
  const { appType, formUuid, processCode, enable } = params;
  const flow = await require('./integration-manage').binding(authRef, appType, formUuid, processCode);
  const type = String(flow.eventType || flow.flowType || flow.type || '');
  if (!['1', '2', '3', '5', '6'].includes(type)) { throw new Error('Unknown automation binding type'); }
  let expectedDataDeletes = [];
  if (enable) {
    const target = { appType, formUuid, processCode };
    const viewJson = await readPublishedAutomationView(authRef, target);
    await assertAutomationCycle(authRef, { ...target, viewJson });
    const baseline = require('./integration-baseline');
    const record = fs.existsSync(baseline.location(authRef, target)) ? baseline.loadBaseline(authRef, target) : null;
    expectedDataDeletes = projectDataDeletes(record?.viewJson);
    if (projectDataDeletes(viewJson).length && !expectedDataDeletes.length) {
      baseline.fail('verified delete definition unavailable before enable');
    }
    if (expectedDataDeletes.length) { verifyDataDeletes(viewJson, expectedDataDeletes); }
  }
  const response = await createYidaClient({ authRef })[expectedDataDeletes.length ? 'postFormOnce' : 'postForm'](
    (function buildPath() {
      const stamp = Date.now();
      return `/alibaba/web/${appType}/query/formLogicflowBinding/switchflow.json?_api=Connector.switchFlow&_mock=false&_stamp=${stamp}`;
    }()),
    {
      _locale_time_zone_offset: '28800000',
      enable: enable ? 'y' : 'n',
      processCode,
      formUuid,
      type,
    }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(`切换逻辑流状态失败：${errorMsg}`);
  }
  return expectedDataDeletes.length ? { content: response.content, expectedDataDeletes } : response.content;
}

/**
 * 按 processCode 读取逻辑流设计详情。
 *
 * 该接口在已观测租户中返回 view schema；这里不把它猜测为完整 runtime graph，
 * 仅作为控制面 read-after-write 的独立存在性证据。
 */
async function getLogicflowDetail(authRef, params) {
  const { appType, formUuid, processCode } = params;
  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/simpleProcess/getProcess.json`,
    () => ({
      _api: 'SimpleProcess.getProcess',
      _mock: 'false',
      _locale_time_zone_offset: '28800000',
      appType,
      formUuid,
      processCode,
      _stamp: String(Date.now()),
    }),
    { silentStatus: true }
  );

  if (!response || !response.success) {
    const errorMsg = response ? response.errorMsg || JSON.stringify(response) : '请求失败';
    throw new Error(t('integration.detail_api_failed', errorMsg));
  }
  return response;
}

function assertAutomationAgentResponse(response, label) {
  const codeNum = response && response.errorCode !== undefined && response.errorCode !== null
    ? Number(response.errorCode)
    : NaN;
  const hasErrorCode = Number.isFinite(codeNum) ? codeNum >= 400 : Boolean(response && response.errorCode);
  if (!response || response.success === false || hasErrorCode) {
    const errorMsg = response
      ? response.errorMsg || (hasErrorCode ? `errorCode=${response.errorCode}` : JSON.stringify(response))
      : '请求失败';
    throw new Error(`${label}失败：${errorMsg}`);
  }
  const payload = Object.prototype.hasOwnProperty.call(response, 'content') ? response.content : response;
  if (!payload || typeof payload !== 'object') {
    throw new Error(`${label}失败：返回内容为空`);
  }
  return payload;
}

/**
 * 读取集成自动化 AI 节点可用智能体或模型目录（只读）。
 * 接口地址：GET /alibaba/web/{appType}/query/automationAgent/options.json?scope=models|agents
 */
async function getAutomationAgentOptions(authRef, params) {
  const { appType, scope } = params;
  if (!appType || !['models', 'agents'].includes(scope)) {
    throw new Error('查询 AI 节点目录失败：缺少有效的 appType 或 scope（models|agents）');
  }
  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${encodeURIComponent(appType)}/query/automationAgent/options.json`,
    () => ({ scope }),
    { silentStatus: true }
  );
  const payload = assertAutomationAgentResponse(response, '查询 AI 节点目录');
  const expectedKey = scope === 'models' ? ['models', 'modelOptions', 'model_options'] : ['agents', 'profiles', 'agentOptions', 'agent_options', 'agentProfiles', 'agent_profiles'];
  const hasList = expectedKey.some((key) => Array.isArray(payload[key]));
  if (!hasList) {
    throw new Error(`查询 AI 节点目录失败：当前环境未返回有效的 ${scope} 列表（请确认服务端已部署 AI 自动化接口）`);
  }
  return payload;
}

/**
 * 读取 Qoder Cloud 智能体可用模型列表（只读）。
 * 接口地址：GET /alibaba/web/{appType}/query/automationAgent/models.json?agentRef=xxx
 */
async function getAutomationAgentModels(authRef, params) {
  const { appType, agentRef } = params;
  if (!appType || !agentRef) {
    throw new Error('查询 Qoder 模型列表失败：缺少 appType 或 agentRef');
  }
  const response = await createYidaClient({ authRef }).get(
    `/alibaba/web/${encodeURIComponent(appType)}/query/automationAgent/models.json`,
    () => ({ agentRef }),
    { silentStatus: true }
  );
  const payload = assertAutomationAgentResponse(response, '查询 Qoder 模型列表');
  if (!Array.isArray(payload.items)) {
    throw new Error('查询 Qoder 模型列表失败：返回内容格式无效');
  }
  return payload;
}

/**
 * 校验并签发集成自动化 AI 节点运行态配置快照。
 * 接口地址：POST /alibaba/web/{appType}/query/automationAgent/resolve.json
 */
async function resolveAutomationAgentNode(authRef, params) {
  const { appType, definition } = params;
  if (!appType || !definition || typeof definition !== 'object') {
    throw new Error('校验 AI 节点配置失败：缺少 appType 或 definition');
  }
  const response = await createYidaClient({ authRef }).postForm(
    `/alibaba/web/${encodeURIComponent(appType)}/query/automationAgent/resolve.json`,
    { definition: JSON.stringify(definition) }
  );
  return assertAutomationAgentResponse(response, '校验 AI 节点配置');
}

module.exports = {
  readPublishedAutomationView,
  getFormSchema,
  saveProcess,
  createLogicflow,
  listLogicflows,
  listFormLogicflows,
  listLogicflowLogs,
  listLogicflowDetailLogs,
  readPublishedAutomation,
  switchLogicflow,
  getLogicflowDetail,
  getAutomationAgentOptions,
  getAutomationAgentModels,
  resolveAutomationAgentNode,
};
