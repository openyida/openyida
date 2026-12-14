'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _private: { buildEmptyFormSchema, buildFormSchema } } = require('../lib/app/create-form');
const { applyFormDraft } = require('../lib/app/form-draft');

const bin = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');
const draftUsage = 'openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch] [--output <file>]';
const readDraftUsage = 'create-form draft [--draft-file <canvas.json>] (--index|--inspect <fieldIds>)';
const fileDraftExample = 'openyida create-form draft --draft-file canvas.json --data-file changes.json';
const indexDraftExample = 'openyida create-form draft --draft-file canvas.json --index';
const inspectDraftExample = 'openyida create-form draft --draft-file canvas.json --inspect textField_name,numberField_total';

function runCli(workspace, args, input, { env, ...options } = {}) {
  // Preserve native OS startup variables without inheriting credentials or AI host signals.
  const systemEnv = process.platform === 'win32'
    ? Object.fromEntries(Object.entries(process.env)
      .filter(([name]) => /^(SystemRoot|WINDIR|ComSpec|PATH|PATHEXT|TEMP|TMP)$/i.test(name)))
    : {};
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: workspace,
    env: {
      ...systemEnv,
      HOME: workspace,
      USERPROFILE: workspace,
      OPENYIDA_LANG: 'en',
      OPENYIDA_NO_AUTO_UPDATE: '1',
      NO_COLOR: '1',
      ...env,
    },
    input,
    encoding: 'utf8',
    timeout: 5000,
    ...options,
  });
}

function formContainer(draft) {
  const [page] = draft.componentsTree;
  const content = page.children.find(node => node.componentName === 'RootContent');
  return content.children.find(node => node.componentName === 'FormContainer');
}

function formFields(draft) {
  return formContainer(draft).children;
}

