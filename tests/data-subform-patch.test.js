'use strict';

const { run, validateArguments } = require('../lib/core/data-subform-patch');
const { classifyManagedMutation } = require('../lib/agent/managed-command-map');
const { assertManagedInvocation } = require('../lib/agent/managed-run');
const { run: data } = require('../lib/core/query-data');
const { buildCommandManifest } = require('../lib/core/command-manifest');

const target = { appType: 'APP_TEST', formUuid: 'FORM-1', formInstId: 'FINST-1', formName: 'Items', formType: 'receipt' };
const identity = { corpId: 'corp', userId: 'actor', baseUrl: 'https://example.invalid' };
const options = { table_field_id: 'lines', resolve_aliases: true };
const ok = content => ({ success: true, content });
const col = (fieldId, componentName, props = {}) => ({ componentName, props: { fieldId, ...props } });
const cell = (fieldId, componentName, value, rowId) => ({ fieldId, componentName, fieldData: { value }, rowId });
const patch = { append: [{ name: 'new', quantity: 3 }],
  update: [{ rowId: 'R3', values: { quantity: 0 } }], delete: ['R5'] };

function fixture(count = 10) {
  const cols = [col('product', 'TextField'), col('qty', 'NumberField')];
  const table = { ...col('table', 'TableField', { minItems: 0 }), children: cols };
  const aliases = [{ fieldId: 'table', alias: 'lines' }, { fieldId: 'product', alias: 'name' }, { fieldId: 'qty', alias: 'quantity' }];
  const other = col('other', 'TextField');
  const behaviors = [table, ...cols, other].map(node => ({ fieldId: node.props.fieldId, fieldBehavior: 'NORMAL' }));
  const schema = { version: 3, pages: [{ id: target.formUuid, componentsTree: [table, other], componentAlias: { items: aliases } }],
    instanceData: { id: target.formUuid, formInstId: target.formInstId, flowData: { behaviors } } };
  const state = { version: 3, gmtModified: 100, schema, table, behaviors, other: 'stay',
    rows: Array.from({ length: count }, (_, i) => [
      cell('product', 'TextField', 'duplicate', 'R' + (i + 1)),
      cell('qty', 'NumberField', '10', 'R' + (i + 1)),
    ]) };
  const project = row => Object.fromEntries(row.flatMap(c => {
    if (c.componentName === 'DepartmentSelectField') {
      return [[c.fieldId + '_id', c.fieldData.value.map(item => item.value)],
        [c.fieldId, c.fieldData.value.map(item => item.text?.zh_CN)]];
    }
    return [[c.fieldId, c.componentName === 'NumberField' ? Number(c.fieldData.value) : c.fieldData.value]];
  }));
  const get = jest.fn(async (url, params) => {
    if (url.endsWith('/batchGetDepts.json')) {return ok(state.departments);}
    if (url.endsWith('/queryOperatePermission.json')) {return ok({ OPERATE_EDIT: 'y' });}
    if (url.endsWith('/getFormEditSchema.json')) {return ok(state.schema);}
    if (url.endsWith('/getFormDataById.json')) {
      const cells = [cell('other', 'TextField', state.other)];
      if (state.rows.length) {cells.push(cell('table', 'TableField', state.rows));}
      return ok({ ...target, gmtModified: state.gmtModified, version: state.version,
        formData: { other: state.other, table: state.rows.slice(0, 50).map(project) }, instValue: JSON.stringify(cells) });
    }
    const currentPage = params.page || params.currentPage;
    const rows = state.rows.slice((currentPage - 1) * 50, currentPage * 50);
    const page = { currentPage, totalCount: state.rows.length };
    if (url.endsWith('/listTableDataByFormInstIdAndTableId.json')) {
      if (rows.length) {page.data = rows.map(project);}
      state.editPage?.(page);
    } else if (url.endsWith('/getInstSubTableDatas.json')) {
      page.limit = 50;
      if (rows.length) {page.values = rows.map(row => ({ instValue: JSON.stringify(row) }));}
      state.editNative?.(page);
    } else {throw new Error(url);}
    return ok(page);
  });
  const post = jest.fn(async (url, params) => {
    expect(url).toBe('/dingtalk/web/APP_TEST/query/formdata/editFormData.json');
    expect(params).toMatchObject({ version: 3, gmtModified: state.gmtModified, formUuid: 'FORM-1', formInstId: 'FINST-1' });
    const [item] = JSON.parse(params.value);
    state.rows = item.fieldData.value.map((row, index) => row.map(entry => ({ ...entry, rowId: entry.rowId || 'N' + index })));
    state.gmtModified++;
    state.afterSave?.();
    return ok(target.formInstId);
  });
  const invoke = (change, flags, actor = identity) => run({ target, options: { ...options, ...flags },
    patch: change, identity: actor, get, post, mode: 'receipt' });
  const apply = async change => {
    const { planHash } = await invoke(change);
    return invoke(change, { confirm_plan: planHash, confirm_delete: change.delete?.join(',') });
  };
  return { state, get, post, invoke, apply };
}

