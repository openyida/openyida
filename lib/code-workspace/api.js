'use strict';

const { createAuthRef, createYidaClient, buildCommonParams } = require('../core/yida-client');
const { httpPostMultipart, httpGetCodeBundleText, requestWithAutoLogin } = require('../core/utils');
const { fail } = require('./files');
const { CliError } = require('../core/cli-error');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { fetchCurrentApp } = require('../app/app-theme-state');

function unwrap(value) {
  for (let depth = 0; depth < 3; depth += 1) {
    if (!value || typeof value.success !== 'boolean') {
      fail('Invalid workspace response', 'CODE_WORKSPACE_INVALID_RESPONSE');
    }
    if (!value.success || (value.errorCode && !['0', '200'].includes(String(value.errorCode)))) {
      const code = value.errorCode || value.code || 'CODE_WORKSPACE_REQUEST_FAILED';
      fail(value.errorMsg || value.errorMessage || value.msg || value.message || 'Workspace request failed',
        typeof code === 'string' ? code.replace(/^TIANSHU_/, '') : code);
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
function createWorkspaceApi(appType, authRef = createAuthRef()) {
  if (!/^[A-Za-z0-9_-]+$/.test(appType)) {
    fail('Invalid appType');
  }
  const root = `/dingtalk/web/${appType}/query/codeWorkspace/`;
  const versions = `/dingtalk/web/${appType}/query/yidaAppVersion/`;
  const client = createYidaClient({ authRef });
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
  return {
    currentUserId: authRef.userId,
    baseUrl: authRef.baseUrl,
    app: async () => {
      assertIdentity(authRef);
      return fetchCurrentApp(appType, authRef, true);
    },
    enterTest: async () => {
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
        common({ formUuid, schemaVersion: 'V5' }), { previewVersion });
      const schema = unwrap(response);
      if (!Array.isArray(schema?.pages)) { fail('Invalid page schema'); }
      return { schema, revision: requireSchemaServerRevision(response) };
    },
    savePage: async (formUuid, schema, revision) => unwrap(await requestWithAutoLogin(ref =>
      require('../app/publish').sendSaveRequestWithAuth(ref, JSON.stringify(schema), appType, formUuid, revision, { previewVersion }), authRef)),
    get: async (action, params = {}) => unwrap(await client.get(root + action + '.json', common(params))),
    codeApp: async (action, params = {}) => unwrap(await client.get(
      `/dingtalk/web/${appType}/query/codeApp/` + action + '.json', common(params))),
    post: async (action, params = {}) => unwrap(await client.postForm(root + action + '.json', common(params))),
    // Version resource writes and readback must share the identity issued by enterTest.
    version: async (action, params = {}) => unwrap(await (['getWorkspaceDraft', 'getPreviewUrl'].includes(action)
      ? client.get(versions + action + '.json', common(params), { previewVersion })
      : params.codeAppConfirmationToken
        ? client.postFormOnce(versions + action + '.json', common(params), { previewVersion })
        : client.postForm(versions + action + '.json', common(params), { previewVersion }))),
    multipart: async (action, fields, files) => {
      const response = await requestWithAutoLogin(ref =>
        httpPostMultipart(ref.baseUrl, root + action + '.json', common(fields)(ref), files), authRef);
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
  };
}
module.exports = { createWorkspaceApi, unwrap };
