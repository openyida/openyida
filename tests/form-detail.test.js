'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { patch, describe, mergeRelations } = require('../lib/app/form-detail-layout');
const { assertRows, allowRead } = require('../lib/app/form-detail-verify');
const { execute, matches } = require('../lib/app/form-detail');
const { createYidaClient } = require('../lib/core/yida-client');

jest.mock('../lib/core/yida-client', () => ({ createYidaClient: jest.fn() }));
jest.mock('../lib/integration/integration-baseline', () => ({
  ...jest.requireActual('../lib/integration/integration-baseline'), writePrivate: jest.fn(),
}));

const auth = { baseUrl: 'https://example.test', corpId: 'corp', userId: 'test' };
const appType = 'APP_TEST', formUuid = 'FORM-PRIMARY', child = 'FORM-CHILD';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'detail-'));
const file = path.join(temp, 'config.json');
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));
const base = { appType, formUuid, relationCode: 'DETAIL', designId: 'DETAIL-ONE', type: 'custom' };
const args = (action, ...options) => [action, appType, formUuid, ...options];
const preview = (action, ...options) => execute(args(action, ...options, '--dry-run'), auth);
const layout = { separateRecords: true, edits: [{ id: 'DetailTopBanner', width: 4 }, { id: 'DetailLabelCode', width: 2 }] };
const make = () => patch(null, false, layout, formUuid);
const root = schema => schema.pages[0].componentsTree[0].children[0];
const flowProps = schema => root(schema).children.find(node => node.componentName === 'DetailFlowButtonGroup').props;

test('native six-column grid, action module, sticky buttons and idempotence', () => {
  const draft = make();
  expect(draft.pages[0].id).toBe(formUuid);
  expect(draft.actions.module.source).toBe('');
  expect(root(draft).props.layout[1]).toMatchObject({ w: 2, x: 4, y: 0 });
  expect(root(draft).children.at(-1).props.buttons.map(button => button.code)).toContain('edit');
  expect(patch(draft, false, layout, formUuid)).toEqual(draft);
});

test('a targeted visibility edit preserves custom scripts, nested controls, other fields and button IDs', () => {
  const before = make();
  before.actions.module.source = 'existing script';
  root(before).children.at(-1).props.buttons.push({ uuid: 'accounting' });
  root(before).children[0].children = [{ componentName: 'Unknown', id: 'custom', props: { json: 'x' } }];
  const result = patch(before, false, { edits: [{ id: 'DetailFormComment', visible: false }] }, formUuid);
  const expected = structuredClone(before);
  root(expected).children.find(item => item.id === 'DetailFormComment').condition = false;
  expect(result).toEqual(expected);
  expect(describe(before).find(item => item.id === 'DetailFormComment').visible).toBe(true);
  expect(() => patch(before, false, { initializeButtons: true }, formUuid)).toThrow();
});

test.each(['DetailFormContent', 'DetailFlowButtonGroup', 'DetailTabs', 'unknown'])('process blocks protect %s', id => {
  expect(() => patch(null, true, { edits: [{ id, visible: false }] }, formUuid)).toThrow();
});

test('split process details default to no custom buttons and keep existing button configuration', () => {
  const draft = patch(null, true, { separateRecords: true }, formUuid);
  expect(flowProps(draft).buttons).toEqual([]);
  const buttons = [{ code: 'approve', category: 'system' }, { code: 'notify', category: 'custom', name: { zh_CN: '通知' } }];
  flowProps(draft).buttons = structuredClone(buttons);
  const edited = patch(draft, true, { edits: [{ id: 'DetailTopBanner', visible: false }] }, formUuid);
  expect(flowProps(patch(edited, true, {}, formUuid)).buttons).toEqual(buttons);
});

test('reverse links preserve hidden entries and disallow column selectors and ambiguous targets', () => {
  const list = [{ formUuid: child, showTerm: 'n' }, { formUuid: 'OTHER', showTerm: 'y' }];
  const result = mergeRelations(list, { changes: [{ formUuid: 'OTHER', after: null, visible: false }] });
  expect(result.map(row => row.formUuid)).toEqual(['OTHER', child]);
  expect(result.every(row => row.showTerm === 'n')).toBe(true);
  for (const change of [{ formUuid: child, fieldId: 'purchase', visible: true }, { formUuid, visible: true }]) {
    expect(() => mergeRelations(list, { changes: [change] })).toThrow();
  }
});

