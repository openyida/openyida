'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const qs = require('querystring');
const { zipSync } = require('fflate');
// esbuild caches its service cwd at module load; capture the real worker cwd before per-test mocks.
const compiler = require('esbuild');

jest.mock('../lib/core/utils', () => ({ httpGet: jest.fn(), httpPost: jest.fn(), requestWithAutoLogin: jest.fn((fn, auth) => fn(auth)) }));
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn(() => ({ baseUrl: 'https://example.test', authMode: 'token', corpId: 'dingTEST', userId: 'user1' })),
  isTokenAuthRef: () => true, isAuthRefReady: () => true,
  createYidaClient: jest.fn(({ authRef }) => ({ get: (url, params) => require('../lib/core/utils').httpGet(authRef.baseUrl, url, params) })) }));
jest.mock('../lib/app/form-navigation', () => ({ fetchFormPageList: jest.fn() }));
jest.mock('../lib/code-workspace/api', () => ({ ...jest.requireActual('../lib/code-workspace/api'), createWorkspaceApi: jest.fn() }));
jest.mock('../lib/core/chalk', () => ({ c: {}, ...Object.fromEntries(['banner', 'step', 'label', 'success', 'fail', 'warn', 'info', 'result', 'usage', 'hint', 'listItem'].map(key => [key, jest.fn()])) }));

const utils = require('../lib/core/utils');
const { fetchFormPageList } = require('../lib/app/form-navigation');
const { createWorkspaceApi } = require('../lib/code-workspace/api');
const { initWorkspace } = require('../lib/code-workspace/local');
const { collectFiles, describe, sha256 } = require('../lib/code-workspace/files');
const { applyModuleChanges } = require('../lib/code-workspace/modules');
const { run: exportApp } = require('../lib/app/export-app');
const { run: importApp } = require('../lib/app/import-app');
const { digest } = require('../lib/code-workspace/portable');

