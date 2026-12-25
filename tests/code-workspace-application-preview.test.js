'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { initWorkspace } = require('../lib/code-workspace/local');
const { buildWorkspace } = require('../lib/code-workspace/build');
const { collectFiles, readRecipe, describe, writeState, readState } = require('../lib/code-workspace/files');
const { buildIdentity } = require('../lib/code-workspace/build-identity');
const { execute, parseArgs } = require('../lib/code-workspace');

let directory, options;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'app-preview-'));
  options = { appType: 'APP_PREVIEW', directory: path.join(directory, 'app') };
  initWorkspace(options);
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

function savedBase() {
  const files = collectFiles(options.directory), recipe = readRecipe(options.directory, files);
  writeState(options.directory, { appType: options.appType, workspaceId: 'W1', sourceSnapshotId: 'S1', revision: 1,
    files: describe(files), recipe, sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: 'b'.repeat(64) });
}
test('compatibility preview confirmation is read-only in both execution and permission metadata', async () => {
  const f = await applicationFixture();
  const before = readState(options.directory, options.appType);
  for (const method of ['post', 'version', 'multipart', 'enterTest']) { f.api[method].mockClear(); }
  await expect(execute({ ...options, action: 'confirm-preview', 'preview-id': f.preview.previewId,
    'source-digest': f.preview.sourceDigest }, f.api)).resolves.toEqual({ previewId: 'V1', sourceMatches: true });
  for (const method of ['post', 'version', 'multipart', 'enterTest']) { expect(f.api[method]).not.toHaveBeenCalled(); }
  expect(readState(options.directory, options.appType)).toEqual(before);
  const entry = require('../lib/core/command-manifest').flattenCommandManifest().find(item => item.id === 'code-workspace');
  expect(entry.permission.read_actions).toContain('confirm-preview');
});

test('application preview reuses saved draft resources and registered bytes without preview storage or expiry', async () => {
  const f = await applicationFixture();
  expect(f.preview.url).toBe('https://example.test/APP_PREVIEW/code-preview/V1');
  expect(f.preview.sourceDraftSaved).toBe(true);
  expect(f.preview.applicationSaved).toBe(false);
  expect(f.preview).not.toHaveProperty('expiresAt');
  const create = f.api.post.mock.calls.find(([action]) => action === 'createPreview');
  const metadata = JSON.parse(create[1].metadata);
  expect(metadata).toMatchObject({ workspaceId: 'W1', sourceSnapshotId: 'S2', saveContext: { appVersion: 'V1' } });
  expect(metadata).not.toHaveProperty('files');
  expect(metadata).not.toHaveProperty('sources');
  expect(metadata).not.toHaveProperty('manifest');
  expect(f.api.version.mock.calls.some(([action]) => action === 'saveApplicationCode')).toBe(false);
});

