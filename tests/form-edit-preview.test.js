'use strict';

jest.mock('../lib/core/utils', () => ({
  ...jest.requireActual('../lib/core/utils'),
  httpGet: jest.fn(), httpPost: jest.fn(),
  requestWithAutoLogin: async (request, auth) => {
    const result = await request(auth);
    return result?.__needLogin ? request(auth) : result;
  },
}));
jest.mock('../lib/core/yida-client', () => ({
  ...jest.requireActual('../lib/core/yida-client'), createAuthRef: jest.fn(),
}));

const { httpGet, httpPost } = require('../lib/core/utils');
const { createAuthRef } = require('../lib/core/yida-client');
const { run } = require('../lib/app/create-form');

const update = [{ action: 'update', fieldId: 'x', changes: { required: true } }];
const patch = [{ action: 'field-props', fieldId: 'x', props: { placeholder: { zh_CN: '新提示' } } }];
const add = [{ action: 'add', after: '已收款', field: { type: 'TextField', label: '备注' } }];
const call = (ops, ...flags) => run([ops === patch ? 'patch' : 'update', 'APP_A', 'FORM-A', JSON.stringify(ops), '--json', '--no-open', ...flags]);
const preview = ops => call(ops, '--dry-run');
const apply = (ops, key, ...flags) => call(ops, '--apply', key, ...flags);
const fields = schema => schema.pages[0].componentsTree[0].children;
const field = (fieldId, label) => ({ componentName: 'TextField', id: 'node_' + fieldId, fieldId,
  props: { fieldId, label: { zh_CN: label }, placeholder: { zh_CN: '旧提示', en_US: 'Hint' }, validation: [] } });
let current, count, actor, revision;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  actor = { baseUrl: 'https://example.test', userId: 'me', corpId: 'corp' };
  createAuthRef.mockReturnValue(actor);
  count = { totalCount: 0 };
  revision = 100;
  current = { pages: [{ componentsMap: [], componentsTree: [{ componentName: 'FormContainer',
    children: [field('x', '已收款'), field('y', '客户')] }] }], actions: { module: 'unchanged' } };
  httpGet.mockImplementation(async (_, path) => {
    if (path.includes('searchFormDatas')) { return count; }
    if (path.includes('getFormSchema')) { return { success: true, content: JSON.stringify(current), gmtModified: revision }; }
    throw new Error(path);
  });
  httpPost.mockImplementation(async (_, path, body) => {
    expect(path).toContain('saveFormSchema');
    expect(new URLSearchParams(body).get('gmtModified')).toBe(String(revision));
    current = JSON.parse(new URLSearchParams(body).get('content'));
    revision++;
    return { success: true };
  });
});
afterEach(() => jest.restoreAllMocks());

test.each([[update], [patch], [add]])('preview and apply the same field plan %j', async operations => {
  const original = JSON.parse(JSON.stringify(current));
  const result = await preview(operations);
  expect(result).toMatchObject({ changed: true, dryRun: true, remoteWrites: 0, mutationPerformed: false });
  expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(result.diff).toHaveLength(1);
  expect(httpGet).toHaveBeenCalledTimes(1);
  expect(current).toEqual(original);
  expect(httpPost).not.toHaveBeenCalled();
  expect((await preview(operations)).fingerprint).toBe(result.fingerprint);
  expect(await apply(operations, result.fingerprint)).toMatchObject({ remoteWrites: 1, readbackVerified: true });
  expect(httpPost).toHaveBeenCalledTimes(1);
  expect(fields(current).at(-1)).toEqual(fields(original).at(-1));
  if (operations === patch) { expect(fields(current)[0].props.placeholder).toEqual({ zh_CN: '新提示', en_US: 'Hint' }); }
  if (operations === add) { expect(fields(current)[1].props.label.zh_CN).toBe('备注'); }
  if (operations === update) { expect(fields(current)[0].props.validation).toEqual([{ type: 'required' }]); }
  await expect(apply(operations, result.fingerprint)).rejects.toMatchObject({ code: 'CREATE_FORM_EDIT_BLOCKED' });
  expect(httpPost).toHaveBeenCalledTimes(1);
});

