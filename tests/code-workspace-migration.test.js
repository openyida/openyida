'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { prepareMigration, bindMigration, convertJsxSchema } = require('../lib/code-workspace/migration');
const { parseArgs } = require('../lib/code-workspace');
const { sha256, collectFiles, describe, writeState } = require('../lib/code-workspace/files');
const { canonical } = require('../lib/code-workspace/modules');
const { buildNativePageSchemaContent } = require('../lib/app/services/native-page-schema-builder');
const digest = value => sha256(Buffer.from(JSON.stringify(canonical(value))));
const context = { appType: 'APP_A', corpId: 'corp', baseUrl: 'https://example.test', agentAppType: 'openyida' };
let temporary, directory, template, api, schemas, options;
beforeEach(() => {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-migration-'));
  directory = path.join(temporary, 'output');
  template = path.join(temporary, 'template');
  fs.mkdirSync(template);
  fs.writeFileSync(path.join(template, 'lock.json'), '{}');
  fs.writeFileSync(path.join(template, 'project.json'), JSON.stringify({ toolchainRef: 'verified-builder',
    lockfilePath: 'lock.json', lockfileHash: sha256(Buffer.from('{}')), runtimeAbi: 'canvas-v2', entries: {} }));
  schemas = {
    'FORM-A': { pages: [{ componentsTree: [{ componentName: 'YidaCodeCanvas', id: 'canvas', props: { code: 'export default function A(){return null;}', runtimeCode: 'compiled' } }] }] },
    'FORM-B': JSON.parse(buildNativePageSchemaContent('export function renderJsx(){return <div>Legacy</div>;}', 'old compiled', 'FORM-B')),
  };
  api = { migrationContext: jest.fn(async () => context), get: jest.fn(async () => null),
    listPages: jest.fn(async () => Object.keys(schemas).map(formUuid => ({ formUuid, formType: 'display' }))),
    readPage: jest.fn(async id => ({ schema: JSON.parse(JSON.stringify(schemas[id])), revision: 10 })),
    legacySource: jest.fn(async () => 'export default function Legacy(){return null;}'),
    enterTest: jest.fn(), savePage: jest.fn(async (id, schema, revision) => { expect(revision).toBe(10); schemas[id] = schema; }) };
  options = { appType: 'APP_A', directory, template };
});
afterEach(() => fs.rmSync(temporary, { recursive: true, force: true }));
function plan() { return JSON.parse(fs.readFileSync(path.join(directory, '.openyida/migration.json'), 'utf8')); }
function register() {
  const files = describe(collectFiles(directory));
  const state = { appType: 'APP_A', revision: 1, workspaceId: 'W1', sourceSnapshotId: 'S1', files,
    build: { buildId: 'B1', sourceSnapshotId: 'S1' } };
  writeState(directory, state);
  api.get.mockResolvedValue(state);
  return state;
}
function review() {
  const reviewPath = path.join(temporary, 'review.json');
  fs.writeFileSync(reviewPath, JSON.stringify({ sourceFilesSha256: digest(describe(collectFiles(directory))), entries: ['page2_1'] }));
  return reviewPath;
}
function convert() {
  const binding = plan().pages[1].bindings[0];
  const file = path.join(directory, binding.target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'export default function Converted(){return <div>Legacy</div>;}');
  return file;
}
test('preparation preserves original source and full schemas without writing remote pages; JSX must be converted', async () => {
  const before = JSON.stringify(schemas);
  const result = await prepareMigration(options, api);
  expect(result).toMatchObject({ requiresConversion: 1, remoteWritten: false, published: false });
  expect(fs.readFileSync(path.join(directory, plan().pages[0].bindings[0].target), 'utf8')).toContain('function A');
  expect(fs.existsSync(path.join(directory, plan().pages[1].bindings[0].target))).toBe(false);
  expect(JSON.stringify(schemas)).toBe(before);
  expect(api.savePage).not.toHaveBeenCalled();
  await expect(prepareMigration(options, api)).rejects.toThrow('new output');
});
test('old codeBundle uses authorized source download; compiled-only input and existing workspaces stop before creating files', async () => {
  delete schemas['FORM-B'];
  schemas['FORM-A'].pages[0].componentsTree[0].props = { codeBundle: { version: '1', bundleId: 'old' } };
  await prepareMigration(options, api);
  expect(api.legacySource).toHaveBeenCalledWith('FORM-A', { version: '1', bundleId: 'old' });
  fs.rmSync(directory, { recursive: true });
  api.get.mockResolvedValue({ workspaceId: 'existing' });
  await expect(prepareMigration(options, api)).rejects.toThrow('already exists');
  expect(fs.existsSync(directory)).toBe(false);
  api.get.mockResolvedValue(null);
  schemas['FORM-A'].pages[0].componentsTree[0].props = { runtimeCode: 'compiled' };
  await expect(prepareMigration(options, api)).rejects.toThrow('editable source');
  expect(fs.existsSync(directory)).toBe(false);
});
test('binding migrates Canvas and rewritten JSX in test context, preserves identity/data/layout and is retryable', async () => {
  await prepareMigration(options, api);
  convert(); register();
  const original = JSON.parse(JSON.stringify(schemas['FORM-B']));
  const bindOptions = { ...options, 'jsx-review': review() };
  const result = await bindMigration(bindOptions, api);
  expect(result).toMatchObject({ completedPages: ['FORM-A', 'FORM-B'], pageBindingReadbackVerified: true, published: false });
  expect(api.enterTest).toHaveBeenCalledTimes(1);
  expect(schemas['FORM-B'].pages[0].id).toBe(original.pages[0].id);
  const root = schemas['FORM-B'].pages[0].componentsTree[0];
  expect(root.dataSource).toEqual(original.pages[0].componentsTree[0].dataSource);
  expect(root.props).toEqual(original.pages[0].componentsTree[0].props);
  expect(schemas['FORM-B'].actions.module.source).not.toContain('function renderJsx');
  expect(root.lifeCycles.componentWillUnmount).toBe('');
  const window = {};
  const mounted = schemas['FORM-A'].pages[0].componentsTree[0].lifeCycles.componentDidMount;
  const search = jest.fn(async () => [{ id: 'preserved-business-data' }]);
  vm.runInNewContext(`(${mounted.compiled})`, { window }).call({ utils: { yida: { searchFormDatas: search } } });
  expect(await window.__OPENYIDA_YIDA_API__.searchFormDatas({ formUuid: 'FORM-A', searchFieldJson: '{}' }))
    .toEqual([{ id: 'preserved-business-data' }]);
  expect(search).toHaveBeenCalledTimes(1);
  await bindMigration(bindOptions, api);
  expect(api.savePage).toHaveBeenCalledTimes(2);
});
test('all pages preflight before writing; concurrent edits, foreign environment and missing test context preserve originals', async () => {
  await prepareMigration(options, api);
  convert(); register();
  const bindOptions = { ...options, 'jsx-review': review() };
  schemas['FORM-B'].config.newBusinessSetting = true;
  await expect(bindMigration(bindOptions, api)).rejects.toThrow('Page changed');
  expect(api.savePage).not.toHaveBeenCalled();
  api.migrationContext.mockResolvedValue({ ...context, corpId: 'other' });
  await expect(bindMigration(bindOptions, api)).rejects.toThrow('another application');
  api.migrationContext.mockResolvedValue(context);
  api.enterTest.mockRejectedValue(new Error('test unavailable'));
  await expect(bindMigration(bindOptions, api)).rejects.toThrow('test unavailable');
  expect(api.savePage).not.toHaveBeenCalled();
});
test('an unsupported legacy Canvas mount stops every page write during migration preflight', async () => {
  schemas['FORM-B'] = JSON.parse(JSON.stringify(schemas['FORM-A']));
  schemas['FORM-B'].pages[0].componentsTree[0].lifeCycles = { componentDidMount: 'unsupported legacy mount' };
  const original = JSON.parse(JSON.stringify(schemas));
  await prepareMigration(options, api);
  register();
  await expect(bindMigration(options, api)).rejects.toMatchObject({ code: 'CODE_WORKSPACE_INVALID_INPUT' });
  expect(api.savePage).not.toHaveBeenCalled();
  expect(schemas).toEqual(original);
});
test('missing conversion/review, changed bytes and stale source cannot be bound', async () => {
  await prepareMigration(options, api);
  await expect(bindMigration(options, api)).rejects.toThrow('Entry source is missing');
  const converted = convert(); register();
  await expect(bindMigration(options, api)).rejects.toThrow('--jsx-review');
  const reviewPath = review();
  fs.appendFileSync(converted, '\n// later edit');
  await expect(bindMigration({ ...options, 'jsx-review': reviewPath }, api)).rejects.toThrow('Push and register');
  register();
  await expect(bindMigration({ ...options, 'jsx-review': reviewPath }, api)).rejects.toThrow('--jsx-review');
  api.get.mockResolvedValue({ workspaceId: 'W1', sourceSnapshotId: 'new', revision: 2 });
  await expect(bindMigration({ ...options, 'jsx-review': review() }, api)).rejects.toThrow('Push and register');
  expect(api.savePage).not.toHaveBeenCalled();
});
test('partial saves expose actual completed pages; retry skips pages already matching target', async () => {
  await prepareMigration(options, api);
  convert(); register();
  api.savePage.mockImplementation(async (id, schema) => {
    if (id === 'FORM-B') { throw new Error('network failure'); }
    schemas[id] = schema;
  });
  const bindOptions = { ...options, 'jsx-review': review() };
  await expect(bindMigration(bindOptions, api)).rejects.toMatchObject({ details: { completedPages: ['FORM-A'], pendingPages: ['FORM-B'] } });
  api.savePage.mockImplementation(async (id, schema) => { schemas[id] = schema; });
  expect(await bindMigration(bindOptions, api)).toMatchObject({ completedPages: ['FORM-A', 'FORM-B'] });
  expect(api.savePage).toHaveBeenCalledTimes(3);
});
test('JSX with native sibling components or instance this is rejected instead of silently losing behavior', async () => {
  await prepareMigration(options, api);
  const converted = convert();
  fs.writeFileSync(converted, 'export default function Bad(){return this.renderJsx();}');
  register();
  await expect(bindMigration({ ...options, 'jsx-review': review() }, api)).rejects.toThrow('instance APIs');
  const schema = JSON.parse(JSON.stringify(schemas['FORM-B']));
  schema.pages[0].componentsTree[0].children.push({ componentName: 'Button' });
  expect(() => convertJsxSchema(schema, plan().pages[1], 'W1')).toThrow('dedicated single-JSX');
  const custom = JSON.parse(JSON.stringify(schemas['FORM-B']));
  delete custom.pages[0].componentsTree[0].lifeCycles.constructor;
  expect(() => convertJsxSchema(custom, plan().pages[1], 'W1')).toThrow('Custom JSX schema lifecycle');
  const shared = JSON.parse(JSON.stringify(schemas['FORM-B']));
  shared.pages[0].componentsTree[0].props.onClick = { type: 'actionRef', id: 'oldAction' };
  expect(() => convertJsxSchema(shared, plan().pages[1], 'W1')).toThrow('shared action references');
  expect(api.savePage).not.toHaveBeenCalled();
});
test('migration arguments require a template and reject flags from unrelated actions', () => {
  expect(() => parseArgs(['migrate', 'APP_A', directory])).toThrow('--template');
  expect(parseArgs(['migrate', 'APP_A', directory, '--template', template])).toMatchObject({ action: 'migrate', template });
  expect(() => parseArgs(['push', 'APP_A', directory, '--jsx-review', 'review.json'])).toThrow('only supported');
  expect(() => parseArgs(['migrate', 'APP_A', directory, '--template', template, '--entry', 'home'])).toThrow('Unsupported');
});