test('changed source cannot reuse a previously previewed build or confirm it for saving', async () => {
  savedBase(); await buildWorkspace(options);
  const before = buildIdentity(collectFiles(options.directory), readRecipe(options.directory, collectFiles(options.directory)));
  fs.appendFileSync(path.join(options.directory, 'src/pages/home.jsx'), '\n// changed');
  const api = { multipart: jest.fn(), post: jest.fn(), get: jest.fn() };
  await expect(execute({ ...options, action: 'app-preview', 'base-version': 'V1' }, api)).rejects.toThrow(/Build the current source/);
  await expect(execute({ ...options, action: 'save-preview', 'preview-id': 'a'.repeat(32), 'source-digest': before.sourceDigest }, api)).rejects.toThrow(/Source changed/);
  expect(api.post).not.toHaveBeenCalled(); expect(api.multipart).not.toHaveBeenCalled();
});
test('the theme guard sees a Provider imported through a shared module and rejects hooks above it', async () => {
  fs.writeFileSync(path.join(options.directory, 'src/theme.jsx'), `import React from 'react';
    const CanvasThemeContext = React.createContext({});
    export function useCanvasThemeContext(){return React.useContext(CanvasThemeContext);}
    export function CanvasThemeProvider({children}){return <CanvasThemeContext.Provider value={{}}>{children}</CanvasThemeContext.Provider>;}`);
  const entry = path.join(options.directory, 'src/pages/home.jsx');
  fs.writeFileSync(entry, `import React from 'react'; import {CanvasThemeProvider,useCanvasThemeContext} from '../theme';
    function PageContent(){const theme=useCanvasThemeContext(); return <main/>;}
    export default function Home(){return <CanvasThemeProvider><PageContent/></CanvasThemeProvider>;}`);
  await expect(buildWorkspace(options)).resolves.toMatchObject({ compilationVerified: true });
  fs.writeFileSync(entry, `import React from 'react'; import {CanvasThemeProvider,useCanvasThemeContext} from '../theme';
    export default function Home(){const theme=useCanvasThemeContext(); return <CanvasThemeProvider><main/></CanvasThemeProvider>;}`);
  await expect(buildWorkspace(options)).rejects.toMatchObject({ code: 'OPENYIDA_CANVAS_THEME_PROVIDER_INVALID',
    errors: [{ location: { file: 'src/pages/home.jsx', line: 2 } }] });
});
test('independent preview CLI options remain separate from local standalone preview', () => {
  expect(parseArgs(['app-preview', 'APP_PREVIEW', options.directory, '--base-version', 'V1']).action).toBe('app-preview');
  expect(() => parseArgs(['preview', 'APP_PREVIEW', options.directory, '--base-version', 'V1'])).toThrow();
});

/** Real CLI push/register/build code against a stateful service fixture, with bytes checked at registration. */
async function applicationFixture(mode = 'APP_DRAFT', initialize = true) {
  savedBase();
  fs.appendFileSync(path.join(options.directory, 'src/pages/home.jsx'), '\n// edited before preview');
  const built = await buildWorkspace(options);
  const identity = buildIdentity(collectFiles(options.directory), readRecipe(options.directory, collectFiles(options.directory)));
  let head = { ...readState(options.directory, options.appType) }, record, saved;
  const failures = { registration: false, response: false };
  const api = { baseUrl: 'https://example.test',
    enterTest: jest.fn(),
    get: jest.fn(async action => action === 'previewContext' ? record : head),
    post: jest.fn(async (action, fields) => {
      expect(action).toBe('createPreview');
      const input = JSON.parse(fields.metadata);
      record = { ...input, previewId: input.saveContext.appVersion, baseVersion: input.saveContext.appVersion,
        sourceDigest: identity.sourceDigest, appType: options.appType,
        pageEntries: { 'FORM-HOME': { canvas: 'home' } } };
      return record;
    }),
    multipart: jest.fn(async (action, fields, uploads) => {
      if (action === 'savePatch') {
        head = { ...head, sourceSnapshotId: 'S2', revision: 2, files: describe(collectFiles(options.directory)) };
        return head;
      }
      expect(action).toBe('registerBuild');
      if (failures.registration) {throw Error('registration unavailable');}
      const manifest = JSON.parse(uploads.runtimeManifest.content);
      for (let i = 0; i < fields.path.length; i++) {expect(uploads.files[i].content.equals(built.artifacts[fields.path[i]])).toBe(true);}
      return { workspaceId: head.workspaceId, sourceSnapshotId: head.sourceSnapshotId, buildId: manifest.buildId };
    }),
    version: jest.fn(async (action, input) => {
      if (action === 'prepareWorkspaceSave') {return { mode, appVersion: 'V1', onlineVersion: 'V0' };}
      if (action === 'getApplicationCodeDraft') {return saved;}
      if (action === 'saveApplicationCode') {
        saved = { mode, appVersion: 'V1', onlineVersion: mode === 'TEST' ? 'V0' : 'V1', effective: mode !== 'TEST', status: mode === 'TEST' ? 'TEST_SAVED' : 'APP_DRAFT_SAVED',
          codeWorkspaceDraftVersion: 'V1', workspaceId: 'W1', sourceSnapshotId: input.sourceSnapshotId,
          codeWorkspaceBuildId: input.codeWorkspaceBuildId, codeWorkspacePublishId: 'fixed-publish' };
        if (failures.response) {throw Error('response lost after commit');}
        return saved;
      }
      if (action === 'publishDraft') { expect(input.codeWorkspaceBuildId).toBe(saved.codeWorkspaceBuildId); return 'V1'; }
      if (action === 'listVersions') {return [{ version: 'V1', status: 'ONLINE' }];}
      throw Error('Unexpected version action: ' + action);
    }),
  };
  const create = () => execute({ ...options, action: 'app-preview' }, api);
  const preview = initialize ? await create() : undefined;
  const save = () => execute({ ...options, action: 'save-preview', 'preview-id': record.previewId,
    'source-digest': identity.sourceDigest }, api);
  return { api, save, create, preview, failures };
}

