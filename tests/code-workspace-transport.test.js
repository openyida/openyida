'use strict';
const mockClient = { get: jest.fn(), postForm: jest.fn() };
jest.mock('../lib/core/utils', () => ({ ...jest.requireActual('../lib/core/utils'),
  requestWithAutoLogin: jest.fn(fn => fn({ baseUrl: 'https://example.test' })),
  httpGetCodeBundleText: jest.fn(),
}));
jest.mock('../lib/core/yida-client', () => ({
  createAuthRef: () => ({ userId: 'user' }), createYidaClient: () => mockClient,
  buildCommonParams: (ref, params = {}) => params,
}));
const { createWorkspaceApi } = require('../lib/code-workspace/api');
const { httpGetCodeBundleText } = require('../lib/core/utils');

beforeEach(() => jest.resetAllMocks());
test('archive download uses the fixed snapshot endpoint and preserves structured stale-draft errors', async () => {
  require('../lib/core/utils').requestWithAutoLogin.mockImplementation(fn => fn({ baseUrl: 'https://example.test' }));
  const api = createWorkspaceApi('APP_TEST');
  httpGetCodeBundleText.mockResolvedValue(Buffer.from('zip'));
  await api.downloadArchive('snapshot-1');
  expect(httpGetCodeBundleText).toHaveBeenCalledWith('https://example.test',
    '/dingtalk/web/APP_TEST/query/codeWorkspace/downloadSourceArchive.json', { targetSnapshotId: 'snapshot-1' },
    expect.objectContaining({ rawBytes: true, expectedContentTypes: ['application/zip'] }));
  httpGetCodeBundleText.mockRejectedValue(Object.assign(new Error('binary error'), {
    code: 'CODE_BUNDLE_DOWNLOAD_JSON_RESPONSE', details: { responsePreview: JSON.stringify({
      success: true, content: { success: false, code: 'CODE_WORKSPACE_DRAFT_CONFLICT', msg: 'refresh draft' },
    }) },
  }));
  await expect(api.downloadArchive('snapshot-1')).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DRAFT_CONFLICT' });
});
test('test resource APIs reuse the issued version header and GET readback without persisting credentials', async () => {
  mockClient.postForm.mockResolvedValue({ success: true, content: { inTestEnvironment: false } });
  mockClient.get.mockImplementation(async (url, params, options) => {
    if (url.endsWith('getPreviewUrl.json')) {options.onPreviewVersion('fixture-preview-identity');}
    return { success: true, content: { build: 'fixed' } };
  });
  const api = createWorkspaceApi('APP_TEST');
  await api.enterTest();
  await api.version('saveWorkspaceDraft', { codeWorkspaceBuildId: 'fixed' });
  expect(mockClient.postForm.mock.calls.at(-1)[2]).toEqual({ previewVersion: 'fixture-preview-identity' });
  expect(await api.version('getWorkspaceDraft')).toEqual({ build: 'fixed' });
  expect(mockClient.get.mock.calls.at(-1)[0]).toContain('/yidaAppVersion/getWorkspaceDraft.json');
  expect(mockClient.get.mock.calls.at(-1)[2]).toEqual({ previewVersion: 'fixture-preview-identity' });
  const other = createWorkspaceApi('APP_OTHER');
  await other.version('listVersions');
  expect(mockClient.postForm.mock.calls.at(-1)[2]).toEqual({ previewVersion: undefined });
});
test('missing test identity does not silently switch to an ONLINE write', async () => {
  mockClient.postForm.mockResolvedValue({ success: true, content: { inTestEnvironment: false } });
  mockClient.get.mockResolvedValue({ success: true, content: '/APP_TEST/workbench' });
  await expect(createWorkspaceApi('APP_TEST').enterTest()).rejects.toThrow('test-version context');
});

test('runtime downloads validate origin context and expiry before downloading approved bytes', async () => {
  require('../lib/core/utils').requestWithAutoLogin.mockImplementation(fn => fn({ baseUrl: 'https://example.test' }));
  const api = createWorkspaceApi('APP_TEST');
  const id = 'a'.repeat(32);
  const runtime = { runtimeContextId: id, runtimeBasePath: `/alibaba/web/APP_TEST/query/codeWorkspace/downloadRuntime/${id}/`, expiresAt: Date.now() + 60000 };
  const file = { path: 'entries/home.js', mediaType: 'application/javascript', size: 10 };
  httpGetCodeBundleText.mockResolvedValue(Buffer.alloc(10));
  await api.downloadRuntime(runtime, file);
  expect(httpGetCodeBundleText).toHaveBeenCalledWith('https://example.test', runtime.runtimeBasePath + file.path, {},
    { rawBytes: true, maxBytes: 10, expectedContentTypes: ['application/javascript'] });
  await expect(api.downloadRuntime({ ...runtime, runtimeBasePath: 'https://other.example/' }, file)).rejects.toThrow('runtime context');
  await expect(api.downloadRuntime({ ...runtime, expiresAt: 0 }, file)).rejects.toThrow('runtime context');
  expect(httpGetCodeBundleText).toHaveBeenCalledTimes(1);
});

test('native page reads use the same test-version identity and native schema domain', async () => {
  const info = jest.spyOn(require('../lib/app/get-form-config'), 'fetchFormSchemaInfo');
  info.mockResolvedValue({ success: true, content: { formType: 'report' } });
  mockClient.get.mockResolvedValue({ success: true, content: { pages: [], gmtModified: 123 } });
  const api = createWorkspaceApi('APP_TEST');
  try {
    await expect(api.readPage('REPORT-A')).rejects.toThrow('native page type');
    expect(await api.readPage('REPORT-A', { nativeComponent: true })).toMatchObject({ revision: 123 });
    const params = mockClient.get.mock.calls.at(-1)[1]({});
    expect(params).toEqual({ formUuid: 'REPORT-A', schemaVersion: 'V5', domainCode: 'tEXDRG' });
    info.mockResolvedValue({ success: true, content: { formType: 'link' } });
    await expect(api.readPage('LINK-A', { nativeComponent: true })).rejects.toThrow('native page type');
  } finally { info.mockRestore(); }
});
