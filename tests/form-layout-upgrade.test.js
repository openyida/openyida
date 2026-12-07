'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn(), createYidaClient: jest.fn() }));
jest.mock('../lib/app/services/form-mode-service', () => ({ readFormMode: jest.fn() }));
jest.mock('../lib/permission/permit-package-service', () => ({ fetchAllPermitPackages: jest.fn() }));
jest.mock('../lib/permission/save-permission', () => ({ savePermitPackage: jest.fn() }));
const { createYidaClient } = require('../lib/core/yida-client');
const { readFormMode } = require('../lib/app/services/form-mode-service');
const { fetchAllPermitPackages } = require('../lib/permission/permit-package-service');
const { savePermitPackage } = require('../lib/permission/save-permission');
const { execute, parseArgs } = require('../lib/app/form-layout-upgrade');
const { flattenCommandManifest } = require('../lib/core/command-manifest');
const auth = { corpId: 'corp-test', userId: 'user-test', baseUrl: 'https://test.example', csrfToken: 'csrf' };
const copy = value => JSON.parse(JSON.stringify(value));
let root, schema, packages, revision, get, post;
const prepare = () => execute({ action: 'prepare', appType: 'APP_1', formUuid: 'FORM_1', outputDir: path.join(root, 'plan') }, auth);
const apply = result => execute({ action: 'apply', appType: 'APP_1', formUuid: 'FORM_1', planFile: result.planFile,
  planHash: result.planHash, confirm: true, outputDir: path.join(root, 'apply') }, auth);
beforeEach(() => {
  jest.clearAllMocks();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'form-layout-test-'));
  revision = 12;
  schema = { pages: [{ id: 'FORM_1', componentsTree: [{ componentName: 'PageSection', id: 'node-section',
    props: { fieldId: 'pageSection_test', title: 'Basic' }, children: [{ componentName: 'TextField', id: 'node-field',
      props: { fieldId: 'textField_test', label: { zh_CN: 'Name' }, required: true } }] }] }],
  actions: { module: { source: 'business source', compiled: 'business compiled' } } };
  packages = [{ packageUuid: 'P_VIEW', packageType: 'FORM_PACKAGE_VIEW', packageName: { zh_CN: 'Readers' }, description: '',
    roleData: { include: [{ roleType: 'PERSONS', roleValue: 'viewer-test' }], exclude: [] }, roleDataComplete: true,
    dataPermit: { dataRange: 'CUSTOM', rule: { condition: 'AND', rules: [] } }, operatePermit: { operations: { OPERATE_VIEW: true } },
    customButtonPermit: [], viewData: { all: 'n', viewUuids: ['V_TEST'] },
    fieldPermit: { fieldRange: 'CUSTOM', fieldStatus: [{ label: 'pageSection_test', fieldName: 'Basic',
      componentName: 'PageSection', value: 'FORM_FIELD_HIDDEN' }] } }];
  get = jest.fn(async () => ({ success: true, gmtModified: revision, content: copy(schema) }));
  post = jest.fn(async (_url, body) => {
    const value = body(auth);
    expect(value.gmtModified).toBe(revision);
    schema = JSON.parse(value.content); revision++;
    return { success: true, content: true };
  });
  createYidaClient.mockReturnValue({ get, postFormOnce: post });
  readFormMode.mockResolvedValue({ mode: 'receipt' });
  fetchAllPermitPackages.mockImplementation(async (_app, _form, _auth, options) => ({ complete: true,
    packages: copy(packages.filter(pkg => pkg.packageType === (options.packageType === 'view' ? 'FORM_PACKAGE_VIEW' : 'FORM_PACKAGE_START'))) }));
  savePermitPackage.mockImplementation(async (_app, _form, pkg) => {
    packages[packages.findIndex(p => p.packageUuid === pkg.packageUuid)] = copy(pkg);
    return { success: true, content: true };
  });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('prepare is read-only, captures both package types and yields a reviewable immutable plan', async () => {
  const result = await prepare();
  expect(result).toMatchObject({ success: true, canApply: true, remoteWrites: 0 });
  expect(result.planHash).toMatch(/^[a-f0-9]{64}$/);
  expect(result.permissionChanges).toEqual([{ packageUuid: 'P_VIEW', packageType: 'FORM_PACKAGE_VIEW' }]);
  expect(fetchAllPermitPackages.mock.calls.map(call => call[3].packageType)).toEqual(['view', 'start']);
  expect(savePermitPackage).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
  expect(JSON.parse(fs.readFileSync(result.planFile)).snapshot.schema).toEqual(schema);
  await expect(prepare()).rejects.toThrow();
});

test('apply restricts descendants before flattening, saves with revision and preserves unrelated business/permission state', async () => {
  const original = copy(packages[0]); const actions = copy(schema.actions);
  const result = await prepare();
  const done = await apply(result);
  expect(done).toMatchObject({ success: true, readbackVerified: true, runtimeVerified: false, groupsReplaced: 1 });
  expect(savePermitPackage.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0]);
  expect(savePermitPackage.mock.calls[0][5]).toEqual({ oneShot: true });
  expect({ ...packages[0], fieldPermit: null }).toEqual({ ...original, fieldPermit: null });
  expect(packages[0].fieldPermit.fieldStatus).toContainEqual(expect.objectContaining({ label: 'textField_test', value: 'FORM_FIELD_HIDDEN' }));
  expect(schema.pages[0].componentsTree.map(n => n.componentName)).toEqual(['Divider', 'TextField']);
  expect(schema.pages[0].componentsTree[1].props).toMatchObject({ fieldId: 'textField_test', required: true });
  expect(schema.actions).toEqual(actions);
  expect(JSON.parse(fs.readFileSync(done.journalFile)).status).toBe('configuration-verified');
});