test.each([
  ['--apply'], ['--apply', 'x'], ['--apply', 'a'.repeat(64), '--dry-run'], ['--dry-run', '--dry-run'],
  ['--dry-run', '--force'], ['--dry-run', '--open'], ['--dry-run=true'], ['--dryrun'], ['unknown'],
])('invalid patch args never reach the network %j', async (...flags) => {
  await expect(call(patch, ...flags)).rejects.toMatchObject({ code: 'CREATE_FORM_INVALID_ARGUMENTS' });
  expect(httpGet).not.toHaveBeenCalled();
  expect(httpPost).not.toHaveBeenCalled();
});

test('no difference skips even the count and save', async () => {
  const changes = [{ ...update[0], changes: { required: false } }];
  const plan = await preview(changes);
  expect(plan).toMatchObject({ changed: false, diff: [] });
  expect(await apply(changes, plan.fingerprint)).toMatchObject({ changed: false, remoteWrites: 0 });
  expect(httpGet.mock.calls.some(([, path]) => path.includes('searchFormDatas'))).toBe(false);
  expect(httpPost).not.toHaveBeenCalled();
});

test('same-revision source drift, changed operator or a different input invalidates confirmation', async () => {
  const { fingerprint } = await preview(update);
  const stale = { details: { reason: 'STALE_PREVIEW', remoteWrites: 0 } };
  await expect(apply(add, fingerprint)).rejects.toMatchObject(stale);
  actor.userId = 'other';
  await expect(apply(update, fingerprint)).rejects.toMatchObject(stale);
  actor.userId = 'me';
  current.actions.module = 'new';
  await expect(apply(update, fingerprint)).rejects.toMatchObject(stale);
  expect(httpPost).not.toHaveBeenCalled();
});

test('change during data check blocks even with force', async () => {
  const { fingerprint } = await preview(update);
  count = { get totalCount() { current.actions.module = 'new'; return 1; } };
  await expect(apply(update, fingerprint, '--force')).rejects.toMatchObject({ details: { reason: 'STALE_PREVIEW' } });
  expect(httpPost).not.toHaveBeenCalled();
});

test('unknown count is never zero and the confirmation keeps the fingerprint', async () => {
  const { fingerprint } = await preview(update);
  count = {};
  await expect(apply(update, fingerprint, '--force')).rejects.toMatchObject({ code: 'CREATE_FORM_RECORD_COUNT_UNKNOWN' });
  count = { totalCount: 3 };
  expect(await apply(update, fingerprint)).toMatchObject({ requiresConfirmation: true, remoteWrites: 0,
    existingDataCount: 3, hint: expect.stringContaining('--apply ' + fingerprint) });
  expect(httpPost).not.toHaveBeenCalled();
  expect(await apply(update, fingerprint, '--force')).toMatchObject({ remoteWrites: 1 });
});

test('ambiguous labels, duplicate IDs and missing insertion anchors are never resolved by first match', async () => {
  fields(current).push({ ...field('table', '明细'), componentName: 'TableField', children: [field('z', '已收款')] });
  await expect(preview(add)).rejects.toMatchObject({ details: { reason: 'AMBIGUOUS_FIELD' } });
  await expect(preview([{ ...add[0], after: '不存在' }])).rejects.toMatchObject({ details: { reason: 'FIELD_NOT_FOUND' } });
  fields(current).push(field('x', '其他'));
  await expect(preview(update)).rejects.toMatchObject({ details: { reason: 'AMBIGUOUS_FIELD' } });
  expect(httpPost).not.toHaveBeenCalled();
});

test('adding a field never interprets the string false as a required flag', async () => {
  const input = [{ ...add[0], field: { ...add[0].field, required: 'false' } }];
  await expect(preview(input)).rejects.toMatchObject({ details: { reason: 'INVALID_REQUIRED' } });
  expect(httpPost).not.toHaveBeenCalled();
});

test('guarded updates cannot bypass scope via deletion, raw pointers, field IDs or injected props', async () => {
  const blocked = { code: 'CREATE_FORM_EDIT_BLOCKED' };
  await expect(preview([{ action: 'delete', label: '客户' }])).rejects.toMatchObject(blocked);
  for (const op of [{ action: 'merge', path: '/actions', value: { module: 'new' } },
    { ...patch[0], props: { fieldId: 'y' } }, { ...patch[0], props: { validation: [] } }]) {
    await expect(run(['patch', 'APP_A', 'FORM-A', JSON.stringify([op]), '--dry-run'])).rejects.toMatchObject(blocked);
  }
  expect(httpPost).not.toHaveBeenCalled();
});