test('binds original row identities and one native edit to an authorized preview', async () => {
  const { invoke, state, post } = fixture();
  const preview = await invoke(patch);
  expect(preview).toMatchObject({ mutationPerformed: false, beforeCount: 10, afterCount: 10, preview: true,
    diff: { update: [{ index: 3, rowId: 'R3', changed: { qty: { before: 10, after: 0 } } }], delete: [{ index: 5 }] } });
  const flags = { confirm_plan: preview.planHash };
  for (const confirm_delete of [undefined, 'R1', 'R5,R5']) {
    await expect(invoke(patch, { ...flags, confirm_delete })).rejects.toMatchObject({ details: { reason: 'delete_confirmation_mismatch' } });
  }
  expect(post).not.toHaveBeenCalled();
  const saved = await invoke(patch, { ...flags, confirm_delete: 'R5' });
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.parse(post.mock.calls[0][1].tableFields)).toEqual({ table: { update: ['R3'], remove: ['R5'] } });
  expect(saved).toMatchObject({ readbackVerified: true, appended: [{ rowId: 'N9', index: 10 }],
    rowIds: ['R1', 'R2', 'R3', 'R4', 'R6', 'R7', 'R8', 'R9', 'R10', 'N9'] });
  expect(state.rows[2][1].fieldData.value).toBe('0');
  expect(state.rows[1][1].fieldData.value).toBe('10');
});

test('crosses page boundaries and validates untouched row order', async () => {
  const { apply, invoke, state } = fixture(51);
  expect(await invoke()).toMatchObject({ total: 51, pages: 2, complete: true });
  await apply({ update: [{ rowId: 'R51', values: { quantity: 42 } }] });
  expect(state.rows[50][1].fieldData.value).toBe('42');
});

test('empty table, duplicate appends and explicit clearing of a permitted last row', async () => {
  const { apply } = fixture(0);
  expect(await apply({ append: [{ name: 'A' }] })).toMatchObject({ rowIds: ['N0'] });
  expect(await apply({ append: [{ name: 'B' }, { name: 'B' }] })).toMatchObject({ rowIds: ['N0', 'N1', 'N2'] });
  expect(await apply({ delete: ['N0', 'N1', 'N2'] })).toMatchObject({ rowIds: [], afterCount: 0, readbackVerified: true });
});

test.each([
  ['duplicate', s => {s.rows[1].forEach(c => {c.rowId = 'R1';});}],
  ['missing', s => {delete s.rows[0][1].rowId;}],
  ['conflict', s => {s.rows[0][1].rowId = 'other';}],
  ['omitted page', s => {s.editPage = page => {if (page.currentPage === 2) {delete page.data;}};}],
  ['drifting total', s => {s.editNative = page => {page.totalCount++;};}],
  ['capped', s => {s.editPage = page => {page.totalCount = 3000;};}],
  ['hidden empty', s => {s.rows = []; s.editPage = page => {page.data = [];};}],
  ['concurrent read', s => {s.editPage = () => {s.gmtModified++;};}],
  ['historical schema', s => {s.schema.version = 4;}],
  ['read only', s => {s.behaviors[1].fieldBehavior = 'READONLY';}],
  ['hidden', s => {s.behaviors[2].hidden = true;}],
  ['add disabled', s => {s.table.props.addButtonBehavior = 'DISABLED';}],
  ['delete disabled', s => {s.table.props.showDelAction = false;}],
  ['wrong parent', s => {s.schema.instanceData.formInstId = 'FINST-2';}],
])('blocks unsafe snapshot or permission state: %s', async (_, alter) => {
  const { state, post, invoke } = fixture(51);
  alter(state);
  await expect(invoke(patch)).rejects.toMatchObject({ details: { mutationPerformed: false } });
  expect(post).not.toHaveBeenCalled();
});