test.each(['APP_DRAFT', 'TEST'])('preview/save/publish uses the confirmed bytes in %s without enabling testing', async mode => {
  const f = await applicationFixture(mode);
  const saved = await f.save();
  expect(saved).toMatchObject({ applicationSaved: true, sourceDraftSaved: true, published: mode !== 'TEST', effective: mode !== 'TEST', mode });
  expect(f.api.version.mock.calls.some(([action]) => action === 'publishDraft')).toBe(false);
  expect(f.api.enterTest).not.toHaveBeenCalled();
  const published = await execute({ appType: options.appType, action: 'publish-application' }, f.api);
  expect(published).toMatchObject({ published: true, publicationReadbackVerified: true, runtimeVerified: false });
  expect(f.api.version.mock.calls.filter(([action]) => action === 'publishDraft')).toHaveLength(mode === 'TEST' ? 1 : 0);
  expect(f.api.version.mock.calls.some(([action]) => action === 'createTestVersion')).toBe(false);
});
test('preview guide commands match the CLI and stop before applying the preview', () => {
  const guide = fs.readFileSync(path.join(__dirname, '../yida-skills/skills/yida-code-workspace/references/preview.md'), 'utf8');
  const actions = guide.split('\n').filter(line => line.startsWith('openyida code-workspace '))
    .map(line => parseArgs(line.split(' ').slice(2)).action);
  expect(actions).toEqual(['build', 'app-preview', 'save-preview']);
  expect(guide.split('openyida code-workspace save-preview')[0]).toContain('applicationSaved=false');
  expect(guide).toContain('TEST_SAVED');
  expect(guide).toContain('effective=false');
});

test('new local projects explain how to establish a revision before preview', async () => {
  await expect(execute({ ...options, action: 'app-preview' }, {})).rejects.toThrow('--expected-revision 0');
});

test.each([
  ['bindings', '{'],
  ['bindings', 'null'],
  ['bindings', '{"FORM-A":{"canvas":"unknown"}}'],
  ['schema-patches', '[]'],
  ['schema-patches', '{"FORM-A":{"pages":[]}}'],
  ['schema-patches', '{"FORM-PREVIEW-new":{"pages":{}}}'],
])('invalid --%s fails before any draft or upload (%s)', async (key, json) => {
  const f = await applicationFixture('APP_DRAFT', false);
  const file = path.join(options.directory, '.openyida', 'input.json');
  fs.writeFileSync(file, json);
  await expect(execute({ ...options, action: 'app-preview', [key]: file }, f.api))
    .rejects.toThrow('--' + key);
  for (const method of ['version', 'multipart', 'post']) { expect(f.api[method]).not.toHaveBeenCalled(); }
});