test.each(['timeout', 'different', 'unrelated'])('ambiguous save %s is never retried', async scenario => {
  const { fingerprint } = await preview(update);
  httpPost.mockImplementationOnce(async (_, path, body) => {
    if (scenario === 'timeout') { throw new Error('network'); }
    if (scenario === 'unrelated') {
      current = JSON.parse(new URLSearchParams(body).get('content'));
      current.actions.module = 'unexpected';
    }
    return { success: true };
  });
  await expect(apply(update, fingerprint)).rejects.toMatchObject({ code: 'CREATE_FORM_EDIT_UNVERIFIED',
    details: { retrySafe: false, readbackVerified: false, nextStep: 'retry_readback_only' } });
  expect(httpPost).toHaveBeenCalledTimes(1);
});

test.each(['create', 'batch', 'rule', 'resume', 'validation'])('other writes never accept preview flags (%s)', async mode => {
  await expect(run([mode, 'APP_A', 'FORM-A', '[]', '--dry-run'])).rejects.toMatchObject({ code: 'CREATE_FORM_INVALID_ARGUMENTS' });
  expect(createAuthRef).not.toHaveBeenCalled();
  expect(httpPost).not.toHaveBeenCalled();
});

test('field formula patches cannot create a dependency cycle', async () => {
  const id = 'numberField_a';
  fields(current).push({ ...field(id, '金额'), componentName: 'NumberField' });
  const op = { action: 'field-props', fieldId: id, props: { formula: '#{numberField_a}+1' } };
  await expect(run(['patch', 'APP_A', 'FORM-A', JSON.stringify([op]), '--dry-run'])).rejects.toThrow(/circular|循环/);
  expect(httpPost).not.toHaveBeenCalled();
});

test('a source-language change preserves translations, existing formula and unmanaged configuration', async () => {
  const original = { formula: '#{numberField_b}+1', valueType: 'formula', complexValue: { formula: '#{numberField_b}+1' } };
  Object.assign(fields(current)[1].props, original);
  const ops = [{ action: 'update', label: '已收款', changes: { placeholder: '新提示' } }];
  const { fingerprint } = await preview(ops);
  await apply(ops, fingerprint);
  expect(fields(current)[0].props.placeholder).toEqual({ zh_CN: '新提示', en_US: 'Hint' });
  expect(fields(current)[1].props).toMatchObject(original);
});

test('file replacement between confirmation and save invalidates the plan', async () => {
  const fs = require('node:fs');
  const filename = require('node:path').resolve('input.json');
  const original = fs.readFileSync;
  const exists = fs.existsSync;
  let contents = JSON.stringify(update);
  jest.spyOn(fs, 'existsSync').mockImplementation(path => path === filename || exists(path));
  jest.spyOn(fs, 'readFileSync').mockImplementation((path, ...args) => path === filename ? contents : original(path, ...args));
  const args = ['update', 'APP_A', 'FORM-A', '--data-file', filename];
  const { fingerprint } = await run([...args, '--dry-run']);
  count = { get totalCount() { contents = JSON.stringify(add); return 0; } };
  await expect(run([...args, '--apply', fingerprint])).rejects.toMatchObject({ details: { reason: 'STALE_PREVIEW' } });
  expect(httpPost).not.toHaveBeenCalled();
});

test('unknown actor, revision and conflicting field IDs fail closed', async () => {
  revision = undefined;
  await expect(preview(patch)).rejects.toMatchObject({ code: 'CREATE_FORM_SCHEMA_REVISION_INVALID' });
  revision = 100;
  actor.corpId = '';
  await expect(preview(patch)).rejects.toMatchObject({ details: { reason: 'UNKNOWN_IDENTITY' } });
  actor.corpId = 'corp';
  fields(current)[0].props.fieldId = 'wrong';
  await expect(preview(patch)).rejects.toMatchObject({ details: { reason: 'INVALID_FIELD_ID' } });
  expect(httpPost).not.toHaveBeenCalled();
});