test.each([{ delete: ['R1', 'R1'] }, { update: [{ rowId: 'R1', values: { quantity: 0 } }], delete: ['R1'] },
  { append: [{ other: 'x' }] }, { append: [{ rowId: 'R1' }] }, { append: [{ name: '' }] }, { delete: [1] },
  { update: [{ rowId: 'R2', values: { quantity: 'bad' } }] }])('rejects invalid patches %j', async change => {
  const { post, invoke } = fixture();
  await expect(invoke(change)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
});

test('minimum rows, required columns, no-op and stale previews never write', async () => {
  const { state, invoke, apply, post } = fixture(1);
  state.table.props.minItems = 1;
  state.table.children[0].props.required = true;
  await expect(invoke({ delete: ['R1'] })).rejects.toThrow();
  await expect(invoke({ append: [{ quantity: 2 }] })).rejects.toThrow();
  expect(await apply({ update: [{ rowId: 'R1', values: { quantity: 10 } }] })).toMatchObject({ noChange: true, mutationPerformed: false });
  const change = { append: [{ name: 'A' }] };
  const flags = { confirm_plan: (await invoke(change)).planHash };
  await expect(invoke({ append: [{ name: 'B' }] }, flags)).rejects.toThrow();
  await expect(invoke(change, flags, { ...identity, userId: 'second' })).rejects.toThrow();
  state.gmtModified++;
  await expect(invoke(change, flags)).rejects.toMatchObject({ details: { reason: 'plan_changed' } });
  expect(post).not.toHaveBeenCalled();
});

test.each(['timeout', 'conflict', 'reordered', 'other', 'rebuilt', 'readback'])('single submission on %s', async failure => {
  const { state, apply, post } = fixture();
  if (failure === 'timeout') {post.mockRejectedValueOnce(new Error('transport'));}
  if (failure === 'conflict') {post.mockResolvedValueOnce({ success: false, errorCode: 'TIANSHU_200007' });}
  if (failure === 'readback') {state.afterSave = () => {state.editNative = () => {throw new Error('read');};};}
  if (failure === 'other') {state.afterSave = () => {state.other = 'changed';};}
  if (failure === 'reordered') {state.afterSave = () => {state.rows.reverse();};}
  if (failure === 'rebuilt') {state.afterSave = () => {state.rows[0].forEach(c => {c.rowId = 'REBUILT';});};}
  await expect(apply(patch)).rejects.toMatchObject({ details: failure === 'conflict'
    ? { reason: 'snapshot_conflict', mutationPerformed: false }
    : { retrySafe: false, readbackVerified: false, readbackAllowed: true,
      sideEffectState: failure === 'timeout' ? 'unknown' : 'committed' } });
  expect(post).toHaveBeenCalledTimes(1);
});

test('arguments, authorization and receipts distinguish preview, execution and deletion', async () => {
  const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_TEST', OPENYIDA_AGENT_FORM_UUID: 'FORM-1',
    OPENYIDA_AGENT_CORP_ID: 'corp', OPENYIDA_AGENT_USER_ID: 'actor', OPENYIDA_AGENT_RUN_ID: 'run',
    OPENYIDA_AGENT_ATTEMPT_ID: 'attempt', OPENYIDA_AGENT_BASE_URL: 'https://fixture.invalid',
    OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48) };
  const args = ['update', 'subform', 'APP_TEST', 'FORM-1', '--inst-id', 'FINST-1', '--table-field-id', 'lines',
    '--expect-form-name', 'Items', '--expect-form-type', 'receipt', '--data-file', 'changes.json'];
  expect(assertManagedInvocation('data', args, { env })).toMatchObject({ appType: 'APP_TEST' });
  expect(() => assertManagedInvocation('data', ['update', 'subform', 'APP_WRONG', 'FORM-1'], { env }))
    .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  expect(classifyManagedMutation('data', args)).toBeNull();
  expect(classifyManagedMutation('data', [...args, '--confirm-plan', 'hash'])).toMatchObject({
    formUuid: 'FORM-1', operation: 'update_form_data',
  });
  await expect(data([...args, '--inst-id', 'other'])).rejects.toThrow();
  await expect(data([...args, '--use-latest-version', 'y'])).rejects.toThrow();
  await expect(data([...args, '--confirm-delete', 'R5'])).rejects.toThrow();
  const { invoke, post } = fixture();
  const { planHash } = await invoke(patch);
  const previous = process.env;
  process.env = { ...previous, ...env };
  try {
    expect(() => validateArguments('update', ['APP_TEST', 'FORM-2'], {})).toThrow(
      expect.objectContaining({ details: expect.objectContaining({ reason: 'managed_form_mismatch' }) }));
    await expect(invoke(patch, { confirm_plan: planHash, confirm_delete: 'R5' })).rejects
      .toMatchObject({ details: { reason: 'managed_delete_forbidden' } });
  } finally {process.env = previous;}
  expect(post).not.toHaveBeenCalled();
});