test.each(['schema', 'permission', 'identity', 'binding'])('refuses %s drift before writes', async dimension => {
  const result = await prepare();
  if (dimension === 'schema') { schema.actions.module.source = 'changed'; }
  if (dimension === 'permission') { packages[0].operatePermit.operations.OPERATE_DELETE = true; }
  if (dimension === 'identity') { auth.userId = 'changed'; }
  if (dimension === 'binding') { readFormMode.mockResolvedValue({ mode: 'process', processCode: 'TPROC_TEST' }); }
  try { await expect(apply(result)).rejects.toMatchObject({ code: expect.stringMatching(/REMOTE_CHANGED|TARGET_UNVERIFIED/) }); }
  finally { auth.userId = 'user-test'; }
  expect(savePermitPackage).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
});

test('refuses edited plan, missing confirmation and incomplete metadata before any write', async () => {
  const result = await prepare();
  const plan = JSON.parse(fs.readFileSync(result.planFile)); plan.candidate.schema.pages = [];
  fs.writeFileSync(result.planFile, JSON.stringify(plan));
  await expect(apply(result)).rejects.toMatchObject({ code: 'FORM_LAYOUT_PLAN_CHANGED' });
  expect(() => parseArgs(['apply', 'APP_1', 'FORM_1', '--output-dir', '/tmp/new'])).toThrow();
  expect(savePermitPackage).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
});

test('unreadable permissions, unknown form ownership and missing revisions fail closed', async () => {
  fetchAllPermitPackages.mockRejectedValueOnce(new Error('denied'));
  await expect(prepare()).rejects.toThrow('denied');
  schema.pages[0].id = 'FORM_OTHER';
  await expect(prepare()).rejects.toMatchObject({ code: 'FORM_LAYOUT_TARGET_UNVERIFIED' });
  schema.pages[0].id = 'FORM_1'; revision = null;
  await expect(prepare()).rejects.toMatchObject({ code: 'FORM_LAYOUT_REVISION_REQUIRED' });
  expect(post).not.toHaveBeenCalled();
});

test('a process form remains unchanged until its node permissions can be migrated', async () => {
  readFormMode.mockResolvedValue({ mode: 'process', processCode: 'TPROC_TEST' });
  const result = await prepare();
  expect(result.canApply).toBe(false);
  await expect(apply(result)).rejects.toMatchObject({ code: 'FORM_LAYOUT_BLOCKED' });
  expect(post).not.toHaveBeenCalled(); expect(savePermitPackage).not.toHaveBeenCalled();
});

test('an ambiguous permission write is never retried and leaves the protecting group intact', async () => {
  const result = await prepare();
  savePermitPackage.mockResolvedValueOnce({ success: false });
  await expect(apply(result)).rejects.toMatchObject({ code: 'FORM_LAYOUT_PERMISSION_SAVE_UNVERIFIED', details: { retrySafe: false } });
  expect(savePermitPackage).toHaveBeenCalledTimes(1); expect(post).not.toHaveBeenCalled();
  expect(schema.pages[0].componentsTree[0].componentName).toBe('PageSection');
  expect(JSON.parse(fs.readFileSync(path.join(root, 'apply/journal.json'))).status).toBe('incomplete');
});

test('incomplete package membership metadata blocks apply instead of rebuilding defaults', async () => {
  delete packages[0].roleData;
  packages[0].roleDataComplete = false;
  const result = await prepare();
  expect(result.canApply).toBe(false);
  await expect(apply(result)).rejects.toMatchObject({ code: 'FORM_LAYOUT_BLOCKED' });
  expect(savePermitPackage).not.toHaveBeenCalled(); expect(post).not.toHaveBeenCalled();
});

test('permission success without persisted restrictions blocks schema flattening', async () => {
  const result = await prepare();
  savePermitPackage.mockResolvedValueOnce({ success: true });
  await expect(apply(result)).rejects.toMatchObject({ code: 'FORM_LAYOUT_PERMISSION_READBACK_MISMATCH' });
  expect(post).not.toHaveBeenCalled();
});

test('a failed schema save records already tightened permissions without restoring broader access', async () => {
  const result = await prepare(); post.mockResolvedValueOnce({ success: false });
  await expect(apply(result)).rejects.toMatchObject({ details: { partial: true, retrySafe: false } });
  expect(post).toHaveBeenCalledTimes(1);
  expect(packages[0].fieldPermit.fieldStatus).toContainEqual(expect.objectContaining({ label: 'textField_test', value: 'FORM_FIELD_HIDDEN' }));
});

test('CLI help reaches the new route without login; manifest keeps preparation read-only and apply review-gated', () => {
  const result = spawnSync(process.execPath, ['bin/yida.js', 'form-layout-upgrade', '--help'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 20000 });
  expect(result.status).toBe(0); expect(result.stdout).toContain('form-layout-upgrade <prepare|apply>');
  const entry = flattenCommandManifest().find(e => e.id === 'form-layout-upgrade');
  expect(entry.sideEffect.read_actions).toContain('prepare');
  expect(entry.permission.ask_actions).toContain('apply');
  expect(entry.managedRun.actions.apply).toMatchObject({ scope: 'app', appPosition: 1,
    mutation: { operation: 'update_form', formUuidPosition: 2, requiredFlags: ['--confirm', '--plan', '--plan-hash'] } });
});
