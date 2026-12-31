'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
jest.mock('child_process', () => ({ execFile: jest.fn() }));
const { execFile } = require('child_process');
const {
  run,
  parseArgs,
  loadPlan,
  schedule,
  mapReferences,
  parseOutput,
  mergeCommandOutput,
  execute,
  expectedReadbackFields,
  readbackMatchesExpectedFields,
  normalizeAssociationReferences,
} = require('../lib/app/create-form/batch');
const { validateFormFieldDefinitions } = require('../lib/app/form-field-validator');
const { writableConfigHash } = require('../lib/app/form-view');

describe('dependency-aware form batches', () => {
  let dir;
  let file;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'form-batch-'));
    file = path.join(dir, 'forms.json');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
    process.exitCode = 0;
  });
  const form = key => ({ key, title: key, fields: [{ type: 'TextField', label: '名称' }] });
  const write = forms => fs.writeFileSync(file, JSON.stringify({ forms }));
  const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

  test('references infer dependencies, fields files resolve relative to the plan', () => {
    fs.writeFileSync(path.join(dir, 'order-fields.json'), JSON.stringify([{ formUuid: { $form: 'customer' }, mainFieldId: { $form: 'customer', field: '名称' } }]));
    write([form('customer'), form('product'), { key: 'order', title: '订单', fieldsFile: 'order-fields.json' }]);
    expect(loadPlan(file).groups).toEqual([['customer', 'product'], ['order']]);
    expect(mapReferences({ title: '{{ordinary text}}', id: { $form: 'customer', field: '名称' } }, (key, field) => key + ':' + field))
      .toEqual({ title: '{{ordinary text}}', id: 'customer:名称' });
  });

  test('normalizes compact same-batch association references before preflight', () => {
    const fields = [{
      type: 'AssociationFormField',
      label: '关联客户',
      associationForm: { $form: 'customer', field: '客户名称' },
    }];
    const normalized = normalizeAssociationReferences(fields, 'APP_X');
    const preflight = mapReferences(normalized, (_, field) => field ? 'textField_precheck' : 'FORM-PRECHECK');

    expect(normalized).toEqual([{
      type: 'AssociationFormField',
      label: '关联客户',
      associationForm: {
        appType: 'APP_X',
        formUuid: { $form: 'customer' },
        mainFieldId: { $form: 'customer', field: '客户名称' },
        mainFieldLabel: '客户名称',
        mainComponentName: 'TextField',
      },
    }]);
    expect(preflight[0].associationForm).toMatchObject({
      appType: 'APP_X',
      formUuid: 'FORM-PRECHECK',
      mainFieldId: 'textField_precheck',
      mainFieldLabel: '客户名称',
    });
    expect(validateFormFieldDefinitions(preflight)).toEqual([]);
  });

  test('compact association reference retains target type and presentation metadata', () => {
    const input = { type: 'AssociationFormField', associationForm: { $form: 'flow', field: '申请名称',
      formType: 'process', formTitle: '申请', tableShowType: 'custom', customTableFields: ['textField_name'] } };
    const result = normalizeAssociationReferences(input, 'APP_X');
    expect(result.associationForm).toMatchObject({ formType: 'process', formTitle: '申请', tableShowType: 'custom',
      customTableFields: ['textField_name'], formUuid: { $form: 'flow' } });
    expect(mapReferences(result, (_, field) => field ? 'textField_real' : 'FORM-REAL').associationForm.formType).toBe('process');
  });

  test('compact association reference infers a dependency and resolves real IDs', () => {
    write([
      form('customer'),
      {
        key: 'relation',
        title: '客户关系',
        fields: [{
          type: 'AssociationFormField',
          label: '关联客户',
          associationForm: { $form: 'customer', field: '名称' },
        }],
      },
    ]);

    const loaded = loadPlan(file, { appType: 'APP_X' });
    expect(loaded.groups).toEqual([['customer'], ['relation']]);
    expect(mapReferences(loaded.forms[1].fields, (key, field) =>
      field ? `FIELD-${key}-${field}` : `FORM-${key}`
    )[0].associationForm).toMatchObject({
      appType: 'APP_X',
      formUuid: 'FORM-customer',
      mainFieldId: 'FIELD-customer-名称',
    });
  });

  test.each([
    [form('a'), form('a')],
    [{ ...form('a'), dependsOn: ['missing'] }],
    [{ ...form('a'), dependsOn: ['b'] }, { ...form('b'), dependsOn: ['a'] }],
    [{ ...form('a'), fields: [{ id: { $form: 'a' } }] }],
  ])('rejects invalid graphs before execution: %j', (...forms) => {
    write(forms); expect(() => loadPlan(file)).toThrow();
  });

  test.each([
    [{ ...form('customer'), layout: 'grid' }, 'CREATE_FORM_INVALID_ARGUMENTS'],
    [{ ...form('customer'), theme: 'dark' }, 'CREATE_FORM_INVALID_ARGUMENTS'],
    [{ ...form('customer'), labelAlign: 'center' }, 'CREATE_FORM_INVALID_ARGUMENTS'],
    [{ ...form('customer'), icon: 'xian-qiye' }, 'CREATE_FORM_NAV_ICON_INVALID'],
    [{ ...form('customer'), locale: 'klingon' }, 'CREATE_FORM_INVALID_ARGUMENTS'],
    [{ ...form('customer'), title: '客户📇' }, 'OPENYIDA_ARTIFACT_EMOJI_FORBIDDEN'],
  ])('rejects invalid static definition before any batch execution: %j', async (invalidForm, errorCode) => {
    write([invalidForm]);
    const execute = executor();

    await expect(run(['APP_X', file], { execute })).rejects.toMatchObject({
      code: 'FORM_BATCH_INVALID',
      details: {
        reason: expect.objectContaining({ formKey: 'customer', errorCode }),
      },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(fs.existsSync(file + '.state.json')).toBe(false);
  });

  test('limits concurrency and starts ready dependents without waiting for unrelated forms', async () => {
    const a = deferred(); const b = deferred(); const c = deferred();
    const calls = [];
    const forms = [{ key: 'a', dependsOn: [] }, { key: 'b', dependsOn: [] }, { key: 'c', dependsOn: ['a'] }];
    const work = schedule(forms, 2, {}, async item => {
      calls.push(item.key); await { a, b, c }[item.key].promise; return { formUuid: item.key };
    }, () => {});
    await new Promise(setImmediate); expect(calls).toEqual(['a', 'b']);
    a.resolve(); await new Promise(setImmediate); expect(calls).toEqual(['a', 'b', 'c']);
    c.resolve(); b.resolve();
    expect(Object.values(await work).every(item => item.status === 'success')).toBe(true);
  });

  test('failure blocks dependents while unrelated work completes and known IDs survive', async () => {
    const results = {};
    const forms = [{ key: 'a', dependsOn: [] }, { key: 'b', dependsOn: ['a'] }, { key: 'c', dependsOn: [] }];
    const worker = jest.fn(async item => {
      if (item.key === 'a') { results.a.formUuid = 'FORM-A'; throw new Error('schema save failed'); }
      return { formUuid: 'FORM-C' };
    });
    await schedule(forms, 2, results, worker, () => {});
    expect(results.a).toMatchObject({ status: 'failed', formUuid: 'FORM-A' });
    expect(results.b.status).toBe('blocked');
    expect(results.c.status).toBe('success');
    expect(worker).toHaveBeenCalledTimes(3);
  });

  test('a newly known form ID is resumed once before dependents are classified as blocked', async () => {
    const results = {};
    const calls = [];
    const forms = [{ key: 'a', dependsOn: [] }, { key: 'b', dependsOn: ['a'] }];
    const worker = jest.fn(async item => {
      calls.push(item.key);
      if (item.key === 'a' && calls.filter(key => key === 'a').length === 1) {
        results.a.formUuid = 'FORM-A';
        throw new Error('post-create readback failed');
      }
      return { formUuid: item.key === 'a' ? 'FORM-A' : 'FORM-B' };
    });

    await schedule(forms, 2, results, worker, () => {});

    expect(calls).toEqual(['a', 'a', 'b']);
    expect(results.a).toMatchObject({ status: 'success', formUuid: 'FORM-A' });
    expect(results.b).toMatchObject({ status: 'success', formUuid: 'FORM-B' });
  });

  test('failure propagates through a reverse-ordered dependency chain', async () => {
    const forms = [{ key: 'c', dependsOn: ['b'] }, { key: 'b', dependsOn: ['a'] }, { key: 'a', dependsOn: [] }];
    const worker = jest.fn(async () => { throw new Error('failed'); });
    const results = await schedule(forms, 3, {}, worker, () => {});
    expect(results.c.status).toBe('blocked');
    expect(results.b.status).toBe('blocked');
    expect(worker).toHaveBeenCalledTimes(1);
  });

  test('failed child diagnostics preserve the safe error code in batch results', async () => {
    const error = Object.assign(new Error('save failed'), { output: {
      errorCode: 'CREATE_FORM_SAVE_FAILED', formUuid: 'FORM-A',
    } });
    const results = await schedule([{ key: 'a', dependsOn: [] }], 1, {}, async () => { throw error; }, () => {});
    expect(results.a).toMatchObject({ status: 'failed', error: 'save failed', errorCode: 'CREATE_FORM_SAVE_FAILED', formUuid: 'FORM-A' });
  });

  test('an interrupted task is blocked from recreation on restart', async () => {
    const worker = jest.fn();
    const results = await schedule([{ key: 'a', dependsOn: [] }, { key: 'b', dependsOn: ['a'] }], 2, { a: { status: 'running' } }, worker, () => {});
    expect(worker).not.toHaveBeenCalled();
    expect(results.b.status).toBe('blocked');
  });

  function executor(failSchema = false) {
    return jest.fn(async args => {
      if (args[0] === 'login') { return { success: true, base_url: 'https://example.test' }; }
      if (args[1] === 'validate-fields') { return { success: true }; }
      if (args[1] === 'create') { return { success: true, formUuid: 'FORM-' + args[3] }; }
      if (failSchema) { throw new Error('readback failed'); }
      return { success: true, formUuid: args[2], fields: [{ label: '名称', componentName: 'TextField', fieldId: 'textField_name' }] };
    });
  }

  test('emits independent receipts for new forms and none on a read-only rerun', async () => {
    write([form('a'), form('b')]);
    const execute = executor();
    const output = await run(['APP_X', file, '--json'], { execute });
    expect(output.mutations).toHaveLength(2);
    expect(new Set(output.mutations.map(item => item.eventId)).size).toBe(2);
    expect(output.mutations.map(item => item.formUuid).sort()).toEqual(['FORM-a', 'FORM-b']);
    expect(output.mutations[0]).toMatchObject({ schemaVersion: 'openyida.mutation.v1',
      source: 'openyida-cli', operation: 'create_form', status: 'succeeded', appType: 'APP_X' });
    const rerun = await run(['APP_X', file, '--json'], { execute });
    expect(rerun.mutations).toEqual([]);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(2);
  });

  test('partial failure preserves successful resource receipts without reporting failed children', async () => {
    write([form('a'), form('b')]);
    const base = executor();
    const output = await run(['APP_X', file, '--json'], { execute: async args => {
      if (args[1] === 'create' && args[3] === 'b') {throw new Error('create failed');}
      return base(args);
    } });
    expect(output.success).toBe(false);
    expect(output.mutations).toEqual([expect.objectContaining({ formUuid: 'FORM-a', operation: 'create_form' })]);
    expect(output.results.b.status).toBe('failed');
  });

  test('explicit reuse of an existing form does not announce creation', async () => {
    write([{ ...form('existing'), formUuid: 'FORM-existing' }]);
    const execute = executor();
    const output = await run(['APP_X', file, '--json'], { execute });
    expect(output.success).toBe(true);
    expect(output.mutations).toEqual([]);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(0);
  });

  test('acknowledged pending default views allow dependent schemas and are resumed by reads only', async () => {
    write([form('a'), { ...form('b'), dependsOn: ['a'] }]);
    const expected = { staticConfig: {}, defaultConfig: { showFields: ['name', 'formInstanceTitle'] } };
    const previous = { staticConfig: {}, defaultConfig: { showFields: ['formInstanceTitle', 'name'] } };
    let verified = false;
    const base = executor();
    const execute = jest.fn(async args => {
      if (args[0] === 'form-view') {return { success: true, config: verified ? expected : previous };}
      if (args[1] === 'create' && args[3] === 'a') {
        throw Object.assign(new Error('view pending'), { output: { errorCode: 'CREATE_FORM_DEFAULT_VIEW_FAILED', details: {
          formUuid: 'FORM-a', mutationAccepted: true, expectedHash: writableConfigHash(expected),
          target: { viewUuid: 'VIEW-a' }, readbackStatus: 'stale',
        } } });
      }
      return base(args);
    });
    const first = await run(['APP_X', file], { execute });
    expect(first).toMatchObject({ success: false, recoveryAction: 'verify_pending_default_views',
      results: { a: { status: 'success', schemaVerified: true, defaultViewVerified: false }, b: { status: 'success' } },
      nextAction: [{ commandId: 'form-view', args: { action: 'inspect', appType: 'APP_X', formUuid: 'FORM-a', viewUuid: 'VIEW-a' },
        argv: ['form-view', 'inspect', 'APP_X', 'FORM-a', 'VIEW-a', '--json'] }] });
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(2);
    expect(execute.mock.calls.some(([args]) => args[1] === 'resume')).toBe(false);
    expect(first.mutations.map(item => item.formUuid).sort()).toEqual(['FORM-a', 'FORM-b']);
    verified = true;
    execute.mockClear();
    process.exitCode = 0;
    const resumed = await run(['APP_X', file], { execute });
    expect(resumed).toMatchObject({ success: true, results: { a: { defaultViewVerified: true } } });
    expect(execute.mock.calls.some(([args]) => ['create', 'resume'].includes(args[1]))).toBe(false);
    expect(resumed.mutations).toEqual([]);
    expect(JSON.parse(fs.readFileSync(file + '.state.json')).results.a.defaultViewVerified).toBe(true);
  });
  test('unknown default-view writes stay inspect-only even when the same plan is run again', async () => {
    write([form('a')]);
    const before = { staticConfig: {}, defaultConfig: { showFields: ['formInstanceTitle', 'name'] } };
    const expected = { staticConfig: {}, defaultConfig: { showFields: ['name', 'formInstanceTitle'] } };
    const base = executor();
    const execute = jest.fn(async args => {
      if (args[0] === 'form-view') {return { config: before };}
      if (args[1] === 'create') {throw Object.assign(new Error('timeout'), { output: {
        errorCode: 'CREATE_FORM_DEFAULT_VIEW_FAILED', details: { formUuid: 'FORM-a',
          target: { viewUuid: 'VIEW-a' }, expectedHash: writableConfigHash(expected), sideEffectState: 'unknown' },
      } });}
      return base(args);
    });
    const first = await run(['APP_X', file], { execute });
    expect(first.recoveryAction).toBe('verify_pending_default_views');
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1);
    execute.mockClear(); process.exitCode = 0;
    const next = await run(['APP_X', file], { execute });
    expect(next).toMatchObject({ success: false, results: { a: { schemaVerified: true,
      defaultViewConfigured: false, defaultViewVerified: false } } });
    expect(execute.mock.calls.some(([args]) => ['create', 'resume'].includes(args[1]))).toBe(false);
  });

  test.each(['--check', '0', '5', '1.5', 'invalid'])('a later concurrency cannot hide an invalid value %s', async value => {
    write([form('a')]);
    const execute = executor();
    await expect(run(['APP_X', file, '--concurrency', value, '--concurrency', '2'], { execute }))
      .rejects.toMatchObject({ code: 'FORM_BATCH_INVALID' });
    expect(execute).not.toHaveBeenCalled();
    expect(fs.existsSync(file + '.state.json')).toBe(false);
    expect(fs.existsSync(file + '.state.json.lock')).toBe(false);
  });

  test('valid repeated concurrency keeps the last value and the actual check flag', () => {
    const args = ['APP_X', file, '--concurrency', '1', '--concurrency', '2'];
    expect(parseArgs(args)).toMatchObject({ concurrency: 2, check: false });
    expect(parseArgs([...args, '--check'])).toMatchObject({ concurrency: 2, check: true });
  });

  test('an authenticated external parent can still run the form creation flow', async () => {
    write([form('a')]);
    const execute = executor();
    await jest.isolateModulesAsync(async () => {
      const auth = require('../lib/auth/auth-provider');
      auth.registerAuthProvider({
        id: 'test-runtime',
        prepare: async () => ({ base_url: 'https://example.test', user_id: 'user-1', corp_id: 'corp-1' }),
        getHeaders: async () => ({}),
      });
      const args = ['APP_X', file, '--concurrency', '2'];
      await auth.prepareAuthProvider({ command: 'create-form', args: ['batch', ...args] });
      const result = await require('../lib/app/create-form/batch').run(args, { execute });
      expect(result.success).toBe(true);
      expect(execute.mock.calls.filter(([argv]) => argv[1] === 'create')).toHaveLength(1);
    });
  });

  test('check performs local validation only and creates no checkpoint', async () => {
    write([form('a')]); const execute = executor();
    const output = await run(['APP_X', file, '--check'], { execute });
    expect(output.checked).toBe(true);
    expect(execute.mock.calls.every(([args]) => args[1] === 'validate-fields')).toBe(true);
    expect(fs.existsSync(file + '.state.json')).toBe(false);
  });

  test('forwards per-form layout, theme and label options to create', async () => {
    write([{
      ...form('styled'),
      layout: 'section',
      theme: 'comfortable',
      labelAlign: 'right',
      icon: 'name-card',
      locale: 'ja_JP',
    }]);
    const execute = executor();

    await run(['APP_X', file], { execute });

    const argv = execute.mock.calls.map(([args]) => args).find(args => args[1] === 'create');
    expect(argv).toEqual([
      'create-form',
      'create',
      'APP_X',
      'styled',
      JSON.stringify(form('styled').fields),
      '--no-open',
      '--layout',
      'section',
      '--theme',
      'comfortable',
      '--label-align',
      'right',
      '--icon',
      'name-card',
      '--locale',
      'ja_JP',
    ]);
  });

  test('real IDs and fields bind after readback; repeated run reuses completed forms', async () => {
    write([form('customer'), { ...form('order'), fields: [{ formUuid: { $form: 'customer' }, mainFieldId: { $form: 'customer', field: '名称' } }] }]);
    const execute = executor();
    const firstOutput = await run(['APP_X', file], { execute });
    expect(firstOutput).toMatchObject({
      success: true,
      appUrl: 'https://example.test/APP_X/workbench',
      results: {
        customer: {
          url: 'https://example.test/APP_X/workbench/FORM-customer',
          formUrl: 'https://example.test/APP_X/workbench/FORM-customer',
          appUrl: 'https://example.test/APP_X/workbench',
        },
      },
    });
    const order = execute.mock.calls.map(([args]) => args).find(args => args[1] === 'create' && args[3] === 'order');
    expect(JSON.parse(order[4])).toEqual([{ formUuid: 'FORM-customer', mainFieldId: 'textField_name' }]);
    execute.mockClear();
    const repeatedOutput = await run(['APP_X', file], { execute });
    expect(execute.mock.calls.some(([args]) => args[1] === 'create')).toBe(false);
    expect(repeatedOutput.results.customer).toMatchObject({
      formUrl: 'https://example.test/APP_X/workbench/FORM-customer',
      appUrl: 'https://example.test/APP_X/workbench',
    });
    expect(fs.existsSync(file + '.state.json.lock')).toBe(false);
  });

  test('readback failure records the created ID and never silently retries creation', async () => {
    write([form('a')]);
    const execute = executor(true);
    const output = await run(['APP_X', file], { execute });
    expect(output.results.a).toMatchObject({ status: 'failed', formUuid: 'FORM-a' });
    execute.mockClear();
    const retry = await run(['APP_X', file], { execute });
    expect(retry).toMatchObject({
      success: false,
      errorCode: 'FORM_BATCH_PARTIAL_FAILURE',
      recoveryAction: 'verify_pending_schemas',
    });
    expect(retry.nextAction[0].argv).toEqual(['get-schema', 'APP_X', 'FORM-a', '--field-map-json']);
    expect(execute.mock.calls.some(([args]) => args[1] === 'create')).toBe(false);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'resume')).toEqual([[
      ['create-form', 'resume', 'APP_X', 'FORM-a', JSON.stringify(form('a').fields), '--require-saved-schema', '--json'],
    ]]);
  });

  test('unknown write outcomes require inspection instead of unchanged-plan retry', async () => {
    write([form('a')]);
    const execute = jest.fn(async args => {
      if (args[0] === 'login' || args[1] === 'validate-fields') { return { success: true }; }
      if (args[1] === 'create') { throw new Error('connection closed before a resource ID was returned'); }
      throw new Error('unexpected command');
    });

    const output = await run(['APP_X', file], { execute });

    expect(output).toMatchObject({
      success: false,
      errorCode: 'FORM_BATCH_PARTIAL_FAILURE',
      recoveryAction: 'inspect_unknown_write_then_reconcile',
      results: { a: { status: 'failed' } },
    });
    expect(output.results.a).not.toHaveProperty('formUuid');
    expect(output.nextAction).toBe(output.recoveryAction);
  });

  test('pending saves keep the first error and original ID across retries, without replaying successful peers', async () => {
    write([form('a'), form('b')]);
    const base = executor();
    let visible = false;
    const execute = jest.fn(async args => {
      if (args[1] === 'create' && args[3] === 'a') {
        throw Object.assign(new Error('save failed'), { output: {
          formUuid: 'FORM-a', errorCode: 'CREATE_FORM_SAVE_SCHEMA_FAILED', errorMsg: 'save failed',
        } });
      }
      if (args[1] === 'resume') {
        expect(args).toContain('--require-saved-schema');
        expect(args[3]).toBe('FORM-a');
        if (!visible) {
          throw Object.assign(new Error('not visible'), { output: { errorCode: 'CREATE_FORM_RESUME_SCHEMA_INVALID' } });
        }
        return { success: true, formUuid: 'FORM-a', defaultView: { readbackVerified: true, changed: false } };
      }
      return base(args);
    });
    const first = await run(['APP_X', file], { execute });
    expect(first.results.a).toMatchObject({ originalErrorCode: 'CREATE_FORM_SAVE_SCHEMA_FAILED',
      originalError: 'save failed', errorCode: 'CREATE_FORM_RESUME_SCHEMA_INVALID', schemaReadbackPending: true });
    expect(first.mutations.map(m => m.formUuid)).toEqual(['FORM-b']);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'resume')).toHaveLength(1);
    const second = await run(['APP_X', file], { execute });
    expect(second.results.a).toEqual(first.results.a);
    expect(second.mutations).toEqual([]);
    // A pre-upgrade file contains only the last read error.
    const state = JSON.parse(fs.readFileSync(first.stateFile, 'utf8'));
    state.results.a = { status: 'failed', formUuid: 'FORM-a', errorCode: 'CREATE_FORM_RESUME_SCHEMA_INVALID' };
    fs.writeFileSync(first.stateFile, JSON.stringify(state));
    visible = true;
    const final = await run(['APP_X', file], { execute });
    expect(final).toMatchObject({ success: true, mutations: [], results: {
      a: { status: 'success', formUuid: 'FORM-a', schemaVerified: true, defaultViewVerified: true },
    } });
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(2);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'resume')).toHaveLength(3);
  });

  test.each(['getFormSchema', 'saveFormSchema'])('a failure at %s resumes the known ID with the appropriate write guard', async stage => {
    write([form('a')]);
    const execute = jest.fn(async args => {
      if (args[0] === 'login' || args[1] === 'validate-fields') { return { success: true }; }
      if (args[1] === 'create') {
        throw Object.assign(new Error('schema request failed'), {
          output: { success: false, formUuid: 'FORM-HALF-A', stage },
        });
      }
      if (args[1] === 'resume') {
        return { success: true, formUuid: args[3], recoveredBlankShell: stage === 'getFormSchema' };
      }
      return { success: true, formUuid: args[2], fields: [{ label: '名称', componentName: 'TextField', fieldId: 'textField_name' }] };
    });

    const output = await run(['APP_X', file], { execute });

    expect(output).toMatchObject({
      success: true,
      results: { a: { status: 'success', formUuid: 'FORM-HALF-A' } },
    });
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'resume')).toEqual([[
      ['create-form', 'resume', 'APP_X', 'FORM-HALF-A', JSON.stringify(form('a').fields),
        ...(stage === 'saveFormSchema' ? ['--require-saved-schema'] : []), '--json'],
    ]]);
  });

  test('a successful create with an empty readback resumes inside the same batch', async () => {
    write([form('a')]);
    let readCount = 0;
    const execute = jest.fn(async args => {
      if (args[0] === 'login' || args[1] === 'validate-fields') { return { success: true }; }
      if (args[1] === 'create') { return { success: true, formUuid: 'FORM-EMPTY-A' }; }
      if (args[1] === 'resume') {
        expect(args).toContain('--require-saved-schema');
        return { success: true, formUuid: 'FORM-EMPTY-A' };
      }
      readCount++;
      return {
        success: true,
        formUuid: 'FORM-EMPTY-A',
        fields: readCount === 1 ? [] : [{ label: '名称', componentName: 'TextField', fieldId: 'textField_name' }],
      };
    });

    const output = await run(['APP_X', file], { execute });

    expect(output).toMatchObject({
      success: true,
      results: { a: { status: 'success', formUuid: 'FORM-EMPTY-A' } },
    });
    expect(execute.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1);
    expect(execute.mock.calls.filter(([args]) => args[1] === 'resume')).toHaveLength(1);
  });

  test('readback matching ignores layout fields and requires real business fields', () => {
    const fields = [
      { type: 'Divider', title: '基本信息' },
      { type: 'ColumnContainer', children: [[{ type: 'TextField', label: '名称' }], [{ type: 'NumberField', label: '金额' }]] },
    ];
    expect(expectedReadbackFields(fields)).toEqual([
      { label: '名称', componentName: 'TextField' },
      { label: '金额', componentName: 'NumberField' },
    ]);
    expect(readbackMatchesExpectedFields({
      formUuid: 'FORM-A',
      fields: [{ label: '名称', componentName: 'TextField' }],
    }, fields)).toBe(false);
    expect(readbackMatchesExpectedFields({
      formUuid: 'FORM-A',
      fields: [
        { label: '名称', componentName: 'TextField' },
        { label: '金额', componentName: 'NumberField' },
      ],
    }, fields)).toBe(true);
  });

  test('batch help is discoverable without a plan or side effects', async () => {
    expect(parseArgs(['--help'])).toEqual({ help: true });
    expect(await run(['--help'])).toMatchObject({ success: true, help: true });
    expect(console.log).not.toHaveBeenCalled();
  });

  test('reuse and plan fingerprints prevent accidental duplicate resources', async () => {
    write([{ ...form('a'), formUuid: 'FORM-existing' }]); const execute = executor();
    await run(['APP_X', file], { execute });
    expect(execute.mock.calls.some(([args]) => args[1] === 'create')).toBe(false);
    write([form('changed')]); execute.mockClear();
    await expect(run(['APP_X', file], { execute })).rejects.toThrow();
    expect(execute.mock.calls.some(([args]) => args[1] === 'create')).toBe(false);
  });

  test('parses pretty JSON and preserves a structured failure result', () => {
    expect(parseOutput('{\n"success":true\n}')).toEqual({ success: true });
    expect(parseOutput('progress\n{"success":false,"formUuid":"FORM-A"}\n')).toEqual({ success: false, formUuid: 'FORM-A' });
    expect(parseOutput('progress\n{"success":false,"formUuid":"FORM-A"}\n{"success":false,"errorCode":"ERROR"}').formUuid).toBe('FORM-A');
    expect(() => parseArgs(['APP_X', file, '--concurrency', '0'])).toThrow();
  });

  test('machine children request JSON once and parse existing success output', async () => {
    execFile.mockImplementation((_node, argv, _options, callback) => {
      expect(argv.filter(arg => arg === '--json')).toHaveLength(1);
      expect(argv.filter(arg => arg === '--quiet')).toHaveLength(1);
      callback(null, '{\n"success":true,"formUuid":"FORM-A"\n}', '');
    });
    await expect(execute(['create-form', 'create', 'APP_X', 'A', '[]', '--json', '--quiet']))
      .resolves.toEqual({ success: true, formUuid: 'FORM-A' });
    execFile.mockImplementationOnce((_node, _argv, _options, callback) => {
      callback(null, 'progress\n{"success":true,"formUuid":"FORM-B"}', '');
    });
    await expect(execute(['create-form', 'create', 'APP_X', 'B', '[]']))
      .resolves.toEqual({ success: true, formUuid: 'FORM-B' });
  });

  test('stderr failure retains error code and an earlier created ID without argv', async () => {
    execFile.mockImplementation((_node, _argv, _options, callback) => {
      callback(new Error('Command failed: private argv'), '{"success":true,"formUuid":"FORM-A"}',
        JSON.stringify({ success: false, errorCode: 'CREATE_FORM_SAVE_FAILED', errorMsg: 'save failed', details: { token: 'private-token' } }));
    });
    await expect(execute(['create-form', 'create', 'APP_X', 'A', '[]'])).rejects.toMatchObject({
      message: 'save failed', output: { success: false, errorCode: 'CREATE_FORM_SAVE_FAILED', errorMsg: 'save failed', formUuid: 'FORM-A' },
    });
  });

  test.each(['stdout', 'stderr'])('child default-view recovery details survive %s diagnostics and scheduling', async stream => {
    const details = { formUuid: 'FORM-A', target: { appType: 'APP_X', formUuid: 'FORM-A', viewUuid: 'VIEW-A', token: 'private-token' },
      expectedHash: 'a'.repeat(64), mutationAccepted: true, sideEffectState: 'accepted_unverified',
      causeCode: 'FORM_VIEW_READBACK_MISMATCH', backupPath: '/tmp/view-backup.json', token: 'private-token' };
    const failure = { success: false, formUuid: 'FORM-A', errorCode: 'CREATE_FORM_DEFAULT_VIEW_FAILED', error: 'readback mismatch', details };
    const summary = { success: false, errorCode: failure.errorCode, errorMsg: failure.error };
    const execFileImpl = jest.fn((_node, _argv, _options, callback) => callback(new Error('private argv'),
      JSON.stringify(stream === 'stdout' ? failure : { success: true, formUuid: 'FORM-A' }),
      JSON.stringify(stream === 'stderr' ? failure : summary)));
    const results = await schedule([{ key: 'a', dependsOn: [] }, { key: 'b', dependsOn: ['a'] }], 1, {},
      () => execute(['create-form', 'create', 'APP_X', 'A', '[]'], { execFile: execFileImpl }), () => {});
    expect(results.a).toMatchObject({ status: 'failed', formUuid: 'FORM-A', defaultView: {
      viewUuid: 'VIEW-A', expectedHash: details.expectedHash, mutationAccepted: true,
      readbackVerified: false, sideEffectState: 'accepted_unverified', causeCode: details.causeCode, backupPath: details.backupPath } });
    expect(results.b.status).toBe('blocked');
    expect(execFileImpl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(results)).not.toMatch(/private-token|private argv/);
  });

  test('default-view recovery never borrows details from another created form', async () => {
    const execFileImpl = jest.fn((_node, _argv, _options, callback) => callback(new Error('failed'),
      JSON.stringify({ success: false, formUuid: 'FORM-OTHER', errorCode: 'CREATE_FORM_DEFAULT_VIEW_FAILED',
        details: { mutationAccepted: true, expectedHash: 'a'.repeat(64), target: { viewUuid: 'VIEW-OTHER' } } }),
      JSON.stringify({ success: false, formUuid: 'FORM-A', errorCode: 'CREATE_FORM_DEFAULT_VIEW_FAILED', error: 'failed' })));
    await expect(execute(['create-form', 'create'], { execFile: execFileImpl })).rejects.toMatchObject({
      output: { formUuid: 'FORM-A' },
    });
    await execute(['create-form', 'create'], { execFile: execFileImpl }).catch(error => expect(error.output.details).toBeUndefined());
  });

  test('failure diagnostics redact grant and bearer secrets before truncating', async () => {
    const previous = process.env.OPENYIDA_AGENT_TASK_GRANT;
    process.env.OPENYIDA_AGENT_TASK_GRANT = 'fixture-secret-grant';
    execFile.mockImplementation((_node, _argv, _options, callback) => {
      callback(new Error('Command failed: private argv'), '', JSON.stringify({ success: false, errorCode: 'CREATE_FORM_FAILED',
        errorMsg: 'fixture-secret-grant Authorization: Bearer private-access-token password=private-password ' + 'x'.repeat(5000) }));
    });
    try {
      expect.assertions(3);
      await execute(['create-form', 'create', 'APP_X', 'A', '[]']).catch(error => {
        expect(error.message).toHaveLength(2048);
        expect(error.message).toContain('***');
        expect(JSON.stringify(error.output)).not.toMatch(/fixture-secret-grant|private-access-token|private-password|private argv/);
      });
    } finally {
      if (previous === undefined) { delete process.env.OPENYIDA_AGENT_TASK_GRANT; }
      else { process.env.OPENYIDA_AGENT_TASK_GRANT = previous; }
    }
  });

  test('non-JSON stderr is bounded and redacted; empty failures omit argv', async () => {
    execFile.mockImplementationOnce((_node, _argv, _options, callback) => {
      callback(new Error('Command failed: private argv'), '', 'Bearer private-access-token');
    });
    await expect(execute(['create-form', 'validate-fields', '[]']))
      .rejects.toMatchObject({ message: 'Bearer ***' });
    execFile.mockImplementationOnce((_node, _argv, _options, callback) => {
      callback(Object.assign(new Error('Command failed: private argv'), { code: 'ETIMEDOUT' }), '', '');
    });
    await expect(execute(['create-form', 'validate-fields', '[]']))
      .rejects.toMatchObject({ message: 'Missing command result', output: { errorCode: 'ETIMEDOUT' } });
  });

  test.each([
    'request failed: {"accessToken":"private-access"}',
    'request failed: {"refresh_token":"private-refresh","other":"private-tail"}',
    'request failed: {"authorization":{"value":"private-nested"}}',
    'request failed: {"accessToken":"private-incomplete',
    'request failed: {"access\\u0054oken":"private-escaped-key"}',
    'request failed: {\\"accessToken\\":\\"private-escaped-json\\"}',
  ])('embedded quoted credentials never enter structured failure summaries: %s', async message => {
    execFile.mockImplementationOnce((_node, _argv, _options, callback) => {
      callback(new Error('Command failed: private argv'), '',
        JSON.stringify({ success: false, errorCode: 'CREATE_FORM_FAILED', errorMsg: message }));
    });
    expect.assertions(3);
    await execute(['create-form', 'validate-fields', '[]']).catch(error => {
      expect(error.message).toMatch(/^request failed: \{\\?\[REDACTED\]$/);
      expect(error.output.errorCode).toBe('CREATE_FORM_FAILED');
      expect(JSON.stringify(error.output)).not.toContain('private-');
    });
  });

  test('unparseable stderr with quoted secrets is discarded before batch state persistence', async () => {
    execFile.mockImplementationOnce((_node, _argv, _options, callback) => {
      callback(new Error('Command failed: private argv'), '', 'network failed: {"apiKey":"private-key"}\nbroken JSON');
    });
    const results = await schedule([{ key: 'a', dependsOn: [] }], 1, {},
      () => execute(['create-form', 'create', 'APP_X', 'A', '[]']), () => {});
    expect(results.a.error).toBe('network failed: {[REDACTED]');
    expect(JSON.stringify(results)).not.toContain('private-key');
  });

  test('merges partial resource identity with structured child diagnostics on failure', async () => {
    const stdout = 'progress\n{"formUuid":"FORM-HALF-A"}\n';
    const stderr = '{"success":false,"errorCode":"SAVE_FAILED","message":"schema save failed"}\n';
    expect(mergeCommandOutput(stdout, stderr, true)).toEqual({
      formUuid: 'FORM-HALF-A',
      success: false,
      errorCode: 'SAVE_FAILED',
      message: 'schema save failed',
    });

    const execFileImpl = jest.fn((runtime, argv, options, callback) => {
      callback(new Error('Command failed'), stdout, stderr);
    });
    await expect(execute(['create-form', 'create'], { execFile: execFileImpl })).rejects.toMatchObject({
      message: 'schema save failed',
      output: {
        formUuid: 'FORM-HALF-A',
        success: false,
        errorCode: 'SAVE_FAILED',
      },
    });
  });

  test.each([
    ['errorMsg', 'schema save failed'],
    ['error', 'HTTP 409 concurrent mutation'],
  ])('uses structured %s before raw stderr diagnostics', async (field, message) => {
    const execFileImpl = jest.fn((_command, _args, _options, callback) => {
      callback(new Error('Command failed'), '', `request failed\n${JSON.stringify({ success: false, [field]: message })}\n`);
    });

    await expect(execute(['create-form', 'create'], { execFile: execFileImpl }))
      .rejects.toMatchObject({ message, output: { success: false, errorMsg: message } });
  });
});
