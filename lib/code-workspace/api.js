'use strict';

const { createAuthRef, createYidaClient, buildCommonParams } = require('../core/yida-client');
const { httpPostMultipart, httpGetCodeBundleText, requestWithAutoLogin } = require('../core/utils');
const { fail } = require('./files');
const { requireSchemaServerRevision } = require('../core/server-revision');

function unwrap(value) {
  for (let depth = 0; depth < 3; depth += 1) {
    if (!value || typeof value.success !== 'boolean') {
      fail('Invalid workspace response', 'CODE_WORKSPACE_INVALID_RESPONSE');
    }
    if (!value.success) {
      if (Array.isArray(value.diagnostics) && value.diagnostics.length) {
        throw new (require('../core/cli-error').CliError)(value.message || value.errorMsg || 'Workspace build failed', {
          code: value.code || value.errorCode || 'CODE_WORKSPACE_BUILD_FAILED', details: { diagnostics: value.diagnostics },
        });
      }
      fail(value.errorMsg || value.errorMessage || value.msg || value.message || 'Workspace request failed',
        String(value.errorCode || value.code || 'CODE_WORKSPACE_REQUEST_FAILED').replace(/^TIANSHU_/, ''));
    }
    const content = Object.hasOwn(value, 'result') ? value.result : value.content;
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
        buildCommonParams(ref, params), { rawBytes: true, maxBytes, expectedContentTypes: [contentType] }), authRef);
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
    migrationContext: async () => ({ ...await require('../app/upgrade-app-theme').readThemeEligibility(appType, authRef), baseUrl: authRef.baseUrl }),
    listPages: () => require('../app/form-navigation').fetchFormPageList(appType, authRef),
    legacySource: async (formUuid, bundle) => {
      const { validateCodeBundleDescriptor, downloadCodeBundleArtifact } = require('../app/get-schema');
      const descriptor = validateCodeBundleDescriptor(bundle);
      if (descriptor.version === '2') { fail('Page already uses application code'); }
      return downloadCodeBundleArtifact(appType, formUuid, descriptor.bundleId, 'source', descriptor.source, authRef);
    },
    enterTest: async () => {
      const status = unwrap(await client.postForm(versions + 'getTestEnvironmentStatus.json', ref => buildCommonParams(ref)));
      if (status?.inTestEnvironment === true) { return; }
      unwrap(await client.get(versions + 'getPreviewUrl.json', ref => buildCommonParams(ref), {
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
    savePage: async (formUuid, schema, revision) => unwrap(await requestWithAutoLogin(ref =>
      require('../app/publish').sendSaveRequestWithAuth(ref, JSON.stringify(schema), appType, formUuid, revision, { previewVersion }), authRef)),
    get: async (action, params = {}) => unwrap(await client.get(root + action + '.json', ref => buildCommonParams(ref, params))),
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
    post: async (action, params = {}) => unwrap(await client.postForm(root + action + '.json', ref => buildCommonParams(ref, params))),
    // Version resource writes and readback must share the identity issued by enterTest.
    version: async (action, params = {}) => unwrap(await (['getWorkspaceDraft', 'getApplicationCodeDraft'].includes(action)
      ? client.get(versions + action + '.json', ref => buildCommonParams(ref, params), { previewVersion })
      : client.postForm(versions + action + '.json', ref => buildCommonParams(ref, params), { previewVersion }))),
    multipart: async (action, fields, files) => unwrap(await requestWithAutoLogin(ref =>
      httpPostMultipart(ref.baseUrl, root + action + '.json', buildCommonParams(ref, fields), files), authRef)),
    download: (snapshotId, filePath, maxBytes, appVersion) => download('downloadSource',
      { targetSnapshotId: snapshotId, path: filePath, ...(appVersion === undefined ? {} : { appVersion }) }, Math.max(1, maxBytes), 'application/octet-stream'),
    downloadArchive: snapshotId => download('downloadSourceArchive', { targetSnapshotId: snapshotId },
      70 * 1024 * 1024, 'application/zip'),
    downloadTemporaryBuild: buildRequestId => download('downloadTemporaryBuild', { buildRequestId },
      70 * 1024 * 1024, 'application/zip'),
  };
}
module.exports = { createWorkspaceApi, unwrap };