function fixture(formType = 'receipt') {
  const field = fieldId => ({ fieldId, componentName: 'AssociationFormField', props: { associationForm: { appType, formUuid } } });
  const state = { designs: [], links: [{ appType, formUuid: child, formType: 'receipt', showTerm: 'n' }],
    fields: [field('one'), field('two')] };
  const client = {
    get: jest.fn(async (url, params) => {
      const form = { formUuid: params.formUuid, fields: state.fields, formType };
      const content = {
        'getFormAndAppInfo.json': { appType, supportMeta3: 'y', formDatas: { values: [form] } },
        'listConfigDesignInfo.json': state.designs,
        'getConfigDesign.json': params.draft
          ? { ...base, content: state.draft, version: 0, status: 'UNPUBLISH' }
          : { ...state.designs[0], content: state.published },
        'list.json': [],
        'getAssociatedForm.json': state.links,
      }[url.split('/').pop()];
      return { success: true, content };
    }),
    postFormOnce: jest.fn(), getOnce: jest.fn(),
  };
  createYidaClient.mockReturnValue(client);
  return { state, client };
}

test('create and publish tabbed process details with explicit buttons, including a legacy republish', async () => {
  const { state, client } = fixture('process');
  client.postFormOnce.mockImplementation(async (url, payload) => {
    if (url.endsWith('/getConfigSchema.json')) { return { success: true, content: state.published }; }
    state.draft = JSON.parse(payload.content);
    if (url.endsWith('/createConfigDesign.json')) {
      state.designs = [{ ...base, version: 0, status: 'UNPUBLISH' }];
      return { success: true, content: base.designId };
    }
    expect(url).toContain('/publishAndSaveConfigDesign.json');
    state.published = JSON.parse(payload.content);
    state.designs[0].status = 'PUBLISH';
    state.designs[0].version++;
    return { success: true };
  });
  const apply = async (action, ...flags) => {
    const plan = await preview(action, ...flags);
    expect(plan.changed).toBe(true);
    const result = await execute(args(action, ...flags, '--apply', plan.fingerprint), auth);
    expect(result.readbackVerified).toBe(true);
  };
  fs.writeFileSync(file, '{}');
  await apply('layout', '--config', file);
  expect(flowProps(state.draft).buttons).toEqual([]);
  await apply('publish');
  expect(root(state.published).children.map(node => node.componentName)).toContain('DetailTabs');
  expect(flowProps(state.published).buttons).toEqual([]);

  // A legacy draft may match the enabled version byte for byte and still need repair.
  delete flowProps(state.draft).buttons;
  delete flowProps(state.published).buttons;
  await apply('publish');
  expect(flowProps(state.published).buttons).toEqual([]);
  const repeat = await preview('publish');
  expect(repeat.changed).toBe(false);
  client.postFormOnce.mockClear();
  const unchanged = await execute(args('publish', '--apply', repeat.fingerprint), auth);
  expect(unchanged.remoteWrites).toBe(0);
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

const configuredButtons = [{ code: 'approve', category: 'system' }, { code: 'notify', category: 'custom' }];
test.each([
  ['missing default', 'process', [], undefined, false],
  ['cleared configuration', 'process', configuredButtons, [], false],
  ['changed button', 'process', configuredButtons, [{ code: 'reject' }, configuredButtons[1]], false],
  ['preserved configuration', 'process', configuredButtons, configuredButtons, true],
  ['ordinary form', 'receipt', undefined, undefined, true],
])('publish verifies runtime flow buttons only: %s', async (_, formType, buttons, runtimeButtons, verified) => {
  const { state, client } = fixture(formType);
  state.designs = [{ ...base, version: 0, status: 'UNPUBLISH' }];
  state.draft = patch(null, formType === 'process', {}, formUuid);
  if (formType === 'process') { flowProps(state.draft).buttons = buttons; }
  client.postFormOnce.mockImplementation(async (url, payload) => {
    if (url.endsWith('/publishAndSaveConfigDesign.json')) {
      state.published = JSON.parse(payload.content);
      state.designs[0] = { ...base, version: 1, status: 'PUBLISH' };
      return { success: true };
    }
    expect(url).toContain('/getConfigSchema.json');
    const runtime = structuredClone(state.published);
    const props = root(runtime).children.at(-1).props;
    props.runtimeOnly = true;
    if (runtimeButtons === undefined) { delete props.buttons; }
    else { props.buttons = runtimeButtons; }
    return { success: true, content: runtime };
  });
  const plan = await preview('publish');
  const result = execute(args('publish', '--apply', plan.fingerprint), auth);
  if (verified) {
    await expect(result).resolves.toMatchObject({ readbackVerified: true });
  } else {
    await expect(result).rejects.toMatchObject({ details: { reason: 'inspect_before_retry',
      problem: 'runtime_buttons_mismatch', mutationAttempted: true, retrySafe: false } });
  }
  expect(client.postFormOnce).toHaveBeenCalledTimes(2);
});

test('draft preview is read-only, checks identity, then creates exactly once with matching readback', async () => {
  const { state, client } = fixture();
  fs.writeFileSync(file, JSON.stringify(layout));
  const flags = ['--config', file];
  const plan = await preview('layout', ...flags);
  expect(client.postFormOnce).not.toHaveBeenCalled();
  const apply = args('layout', ...flags, '--apply', plan.fingerprint);
  await expect(execute(apply, { ...auth, userId: 'other' })).rejects.toThrow('stale_preview');
  client.postFormOnce.mockImplementation(async (_, payload) => {
    state.designs = [{ ...base, version: 0, status: 'UNPUBLISH' }];
    state.draft = JSON.parse(payload.content);
    return { success: true, content: base.designId };
  });
  expect((await execute(apply, auth)).readbackVerified).toBe(true);
  await expect(execute(apply, auth)).rejects.toThrow('stale_preview');
  expect((await preview('layout', ...flags)).changed).toBe(false);
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('uncertain creation and two templates both require inspection, no retries', async () => {
  const { state, client } = fixture();
  fs.writeFileSync(file, JSON.stringify(layout));
  const flags = ['--config', file];
  const plan = await preview('layout', ...flags);
  client.postFormOnce.mockRejectedValue(new Error('timeout'));
  await expect(execute(args('layout', ...flags, '--apply', plan.fingerprint), auth)).rejects.toThrow('inspect_before_retry');
  state.designs = [base, base];
  await expect(preview('layout', ...flags)).rejects.toThrow('ambiguous_detail');
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('relation changes bind both OR fields, require fresh proof, recover a lost save receipt once', async () => {
  const { state, client } = fixture();
  fs.writeFileSync(file, JSON.stringify({ changes: [{ formUuid: child, visible: true }] }));
  const flags = ['--config', file];
  const plan = await preview('relations', ...flags);
  expect(plan.before[0].fields).toHaveLength(2);
  const apply = args('relations', ...flags, '--apply', plan.fingerprint);
  state.fields[0].parentFieldId = 'child';
  await expect(execute(apply, auth)).rejects.toThrow('stale_preview');
  state.fields[1].parentFieldId = 'child';
  await expect(execute(apply, auth)).rejects.toThrow('unverified_relation');
  for (const field of state.fields) { delete field.parentFieldId; }
  client.getOnce.mockImplementation(async (url, { config }) => {
    expect(url).toContain('saveAssociatedForm');
    expect(JSON.parse(config)).toEqual([{ formUuid: child, showTerm: 'y' }]);
    state.links[0].showTerm = 'y';
    throw new Error('timeout');
  });
  expect((await execute(apply, auth)).recoveredByReadback).toBe(true);
  expect(client.getOnce).toHaveBeenCalledTimes(1);
});

test('draft cannot masquerade as a new published version', () => {
  const before = { ...base, version: 0, draft: make(), buttons: [] };
  const after = { ...before, enabled: true, published: before.draft };
  expect(matches('publish', before, after, before.draft)).toBe(false);
  expect(matches('publish', before, { ...after, version: 1 }, before.draft)).toBe(true);
});

test('zero requires native empty marker, unauthorized or duplicate results are rejected without printing rows', () => {
  expect(assertRows({ currentPage: 0, totalCount: 0, values: null }, child, [], 1, 1)).toEqual([]);
  const row = { formUuid: child, formInstanceId: 'O1' };
  const page = { currentPage: 1, totalCount: 1, values: [row] };
  expect(assertRows(page, child, ['O1'], 1, 1)).toEqual(['O1']);
  expect(() => assertRows(page, child, [], 1, 1)).toThrow('unexpected_page');
  expect(() => assertRows({ ...page, totalCount: 2, values: [row, row] }, child, ['O1', 'O2'], 2, 1)).toThrow('duplicate_record');
  expect(() => assertRows(page, child, ['O2'], 1, 1)).toThrow('unexpected_record');
  expect(() => assertRows(null, child, [], 1, 1)).toThrow();
});

test('runtime authorization is limited to the selected app and read endpoints', () => {
  expect(allowRead('/APP_TEST/query/formProcInstData/getInstanceDatas.json', appType)).toBe(true);
  expect(allowRead('/APP_OTHER/query/formProcInstData/getInstanceDatas.json', appType)).toBe(false);
  expect(allowRead('/APP_TEST/query/formdata/saveAssociatedForm.json', appType)).toBe(false);
});