test('Canvas migration preserves sibling analysis cards, query identity, appearance and page data sources', async () => {
  delete schemas['FORM-B'];
  const card = { componentName: 'YidaAnalysisCard', id: 'native-card', props: {
    cardCode: 'CARD_A', query: { version: 2, cubeCode: 'FORM_CUBE', metrics: [{ field: 'amount', as: 'total' }] },
    appearance: { cardStyle: { borderRadius: 12 }, echartsLegend: { textStyle: { color: '#345' } } },
  } };
  schemas['FORM-A'].pages[0].componentsTree.push(card);
  schemas['FORM-A'].pages[0].dataSource = { list: [{ id: 'existing-source' }] };
  const original = JSON.parse(JSON.stringify(schemas['FORM-A']));
  await prepareMigration(options, api);
  register();
  await bindMigration(options, api);
  expect(schemas['FORM-A'].pages[0].componentsTree[1]).toEqual(original.pages[0].componentsTree[1]);
  expect(schemas['FORM-A'].pages[0].dataSource).toEqual(original.pages[0].dataSource);
  expect(schemas['FORM-A'].pages[0].componentsTree[0].props.codeBundle).toEqual({ version: '2', workspaceId: 'W1', entryId: 'page1_1' });
});

test('standalone analysis pages are inventoried as preserved; JSX mixed with a native card cannot replace shared actions', async () => {
  const card = { componentName: 'YidaAnalysisCard', id: 'card', props: { cardCode: 'CARD_A' } };
  schemas['FORM-C'] = { pages: [{ componentsTree: [card] }] };
  const result = await prepareMigration(options, api);
  expect(result.skipped).toEqual([{ formUuid: 'FORM-C', reason: 'NO_CODE_COMPONENT' }]);
  const mixed = JSON.parse(JSON.stringify(schemas['FORM-B']));
  mixed.pages[0].componentsTree[0].children.push(card);
  expect(() => convertJsxSchema(mixed, plan().pages[1], 'W1')).toThrow('dedicated single-JSX');
  expect(api.savePage).not.toHaveBeenCalled();
});