test('an added node uses the exact server shape and retains existing node metadata', async () => {
  const original = fields(current)[0];
  Object.assign(original, { hidden: false, title: '', isLocked: false, conditionGroup: '' });
  const plan = await preview(add);
  expect(plan.diff[0]).not.toHaveProperty('fieldId');
  const result = await apply(add, plan.fingerprint);
  const node = fields(current)[1];
  expect(fields(current)[0]).toEqual(original);
  expect(node.id).toBeTruthy();
  expect(node.props.fieldId).toBeTruthy();
  expect(result.addedFields).toEqual([{ fieldId: node.props.fieldId, label: '备注' }]);
  for (const key of ['fieldId', 'hidden', 'title', 'isLocked', 'conditionGroup']) {
    expect(node).not.toHaveProperty(key);
  }
});

test.each(['existing', 'new', 'missing'])('server dropping real %s field data fails strict readback', async scenario => {
  const { fingerprint } = await preview(add);
  httpPost.mockImplementationOnce(async (_, path, body) => {
    current = JSON.parse(new URLSearchParams(body).get('content'));
    if (scenario === 'existing') { delete fields(current)[0].fieldId; }
    if (scenario === 'new') { delete fields(current)[1].props.fieldId; }
    if (scenario === 'missing') { fields(current).splice(1, 1); }
    return { success: true };
  });
  await expect(apply(add, fingerprint)).rejects.toMatchObject({
    code: 'CREATE_FORM_EDIT_UNVERIFIED', details: { stage: 'verifySavedSchema', retrySafe: false },
  });
  expect(httpPost).toHaveBeenCalledTimes(1);
});

test('a generated ID conflicting with an existing non-field node is rejected', () => {
  const { planEdit } = require('../lib/app/create-form/edit-preview');
  current.pages[0].componentsTree[0].id = 'node_taken';
  expect(() => planEdit(current, [{ action: 'add', field: add[0].field }], 'update', {
    collectFieldReferences: () => [], assertNoFormInjectionValue: () => {},
    isSupportedBusinessFieldType: () => true, buildFormNodeComponent: () => field('taken', '备注'),
  })).toThrow(/ID_COLLISION/);
});

test.each([
  { __needLogin: true, totalCount: 0 },
  { __csrfExpired: true, totalCount: 0 },
  { success: false, totalCount: 0 },
  { content: { totalCount: null } },
  { content: { totalCount: '0' } },
  { totalCount: -1 },
])('force does not override a failed or indeterminate data query %j', async response => {
  const { fingerprint } = await preview(add);
  count = response;
  await expect(apply(add, fingerprint, '--force')).rejects.toMatchObject({
    code: 'CREATE_FORM_RECORD_COUNT_UNKNOWN', details: { remoteWrites: 0 },
  });
  expect(httpPost).not.toHaveBeenCalled();
});

test('authentication loss during a write never calls the login replay helper', async () => {
  const { fingerprint } = await preview(patch);
  httpPost.mockResolvedValueOnce({ __needLogin: true, success: false });
  await expect(apply(patch, fingerprint)).rejects.toMatchObject({
    code: 'CREATE_FORM_EDIT_UNVERIFIED', details: { stage: 'saveFormSchema', retrySafe: false, sideEffectState: 'unknown' },
  });
  expect(httpPost).toHaveBeenCalledTimes(1);
});