function buildCanvas(fields) {
  const { pages: [page], ...root } = fields
    ? buildFormSchema('草稿', fields, 'FORM_TEST', 'corp', 'APP_TEST')
    : buildEmptyFormSchema();
  return { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
}

describe('create-form draft CLI', () => {
  let workspace;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-draft-cli-'));
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  const canvasArgs = ['--draft-file', 'canvas.json'];
  const changesArgs = ['--data-file', 'changes.json'];

  function runDraft(args, input, env) {
    return runCli(workspace, ['create-form', 'draft', ...args], input, { env });
  }

  function runDraftFromCanvas(draft, changes) {
    fs.writeFileSync(path.join(workspace, 'canvas.json'), JSON.stringify(draft));
    return runDraft([...canvasArgs, '--data-file', JSON.stringify(changes)]);
  }

  function useHostDraft(draft) {
    const file = path.join(workspace, 'canvas.json');
    const source = JSON.stringify(draft);
    fs.writeFileSync(file, source);
    return {
      file,
      source,
      env: {
        OPENYIDA_DESIGNER_APP_TYPE: 'APP_TEST',
        OPENYIDA_DESIGNER_KIND: 'form',
        OPENYIDA_DESIGNER_DRAFT_FILE: file,
      },
    };
  }

  test('indexes explicit draft fields, layout columns and nested subtable fields in canvas order', () => {
    const draft = buildCanvas([
      { type: 'Divider', title: '费用信息' },
      { type: 'ColumnContainer', layout: '6:6', children: [
        [{ type: 'TextField', label: '备注' }],
        [{ type: 'NumberField', label: '金额' }],
      ] },
      { type: 'TableField', label: '费用明细', children: [{ type: 'NumberField', label: '金额' }] },
    ]);
    const [divider, layout, table] = formFields(draft);
    const [left, right] = layout.children;
    const [note] = left.children;
    const [amount] = right.children;
    const [lineAmount] = table.children;
    const source = JSON.stringify(draft);
    const file = path.join(workspace, 'canvas.json');
    fs.writeFileSync(file, source);

    const result = runDraft([...canvasArgs, '--index']);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      index: {
        kind: 'form',
        fields: [
          { id: divider.id, fieldId: divider.fieldId, componentName: 'Divider', label: '费用信息' },
          { id: layout.id, fieldId: layout.fieldId, componentName: 'ColumnsLayout', children: [
            { id: left.id, componentName: 'Column', children: [
              { id: note.id, fieldId: note.props.fieldId, componentName: 'TextField', label: '备注' },
            ] },
            { id: right.id, componentName: 'Column', children: [
              { id: amount.id, fieldId: amount.props.fieldId, componentName: 'NumberField', label: '金额' },
            ] },
          ] },
          { id: table.id, fieldId: table.props.fieldId, componentName: 'TableField', label: '费用明细', children: [
            { id: lineAmount.id, fieldId: lineAmount.props.fieldId, componentName: 'NumberField', label: '金额' },
          ] },
        ],
      },
    });
    const inspection = runDraft([...canvasArgs, '--inspect', `${left.id},${layout.fieldId}`]);
    expect(inspection.status).toBe(0);
    expect(JSON.parse(inspection.stdout).inspection.fields).toMatchObject([
      { id: left.id, componentName: 'Column', parentId: layout.id, childIds: [note.id] },
      { id: layout.id, fieldId: layout.fieldId, childIds: [left.id, right.id], config: { layout: '6:6' } },
    ]);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
  });

  test('inspects only exact requested IDs using the host draft and exposes local config without scripts', () => {
    const draft = buildCanvas([
      { type: 'SelectField', label: '类型', dataSource: ['差旅', '办公'] },
      { type: 'TableField', label: '费用明细', children: [{ type: 'NumberField', label: '金额', precision: 2, required: true }] },
      { type: 'TextField', label: '未请求字段' },
    ]);
    const [category, table] = formFields(draft);
    const [amount] = table.children;
    category.props.onChange = {
      type: 'JSExpression', value: 'EVENT_SCRIPT_MARKER', events: [{ type: 'actionRef', id: 'onCategoryChange' }],
    };
    amount.props.validation.push({
      type: 'customValidate', message: { zh_CN: '检查金额' }, param: { source: 'VALIDATOR_SCRIPT_MARKER' },
    });
    amount.props.remoteDataSource = { url: 'REMOTE_URL_MARKER', headers: { Authorization: 'SECRET_MARKER' } };
    draft.actions = { module: { source: 'WHOLE_ACTION_SOURCE_MARKER' } };
    const { file, source, env } = useHostDraft(draft);

    const result = runDraft(['--inspect', `${amount.props.fieldId}, ${category.id}, 金额, ${amount.id}, ${table.id}`], undefined, env);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const { ok, inspection } = JSON.parse(result.stdout);
    expect(ok).toBe(true);
    expect(inspection).toMatchObject({ kind: 'form', missingIds: ['金额'], ambiguousIds: [] });
    expect(inspection.fields).toMatchObject([
      { id: amount.id, fieldId: amount.props.fieldId, componentName: 'NumberField', parentId: table.id, config: {
        precision: 2, hasRemoteDataSource: true, validation: [
          { type: 'required' }, { type: 'customValidate', message: '检查金额' },
        ],
      } },
      { id: category.id, fieldId: category.props.fieldId, config: {
        eventBindings: { onChange: ['onCategoryChange'] }, options: [{ label: '差旅' }, { label: '办公' }],
      } },
      { id: table.id, fieldId: table.props.fieldId, childIds: [amount.id] },
    ]);
    expect(result.stdout).not.toMatch(/_MARKER|未请求字段|componentsTree|componentsMap/);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(fs.readdirSync(workspace)).toEqual(['canvas.json']);
  });

  test('reports ambiguous exact IDs without returning either matching field', () => {
    const draft = buildCanvas([{ type: 'TextField', label: '一级' }, { type: 'TextField', label: '二级' }]);
    const [first, second] = formFields(draft);
    first.id = second.props.fieldId;
    const { env } = useHostDraft(draft);

    const result = runDraft(['--inspect', `${first.id},missing`], undefined, env);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      inspection: { kind: 'form', fields: [], missingIds: ['missing'], ambiguousIds: [first.id] },
    });
  });

  test.each([
    [['--index', '--inspect', 'field']],
    [['--index', '--data-file', '[]']],
    [['--inspect', 'field', '--mode', 'rule']],
    [['--index', '--output', 'unwanted.json']],
    [['--inspect', 'field,']],
  ])('rejects incompatible read-only arguments %j', args => {
    const { file, source, env } = useHostDraft(buildCanvas());
    const result = runDraft(args, undefined, env);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--inspect <fieldIds>');
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(fs.readdirSync(workspace)).toEqual(['canvas.json']);
  });

  test('returns a complete candidate without initializing a workspace', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
    const changes = [{ action: 'add', field: { type: 'EmployeeField', label: '负责人' } }];
    const result = runDraftFromCanvas(draft, changes);

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    expect(candidate.draft.schemaVersion).toBe('5.0');
    expect(candidate.draft).not.toHaveProperty('pages');
    expect(candidate.draft.componentsMap).toEqual(expect.arrayContaining([
      expect.objectContaining({ componentName: 'EmployeeField' }),
    ]));
    expect(candidate.changes).toMatchObject([{ action: 'add', label: '负责人' }]);
    expect(fs.readdirSync(workspace)).toEqual(['canvas.json']);
  });

  test.each([
    ['changes file', 'changes.json'],
    ['inline changes', null],
  ])('returns a local candidate using a canvas file and %s', (_, changesFile) => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = {
      ...root,
      ...page,
      schemaType: 'superform',
      schemaVersion: '5.0',
      extension: { customSetting: { enabled: true } },
    };
    const changes = [{ action: 'add', field: { type: 'TextField', label: '处理意见' } }];
    const canvasFile = 'canvas draft.json';
    const changesJson = JSON.stringify(changes);
    const sources = { [canvasFile]: JSON.stringify(draft) };
    if (changesFile) {
      sources[changesFile] = changesJson;
    }
    for (const [file, source] of Object.entries(sources)) {
      fs.writeFileSync(path.join(workspace, file), source);
    }

    const result = runDraft([
      '--draft-file', canvasFile,
      '--data-file', changesFile || changesJson,
    ], 'not a stdin request');

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    expect(candidate.draft.extension).toEqual(draft.extension);
    expect(formFields(candidate.draft)).toContainEqual(expect.objectContaining({
      componentName: 'TextField',
      props: expect.objectContaining({ label: expect.objectContaining({ zh_CN: '处理意见' }) }),
    }));
    expect(candidate.changes).toMatchObject([{ action: 'add', type: 'TextField', label: '处理意见' }]);
    expect(fs.readdirSync(workspace).sort()).toEqual(Object.keys(sources).sort());
    for (const [file, source] of Object.entries(sources)) {
      expect(fs.readFileSync(path.join(workspace, file), 'utf8')).toBe(source);
    }
  });

  test('inserts a native rich text field at the requested position and preserves unsaved content', () => {
    const { pages: [page], ...root } = buildFormSchema('缺陷反馈', [
      { type: 'TextField', label: '标题' },
      { type: 'TextareaField', label: '备注' },
    ], 'FORM_TEST', 'corp', 'APP_TEST');
    const draft = { ...root, ...page, extension: { customSetting: { enabled: true } } };
    const [title] = formFields(draft);
    title.props.placeholder = { zh_CN: '请填写未保存的标题' };
    const changes = [{
      action: 'add',
      after: '标题',
      field: { type: 'EditorField', label: '复现步骤', required: true },
    }];
    const inputDraft = JSON.parse(JSON.stringify(draft));
    const result = runDraftFromCanvas(draft, changes);

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    const fields = formFields(candidate.draft);
    const [originalTitle, originalNote] = formFields(inputDraft);
    expect(fields).toEqual([
      originalTitle,
      expect.objectContaining({
        componentName: 'EditorField',
        props: expect.objectContaining({
          label: expect.objectContaining({ zh_CN: '复现步骤' }),
          saveType: 'asl',
          validation: expect.arrayContaining([expect.objectContaining({ type: 'required' })]),
        }),
      }),
      originalNote,
    ]);
    expect(candidate.draft.extension).toEqual(inputDraft.extension);
    expect(candidate.draft.actions).toEqual(inputDraft.actions);
    expect(candidate.draft.utils).toEqual(inputDraft.utils);
    expect(candidate.draft.componentsMap).toContainEqual(expect.objectContaining({ componentName: 'EditorField' }));
    expect(candidate.changes).toMatchObject([{ action: 'add', type: 'EditorField', label: '复现步骤' }]);
  });

  test('rejects malformed canvas JSON without writing a candidate', () => {
    const changes = [{ action: 'add', field: { type: 'TextField', label: '说明' } }];
    fs.writeFileSync(path.join(workspace, 'canvas.json'), '{');
    const invalid = runDraft([...canvasArgs, '--data-file', JSON.stringify(changes)]);

    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).not.toBe('');
    expect(fs.readdirSync(workspace)).toEqual(['canvas.json']);
  });

  test('rejects the server selector V5 as a draft schema version', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaVersion: 'V5' };
    const changes = [{ action: 'add', field: { type: 'TextField', label: '说明' } }];
    const invalid = runDraftFromCanvas(draft, changes);
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('Expected a native superform 5.0 draft');
  });

  test.each([
    ['legacy stdin-only request', []],
    ['legacy positional request file', ['request.json']],
    ['missing changes option', canvasArgs],
    ['missing draft option', changesArgs],
    ['missing option value', ['--draft-file', ...changesArgs]],
    ['duplicate draft option', [...canvasArgs, ...canvasArgs, ...changesArgs]],
    ['duplicate changes option', [...canvasArgs, ...changesArgs, ...changesArgs]],
    ['unknown option', [...canvasArgs, ...changesArgs, '--unexpected']],
    ['positional file mixed with options', ['request.json', ...canvasArgs, ...changesArgs]],
  ])('rejects %s without creating a candidate or workspace state', (_, args) => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
    const changes = [{ action: 'add', field: { type: 'TextField', label: '说明' } }];
    const request = JSON.stringify({ draft, changes });
    fs.writeFileSync(path.join(workspace, 'canvas.json'), JSON.stringify(draft));
    fs.writeFileSync(path.join(workspace, 'changes.json'), JSON.stringify(changes));
    fs.writeFileSync(path.join(workspace, 'request.json'), request);

    const invalid = runDraft(args, request);

    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).not.toBe('');
    expect(fs.readdirSync(workspace).sort()).toEqual(['canvas.json', 'changes.json', 'request.json']);
  });

  test('advertises draft inputs and modes in help', () => {
    const help = runDraft(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout.split(/\r?\n/)).toEqual(expect.arrayContaining([
      draftUsage,
      'openyida create-form draft [--draft-file <canvas.json>] --index',
      'openyida create-form draft [--draft-file <canvas.json>] --inspect <fieldIds>',
    ]));
    expect(help.stdout.split(/\r?\n/)).toEqual(expect.arrayContaining([fileDraftExample, indexDraftExample, inspectDraftExample]));
    expect(help.stdout).not.toContain('request.json');
  });

  test.each([
    { prefix: [] },
    { prefix: ['--env', 'public'] },
    { prefix: ['--session-id', 'source-chat'] },
    { leading: ['--session-id', 'source-chat'], prefix: [] },
  ])('advertises a read-only catalog with global flags $leading $prefix', ({ prefix, leading = [] }) => {
    // Full discovery uses the same process limits as cli-smoke; draft edits keep their shorter limit.
    const result = runCli(workspace, [...leading, 'commands', ...prefix, '--json'], undefined, {
      timeout: 10000,
      maxBuffer: 4 * 1024 * 1024,
    });
    expect(result.error).toBeUndefined();
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const { commands } = JSON.parse(result.stdout);
    expect(commands.find(command => command.id === 'create-form.draft')).toMatchObject({
      usage: `${draftUsage} | ${readDraftUsage}`,
      args: expect.arrayContaining([
        expect.objectContaining({ source: 'option', builder_options: ['--draft-file'] }),
        expect.objectContaining({ source: 'option', builder_options: ['--data-file'] }),
        expect.objectContaining({ name: 'mode', builder_options: ['--mode'], choices: ['update', 'rule', 'validation', 'patch'] }),
        expect.objectContaining({ name: 'index', type: 'boolean', builder_options: ['--index'] }),
        expect.objectContaining({ name: 'inspect', type: 'string', builder_options: ['--inspect'] }),
        expect.objectContaining({ name: 'output', builder_options: ['--output'] }),
      ]),
      examples: expect.arrayContaining([fileDraftExample, indexDraftExample, inspectDraftExample]),
      canonical: {
        argv_template: ['create-form', 'draft', '--draft-file', '<canvas.json>', '--data-file', '<changesJsonOrFile>', '[--mode <mode>]', '[--output <file>]'],
        display: draftUsage,
      },
      requires_login: false,
      output: 'json',
      managed_run: { scope: 'local' },
      side_effect: { kind: 'local_write', mutates_local: true, mutates_yida: false },
    });
    expect(fs.readdirSync(workspace)).toEqual([]);
  });

  test('a leading session flag preserves the offline draft path without creating workspace state', () => {
    const canvas = path.join(workspace, 'canvas.json');
    const source = JSON.stringify(buildCanvas());
    fs.writeFileSync(canvas, source);
    const result = runCli(workspace, ['--session-id', 'source-chat', 'create-form', 'draft', '--draft-file', canvas, '--index']);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(() => JSON.parse(result.stdout)).not.toThrow();
    expect(fs.readFileSync(canvas, 'utf8')).toBe(source);
    expect(fs.readdirSync(workspace)).toEqual(['canvas.json']);
  });

  test.each(['sourceFile', 'compiledFile'])('rejects additional file input %s in draft patches', fileKey => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const canvasPath = path.join(workspace, 'canvas.json');
    fs.writeFileSync(canvasPath, JSON.stringify({ ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' }));
    const patch = [{ action: 'actions-module', [fileKey]: 'extra.js' }];
    const result = runDraft(['--draft-file', canvasPath, '--data-file', JSON.stringify(patch), '--mode', 'patch']);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('Draft patches require inline source or compiled values');
  });

  test('applies inline action code in draft patch mode', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const canvasPath = path.join(workspace, 'canvas.json');
    fs.writeFileSync(canvasPath, JSON.stringify({ ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' }));
    const compiled = 'function check() { return true; }';
    const patch = [{ action: 'actions-module', compiled }];
    const result = runDraft(['--draft-file', canvasPath, '--data-file', JSON.stringify(patch), '--mode', 'patch']);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const resultBody = JSON.parse(result.stdout);
    expect(resultBody.draft.actions.module.compiled).toBe(compiled);
    expect(resultBody.changes).toEqual([{ action: 'actions-module', source: false, compiled: true }]);
  });

  test('applies native canvas paths and reports only the applied patch details', () => {
    const draft = buildCanvas();
    const utils = [{ name: 'demo', type: 'function' }];
    const result = applyFormDraft(draft, [{ action: 'replace', path: '/utils', value: utils }], { mode: 'patch' });
    expect(result.draft.utils).toEqual(utils);
    expect(result.changes).toEqual([{ action: 'replace', path: '/utils' }]);
    const withField = buildCanvas([{ type: 'TextField', label: '备注' }]);
    const updated = applyFormDraft(withField, [
      { action: 'field-props', field: '备注', props: { disabled: true } },
    ], { mode: 'patch' });
    expect(formFields(updated.draft)[0].props.disabled).toBe(true);
  });

  test('reports a skipped serial-number validation separately from applied rules', () => {
    const draft = buildCanvas([{ type: 'SerialNumberField', label: '单号' }, { type: 'TextField', label: '备注' }]);
    const result = applyFormDraft(draft, [
      { field: '单号', type: 'required' },
      { field: '备注', type: 'required' },
    ], { mode: 'validation' });
    expect(result.changes).toMatchObject([{ fieldLabel: '备注', type: 'required' }]);
    expect(result.skippedChanges).toMatchObject([{ fieldLabel: '单号', type: 'required' }]);
    expect(formFields(result.draft)[0].props.validation).toEqual([]);
  });

  test('supports --mode rule and --mode validation offline in create-form draft', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
    const canvasPath = path.join(workspace, 'canvas-adv.json');
    const addPath = path.join(workspace, 'add-adv.json');
    const rulePath = path.join(workspace, 'rule-adv.json');
    const validationPath = path.join(workspace, 'validation-adv.json');
    fs.writeFileSync(canvasPath, JSON.stringify(draft));
    fs.writeFileSync(addPath, JSON.stringify([
      { action: 'add', field: { type: 'SelectField', label: '报销类型', dataSource: ['差旅', '办公'] } },
      { action: 'add', field: { type: 'TextField', label: '出差城市' } },
      { action: 'add', field: { type: 'NumberField', label: '金额' } },
    ]));
    fs.writeFileSync(rulePath, JSON.stringify([
      { type: 'visibility', source: '报销类型', target: '出差城市', equals: '差旅' },
    ]));
    fs.writeFileSync(validationPath, JSON.stringify([
      { field: '金额', type: 'required', message: '请填写金额' },
    ]));

    const added = runDraft(['--draft-file', canvasPath, '--data-file', addPath]);
    expect({ status: added.status, stderr: added.stderr }).toEqual({ status: 0, stderr: '' });
    fs.writeFileSync(canvasPath, JSON.stringify(JSON.parse(added.stdout).draft));

    const ruled = runDraft(['--draft-file', canvasPath, '--data-file', rulePath, '--mode', 'rule']);
    expect({ status: ruled.status, stderr: ruled.stderr }).toEqual({ status: 0, stderr: '' });
    const ruledDraft = JSON.parse(ruled.stdout).draft;
    expect(ruledDraft.actions.module.source).toContain('openyidaApplyRules');
    fs.writeFileSync(canvasPath, JSON.stringify(ruledDraft));

    const validated = runDraft(['--draft-file', canvasPath, '--data-file', validationPath, '--mode', 'validation']);
    expect({ status: validated.status, stderr: validated.stderr }).toEqual({ status: 0, stderr: '' });
    expect(formFields(JSON.parse(validated.stdout).draft)).toContainEqual(expect.objectContaining({
      componentName: 'NumberField',
      props: expect.objectContaining({ validation: expect.arrayContaining([expect.objectContaining({ type: 'required' })]) }),
    }));
  });
});
