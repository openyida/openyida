'use strict';

const { createAuthRef, createYidaClient, buildCommonParams } = require('../core/yida-client');
const { httpPostMultipart, httpGetCodeBundleText, requestWithAutoLogin } = require('../core/utils');
const { fail } = require('./files');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

const { fetchCurrentApp } = require('../app/app-theme-state');

function unwrap(value) {
  for (let depth = 0; depth < 3; depth += 1) {
    if (!value || typeof value.success !== 'boolean') {
      fail('Invalid workspace response', 'CODE_WORKSPACE_INVALID_RESPONSE');
    }
    if (!value.success || (value.errorCode && !['0', '200'].includes(String(value.errorCode)))) {
      if (Array.isArray(value.diagnostics) && value.diagnostics.length) {
        throw new CliError(value.message || value.errorMsg || 'Workspace build failed', {
          code: value.code || value.errorCode || 'CODE_WORKSPACE_BUILD_FAILED', details: { diagnostics: value.diagnostics },
        });
      }
      fail(value.errorMsg || value.errorMessage || value.msg || value.message || 'Workspace request failed',
        typeof value.errorCode === 'number' ? value.errorCode : String(value.errorCode || value.code || 'CODE_WORKSPACE_REQUEST_FAILED').replace(/^TIANSHU_/, ''));
    }
    const content = value.result ?? value.content ?? (Object.hasOwn(value, 'result') ? value.result : value.content);
    if (content && typeof content === 'object' && typeof content.success === 'boolean') {
      value = content;
    } else {
      return content;
    }
  }
  fail('Invalid workspace response nesting');
}
/**
 * 通过限额接口检查能力；只有明确未开放才返回 false，其他错误继续抛出。
 * @param {string} appType 目标应用标识。
 * @param {object} api 当前组织和环境的工作区客户端。
 * @returns {Promise<object>} 开放状态，与源码是否存在无关；不修改应用。
 */
async function readWorkspaceCapabilities(appType, api) {
  try {
    const limits = await api.get('limits');
    if (!limits || !Number.isSafeInteger(limits.maxSourceFileCount) || limits.maxSourceFileCount <= 0 ||
        !Number.isSafeInteger(limits.maxSourceSnapshotBytes) || limits.maxSourceSnapshotBytes <= 0) {
      throw new CliError(t('code_workspace.capability_invalid'), { code: 'CODE_WORKSPACE_INVALID_RESPONSE' });
    }
    return { appType, enabled: true, remoteWritten: false };
  } catch (error) {
    if (error.code !== 'CODE_WORKSPACE_DISABLED') { throw error; }
    return { appType, enabled: false, reasonCode: error.code, remoteWritten: false };
  }
}

/**
 * 写入前重新检查能力，不缓存跨操作结果；实际写入仍由服务端独立鉴权。
 * @param {string} appType 目标应用标识。
 * @param {object} api 当前组织和环境的工作区客户端。
 * @returns {Promise<void>} 已开放时继续，未开放或检查失败时抛出错误。
 */
async function requireWorkspaceAccess(appType, api) {
  const capability = await readWorkspaceCapabilities(appType, api);
  if (!capability.enabled) {
    throw new CliError(t('code_workspace.not_enabled'), { code: capability.reasonCode });
  }
}