test('preview forwards validated page mappings without applying them', async () => {
  const f = await applicationFixture('TEST', false);
  const bindings = { 'FORM-HOME': { canvas: 'home' } };
  const temporaryPages = { 'FORM-PREVIEW-new': { pages: [{ componentsTree: [] }] } };
  const input = { ...options, action: 'app-preview' };
  for (const [key, value] of Object.entries({ bindings, 'schema-patches': temporaryPages })) {
    input[key] = path.join(options.directory, '.openyida', key + '.json');
    fs.writeFileSync(input[key], JSON.stringify(value));
  }
  await expect(execute(input, f.api)).resolves.toMatchObject({ applicationSaved: false, published: false });
  expect(JSON.parse(f.api.post.mock.calls[0][1].metadata)).toMatchObject({ bindings, temporaryPages });
});

test('failed preview registration can resume the staged source without recompiling', async () => {
  const f = await applicationFixture('APP_DRAFT', false);
  f.failures.registration = true;
  await expect(f.create()).rejects.toThrow('registration unavailable');
  expect(readState(options.directory, options.appType).sourceSnapshotId).toBe('S2');
  f.failures.registration = false;
  await f.create();
  f.failures.registration = true;
  await expect(f.save()).resolves.toMatchObject({ applicationSaved: true });
  expect(f.api.multipart.mock.calls.filter(([action]) => action === 'savePatch')).toHaveLength(1);
  expect(f.api.post.mock.calls.some(([action]) => action === 'confirmPreview')).toBe(false);
});
test('another staged build cannot be applied through a previous preview receipt', async () => {
  const f = await applicationFixture();
  const read = f.api.get.getMockImplementation();
  f.api.get.mockImplementation((action, input) => action === 'previewContext'
    ? { sourceSnapshotId: 'S2', buildId: 'another-build' } : read(action, input));
  await expect(f.save()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_SAVE_CONTEXT_CHANGED' });
  expect(f.api.version.mock.calls.some(([action]) => action === 'saveApplicationCode')).toBe(false);
});

test('lost binding response is recovered by fixed-reference readback without another write', async () => {
  const f = await applicationFixture(); f.failures.response = true;
  await expect(f.save()).resolves.toMatchObject({ applicationSaved: true });
  expect(f.api.version.mock.calls.filter(([action]) => action === 'saveApplicationCode')).toHaveLength(1);
});

test.each([
  ['save mode', { mode: 'TEST', status: 'TEST_SAVED', effective: false }],
  ['application version', { appVersion: 'V2', codeWorkspaceDraftVersion: 'V2' }],
  ['workspace', { workspaceId: 'another-workspace' }],
  ['source snapshot', { sourceSnapshotId: 'another-source' }],
  ['build', { codeWorkspaceBuildId: 'another-build' }],
])('a mismatched %s in the save response cannot be hidden by a later matching readback', async (_name, changed) => {
  const f = await applicationFixture();
  const state = readState(options.directory, options.appType);
  const version = f.api.version.getMockImplementation();
  f.api.version.mockImplementation(async (action, input) => {
    const value = await version(action, input);
    // Persist the requested result, but simulate a response from another save.
    return action === 'saveApplicationCode' ? { ...value, ...changed } : value;
  });
  await expect(f.save()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH' });
  expect(f.api.version.mock.calls.filter(([action]) => action === 'saveApplicationCode')).toHaveLength(1);
  expect(f.api.version.mock.calls.some(([action]) => action === 'getApplicationCodeDraft')).toBe(false);
  expect(readState(options.directory, options.appType)).toEqual(state);
});

test('a direct save fails readback when the effective online version differs from its receipt', async () => {
  const f = await applicationFixture();
  const version = f.api.version.getMockImplementation();
  f.api.version.mockImplementation((action, input) => action === 'listVersions'
    ? [{version:'V0',status:'ONLINE'}] : version(action,input));
  await expect(f.save()).rejects.toMatchObject({code:'CODE_WORKSPACE_READBACK_FAILED'});
});
