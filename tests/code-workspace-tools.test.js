'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { initWorkspace, previewWorkspace } = require('../lib/code-workspace/local');
const { buildWorkspace, buildOptions, runtimeModules, runtimeOutputPath } = require('../lib/code-workspace/build');
const { collectFiles, describe, writeState, sha256 } = require('../lib/code-workspace/files');
const { inspectWorkspace, verifyWorkspace } = require('../lib/code-workspace/inspect');
const { diagnoseWorkspace } = require('../lib/code-workspace/authoring');
const { assertSinglePageWritable } = require('../lib/app/workspace-page-guard');
const { preflightPackage } = require('../lib/app/import-app').__test__;
const { execute, parseArgs } = require('../lib/code-workspace');

let root, options;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-tools-'));
  options = { appType: 'APP_TEST', directory: path.join(root, 'project') };
  initWorkspace(options);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function source(name, content) {
  const file = path.join(options.directory, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content);
}
test('init and build work offline, retain relative imports/CSS and keep dependencies external', async () => {
  source('src/chart.jsx', "import React from 'react';import echarts from 'echarts';export default()=> <span>{echarts.version}</span>;");
  source('src/pages/home.jsx', "import React from 'react';import Chart from '../chart';import './home.css';export default()=> <Chart/>;");
  const built = await buildWorkspace(options);
  expect(built.registerable).toBe(false);
  expect(built.entries.home.importedModules).toEqual(['react', 'react-dom', 'echarts']);
  expect(built.entries.home.cssFiles).toHaveLength(1);
  const sandbox = { window: { React: { createElement: (type, props, ...children) => ({ type, props, children }) }, echarts: { version: '5.6.0' } } };
  vm.runInNewContext(built.artifacts['entries/home.js'].toString(), sandbox);
  const Home = sandbox.YidaComp.default;
  const chart = Home();
  expect(chart.type().children).toEqual(['5.6.0']);
  expect(fs.existsSync(path.join(built.buildDirectory, 'runtime.manifest.json'))).toBe(false);
});
test('explicit imports use the browser loaders for uppercase source, JSON and CSS extensions', async () => {
  source('src/label.MJS', 'export default value => value.toUpperCase();');
  source('src/title.JSON', '{"text":"workspace"}');
  source('src/pages/theme.CSS', '.title{color:var(--color-brand1-6,blue)}');
  source('src/pages/home.jsx', "import label from '../label.MJS';import title from '../title.JSON';import './theme.CSS';export default()=>label(title.text);");
  const built = await buildWorkspace(options);
  expect(built.entries.home.cssFiles).toEqual(['entries/home.css']);
  expect(built.artifacts['entries/home.css'].toString()).toContain('var(--color-brand1-6,blue)');
  const sandbox = {};
  vm.runInNewContext(built.artifacts['entries/home.js'].toString(), sandbox);
  expect(sandbox.YidaComp.default()).toBe('WORKSPACE');
});
test.each(['SCSS', 'SASS', 'LESS', 'MDX'])('uppercase %s files retain the browser unsupported-type guard', async extension => {
  source('src/pages/home.jsx', `import './theme.${extension}';export default()=>null;`);
  source(`src/pages/theme.${extension}`, 'body{}');
  await expect(buildWorkspace(options)).rejects.toThrow('Unsupported workspace file');
});
test('exact saved sources produce a registerable manifest consumed by the existing register action', async () => {
  const state = { appType: options.appType, workspaceId: 'workspace', sourceSnapshotId: 'snapshot', revision: 1,
    sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: 'b'.repeat(64), files: describe(collectFiles(options.directory)) };
  writeState(options.directory, state);
  const built = await buildWorkspace(options);
  expect(built.registerable).toBe(true);
  expect(await buildWorkspace(options)).toMatchObject({ buildId: built.buildId, registerable: true });
  const multipart = jest.fn(async () => ({ workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId, buildId: built.buildId }));
  const result = await execute({ ...options, action: 'register', 'build-dir': built.buildDirectory }, { multipart });
  expect(result.buildId).toBe(built.buildId);
  expect(multipart).toHaveBeenCalledTimes(1);
  source('src/pages/home.jsx', 'export default ()=>null;');
  expect((await buildWorkspace(options)).registerable).toBe(false);
});
test('shared imports carry shared runtime dependencies to every entry', async () => {
  const file = path.join(options.directory, 'project.json');
  const recipe = JSON.parse(fs.readFileSync(file)); recipe.toolchainRef = recipe.toolchainRef.replace('/iife-v1', '/shared-iife-v1');
  recipe.entries.other = 'src/pages/other.jsx'; fs.writeFileSync(file, JSON.stringify(recipe));
  source('src/shared/index.ts', "import echarts from 'echarts';export const version=echarts.version;");
  for (const name of ['home', 'other']) { source(`src/pages/${name}.jsx`, "import {version} from '../shared';export default()=>version;"); }
  const built = await buildWorkspace(options);
  expect(built.entries.home.importedModules).toContain('echarts');
  expect(built.entries.other.importedModules).toContain('echarts');
  expect(built.entries.home.runtimeFiles[0]).toBe('shared/application.js');
});
test('explicit output accepts OS temporary-directory aliases but refuses output-owned symlinks', async () => {
  const output = path.join(root, 'output');
  const built = await buildWorkspace({ ...options, 'build-dir': output });
  expect(built.buildDirectory).toBe(path.join(fs.realpathSync(root), 'output'));
  if (process.platform !== 'win32') {
    const linked = path.join(root, 'linked'); fs.symlinkSync(output, linked, 'dir');
    await expect(buildWorkspace({ ...options, 'build-dir': linked })).rejects.toThrow('symbolic link');
  }
});
test('unknown imports, missing files and frozen compiler mismatch fail without remote requests', async () => {
  source('src/pages/home.jsx', "import 'unapproved-library';export default()=>null;");
  await expect(buildWorkspace(options)).rejects.toThrow('unapproved-library');
  source('src/pages/home.jsx', "import './missing';export default()=>null;");
  await expect(buildWorkspace(options)).rejects.toThrow('Missing workspace import');
  const file = path.join(options.directory, 'project.json');
  const recipe = JSON.parse(fs.readFileSync(file)); recipe.toolchainRef = 'unknown'; fs.writeFileSync(file, JSON.stringify(recipe));
  await expect(buildWorkspace(options)).rejects.toThrow('compiler/ABI');
  expect(runtimeModules(['echarts-wordcloud'])).toEqual(['echarts', 'echarts-wordcloud']);
  expect(runtimeOutputPath('C:\\application\\entries\\home.js', 'C:\\application', path.win32)).toBe('entries/home.js');
  expect(() => runtimeOutputPath('C:\\other\\escape.js', 'C:\\application', path.win32)).toThrow('Invalid runtime output');
});
test('compiler output uses a native absolute path for the manifest root', () => {
  const { outfile } = buildOptions({}, 'src/pages/home.jsx', 'entries/home.js', 'YidaComp', false);
  expect(path.isAbsolute(outfile)).toBe(true);
  if (process.platform === 'win32') { expect(outfile).toMatch(/^[A-Za-z]:\\/); }
  expect(runtimeOutputPath(outfile)).toBe('entries/home.js');
});
test('loopback preview exposes only compiled resources and validates HTTP host', async () => {
  const { server, result } = await previewWorkspace(options);
  const get = (url, headers = {}) => new Promise((resolve, reject) => http.get(url, { headers }, response => {
    const chunks = []; response.on('data', data => chunks.push(data)); response.on('end', () => resolve({ status: response.statusCode,
      headers: response.headers, text: Buffer.concat(chunks).toString() }));
  }).on('error', reject));
  try {
    const page = await get(result.url);
    expect(page.status).toBe(200); expect(page.text).toContain('react/18.3.1');
    expect(page.headers['content-security-policy']).toContain("connect-src 'none'");
    expect((await get(result.url + 'files/entries/home.js')).text).toContain('YidaComp');
    expect((await get(result.url + '.openyida/workspace.json')).status).toBe(404);
    expect((await get(result.url, { Host: 'other.example' })).status).toBe(403);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
test('doctor aggregates incomplete readbacks, does not enter test context, and marks runtime unverified', async () => {
  const api = { get: jest.fn(async action => { if (action === 'current') { return { sourceSnapshotId: 'new', revision: 2 }; }
    if (action === 'listModules') { return { sourceSnapshotId: 'old', appVersion: '1' }; } return {}; }),
  version: jest.fn(async action => { if (action === 'getPublishStatus') { throw new Error('unavailable'); } return {}; }) };
  const result = await inspectWorkspace(options, api);
  expect(result).toMatchObject({ remoteWritten: false, runtimeVerified: false, sourceDiffersFromOnline: true });
  expect(result.issues).toContain('READBACK_INCOMPLETE');
  expect(api.version.mock.calls.map(call => call[0])).toEqual(['getWorkspaceDraft', 'getPublishStatus']);
});
test('doctor and status inspect component-only drafts without requiring a page entry or writing remotely', async () => {
  const recipe = JSON.parse(fs.readFileSync(path.join(options.directory, 'project.json')));
  recipe.entries = {};
  source('project.json', JSON.stringify(recipe));
  source('src/shared/index.ts', 'export const greeting = "hello";');
  const head = { appType: options.appType, workspaceId: 'workspace', sourceSnapshotId: 'snapshot', revision: 1,
    sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: 'b'.repeat(64), files: describe(collectFiles(options.directory)) };
  writeState(options.directory, head);
  const api = { get: jest.fn(async action => action === 'current' ? head : {}),
    version: jest.fn(async () => ({})), migrationContext: jest.fn(async () => ({})),
    enterTest: jest.fn(), multipart: jest.fn() };
  expect((await execute({ ...options, action: 'check' }, api)).entries).toEqual({});
  for (const action of ['doctor', 'status']) {
    const result = await execute({ ...options, action }, api);
    expect(result.sections.local).toMatchObject({ available: true, value: { dirty: false,
      revisionMatches: true, sourceMatches: true, compilerCompatible: true } });
    expect(result.issues).toEqual([]);
    expect(result.remoteWritten).toBe(false);
  }
  source('src/shared/index.ts', 'export const greeting = "edited";');
  expect((await inspectWorkspace(options, api)).sections.local).toMatchObject({ available: true, value: { dirty: true } });
  expect(api.enterTest).not.toHaveBeenCalled();
  expect(api.multipart).not.toHaveBeenCalled();
  await expect(buildWorkspace(options)).rejects.toThrow('entries must map');
});
test('verify checks approved bytes and refuses corrupt resources before claiming runtime execution', async () => {
  const bytes = Buffer.from('var YidaComp = {};');
  const file = { path: 'entry.js', mediaType: 'application/javascript', audience: 'runtime', size: bytes.length, sha256: sha256(bytes) };
  const runtime = { mode: 'workspace', managed: true, availability: 'READY', runtimeAbi: 'yida-code-canvas/iife-v1',
    formUuid: 'FORM-A', canvasNodeId: 'canvas', workspaceId: 'w', sourceSnapshotId: 's', buildId: 'b', importedModules: ['react'],
    codeBundle: { version: '2', workspaceId: 'w', sourceSnapshotId: 's', buildId: 'b', entryId: 'home', runtimeFiles: [file], cssFiles: [], assetFiles: [] } };
  const api = { get: jest.fn(async () => runtime), downloadRuntime: jest.fn(async () => bytes) };
  const opts = { ...options, 'form-uuid': 'FORM-A', 'canvas-node-id': 'canvas' };
  expect(await verifyWorkspace(opts, api)).toMatchObject({ resourcesVerified: true, runtimeVerified: false });
  api.downloadRuntime.mockResolvedValue(Buffer.from('corrupt'));
  await expect(verifyWorkspace(opts, api)).rejects.toThrow('frozen snapshot');
  runtime.codeBundle.assetFiles.push(file);
  await expect(verifyWorkspace(opts, api)).rejects.toThrow('unavailable or mismatched');
});
test('managed-page guards inspect designer nodes without mistaking business props for bindings', () => {
  const node = { componentName: 'YidaCodeCanvas', props: { codeBundle: { version: '2', workspaceId: 'old', entryId: 'home' } } };
  const schema = { pages: [{ componentsTree: [{ componentName: 'Page', children: [node] }] }] };
  expect(() => assertSinglePageWritable(schema)).toThrow();
  expect(() => preflightPackage({ sourceAppType: 'APP_OLD', forms: [{ formUuid: 'FORM-A', schema }] })).toThrow();
  expect(() => assertSinglePageWritable({ pages: [{ componentsTree: [{ componentName: 'Other', props: { node } }] }] })).not.toThrow();
});
test('token diagnostics preserve authored tokens and fallbacks and flag explicit Canvas CSS variables', () => {
  const result = diagnoseWorkspace({ 'page.css': Buffer.from(':root{--local:blue}.page{color:var(--local);padding:var(--unknown);border-color:var(--custom, red)}'),
    'chart.jsx': Buffer.from("echarts.setOption({color:'var(--color-brand1-6)'})") });
  expect(result.map(item => item.code)).toEqual(['GLOBAL_THEME_OVERRIDE', 'UNKNOWN_THEME_TOKEN', 'CANVAS_CSS_VARIABLE']);
});
test('new actions validate unrelated flags before any side effects', () => {
  expect(parseArgs(['doctor', 'APP_TEST'])).toMatchObject({ action: 'doctor' });
  expect(() => parseArgs(['build', 'APP_TEST', options.directory, '--publish-id', 'x'])).toThrow('Unsupported option');
  expect(() => parseArgs(['verify', 'APP_TEST'])).toThrow('verify requires');
  expect(() => parseArgs(['preview', 'APP_TEST', options.directory, '--port', '65536'])).toThrow('--port');
});
