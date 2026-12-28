'use strict';
const mockClient = { get: jest.fn(), postForm: jest.fn() };
jest.mock('../lib/core/utils', () => ({ ...jest.requireActual('../lib/core/utils'),
  requestWithAutoLogin: jest.fn(fn => fn({ baseUrl: 'https://example.test' })),
  httpGetCodeBundleText: jest.fn(),
  httpPostMultipart: jest.fn(),
}));
jest.mock('../lib/core/yida-client', () => ({
  createAuthRef: () => ({ userId: 'user' }), createYidaClient: () => mockClient,
  buildCommonParams: (ref, params = {}) => params,
}));
const { createWorkspaceApi } = require('../lib/code-workspace/api');
const { httpGetCodeBundleText, httpPostMultipart } = require('../lib/core/utils');
const limits = { success: true, content: { maxSourceFileCount: 100, maxSourceSnapshotBytes: 1024 } };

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
    if (url.endsWith('/limits.json')) { return limits; }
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
  mockClient.get.mockImplementation(async url => url.endsWith('/limits.json')
    ? limits : { success: true, content: '/APP_TEST/workbench' });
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
    { rawBytes: true, maxBytes: 10, expectedContentTypes: ['application/octet-stream'] });
  await expect(api.downloadRuntime({ ...runtime, runtimeBasePath: 'https://other.example/' }, file)).rejects.toThrow('runtime context');
  await expect(api.downloadRuntime({ ...runtime, expiresAt: 0 }, file)).rejects.toThrow('runtime context');
  expect(httpGetCodeBundleText).toHaveBeenCalledTimes(1);
});

test.each([
  ['test environment', api => api.enterTest()],
  ['test version', api => api.version('createTestVersion')],
  ['page binding', api => api.savePage('FORM-A', {}, 1)],
  ['preview', api => api.post('createPreview', {})],
  ['source upload', api => api.multipart('saveDraft', {}, {})],
])('disabled capability prevents %s side effects', async (name, operation) => {
  mockClient.get.mockResolvedValue({ success: false, errorCode: 'TIANSHU_CODE_WORKSPACE_DISABLED', errorMsg: 'disabled' });
  await expect(operation(createWorkspaceApi('APP_TEST'))).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DISABLED' });
  expect(mockClient.get.mock.calls.map(call => call[0])).toEqual(['/dingtalk/web/APP_TEST/query/codeWorkspace/limits.json']);
  expect(mockClient.postForm).not.toHaveBeenCalled();
  expect(httpPostMultipart).not.toHaveBeenCalled();
  expect(require('../lib/core/utils').requestWithAutoLogin).not.toHaveBeenCalled();
});

test('preflight is refreshed across writes and each app uses its own capability endpoint', async () => {
  mockClient.get.mockResolvedValueOnce(limits)
    .mockResolvedValue({ success: false, errorCode: 'CODE_WORKSPACE_DISABLED', errorMsg: 'disabled' });
  mockClient.postForm.mockResolvedValue({ success: true, content: { saved: true } });
  const api = createWorkspaceApi('APP_TEST');
  expect(await api.post('restoreDraft', {})).toEqual({ saved: true });
  await expect(api.post('restoreDraft', {})).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DISABLED' });
  await expect(createWorkspaceApi('APP_OTHER').post('restoreDraft', {})).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DISABLED' });
  expect(mockClient.postForm).toHaveBeenCalledTimes(1);
  expect(mockClient.get.mock.calls.map(call => call[0])).toEqual([
    '/dingtalk/web/APP_TEST/query/codeWorkspace/limits.json',
    '/dingtalk/web/APP_TEST/query/codeWorkspace/limits.json',
    '/dingtalk/web/APP_OTHER/query/codeWorkspace/limits.json',
  ]);
});

test('a server rejection after successful preflight is preserved', async () => {
  mockClient.get.mockResolvedValue(limits);
  mockClient.postForm.mockResolvedValue({ success: false, errorCode: 'CODE_WORKSPACE_DISABLED', errorMsg: 'disabled during write' });
  await expect(createWorkspaceApi('APP_TEST').post('restoreDraft', {})).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DISABLED' });
  expect(mockClient.postForm).toHaveBeenCalledTimes(1);
});

test.each([
  [{ appType: 'APP_TEST', testEnvironmentEnabled: 'n', config: {} }, 'CODE_WORKSPACE_TEST_ENVIRONMENT_REQUIRED'],
  [{ appType: 'APP_TEST', testEnvironmentEnabled: 'n', config: { TEST_ENVIRONMENT_ENABLED: 'n' } }, 'CODE_WORKSPACE_TEST_ENVIRONMENT_REQUIRED'],
  [{ appType: 'APP_TEST', inTestEnvironment: true }, 'APP_SETTINGS_READ_FAILED'],
  [{ appType: 'APP_TEST', testEnvironmentEnabled: 'unknown' }, 'APP_SETTINGS_READ_FAILED'],
  [{ appType: 'APP_OTHER', testEnvironmentEnabled: 'y' }, 'APP_SETTINGS_READ_FAILED'],
])('start-test fails closed for settings %j', async (content, code) => {
  mockClient.get.mockResolvedValue({ success: true, content });
  await expect(createWorkspaceApi('APP_TEST').requireTestEnvironment()).rejects.toMatchObject({ code });
  expect(mockClient.postForm).not.toHaveBeenCalled();
});

test('start-test reads fresh settings for the target app on each attempt', async () => {
  const api = createWorkspaceApi('APP_TEST');
  mockClient.get.mockResolvedValueOnce({ success: true, content: { appType: 'APP_TEST', testEnvironmentEnabled: 'y' } })
    .mockResolvedValueOnce({ success: false });
  await expect(api.requireTestEnvironment()).resolves.toBeUndefined();
  expect(mockClient.get).toHaveBeenCalledWith('/APP_TEST/query/app/getAppIncludingAecpInfo.json', { appKey: 'APP_TEST' });
  await expect(api.requireTestEnvironment()).rejects.toMatchObject({ code: 'APP_SETTINGS_READ_FAILED' });
});