describe('final field labels within a table', () => {
  const rename = (fieldId, label) => ({ action: 'update', fieldId, changes: { label } });
  const table = (id, children) => ({ ...field(id, '明细' + id), componentName: 'TableField', children });
  const conflict = { code: 'CREATE_FORM_EDIT_BLOCKED', details: { reason: 'DUPLICATE_LABEL', remoteWrites: 0 } };

  const translate = (fieldId, label) => ({ action: 'field-props', fieldId, props: { label } });
  const patchLabels = (ops, ...flags) => run(['patch', 'APP_A', 'FORM-A', JSON.stringify(ops), '--json', ...flags]);

  test.each([['en_US', 'Customer'], ['ja_JP', '顧客']])('blocks a new %s duplicate before preview and apply', async (locale, label) => {
    const ops = [translate('x', { [locale]: label }), translate('y', { [locale]: ' ' + label })];
    const error = { details: { ...conflict.details, locale, label, tablePath: [] } };
    await expect(patchLabels(ops, '--dry-run')).rejects.toMatchObject(error);
    await expect(patchLabels(ops, '--apply', 'a'.repeat(64), '--force')).rejects.toMatchObject(error);
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('compares translations with unchanged siblings only in the same table and language', async () => {
    const item = field('a1', '商品');
    item.props.label.en_US = 'Item';
    fields(current).push(table('a', [item, field('a2', '数量')]), table('b', [field('b1', '商品')]));
    await expect(patchLabels([translate('a2', { en_US: 'Item' })], '--dry-run')).rejects.toMatchObject({
      details: { ...conflict.details, locale: 'en_US', tablePath: ['a'] },
    });
    expect(httpPost).not.toHaveBeenCalled();
    const ops = [translate('x', { en_US: 'Item' }), translate('b1', { en_US: 'Item' }), translate('a2', { ja_JP: 'Item' })];
    const plan = await patchLabels(ops, '--dry-run');
    expect(await patchLabels(ops, '--apply', plan.fingerprint)).toMatchObject({ readbackVerified: true, remoteWrites: 1 });
  });

  test('allows swapping translations and preserves unrelated historical duplicates', async () => {
    const [x, y] = fields(current);
    Object.assign(x.props.label, { en_US: 'Paid', ja_JP: '旧名' });
    Object.assign(y.props.label, { en_US: 'Customer', ja_JP: '旧名' });
    const ops = [translate('x', { en_US: 'Customer' }), translate('y', { en_US: 'Paid' })];
    const plan = await patchLabels(ops, '--dry-run');
    expect(await patchLabels(ops, '--apply', plan.fingerprint)).toMatchObject({ readbackVerified: true });
    expect(fields(current).map(node => node.props.label.en_US)).toEqual(['Customer', 'Paid']);
  });

  test.each([
    [[rename('x', '客户')]],
    [[rename('x', '新名称'), rename('y', '新名称')]],
    [[add[0], rename('x', '备注')]],
    [[rename('x', '备注'), add[0]]],
    [[add[0], add[0]]],
  ])('blocks new collisions before preview or apply %j', async ops => {
    await expect(preview(ops)).rejects.toMatchObject(conflict);
    await expect(apply(ops, 'a'.repeat(64), '--force')).rejects.toMatchObject(conflict);
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('checks merged patch labels across layout containers and within a subtable', async () => {
    const [x] = fields(current).splice(0, 1);
    fields(current).push({ componentName: 'Group', children: [x] },
      table('a', [field('a1', '价格'), field('a2', '数量')]));
    for (const [fieldId, label] of [['x', '客户'], ['a1', '数量']]) {
      const ops = [{ action: 'field-props', fieldId, props: { label: { zh_CN: label } } }];
      await expect(run(['patch', 'APP_A', 'FORM-A', JSON.stringify(ops), '--dry-run'])).rejects.toMatchObject(conflict);
    }
    expect(httpPost).not.toHaveBeenCalled();
  });

  test('main table and distinct subtables each have their own label scope', async () => {
    fields(current).push(table('a', [field('a1', '原名称')]), table('b', [field('b1', '备注')]));
    const ops = [rename('a1', '备注'), add[0]];
    const plan = await preview(ops);
    expect(await apply(ops, plan.fingerprint)).toMatchObject({ readbackVerified: true, remoteWrites: 1 });
  });

  test('keeps unrelated historical duplicates but blocks a new member of that group', async () => {
    fields(current).push(field('legacy', '客户'));
    await expect(preview(update)).resolves.toMatchObject({ changed: true });
    await expect(preview([rename('y', '买家'), rename('x', '客户')])).rejects.toMatchObject(conflict);
    expect(httpPost).not.toHaveBeenCalled();
  });

  test.each([
    [[rename('x', '客户'), rename('y', '已收款')]],
    [[{ ...add[0], field: { ...add[0].field, label: '客户' } }, rename('y', '买家')]],
  ])('accepts final unique labels even when intermediate labels collide %j', async ops => {
    const plan = await preview(ops);
    expect(await apply(ops, plan.fingerprint)).toMatchObject({ readbackVerified: true });
  });
});