function createWorkspaceApi(appType, authRef = createAuthRef()) {
  if (!/^[A-Za-z0-9_-]+$/.test(appType)) {
    fail('Invalid appType');
  }
  const root = `/dingtalk/web/${appType}/query/codeWorkspace/`;
  const versions = `/dingtalk/web/${appType}/query/yidaAppVersion/`;
  const client = createYidaClient({ authRef });
  const identity = { baseUrl: authRef.baseUrl, corpId: authRef.corpId, userId: authRef.userId };
  const assertIdentity = (ref) => {
    if (Object.keys(identity).some(key => identity[key] !== ref[key])) {
      fail('Authorization changed. Select the original account and organization before continuing.', 'CODE_WORKSPACE_AUTH_CHANGED');
    }
  };
  const common = params => (ref) => {
    assertIdentity(ref);
    return buildCommonParams(ref, params);
  };
  const get = async (action, params = {}) => unwrap(await client.get(root + action + '.json', common(params)));
  const requireAccess = () => requireWorkspaceAccess(appType, { get });
  const download = async (action, params, maxBytes, contentType) => {
    try {
      return await requestWithAutoLogin(ref => httpGetCodeBundleText(ref.baseUrl, root + action + '.json',
        common(params)(ref), { rawBytes: true, maxBytes, expectedContentTypes: [contentType] }), authRef);
    } catch (error) {
      if (error.code === 'CODE_BUNDLE_DOWNLOAD_JSON_RESPONSE' || error.details?.contentType?.includes('json')) {
        let result;
        try { result = JSON.parse(error.details?.responsePreview); } catch { /* Keep the transport error. */ }
        if (result) {unwrap(result);}
      }
      throw error;
    }
  };
  let previewVersion;
  return {
    baseUrl: authRef.baseUrl,
    currentUserId: authRef.userId,
    app: async () => {
      assertIdentity(authRef);
      return fetchCurrentApp(appType, authRef, true);
    },
    codeApp: async (action, params = {}) => unwrap(await client.get(
      `/dingtalk/web/${appType}/query/codeApp/` + action + '.json', common(params))),
    migrationContext: async () => ({ ...await require('../app/upgrade-app-theme').readThemeEligibility(appType, authRef), baseUrl: authRef.baseUrl }),
    listPages: () => require('../app/form-navigation').fetchFormPageList(appType, authRef),
    legacySource: async (formUuid, bundle) => {
      const { validateCodeBundleDescriptor, downloadCodeBundleArtifact } = require('../app/get-schema');
      const descriptor = validateCodeBundleDescriptor(bundle);
      if (descriptor.version === '2') { fail('Page already uses application code'); }
      return downloadCodeBundleArtifact(appType, formUuid, descriptor.bundleId, 'source', descriptor.source, authRef);
    },
    requireTestEnvironment: async () => {
      const response = await client.get(`/${appType}/query/app/getAppIncludingAecpInfo.json`, { appKey: appType });
      const app = response?.content;
      if (response?.success !== true || response.__needLogin || response.__csrfExpired || app?.appType !== appType ||
          !['y', 'n'].includes(app.testEnvironmentEnabled)) {
        fail(t('app_settings.failed', appType), 'APP_SETTINGS_READ_FAILED');
      }
      // A participant can enter a legacy draft even when the application switch is unset.
      if (app.testEnvironmentEnabled !== 'y') {
        fail(t('code_workspace.test_environment_required'), 'CODE_WORKSPACE_TEST_ENVIRONMENT_REQUIRED');
      }
    },
    enterTest: async () => {
      await requireAccess();
      const status = unwrap(await client.postForm(versions + 'getTestEnvironmentStatus.json', common()));
      if (status?.inTestEnvironment === true) { return; }
      unwrap(await client.get(versions + 'getPreviewUrl.json', common(), {
        onPreviewVersion: value => { previewVersion = value; },
      }));
      if (!previewVersion || /[\r\n]/.test(previewVersion)) {
        fail('Server did not issue an application test-version context; page binding was not written', 'CODE_WORKSPACE_TEST_CONTEXT_UNAVAILABLE');
      }
    },
    readPage: async (formUuid) => {
      const info = unwrap(await require('../app/get-form-config').fetchFormSchemaInfo(authRef, appType, formUuid));
      if (info?.formType !== 'display') { fail('Workspace binding requires a display page'); }
      const response = await client.get(`/alibaba/web/${appType}/_view/query/formdesign/getFormSchema.json`,
        ref => buildCommonParams(ref, { formUuid, schemaVersion: 'V5' }), { previewVersion });
      const schema = unwrap(response);
      if (!Array.isArray(schema?.pages)) { fail('Invalid page schema'); }
      return { schema, revision: requireSchemaServerRevision(response) };
    },
    savePage: async (formUuid, schema, revision) => {
      await requireAccess();
      return unwrap(await requestWithAutoLogin(ref =>
        require('../app/publish').sendSaveRequestWithAuth(ref, JSON.stringify(schema), appType, formUuid, revision, { previewVersion }), authRef));
    },
    get,
    downloadRuntime: async (runtime, descriptor) => {
      const { safePath } = require('./files');
      safePath(descriptor.path);
      const prefix = `/alibaba/web/${appType}/query/codeWorkspace/downloadRuntime/${runtime.runtimeContextId}/`;
      if (!/^[a-f0-9]{32}$/.test(runtime.runtimeContextId) || runtime.runtimeBasePath !== prefix ||
          !Number.isSafeInteger(runtime.expiresAt) || Date.now() >= runtime.expiresAt) {
        fail('Invalid or expired runtime context');
      }
      return requestWithAutoLogin(ref => httpGetCodeBundleText(ref.baseUrl,
        prefix + descriptor.path.split('/').map(encodeURIComponent).join('/'), buildCommonParams(ref),
        // Runtime downloads deliberately use binary transport so text/CSS proxies cannot change approved bytes.
        // inspect.verifyWorkspace still checks each descriptor's media type, exact size and SHA-256.
        { rawBytes: true, maxBytes: Math.max(1, descriptor.size), expectedContentTypes: ['application/octet-stream'] }), authRef);
    },
    post: async (action, params = {}) => {
      await requireAccess();
      return unwrap(await client.postForm(root + action + '.json', common(params)));
    },
    // Version resource writes and readback must share the identity issued by enterTest.
    version: async (action, params = {}) => {
      await requireAccess();
      return unwrap(await (['getPreviewUrl', 'getWorkspaceDraft', 'getApplicationCodeDraft'].includes(action)
        ? client.get(versions + action + '.json', common(params), { previewVersion })
        : params.codeAppConfirmationToken
          ? client.postFormOnce(versions + action + '.json', common(params), { previewVersion })
          : client.postForm(versions + action + '.json', common(params), { previewVersion })));
    },
    multipart: async (action, fields, files) => {
      await requireAccess();
      const response = await requestWithAutoLogin(ref =>
        httpPostMultipart(ref.baseUrl, root + action + '.json', buildCommonParams(ref, fields), files), authRef);
      if (response?.__nonJsonResponse) {
        const blocked = ['RGV587', '_____tmd_____'].includes(response.__securityMarker);
        const { finalHost, contentType, eagleeyeTraceId, requestId } = response.__responseMetadata || {};
        throw new CliError(`${action}: HTTP ${response.__httpStatus} ${blocked ? 'security check blocked upload' : 'response is not JSON'}`, {
          code: blocked ? 'CODE_WORKSPACE_SECURITY_BLOCKED' : 'CODE_WORKSPACE_NON_JSON_RESPONSE',
          details: {
            stage: action, target: { appType }, retrySafe: false, retryable: false, sideEffectState: 'unknown',
            response: { status: response.__httpStatus, finalHost, contentType, eagleeyeTraceId, requestId },
          },
        });
      }
      return unwrap(response);
    },
    download: (snapshotId, filePath, maxBytes, appVersion) => download('downloadSource',
      { targetSnapshotId: snapshotId, path: filePath, ...(appVersion === undefined ? {} : { appVersion }) }, Math.max(1, maxBytes), 'application/octet-stream'),
    downloadArchive: snapshotId => download('downloadSourceArchive', { targetSnapshotId: snapshotId },
      70 * 1024 * 1024, 'application/zip'),
    downloadTemporaryBuild: buildRequestId => download('downloadTemporaryBuild', { buildRequestId },
      70 * 1024 * 1024, 'application/zip'),
  };
}
module.exports = { createWorkspaceApi, unwrap, readWorkspaceCapabilities, requireWorkspaceAccess };