let root, file, files, sourceHead, targetHead, sourceSchema, targetSchema, targetApi, log, cwd, themeMode;
beforeEach(() => {
  jest.clearAllMocks();
  themeMode = 'modern';
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-portable-cli-'));
  file = path.join(root, 'export.json');
  cwd = jest.spyOn(process, 'cwd').mockReturnValue(root);
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const { recipe } = initWorkspace({ appType: 'APP_OLD', directory: path.join(root, 'source') });
  const frozen = { ...recipe }; delete frozen.entries;
  files = collectFiles(path.join(root, 'source'));
  files['src/pages/home.jsx'] = Buffer.from('export default()=>"APP_OLD /FORM-OLD";');
  sourceHead = { workspaceId: 'OLD_WORKSPACE', sourceSnapshotId: 'OLD_SNAPSHOT', revision: 3, files: describe(files), modules: [],
    sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: sha256(Buffer.from(JSON.stringify(frozen))) };
  sourceSchema = { pages: [{ componentsTree: [{ componentName: 'YidaCodeCanvas', id: 'canvas', props: {
    codeBundle: { version: '2', workspaceId: 'OLD_WORKSPACE', entryId: 'home', buildId: 'OLD_BUILD' },
  } }] }] };
  targetHead = null; targetSchema = { pages: [] };
  fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-OLD', formName: 'Home', formType: 'display' }]);
  utils.httpGet.mockImplementation(async (_base, url) => {
    if (url.endsWith('/getAppIncludingAecpInfo.json')) {
      return { success: true, content: { appType: 'APP_NEW', corpId: 'dingTEST', agentAppType: 'local',
        config: { CREATED_WITH_MODERN_THEME: themeMode === 'modern' ? 'y' : 'n' } } };
    }
    if (url.endsWith('/getAppRuntimeContext.json')) {
      return { success: true, content: { appType: 'APP_NEW', corpId: 'dingTEST', agentAppType: 'local',
        appThemeEnable: themeMode === 'modern' ? 'y' : 'n', appThemeMode: themeMode } };
    }
    return { success: true, content: {
      ...(url.includes('APP_OLD') ? sourceSchema : targetSchema), gmtModified: 42,
    } };
  });
  utils.httpPost.mockImplementation(async (_base, url, body) => {
    if (url.includes('registerApp')) { return { success: true, content: 'APP_NEW' }; }
    if (url.includes('saveFormSchemaInfo')) { return { success: true, content: 'FORM-NEW' }; }
    targetSchema = JSON.parse(qs.parse(body).content); return { success: true };
  });
  targetApi = { get: jest.fn(async action => action === 'limits' ? { maxSourceFileCount: 1000, maxSourceSnapshotBytes: 64 * 1024 * 1024 } : targetHead),
    multipart: jest.fn(async (action, fields, body) => {
      if (action === 'registerBuild') { return { ...targetHead, buildId: JSON.parse(body.runtimeManifest.content).buildId }; }
      const saved = Object.fromEntries(fields.path.map((name, index) => [name, body.files[index].content]));
      const modules = applyModuleChanges([], JSON.parse(fields.moduleChanges || '[]'), 'NEW_WORKSPACE', 0, saved);
      targetHead = { workspaceId: 'NEW_WORKSPACE', sourceSnapshotId: 'NEW_SNAPSHOT', revision: 1,
        files: describe(saved), modules: modules.modules, createdModuleIds: modules.createdModuleIds };
      return targetHead;
    }) };
  createWorkspaceApi.mockImplementation(appType => appType === 'APP_NEW' ? targetApi : {
    get: async () => sourceHead,
    downloadArchive: async () => {
      const { entries: currentEntries, ...currentRecipe } = JSON.parse(files['project.json'].toString('utf8'));
      return zipSync({ 'workspace.json': Buffer.from(JSON.stringify({ ...sourceHead, formatVersion: 1, buildRecipe: currentRecipe, entries: currentEntries })),
        ...Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['files/' + name, bytes])) });
    },
  });
});
afterEach(async () => {
  cwd.mockRestore(); log.mockRestore();
  await compiler.stop();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test.each(['modern', 'legacy'])('export/import with %s theme recreates source/build and binds new IDs through the real command paths', async mode => {
  themeMode = mode;
  await exportApp(['APP_OLD', file]);
  expect(JSON.parse(fs.readFileSync(file)).version).toBe('2.0');
  await importApp([file, 'Imported', '--theme-mode', mode]).catch(error => {
    error.message += '\n' + fs.readFileSync(path.join(root, 'yida-migration-report.json'), 'utf8'); throw error;
  });
  expect(targetSchema.pages[0].componentsTree[0].props.codeBundle).toEqual({ version: '2', workspaceId: 'NEW_WORKSPACE', entryId: 'home' });
  const report = JSON.parse(fs.readFileSync(path.join(root, 'yida-migration-report.json')));
  expect(report).toMatchObject({ status: 'complete', themeMode: mode,
    themeVerification: { verified: true, appThemeMode: mode },
    runtimeContextVerification: { verified: true, themeCapability: mode },
    workspace: { status: 'registered', sourceReadbackVerified: true, published: false },
    forms: [{ oldFormUuid: 'FORM-OLD', newFormUuid: 'FORM-NEW', readbackVerified: true }] });
  expect(targetApi.multipart.mock.calls.map(call => call[0])).toEqual(['saveDraft', 'registerBuild']);
  expect(targetApi.multipart.mock.calls[0][2].files.some(item => item.content.toString().includes('APP_NEW /FORM-NEW'))).toBe(true);
  expect(utils.httpPost.mock.calls.some(call => call[1].includes('publish'))).toBe(false);
  const registration = utils.httpPost.mock.calls.find(call => call[1].includes('registerApp'));
  expect(qs.parse(registration[2]).createWithModernTheme).toBe(mode === 'modern' ? 'y' : 'n');
});

test('workspace import requires the explicit theme choice before allocating resources', async () => {
  await exportApp(['APP_OLD', file]);
  await expect(importApp([file, '--json'])).rejects.toMatchObject({ code: 'IMPORT_THEME_CHOICE_REQUIRED' });
  expect(utils.httpPost).not.toHaveBeenCalled();
  expect(targetApi.multipart).not.toHaveBeenCalled();
});

test('workspace import verifies the target theme before saving sources or binding pages', async () => {
  await exportApp(['APP_OLD', file]);
  // The server fixture reports modern; an explicitly retained legacy mode must fail verification.
  await expect(importApp([file, '--theme-mode', 'legacy'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE',
    details: { causeCode: 'APP_THEME_MISMATCH', targetAppType: 'APP_NEW', retryCreate: false } });
  expect(utils.httpPost.mock.calls.map(call => call[1])).toEqual(['/query/app/registerApp.json']);
  expect(targetApi.multipart).not.toHaveBeenCalled();
});

test('unsupported source compilation is rejected before creating any target resource', async () => {
  await exportApp(['APP_OLD', file]);
  const data = JSON.parse(fs.readFileSync(file));
  const bad = Buffer.from('import "unknown-library";export default()=>null;');
  data.workspace.files['src/pages/home.jsx'] = { size: bad.length, sha256: sha256(bad), content: bad.toString('base64') };
  const payload = { ...data.workspace }; delete payload.sha256; data.workspace.sha256 = digest(payload);
  fs.writeFileSync(file, JSON.stringify(data));
  await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toThrow('unknown-library');
  expect(utils.httpPost).not.toHaveBeenCalled();
});

test('a complete workspace package still requires a theme choice before authentication or target writes', async () => {
  await exportApp(['APP_OLD', file]);
  const { createAuthRef } = require('../lib/core/yida-client');
  createAuthRef.mockClear();
  await expect(importApp([file, '--json'])).rejects.toMatchObject({ code: 'IMPORT_THEME_CHOICE_REQUIRED' });
  expect(createAuthRef).not.toHaveBeenCalled();
  expect(utils.httpPost).not.toHaveBeenCalled();
  expect(targetApi.multipart).not.toHaveBeenCalled();
  expect(fs.existsSync(path.join(root, 'yida-migration-report.json'))).toBe(false);
});

test('theme readback mismatch retains the created app and blocks workspace upload and blind retry', async () => {
  await exportApp(['APP_OLD', file]);
  themeMode = 'legacy';
  await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({
    code: 'IMPORT_PARTIAL_FAILURE', details: { causeCode: 'APP_THEME_NOT_MODERN', targetAppType: 'APP_NEW' },
  });
  expect(JSON.parse(fs.readFileSync(path.join(root, 'yida-migration-report.json'))))
    .toMatchObject({ status: 'app_theme_unverified', targetAppType: 'APP_NEW' });
  expect(targetApi.multipart).not.toHaveBeenCalled();
  expect(utils.httpPost.mock.calls.map(call => call[1])).toEqual(['/query/app/registerApp.json']);
  await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
  expect(utils.httpPost).toHaveBeenCalledTimes(1);
});

test.each(['CODE_WORKSPACE_DISABLED', 'ECONNRESET'])(
  'workspace capability failure %s stops import before allocating pages and preserves the target app ID', async code => {
    await exportApp(['APP_OLD', file]);
    targetApi.get.mockRejectedValue(Object.assign(new Error('capability unavailable'), { code }));
    await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({
      code: 'IMPORT_PARTIAL_FAILURE', details: { causeCode: code, targetAppType: 'APP_NEW', retrySafe: false },
    });
    const report = JSON.parse(fs.readFileSync(path.join(root, 'yida-migration-report.json')));
    expect(report).toMatchObject({ status: 'partial', targetAppType: 'APP_NEW', workspace: { status: 'failed', errorCode: code } });
    expect(report.forms.every(form => form.status === 'pending' && form.newFormUuid === null)).toBe(true);
    expect(targetApi.multipart).not.toHaveBeenCalled();
    expect(utils.httpPost.mock.calls.map(call => call[1])).toEqual(['/query/app/registerApp.json']);
    await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
    expect(utils.httpPost).toHaveBeenCalledTimes(1);
  });

test('registration failure retains target IDs and workspace progress; no page binding or duplicate retry', async () => {
  await exportApp(['APP_OLD', file]);
  const normal = targetApi.multipart.getMockImplementation();
  targetApi.multipart.mockImplementation(async (...args) => {
    if (args[0] === 'registerBuild') { throw new Error('registration failed'); }
    return normal(...args);
  });
  await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_PARTIAL_FAILURE' });
  const report = JSON.parse(fs.readFileSync(path.join(root, 'yida-migration-report.json')));
  expect(report).toMatchObject({ status: 'partial', targetAppType: 'APP_NEW', workspace: { status: 'failed', workspaceId: 'NEW_WORKSPACE' } });
  expect(targetSchema).toEqual({ pages: [] });
  const count = utils.httpPost.mock.calls.length;
  await expect(importApp([file, '--theme-mode', 'modern'])).rejects.toMatchObject({ code: 'IMPORT_RECOVERY_REQUIRED' });
  expect(utils.httpPost.mock.calls.length).toBe(count);
});

test('explicit source-only export/import saves an empty-entry workspace without inventing a build or page', async () => {
  const config = JSON.parse(files['project.json']); config.entries = {};
  files['project.json'] = Buffer.from(JSON.stringify(config)); sourceHead.files = describe(files);
  fetchFormPageList.mockResolvedValue([]);
  await exportApp(['APP_OLD', file, '--with-workspace']);
  await importApp([file, 'Source only', '--theme-mode', 'modern']);
  const report = JSON.parse(fs.readFileSync(path.join(root, 'yida-migration-report.json')));
  expect(report).toMatchObject({ status: 'complete', forms: [], workspace: { status: 'source_saved', sourceReadbackVerified: true } });
  expect(targetApi.multipart.mock.calls.map(call => call[0])).toEqual(['saveDraft']);
  expect(utils.httpPost.mock.calls.map(call => call[1])).toEqual(['/query/app/registerApp.json']);
});