test('command manifest and runtime both require ordinary form mode', async () => {
  const command = buildCommandManifest().commands.find(item => item.id === 'data');
  const invocation = command.invocations.find(item => item.path.join(' ') === 'update subform');
  expect(invocation.args.find(arg => arg.name === 'expectFormType').enum).toEqual(['receipt']);
  const { get, post } = fixture();
  await expect(run({ target, options, identity, patch, get, post, mode: 'process' })).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

test.each(['blank', 'foreign-value', 'reused-id'])('last-row deletion verifies any native placeholder (%s)', async mode => {
  const { state, apply } = fixture(1);
  state.afterSave = () => {
    state.rows = [[cell('product', 'TextField', mode === 'foreign-value' ? 'unexpected' : null,
      mode === 'reused-id' ? 'R1' : 'new-empty')]];
  };
  const result = apply({ delete: ['R1'] });
  if (mode === 'blank') {
    await expect(result).resolves.toMatchObject({ afterCount: 1, plannedCount: 0, readbackVerified: true,
      rowIds: ['new-empty'], emptyPlaceholder: { rowId: 'new-empty' } });
  } else {
    await expect(result).rejects.toMatchObject({ code: 'DATA_SUBFORM_READBACK_UNVERIFIED' });
  }
});

test('department edits resolve IDs and names before writing and verify both after saving', async () => {
  const { state, invoke, apply, post } = fixture(1);
  state.table.children.push(col('dept', 'DepartmentSelectField'));
  state.behaviors.push({ fieldId: 'dept', fieldBehavior: 'NORMAL' });
  const change = { update: [{ rowId: 'R1', values: { dept: ['12'] } }] };
  state.departments = [];
  await expect(invoke(change)).rejects.toMatchObject({ details: { reason: 'unverified_department' } });
  expect(post).not.toHaveBeenCalled();
  state.departments = [{ emplId: '12', name: { zh_CN: '研发部' } }];
  await expect(apply(change)).resolves.toMatchObject({ readbackVerified: true });
  expect(state.rows[0].find(c => c.fieldId === 'dept').fieldData.value)
    .toEqual([{ value: '12', text: { zh_CN: '研发部' } }]);
  state.departments = [{ emplId: '13', name: { zh_CN: '财务部' } }];
  state.afterSave = () => {state.rows[0].find(c => c.fieldId === 'dept').fieldData.value[0].text.zh_CN = '13';};
  await expect(apply({ update: [{ rowId: 'R1', values: { dept: ['13'] } }] }))
    .rejects.toMatchObject({ details: { reason: 'department_label_mismatch', retrySafe: false } });
});

test('preserves typed cells and verifies link and file identities across native projections', async () => {
  const { state, apply, invoke, post } = fixture(2);
  const link = { appType: 'APP_REF', formUuid: 'FORM-VENDOR', formType: 'receipt' };
  const fields = [
    [col('file', 'AttachmentField'), [{ name: 'sample', downloadUrl: 'https://example.invalid/file' }]],
    [col('vendor', 'AssociationFormField', { associationForm: link }), [{ ...link, instanceId: 'A', title: 'same' }]],
    [col('due', 'DateField'), 1704038400000],
    [col('kind', 'SelectField', { dataSource: [{ value: 'A', text: 'A' }] }), 'A'],
  ];
  for (const [node, value] of fields) {
    const { fieldId } = node.props;
    state.table.children.push(node);
    state.behaviors.push({ fieldId, fieldBehavior: 'NORMAL' });
    state.rows.forEach(row => row.push(cell(fieldId, node.componentName, value, row[0].rowId)));
  }
  state.editNative = page => {
    for (const item of page.values) {
      const cells = JSON.parse(item.instValue);
      cells.find(c => c.fieldId === 'file').fieldData.value[0].editUrl = 'https://example.invalid/edit';
      item.instValue = JSON.stringify(cells);
    }
  };
  const update = vendor => ({ update: [{ rowId: 'R2', values: { vendor: [vendor], qty: 0 } }] });
  await expect(invoke(update({ ...link, formUuid: 'FORM-WRONG', instanceId: 'B', title: 'same' }))).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  const original = structuredClone(state.rows);
  const result = await apply(update({ ...link, instanceId: 'B', title: 'same' }));
  expect(result.readbackVerified).toBe(true);
  expect(state.rows[0]).toEqual(original[0]);
  expect(state.rows[1].find(c => c.fieldId === 'vendor').fieldData.value[0].instanceId).toBe('B');
  for (const fieldId of ['file', 'due', 'kind']) {
    expect(state.rows[1].find(c => c.fieldId === fieldId)).toEqual(original[1].find(c => c.fieldId === fieldId));
  }
});

test('a projected file with a different identity cannot justify saving a row', async () => {
  const { state, invoke, post } = fixture(1);
  state.table.children.push(col('photo', 'ImageField'));
  state.behaviors.push({ fieldId: 'photo', fieldBehavior: 'NORMAL' });
  state.rows[0].push(cell('photo', 'ImageField', [{ fileId: 'A' }], 'R1'));
  state.editNative = page => {
    const cells = JSON.parse(page.values[0].instValue);
    cells[2].fieldData.value[0].fileId = 'B';
    page.values[0].instValue = JSON.stringify(cells);
  };
  await expect(invoke({ append: [{ name: 'A' }] })).rejects.toMatchObject({ details: { reason: 'page_row_mismatch' } });
  expect(post).not.toHaveBeenCalled();
});
