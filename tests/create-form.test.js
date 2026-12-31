'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const querystring = require('querystring');
const { spawnSync } = require('child_process');

// Schema/field tests isolate the view boundary; transport and view failures are
// exercised without this mock in create-form-default-view and scoped-cli tests.
jest.mock('../lib/app/create-form/default-view', () => ({
  configureCreatedFormView: jest.fn(async () => ({ viewUuid: 'VIEW_TEST', readbackVerified: true, changed: false })),
}));

const CREATE_FORM_PATH = path.join(__dirname, '..', 'lib', 'app', 'create-form.js');
const BIN_PATH = path.join(__dirname, '..', 'bin', 'yida.js');
const FORM_COMPILER_PATH = path.join(__dirname, '..', 'lib', 'app', 'services', 'form-compiler.js');
const FORM_VALIDATION_PATH = path.join(__dirname, '..', 'lib', 'app', 'services', 'form-validation.js');
const sourceCode = fs.readFileSync(CREATE_FORM_PATH, 'utf-8');
const compilerSourceCode = fs.readFileSync(FORM_COMPILER_PATH, 'utf-8');
const validationSourceCode = fs.readFileSync(FORM_VALIDATION_PATH, 'utf-8');
const createFormSplitSource = [
  'args.js',
  'commands.js',
  'definition-reader.js',
  'field-normalizers.js',
  'nav-icon.js',
  'nav-icon-service.js',
  'rule-builder.js',
  'api-path.js',
  'schema-patch.js',
  'validation-builder.js',
].map((file) => fs.readFileSync(path.join(__dirname, '..', 'lib', 'app', 'create-form', file), 'utf-8')).join('\n');
const combinedCreateFormSource = sourceCode + '\n' + createFormSplitSource;
const createForm = require('../lib/app/create-form');
const { createDefinitionReaders } = require('../lib/app/create-form/definition-reader');
const formCompiler = require('../lib/app/services/form-compiler');
const { verifyFieldBindings } = require('../lib/app/services/field-bindings');

describe('department selection mode', () => {
  const field = { type: 'DepartmentSelectField', label: '部门', required: true };

  test.each([
    ['create-form', createForm._private.buildFormNodeComponent],
    ['shared compiler', formCompiler.buildFieldComponent],
  ])('%s matches the select mode to the department value shape', (_, build) => {
    expect(build(field).props).toMatchObject({ multiple: false, mode: 'single', value: [] });
    expect(build({ ...field, multiple: false }).props).toMatchObject({ multiple: false, mode: 'single' });
    expect(build({ ...field, multiple: true }).props).toMatchObject({
      multiple: true, mode: 'multiple', value: [], complexValue: { value: [] },
    });
    const value = [{ value: 'D1', text: '研发部' }, { value: 'D2', text: '销售部' }];
    expect(build({ ...field, multiple: true, initialValue: { value } }).props)
      .toMatchObject({ mode: 'multiple', value, complexValue: { value } });
  });

  test.each(['update', 'field-props'])('%s keeps department mode in sync with full paths enabled', action => {
    const schema = createForm._private.buildFormSchema('目录', [field], 'FORM_TEST', 'corp', 'APP_TEST');
    const form = findFormContainer(schema.pages[0].componentsTree[0]);
    const read = () => findDirectChildByComponentName(form, field.type).props;
    const original = JSON.parse(JSON.stringify(read()));
    const fieldId = original.fieldId;
    const change = props => {
      if (action === 'update') {
        createForm._private.applyChangesToSchema(schema, [{ action, fieldId, changes: props }]);
      } else {
        createForm._private.applySchemaPatchOperations(schema, [{ action, fieldId, props }]);
      }
    };
    change({ multiple: true });
    expect(read()).toEqual({ ...original, multiple: true, mode: 'multiple' });
    // Older forms could have multiple=true with mode=single before full paths were enabled.
    read().mode = 'single';
    change({ hasClear: false });
    expect(read().mode).toBe('single');
    change({ isShowDeptFullName: true });
    expect(read()).toEqual({ ...original, multiple: true, mode: 'multiple', isShowDeptFullName: true, hasClear: false });
    change({ multiple: false });
    expect(read()).toEqual({ ...original, isShowDeptFullName: true, hasClear: false });
  });
});

describe('native rich text fields', () => {
  const title = { type: 'TextField', label: '缺陷标题' };
  const editor = { type: 'EditorField', label: '复现步骤', placeholder: '填写复现步骤', required: true };

  function formChildren(schema) {
    const root = schema.pages[0].componentsTree[0];
    function findFormContainer(node) {
      if (node.componentName === 'FormContainer') { return node; }
      return (node.children || []).map(findFormContainer).find(Boolean);
    }
    return findFormContainer(root).children;
  }

  test.each([['create-form', createForm._private.buildFormSchema], ['shared compiler', formCompiler.buildFormSchema]])(
    '%s emits the native rich text editor and its registry entry', (_name, buildFormSchema) => {
      const schema = buildFormSchema('缺陷反馈', [title, editor], 'FORM_TEST', 'corp', 'APP_TEST');
      const [text, richText] = formChildren(schema);
      expect(text.componentName).toBe('TextField');
      expect(richText).toMatchObject({
        componentName: 'EditorField',
        props: {
          fieldId: expect.stringMatching(/^editorField_/),
          label: { zh_CN: '复现步骤' },
          placeholder: { zh_CN: '填写复现步骤' },
          value: '',
          saveType: 'asl',
          imagePreview: 'ALL',
          submittable: 'ALWAYS',
          validation: expect.arrayContaining([expect.objectContaining({ type: 'required' })]),
        },
      });
      expect(richText.props).not.toHaveProperty('maxLength');
      expect(schema.pages[0].componentsMap).toContainEqual({
        package: '@ali/vc-deep-yida', componentName: 'EditorField',
      });
      const { extractFieldSummary } = require('../lib/app/get-schema');
      expect(extractFieldSummary({ content: schema })).toContainEqual(expect.objectContaining({
        fieldId: richText.props.fieldId, componentName: 'EditorField', label: '复现步骤',
      }));
    }
  );

  test('appends a rich text field without changing existing fields and preserves a saved native value on rename', () => {
    const schema = createForm._private.buildFormSchema('缺陷反馈', [title], 'FORM_TEST', 'corp', 'APP_TEST');
    const original = JSON.parse(JSON.stringify(formChildren(schema)[0]));
    createForm._private.applyChangesToSchema(schema, [{ action: 'add', field: editor }]);
    const [text, richText] = formChildren(schema);
    expect(text).toEqual(original);
    expect(richText.props.saveType).toBe('asl');
    richText.props.value = '["root",{},["p",{},"已有默认内容"]]';
    createForm._private.applyChangesToSchema(schema, [
      { action: 'update', fieldId: richText.props.fieldId, changes: { label: '详细复现步骤' } },
    ]);
    expect(formChildren(schema)[1]).toMatchObject({ componentName: 'EditorField', props: {
      fieldId: richText.props.fieldId, label: { zh_CN: '详细复现步骤' },
      saveType: 'asl', value: '["root",{},["p",{},"已有默认内容"]]',
    } });
    expect(schema.pages[0].componentsMap.filter(component => component.componentName === 'EditorField')).toHaveLength(1);
  });
});

describe('server-generated serial numbers do not require frontend input', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  function fields() {
    return [
      { type: 'SerialNumberField', label: '申请编号', required: true, serialNumberRule: [
        { ruleType: 'character', content: 'SQ' },
        { ruleType: 'autoCount', digitCount: 4, initialValue: 1 },
      ] },
      { type: 'ColumnContainer', children: [[{ type: 'SerialNumberField', label: '布局编号', required: true }]] },
      { type: 'TableField', label: '明细', children: [{ type: 'SerialNumberField', label: '明细编号',
        validation: [{ type: 'required' }] }] },
      { type: 'TextField', label: '申请部门', required: true },
    ];
  }

  function serials(schema, componentName = 'SerialNumberField') {
    const result = [];
    function visit(node) {
      if (node.componentName === componentName) { result.push(node); }
      (node.children || []).forEach(visit);
    }
    schema.pages[0].componentsTree.forEach(visit);
    return result;
  }

  test.each(['create', 'resume'])('%s saves serial fields without inline required rules', async mode => {
    const formUuid = 'FORM_SERIAL_REQUIRED';
    const mocks = createSuccessfulFormHttpMocks(formUuid);
    const originalGet = mocks.httpGet;
    mocks.httpGet = jest.fn(async (...args) => {
      const response = await originalGet(...args);
      return mode === 'resume' && args[1].includes('getFormSchema') && !response.content?.pages
        ? { success: true, appType: 'APP_TEST', formUuid, gmtModified: 100,
          content: { pages: [{ componentsTree: [] }] } }
        : response;
    });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(mocks);
    try {
      await isolatedCreateForm.run(mode === 'create'
        ? ['create', 'APP_TEST', '流水号验证', JSON.stringify(fields()), '--no-open']
        : ['resume', 'APP_TEST', formUuid, JSON.stringify(fields()), '--json']);
      const saves = mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'));
      expect(saves).toHaveLength(1);
      const schema = JSON.parse(querystring.parse(saves[0][2]).content);
      expect(serials(schema)).toHaveLength(3);
      expect(serials(schema)[0].props.serialNumberRule).toEqual(fields()[0].serialNumberRule);
      for (const field of serials(schema)) {
        expect(field.props.validation).toEqual([]);
        expect(field.props.serialNumberRule.some(rule => rule.ruleType === 'autoCount')).toBe(true);
        expect(field.props.formula).toEqual(expect.objectContaining({ expression: expect.any(String) }));
      }
      expect(serials(schema, 'TextField')[0].props.validation)
        .toEqual(expect.arrayContaining([expect.objectContaining({ type: 'required' })]));
    } finally { consoleSpy.mockRestore(); }
  });

  test.each(['required', 'conditionalRequired'])('explicit %s skips serials and preserves their formula', async type => {
    const schema = createForm._private.buildFormSchema('流水号验证', fields(), 'FORM_TEST', 'corp', 'APP_TEST');
    schema.gmtModified = 100;
    const serial = serials(schema)[0];
    const originalFormula = JSON.parse(JSON.stringify(serial.props.formula));
    serial.props.validation = [{ type: 'required' }]; // Repair an already invalid definition too.
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(schema);
    try {
      await isolatedCreateForm.run(['validation', 'APP_TEST', 'FORM_TEST', JSON.stringify([
        { field: serial.props.fieldId, type, ...(type === 'conditionalRequired'
          ? { when: { field: '申请部门', operator: 'notEmpty' } } : {}) },
        { field: '申请部门', type: 'required' },
      ]), '--json']);
      const save = mockUtils.httpPost.mock.calls.find(call => call[1].includes('/saveFormSchema.json'));
      const saved = serials(JSON.parse(querystring.parse(save[2]).content))[0];
      expect(saved.props.validation).toEqual([]);
      expect(saved.props.formula).toEqual(originalFormula);
    } finally { consoleSpy.mockRestore(); }
  });

  test.each(['update', 'field-props'])('%s cannot add required to serials or replace generation settings', action => {
    const schema = createForm._private.buildFormSchema('流水号验证', fields(), 'FORM_TEST', 'corp', 'APP_TEST');
    const serial = serials(schema)[2];
    const originalFormula = JSON.parse(JSON.stringify(serial.props.formula));
    const originalRules = JSON.parse(JSON.stringify(serial.props.serialNumberRule));
    const props = { required: true, validation: [{ type: 'required' }] };
    if (action === 'update') {
      createForm._private.applyChangesToSchema(schema, [{ action, fieldId: serial.props.fieldId, changes: props }]);
    } else {
      createForm._private.applySchemaPatchOperations(schema, [{ action, fieldId: serial.props.fieldId, props }]);
    }
    expect(serial.props.validation).toEqual([]);
    expect(serial.props.required).not.toBe(true);
    expect(serial.props.formula).toEqual(originalFormula);
    expect(serial.props.serialNumberRule).toEqual(originalRules);
  });

  test('updating a serial removes old required rules while retaining other validation', () => {
    const schema = createForm._private.buildFormSchema('流水号验证', fields(), 'FORM_TEST', 'corp', 'APP_TEST');
    const serial = serials(schema)[0];
    const formatRule = { type: 'regex', param: '^SQ' };
    serial.props.validation = [{ type: 'required' }, formatRule];
    createForm._private.applyChangesToSchema(schema, [{ action: 'update', fieldId: serial.props.fieldId,
      changes: { label: '新申请编号' } }]);
    expect(serial.props.validation).toEqual([formatRule]);
  });
});

describe('inline validation respects main and table field scopes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('keeps same-scope label ambiguity on the no-save error path', async () => {
    const mocks = createSuccessfulFormHttpMocks('FORM_INLINE_AMBIGUOUS');
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(mocks);
    try {
      await expect(isolatedCreateForm.run(['create', 'APP_TEST', '歧义校验', JSON.stringify([
        { type: 'TextField', label: '名称', required: true },
        { type: 'NumberField', label: '名称' },
      ]), '--no-open'])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });
      expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    } finally { consoleSpy.mockRestore(); }
  });

  test.each(['create', 'resume'])('binds required and regex to each actual field in %s', async mode => {
    const fields = [
      { type: 'ColumnContainer', children: [[{ type: 'TextField', label: '名称', required: true,
        validation: [{ type: 'regex', pattern: '^MAIN', message: '主表格式' }] }]] },
      { type: 'TableField', label: '交付', children: [{ type: 'TextField', label: '名称', required: true,
        validation: [{ type: 'regex', pattern: '^CHILD', message: '子表格式' }] }] },
      { type: 'TableField', label: '收款', children: [{ type: 'TextField', label: '名称',
        validation: [{ type: 'regex', pattern: '^OTHER', message: '另一个子表格式' }] }] },
    ];
    const formUuid = 'FORM_INLINE_SCOPED';
    const mocks = createSuccessfulFormHttpMocks(formUuid);
    const originalGet = mocks.httpGet;
    mocks.httpGet = jest.fn(async (...args) => {
      const result = await originalGet(...args);
      if (mode === 'resume' && args[1].includes('getFormSchema') && !result.content?.pages) {
        return { success: true, appType: 'APP_TEST', formUuid, gmtModified: 100,
          content: { pages: [{ componentsTree: [] }] } };
      }
      return result;
    });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(mocks);
    try {
      await isolatedCreateForm.run(mode === 'create'
        ? ['create', 'APP_TEST', '内联校验', JSON.stringify(fields), '--no-open']
        : ['resume', 'APP_TEST', formUuid, JSON.stringify(fields), '--json']);
      const saves = mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'));
      expect(saves).toHaveLength(1);
      const schema = JSON.parse(querystring.parse(saves[0][2]).content);
      const values = [];
      const scan = (node, parent = null) => {
        if (!node || typeof node !== 'object') { return; }
        if (node.componentName === 'TextField') { values.push({ parent, props: node.props }); }
        (node.children || []).forEach(child => scan(child, node.componentName === 'TableField' ? node.props.label.zh_CN : parent));
      };
      schema.pages[0].componentsTree.forEach(node => scan(node));
      expect(values).toHaveLength(3);
      for (const [parent, pattern, required] of [[null, '^MAIN', true], ['交付', '^CHILD', true], ['收款', '^OTHER', false]]) {
        const props = values.find(item => item.parent === parent).props;
        expect(props.validation.some(rule => rule.type === 'required')).toBe(required);
        const serialized = JSON.stringify(props.validation);
        expect(serialized).toContain(pattern);
        for (const other of ['^MAIN', '^CHILD', '^OTHER'].filter(value => value !== pattern)) {
          expect(serialized).not.toContain(other);
        }
      }
    } finally { consoleSpy.mockRestore(); }
  });
});

function stripNodeRuntimeWarnings(output) {
  return String(output || '')
    .replace(/^\(node:\d+\) ExperimentalWarning:.*\n?/gm, '')
    .replace(/^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n?/gm, '');
}

async function requestNonIdempotentOnce(requestFn, preflightFn, authRef) {
  const preflightResult = await preflightFn(authRef);
  if (!preflightResult || preflightResult.success === false) {
    return preflightResult;
  }
  return requestFn(authRef);
}

function createSuccessfulFormHttpMocks(formUuid, options = {}) {
  let created = false;
  let navigationIcon = '';
  let savedSchema = null;
  const navigationNode = function () {
    return {
      id: 101,
      navUuid: formUuid,
      formUuid,
      parentNavUuid: 'NAV-SYSTEM-PARENT-UUID',
      navType: 'PAGE',
      formType: 'receipt',
      title: { zh_CN: options.formTitle || '测试表单', en_US: options.formTitle || 'Test form', type: 'i18n' },
      hidden: 'n',
      mobileHidden: 'n',
      icon: navigationIcon,
      gmtModified: 1787765189000,
      gmtCreate: 1787284627000,
      i18nTitle: { zh_CN: options.formTitle || '测试表单' },
      isNewReport: '',
      isNewForm: 'y',
      slug: '',
      isNew: 'n',
      parentId: 0,
      url: '',
      topicId: '',
      displayType: '',
      relateFormUuid: formUuid,
      processCode: '',
      listOrder: 21,
      formStatus: 'ONLINE',
      relateFormType: '',
    };
  };

  return {
    httpGet: jest.fn((baseUrl, requestPath) => {
      if (requestPath.includes('getFormNavigationListByOrder')) {
        return Promise.resolve({ success: true, content: created ? [navigationNode()] : [] });
      }
      return Promise.resolve({ success: true, content: savedSchema || { gmtModified: 100 } });
    }),
    httpPost: jest.fn((baseUrl, requestPath, postData) => {
      if (requestPath.includes('saveFormSchemaInfo')) {
        created = true;
        return Promise.resolve({ success: true, content: { formUuid } });
      }
      if (requestPath.includes('/saveFormSchema.json')) {
        const schema = JSON.parse(querystring.parse(postData).content);
        savedSchema = options.dropSavedFields
          ? { ...schema, pages: [{ componentsTree: [{ componentName: 'Page', children: [] }] }] }
          : schema;
        savedSchema.gmtModified = 101;
      }
      if (requestPath.includes('updateFormNavigation')) {
        if (!options.ignoreNavigationUpdate) {
          navigationIcon = querystring.parse(postData).icon;
        }
        if (options.dropFieldsOnNavigation) { savedSchema.pages[0].componentsTree = []; }
        return Promise.resolve({ success: true });
      }
      if (requestPath.includes('updateFormConfig') && options.updateFormConfigResponse) {
        return Promise.resolve(options.updateFormConfigResponse);
      }
      return Promise.resolve({ success: true });
    }),
    getNavigationIcon() {
      return navigationIcon;
    },
  };
}

// ── Bug #1: HTTP helpers must use master token auth / auto-login plumbing ──

describe('create-form.js imports', () => {
  test('uses token-first authRef HTTP helpers while keeping auto-login wrapper', () => {
    expect(sourceCode).toContain("require('../core/yida-client')");
    expect(sourceCode).toContain('createAuthRef');
    expect(sourceCode).toContain("require('../core/utils')");
    expect(sourceCode).toContain('httpPost');
    expect(sourceCode).toContain('httpGet');
    expect(sourceCode).toContain('requestWithAutoLogin');
    expect(sourceCode).toContain('requestNonIdempotentWithAuthPreflight');
  });

  test('request wrappers delegate to token auth HTTP helpers', () => {
    const getBody = extractFunctionBody(sourceCode, 'sendGetRequest');
    const postBody = extractFunctionBody(sourceCode, 'sendPostRequest');
    expect(getBody).toContain('httpGet(baseUrl, requestPath, queryParams)');
    expect(postBody).toContain('httpPost(baseUrl, requestPath, postData');
    expect(postBody).not.toContain('authRef && authRef.cookies');
    expect(postBody).not.toContain('Cookie:');
    expect(sourceCode).not.toContain('updateFormConfig');
  });
});

describe('create exact remote schema verification', () => {
  test.each(['dropSavedFields', 'dropFieldsOnNavigation'])('rejects successful ACK with missing fields: %s', async fault => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-create-readback-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify({ fields: [{ type: 'TextField', label: '申请人' }] }));
    jest.resetModules();
    const mocks = createSuccessfulFormHttpMocks('FORM_READBACK', { [fault]: true });
    jest.doMock('../lib/core/utils', () => ({
      httpGet: mocks.httpGet, httpPost: mocks.httpPost,
      requestWithAutoLogin: (fn, auth) => fn(auth),
      requestNonIdempotentWithAuthPreflight: requestNonIdempotentOnce,
    }));
    try {
      await expect(require('../lib/app/create-form').createFormForProcess({
        baseUrl: 'https://example.test', authData: { corp_id: 'corp' },
      }, { appType: 'APP_TEST', formTitle: '核验表单', fieldsJsonFile: fieldsPath }))
        .rejects.toMatchObject({ code: 'CREATE_FORM_CREATE_READBACK_MISMATCH', details: { formUuid: 'FORM_READBACK', missingFieldCount: 1 } });
      expect(mocks.httpPost.mock.calls.filter(call => call[1].includes('saveFormSchemaInfo'))).toHaveLength(1);
      expect(mocks.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      jest.dontMock('../lib/core/utils'); jest.resetModules();
    }
  });
});

describe('native process form creation', () => {
  test('preserves an unknown result without replaying process form creation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-process-form-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([{ type: 'TextField', label: '申请人' }]));
    jest.resetModules();
    const httpPost = jest.fn().mockRejectedValueOnce(new Error('connection closed before response'));
    const httpGet = jest.fn().mockResolvedValueOnce({ success: true, content: [] });
    jest.doMock('../lib/core/utils', () => ({ httpGet, httpPost,
      requestNonIdempotentWithAuthPreflight: requestNonIdempotentOnce }));
    try {
      await expect(require('../lib/app/create-form').createFormForProcess({ baseUrl: 'https://example.test' }, {
        appType: 'APP_TEST', formTitle: '流程申请', fieldsJsonFile: fieldsPath,
      })).rejects.toMatchObject({ code: 'NON_IDEMPOTENT_RESULT_UNKNOWN', details: { stage: 'create_form', noWriteRetry: true } });
      expect(httpPost).toHaveBeenCalledTimes(1);
      expect(httpGet).toHaveBeenCalledTimes(1);
      expect(httpGet.mock.calls[0][1]).toContain('getFormNavigationListByOrder.json');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      jest.dontMock('../lib/core/utils'); jest.resetModules();
    }
  });

  test('creates through shared form services without stdout or updateFormConfig', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-process-form-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify({
      fields: [
        { key: 'requester', type: 'TextField', label: '申请人', required: true },
      ],
    }));

    jest.resetModules();
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_BRIDGE', { formTitle: '流程申请' });
    const mockUtils = {
      loadAuthData: jest.fn(() => ({
        corp_id: 'corp',
        base_url: 'https://example.test',
        auth_mode: 'token',
        auth_source: 'token',
      })),
      httpPost: formHttpMocks.httpPost,
      requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
      requestNonIdempotentWithAuthPreflight: jest.fn(requestNonIdempotentOnce),
      triggerLogin: jest.fn(),
      resolveBaseUrl: jest.fn(() => 'https://example.test'),
      httpGet: formHttpMocks.httpGet,
    };

    jest.doMock('../lib/core/utils', () => mockUtils);
    const isolatedCreateForm = require('../lib/app/create-form');
    const result = await isolatedCreateForm.createFormForProcess({
      baseUrl: 'https://example.test',
      authMode: 'token',
      authSource: 'token',
      corpId: 'corp',
    }, {
      appType: 'APP_TEST',
      formTitle: '流程申请',
      fieldsJsonFile: fieldsPath,
    });

    expect(result).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_BRIDGE',
      formTitle: '流程申请',
      fieldCount: 1,
    });
    const saveCall = mockUtils.httpPost.mock.calls.find(function (call) {
      return call[1].includes('/_view/query/formdesign/saveFormSchema.json');
    });
    const savedSchema = JSON.parse(querystring.parse(saveCall[2]).content);
    const savedText = JSON.stringify(savedSchema);
    expect(savedText).toContain('textField_');
    expect(savedText).toContain('required');
    expect(formHttpMocks.getNavigationIcon()).toBe('liucheng');
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);
    expect(consoleSpy).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.dontMock('../lib/core/utils');
    jest.resetModules();
  });
});

describe('legacy create-form server revision isolation', () => {
  test('uses the adjacent exact-read revision even when a patch mutates root gmtModified', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Revision Test',
      fields: [{ key: 'name', type: 'TextField', label: 'Name' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_TEST',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'patch',
      'APP_TEST',
      'FORM_TEST',
      JSON.stringify([{ action: 'replace', path: '/gmtModified', value: 999 }]),
    ]);

    const saveCall = mockUtils.httpPost.mock.calls.find(call => call[1].includes('/saveFormSchema.json'));
    const saveBody = querystring.parse(saveCall[2]);
    expect(saveBody.gmtModified).toBe('100');
    expect(JSON.parse(saveBody.content).gmtModified).toBe(999);
    expect(mockUtils.requestWithAutoLogin).toHaveBeenCalledTimes(2);
    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('missing exact-read revision blocks save and config network calls', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Revision Test',
      fields: [{ key: 'name', type: 'TextField', label: 'Name' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_TEST',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'patch',
      'APP_TEST',
      'FORM_TEST',
      JSON.stringify([{ action: 'add', path: '/custom', value: true }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_SCHEMA_REVISION_INVALID' });

    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });
});

describe('legacy create-form schema-aware update evidence', () => {
  test('label-based update resolves fields internally and emits compact evidence', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Schema Aware Update',
      fields: [
        { key: 'title', type: 'TextField', label: '事项名称' },
        { key: 'remark', type: 'TextField', label: '备注' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_SCHEMA_AWARE',
    }).schema;
    initial.gmtModified = 100;
    const {
      isolatedCreateForm,
      mockUtils,
      consoleSpy,
      mockChalk,
    } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_SCHEMA_AWARE',
      JSON.stringify([{ action: 'update', label: '备注', changes: { required: true } }]),
    ]);

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.formUuid === 'FORM_SCHEMA_AWARE');
    expect(payload).toMatchObject({
      success: true,
      formUuid: 'FORM_SCHEMA_AWARE',
      appType: 'APP_TEST',
      changesApplied: 1,
      changes: [
        {
          action: 'update',
          label: '备注',
          changedProps: 'required',
          resolved: {
            label: '备注',
            componentName: 'TextField',
            fieldId: expect.stringMatching(/^textField_/),
          },
          updatedProps: { required: true },
        },
      ],
    });
    const getSchemaCalls = mockUtils.httpGet.mock.calls.filter(call => call[1].includes('getFormSchema'));
    expect(getSchemaCalls).toHaveLength(1);
    const saveCall = mockUtils.httpPost.mock.calls.find(call => call[1].includes('/saveFormSchema.json'));
    const savedSchema = JSON.parse(querystring.parse(saveCall[2]).content);
    const savedContainer = findFormContainer(savedSchema.pages[0].componentsTree[0]);
    const savedRemark = findDirectChildByLabel(savedContainer, '备注');
    expect(savedRemark.props.validation).toEqual(expect.arrayContaining([{ type: 'required' }]));
    expect(JSON.stringify(parseConsoleJsonPayloads(consoleSpy))).not.toContain('事项名称');
    const listItemText = mockChalk.listItem.mock.calls.map(call => call.join(' ')).join('\n');
    expect(listItemText).toContain('备注');
    expect(listItemText).not.toContain('事项名称');

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('ambiguous label update returns compact candidates and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Schema Aware Ambiguous',
      fields: [
        { key: 'remarkA', type: 'TextField', label: '备注' },
        { key: 'remarkB', type: 'TextareaField', label: '备注' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_SCHEMA_AMBIGUOUS',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_SCHEMA_AMBIGUOUS',
      JSON.stringify([{ action: 'update', label: '备注', changes: { required: true } }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_SCHEMA_AMBIGUOUS',
      diagnostics: [
        {
          action: 'update',
          code: 'CREATE_FORM_FIELD_AMBIGUOUS',
          label: '备注',
          candidates: [
            { label: '备注', componentName: 'TextField', fieldId: expect.stringMatching(/^textField_/) },
            { label: '备注', componentName: 'TextareaField', fieldId: expect.stringMatching(/^textareaField_/) },
          ],
        },
      ],
    });
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('missing label update returns compact diagnostics and candidates', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Schema Aware Missing',
      fields: [{ key: 'title', type: 'TextField', label: '事项名称' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_SCHEMA_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_SCHEMA_MISSING',
      JSON.stringify([{ action: 'update', label: '备注', changes: { required: true } }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_SCHEMA_MISSING',
      diagnostics: [
        {
          action: 'update',
          code: 'CREATE_FORM_FIELD_NOT_FOUND',
          label: '备注',
          candidates: [
            { label: '事项名称', componentName: 'TextField', fieldId: expect.stringMatching(/^textField_/) },
          ],
        },
      ],
    });
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });
});

describe('legacy create-form compact field resolver', () => {
  test('add-option missing field returns compact diagnostics and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Add Option Missing',
      fields: [
        { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
        { key: 'title', type: 'TextField', label: '事项名称' },
        { key: 'owner', type: 'TextField', label: '负责人' },
        { key: 'priority', type: 'SelectField', label: '优先级', options: ['普通'] },
        { key: 'remark', type: 'TextareaField', label: '备注' },
        { key: 'city', type: 'TextField', label: '城市' },
        { key: 'amount', type: 'NumberField', label: '金额' },
        { key: 'date', type: 'DateField', label: '日期' },
        { key: 'dept', type: 'DepartmentSelectField', label: '部门' },
        { key: 'attachment', type: 'AttachmentField', label: '附件' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_ADD_OPTION_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy, mockChalk } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'add-option',
      'APP_TEST',
      'FORM_ADD_OPTION_MISSING',
      '不存在字段',
      '已完成',
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_ADD_OPTION_MISSING',
      diagnostics: [
        {
          action: 'add-option',
          code: 'CREATE_FORM_FIELD_NOT_FOUND',
          label: '不存在字段',
          candidates: expect.any(Array),
        },
      ],
    });
    expect(payload.diagnostics[0].candidates.length).toBeLessThanOrEqual(8);
    expect(payload).not.toHaveProperty('availableFields');
    expect(JSON.stringify(payload)).not.toContain('availableFields');
    expect(mockChalk.hint.mock.calls.map(call => call.join(' ')).join('\n')).not.toContain('可用字段');
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('bind-datasource missing field returns compact diagnostics and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Bind Missing',
      fields: [
        { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
        { key: 'title', type: 'TextField', label: '事项名称' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_BIND_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy, mockChalk } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'bind-datasource',
      'APP_TEST',
      'FORM_BIND_MISSING',
      '不存在字段',
      JSON.stringify({ url: '/gateway/options.json', labelField: 'name', valueField: 'id' }),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_BIND_MISSING',
      diagnostics: [
        {
          action: 'bind-datasource',
          code: 'CREATE_FORM_FIELD_NOT_FOUND',
          label: '不存在字段',
          candidates: expect.any(Array),
        },
      ],
    });
    expect(payload).not.toHaveProperty('availableFields');
    expect(JSON.stringify(payload)).not.toContain('availableFields');
    expect(mockChalk.hint.mock.calls.map(call => call.join(' ')).join('\n')).not.toContain('可用字段');
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('validation success emits compact resolved evidence without unrelated field labels', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Validation Evidence',
      fields: [
        { key: 'title', type: 'TextField', label: '事项名称' },
        { key: 'remark', type: 'TextField', label: '备注' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_VALIDATION_EVIDENCE',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, consoleSpy } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'validation',
      'APP_TEST',
      'FORM_VALIDATION_EVIDENCE',
      JSON.stringify([{ field: '备注', type: 'required' }]),
    ]);

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.formUuid === 'FORM_VALIDATION_EVIDENCE');
    expect(payload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_VALIDATION_EVIDENCE',
      validationsApplied: 1,
      rules: [
        {
          type: 'required',
          fieldLabel: '备注',
          resolved: {
            label: '备注',
            componentName: 'TextField',
            fieldId: expect.stringMatching(/^textField_/),
          },
        },
      ],
    });
    expect(JSON.stringify(payload)).not.toContain('事项名称');

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('validation missing field returns compact diagnostics and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Validation Missing',
      fields: [
        { key: 'title', type: 'TextField', label: '事项名称' },
        { key: 'remark', type: 'TextField', label: '备注' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_VALIDATION_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'validation',
      'APP_TEST',
      'FORM_VALIDATION_MISSING',
      JSON.stringify([{ field: '不存在字段', type: 'required' }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_VALIDATION_MISSING',
      diagnostics: [
        {
          code: 'CREATE_FORM_FIELD_NOT_FOUND',
          label: '不存在字段',
          candidates: expect.any(Array),
        },
      ],
    });
    expect(payload).not.toHaveProperty('availableFields');
    expect(JSON.stringify(payload)).not.toContain('availableFields');
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('rule missing field returns compact diagnostics and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Rule Missing',
      fields: [
        { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
        { key: 'remark', type: 'TextField', label: '备注' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RULE_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'rule',
      'APP_TEST',
      'FORM_RULE_MISSING',
      JSON.stringify([{ type: 'visibility', source: '不存在字段', target: '备注', equals: '待处理' }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_RULE_MISSING',
      diagnostics: [
        {
          code: 'CREATE_FORM_FIELD_NOT_FOUND',
          label: '不存在字段',
          candidates: expect.any(Array),
        },
      ],
    });
    expect(payload).not.toHaveProperty('availableFields');
    expect(JSON.stringify(payload)).not.toContain('availableFields');
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('rule resolves tableLabel-scoped fields and emits compact evidence', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact Rule Table Evidence',
      fields: [
        { key: 'title', type: 'TextField', label: '事项名称' },
        { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
        { key: 'remark', type: 'TextField', label: '备注' },
        {
          key: 'items',
          type: 'TableField',
          label: '明细',
          children: [
            { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
            { key: 'remark', type: 'TextField', label: '备注' },
          ],
        },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RULE_TABLE_EVIDENCE',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'rule',
      'APP_TEST',
      'FORM_RULE_TABLE_EVIDENCE',
      JSON.stringify([{
        type: 'visibility',
        tableLabel: '明细',
        source: '状态',
        target: { tableLabel: '明细', label: '备注' },
        equals: '待处理',
      }]),
    ]);

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.formUuid === 'FORM_RULE_TABLE_EVIDENCE');
    expect(payload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_RULE_TABLE_EVIDENCE',
      rulesApplied: 1,
      rules: [
        {
          type: 'visibility',
          resolved: {
            source: {
              label: '状态',
              componentName: 'SelectField',
              path: ['明细', '状态'],
              tableAncestors: [{ label: '明细', componentName: 'TableField' }],
            },
            targets: [
              {
                label: '备注',
                componentName: 'TextField',
                path: ['明细', '备注'],
                tableAncestors: [{ label: '明细', componentName: 'TableField' }],
              },
            ],
          },
        },
      ],
      eventBindings: [
        {
          label: '状态',
          event: 'onChange',
          resolved: {
            label: '状态',
            componentName: 'SelectField',
            path: ['明细', '状态'],
            tableAncestors: [{ label: '明细', componentName: 'TableField' }],
          },
        },
      ],
    });
    expect(JSON.stringify(payload)).not.toContain('事项名称');

    const saveCall = mockUtils.httpPost.mock.calls.find(call => call[1].includes('/saveFormSchema.json'));
    const savedSchema = JSON.parse(querystring.parse(saveCall[2]).content);
    const savedContainer = findFormContainer(savedSchema.pages[0].componentsTree[0]);
    const topLevelStatus = findDirectChildByLabel(savedContainer, '状态');
    const table = findDirectChildByLabel(savedContainer, '明细');
    const tableStatus = findDirectChildByLabel(table, '状态');
    expect(topLevelStatus.props.onChange).toBeUndefined();
    expect(tableStatus.props.onChange).toMatchObject({
      type: 'JSExpression',
      value: expect.stringContaining('legaoBuiltin.execEventFlow'),
      events: [expect.objectContaining({
        type: 'actionRef',
        name: expect.stringMatching(/^openyidaRuleChange_/),
      })],
    });

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('add-option can resolve a target field by fieldId and emits compact evidence', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact FieldId Success',
      fields: [
        { key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] },
        { key: 'title', type: 'TextField', label: '事项名称' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_FIELD_ID_SUCCESS',
    }).schema;
    initial.gmtModified = 100;
    const formContainer = findFormContainer(initial.pages[0].componentsTree[0]);
    const statusFieldId = findDirectChildByLabel(formContainer, '状态').props.fieldId;
    const { isolatedCreateForm, consoleSpy } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'add-option',
      'APP_TEST',
      'FORM_FIELD_ID_SUCCESS',
      statusFieldId,
      '已完成',
    ]);

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.formUuid === 'FORM_FIELD_ID_SUCCESS');
    expect(payload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_FIELD_ID_SUCCESS',
      fieldLabel: statusFieldId,
      resolved: {
        label: '状态',
        fieldId: statusFieldId,
        componentName: 'SelectField',
      },
      added: ['已完成'],
    });
    expect(JSON.stringify(payload)).not.toContain('事项名称');

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('update with missing fieldId returns compact diagnostics and does not save', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Compact FieldId Missing',
      fields: [{ key: 'title', type: 'TextField', label: '事项名称' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_FIELD_ID_MISSING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await expect(isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_FIELD_ID_MISSING',
      JSON.stringify([{ action: 'update', fieldId: 'textField_missing', changes: { required: true } }]),
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED' });

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.error === 'CREATE_FORM_FIELD_RESOLUTION_FAILED');
    expect(payload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formUuid: 'FORM_FIELD_ID_MISSING',
      diagnostics: [
        {
          action: 'update',
          code: 'CREATE_FORM_FIELD_ID_NOT_FOUND',
          fieldId: 'textField_missing',
          candidates: expect.any(Array),
        },
      ],
    });
    expect(payload.diagnostics[0].candidates.length).toBeLessThanOrEqual(8);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(0);
    expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });
});

function loadIsolatedLegacyForm(schema) {
  jest.resetModules();
  const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  const mockUtils = {
    loadAuthData: jest.fn(() => ({
      corp_id: 'corp',
      base_url: 'https://example.test',
      auth_mode: 'token',
      auth_source: 'token',
    })),
    triggerLogin: jest.fn(),
    resolveBaseUrl: jest.fn(() => 'https://example.test'),
    httpGet: jest.fn(() => Promise.resolve({ success: true, content: schema })),
    httpPost: jest.fn((baseUrl, requestPath) => {
      if (requestPath.includes('updateFormConfig')) {
        return Promise.resolve({ success: true });
      }
      return Promise.resolve({ success: true });
    }),
    requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
    requestNonIdempotentWithAuthPreflight: jest.fn(requestNonIdempotentOnce),
    detectActiveTool: jest.fn(() => null),
  };
  const mockChalk = {
    banner: jest.fn(),
    step: jest.fn(),
    label: jest.fn(),
    success: jest.fn(),
    fail: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    result: jest.fn(),
    usage: jest.fn(),
    hint: jest.fn(),
    listItem: jest.fn(),
  };
  jest.doMock('../lib/core/utils', () => mockUtils);
  jest.doMock('../lib/core/chalk', () => mockChalk);
  return {
    isolatedCreateForm: require('../lib/app/create-form'),
    mockUtils,
    mockChalk,
    consoleSpy,
  };
}

// ── Bug #2: generateFieldId 必须使用递增计数器确保唯一性 ──

describe('generateFieldId uniqueness', () => {
  test('generateFieldId uses an incrementing counter variable', () => {
    expect(compilerSourceCode).toContain('_fieldIdCounter');
  });

  test('generateFieldId increments the counter on each call', () => {
    const functionBody = extractFunctionBody(compilerSourceCode, 'generateFieldId');
    expect(functionBody).toBeDefined();
    expect(functionBody).toContain('_fieldIdCounter++');
  });

  test('counter value is included in the generated suffix', () => {
    const functionBody = extractFunctionBody(compilerSourceCode, 'generateFieldId');
    expect(functionBody).toBeDefined();
    expect(functionBody).toContain('counterPart');
    expect(functionBody).toMatch(/suffix\s*=.*counterPart/);
  });
});

// ── Bug #3: buildFormSchema 必须包含 componentDidMount 生命周期 ──

describe('buildFormSchema lifeCycles', () => {
  test('lifeCycles includes componentDidMount with actionRef to didMount', () => {
    const formSchemaFunction = extractFunctionBody(compilerSourceCode, 'buildFormSchema');
    expect(formSchemaFunction).toBeDefined();

    // 检查 lifeCycles 中包含 componentDidMount 配置
    expect(formSchemaFunction).toContain('componentDidMount');
    expect(formSchemaFunction).toContain("name: 'didMount'");
    expect(formSchemaFunction).toContain("type: 'actionRef'");
  });
});

// ── Bug #4: buildFormSchema 不能有重复嵌套的 FormContainer ──

describe('buildFormSchema FormContainer structure', () => {
  test('FormContainer does not nest another FormContainer as direct child', () => {
    const formSchemaFunction = extractFunctionBody(compilerSourceCode, 'buildFormSchema');
    expect(formSchemaFunction).toBeDefined();

    const formContainerMatches = formSchemaFunction.match(/componentName:\s*['"]FormContainer['"]/g) || [];
    expect(formContainerMatches.length).toBe(1);
  });

  test('RootContent has exactly one FormContainer child', () => {
    const formSchemaFunction = extractFunctionBody(compilerSourceCode, 'buildFormSchema');
    expect(formSchemaFunction).toBeDefined();

    const rootContentIndex = formSchemaFunction.search(/['"]RootContent['"]/);
    expect(rootContentIndex).toBeGreaterThan(-1);

    const afterRootContent = formSchemaFunction.slice(rootContentIndex);
    const formContainerCount = (afterRootContent.match(/componentName:\s*['"]FormContainer['"]/g) || []).length;
    expect(formContainerCount).toBe(1);
  });
});

describe('component alias schema support', () => {
  test('buildFormSchema writes component alias metadata at page level', () => {
    const formSchemaFunction = extractFunctionBody(compilerSourceCode, 'buildFormSchema');
    expect(formSchemaFunction).toBeDefined();
    expect(compilerSourceCode).toContain('function normalizeComponentAlias(');
    expect(compilerSourceCode).toContain('function buildComponentAliasItems(');
    expect(formSchemaFunction).toContain('componentAliasItems');
    expect(formSchemaFunction).toContain('items: componentAliasItems');
  });

  test('field definitions accept alias and componentAlias without writing them into props', () => {
    expect(compilerSourceCode).toContain('field.componentAlias');
    expect(compilerSourceCode).toContain('field.component_alias');
    expect(compilerSourceCode).toContain('field.alias');
    expect(compilerSourceCode).toContain('component[COMPONENT_ALIAS_META]');
  });

  test('rules and validations can resolve component aliases as field refs', () => {
    expect(sourceCode).toContain('function buildComponentAliasMaps(');
    expect(sourceCode).toContain('aliasByFieldId');
    expect(sourceCode).toContain('fieldIdByAlias');
    expect(sourceCode).toContain('byRef[descriptor.alias]');
    expect(sourceCode).toContain('fieldMap[descriptor.alias]');
  });
});

describe('schema patch CSS/HTML guard', () => {
  function buildPatchSchema() {
    return createForm._private.buildFormSchema(
      '补丁保护测试',
      [{ type: 'TextField', label: '姓名', fieldId: 'textField_name' }],
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
  }

  test.each([
    ['页面 CSS 路径', [{ action: 'add', path: '/pages/0/componentsTree/0/css', value: 'body{}' }]],
    ['HTML 组件', [{ action: 'add', path: '/pages/0/componentsTree/0/children/-', value: { componentName: 'Html', props: {} } }]],
    ['表单 HTML 属性', [{ action: 'form-props', props: { dangerouslySetInnerHTML: { __html: '<p>test</p>' } } }]],
    ['页面动作 CSS', [{ action: 'actions-module', source: "export function didMount() { document.body.style.color = 'red'; }" }]],
    ['字段动作 HTML', [{ action: 'field-action', field: '姓名', name: 'changeName', source: "export function changeName() { document.body.innerHTML = '<p>test</p>'; }" }]],
  ])('rejects %s injection', (name, operations) => {
    expect(() => createForm._private.applySchemaPatchOperations(buildPatchSchema(), operations))
      .toThrow(/CSS\/HTML 注入/);
  });

  test('keeps business action modules available', () => {
    const schema = buildPatchSchema();
    expect(() => createForm._private.applySchemaPatchOperations(schema, [{
      action: 'actions-module',
      source: "export function calculateTotal() { return this.$('textField_name').getValue(); }",
      compiled: 'function calculateTotal() { return true; }',
    }])).not.toThrow();
  });
});

describe('form presentation components', () => {
  test('buildFormSchema compiles nested columns and dividers', () => {
    const fields = [
      {
        type: 'ColumnContainer',
        layout: '6:6',
        columnGap: '16px',
        rowGap: '16px',
        display: 'VERTICAL',
        children: [
          [{ type: 'TextField', label: '姓名' }],
          [{ type: 'NumberField', label: '年龄' }],
        ],
      },
      {
        type: 'Divider',
        title: '联系方式',
        dividerType: 'double-color-trapezoid',
        showTitle: true,
        colorType: 'custom',
        backgroundColor: '#0089ff',
        secondaryColor: '#cce5ff',
      },
    ];

    const schema = createForm._private.buildFormSchema(
      '布局测试',
      fields,
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);

    const componentsMapNames = schema.pages[0].componentsMap.map((item) => item.componentName);
    expect(componentsMapNames).toEqual(expect.arrayContaining([
      'ColumnsLayout',
      'Column',
      'Divider',
      'TextField',
      'NumberField',
    ]));
    schema.pages[0].componentsMap.forEach((entry) => {
      expect(entry).not.toHaveProperty('version');
    });

    const columnsLayout = findDirectChildByComponentName(formContainer, 'ColumnsLayout');
    expect(columnsLayout).toMatchObject({
      componentName: 'ColumnsLayout',
      props: {
        layout: '6:6',
        columnGap: '16px',
        rowGap: '16px',
        display: 'VERTICAL',
      },
    });
    expect(columnsLayout.children.map((child) => child.componentName)).toEqual(['Column', 'Column']);
    expect(columnsLayout.children[0].children[0].componentName).toBe('TextField');
    expect(columnsLayout.children[1].children[0].componentName).toBe('NumberField');

    const divider = findDirectChildByComponentName(formContainer, 'Divider');
    expect(divider).toMatchObject({
      componentName: 'Divider',
      props: {
        behavior: 'NORMAL',
        type: 'double-color-trapezoid',
        showTitle: true,
        colorType: 'custom',
        backgroundColor: '#0089ff',
        secondaryColor: '#cce5ff',
      },
    });
    expect(divider.props.label).toBeUndefined();
    expect(divider.props.title.zh_CN).toBe('联系方式');
  });

  test('field definition type can come from componentName or componentType without charAt crashes', () => {
    const fields = [
      {
        componentName: 'ColumnContainer',
        layout: '6:6',
        children: [
          [{ componentType: 'TextField', label: '姓名' }],
          [{ componentName: 'NumberField', label: '年龄' }],
        ],
      },
    ];

    expect(() => createForm._private.validateFormFieldDefinitions(fields)).not.toThrow();
    expect(createForm._private.countDataFieldDefinitions(fields)).toBe(2);

    const schema = createForm._private.buildFormSchema(
      '低层类型兼容测试',
      fields,
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);
    const columnsLayout = findDirectChildByComponentName(formContainer, 'ColumnsLayout');

    expect(columnsLayout.componentName).toBe('ColumnsLayout');
    expect(columnsLayout.children[0].children[0].componentName).toBe('TextField');
    expect(columnsLayout.children[1].children[0].componentName).toBe('NumberField');
  });

  test('field definition validation reports missing nested type with a stable path', () => {
    const fields = [
      {
        type: 'ColumnContainer',
        children: [
          [{ type: 'TextField', label: '姓名' }],
          [{ label: '缺类型字段' }],
        ],
      },
    ];

    expect(() => createForm._private.validateFormFieldDefinitions(fields)).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_FIELD_TYPE_MISSING',
      details: expect.objectContaining({
        path: 'fields[0].children[1][0]',
        label: '缺类型字段',
      }),
    }));
  });

  test('AssociationFormField requires associationForm.formUuid in nested definitions', () => {
    expect(() => createForm._private.validateFormFieldDefinitions([
      {
        type: 'TableField',
        label: '明细',
        children: [
          { type: 'AssociationFormField', label: '关联客户', associationForm: { formUuid: '' } },
        ],
      },
    ])).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        path: 'fields[0].children[0]',
        label: '关联客户',
      }),
    }));

    expect(() => createForm._private.validateFormFieldDefinitions([
      {
        type: 'ColumnContainer',
        children: [
          [
            { type: 'AssociationFormField', label: '关联订单', associationForm: {} },
          ],
        ],
      },
    ])).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        path: 'fields[0].children[0][0]',
        label: '关联订单',
      }),
    }));

    expect(() => createForm._private.validateFormFieldDefinitions([
      {
        type: 'AssociationFormField',
        label: '关联车辆',
        associationForm: { formUuid: 'FORM_VEHICLE' },
      },
    ])).not.toThrow();
  });

  test('field JSON validator rejects three-dimensional ColumnContainer children with a stable diagnostic path', () => {
    const diagnostics = createForm._private.collectFormFieldValidationDiagnostics([
      {
        type: 'ColumnContainer',
        children: [
          [[{ type: 'TextField', label: '姓名' }]],
        ],
      },
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
        path: 'fields[0].children[0][0]',
        expected: 'FieldDefinition object',
        actual: 'array',
        suggestion: expect.any(String),
      }),
    ]));

    expect(() => createForm._private.validateFormFieldDefinitions([
      {
        type: 'ColumnContainer',
        children: [
          [[{ type: 'TextField', label: '姓名' }]],
        ],
      },
    ])).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
      details: expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
            path: 'fields[0].children[0][0]',
          }),
        ]),
      }),
    }));
  });

  test('field JSON validator accepts correct two-dimensional ColumnContainer children', () => {
    const diagnostics = createForm._private.collectFormFieldValidationDiagnostics([
      {
        type: 'ColumnContainer',
        children: [
          [{ type: 'TextField', label: '姓名' }],
          [{ type: 'SelectField', label: '状态', dataSource: ['待处理'] }],
        ],
      },
    ]);

    expect(diagnostics).toEqual([]);
  });

  test('field JSON validator accepts Column object children for ColumnContainer and ColumnsLayout', () => {
    const fields = [
      {
        type: 'ColumnContainer',
        layout: '6:6',
        children: [
          {
            type: 'Column',
            children: [
              { type: 'TextField', label: '姓名' },
            ],
          },
          {
            componentName: 'Column',
            children: [
              { type: 'SelectField', label: '状态', dataSource: ['待处理'] },
            ],
          },
        ],
      },
      {
        type: 'ColumnsLayout',
        layout: '12',
        children: [
          {
            type: 'Column',
            children: [
              { componentType: 'NumberField', label: '金额' },
            ],
          },
        ],
      },
    ];

    expect(createForm._private.collectFormFieldValidationDiagnostics(fields)).toEqual([]);
    expect(() => createForm._private.validateFormFieldDefinitions(fields)).not.toThrow();

    const schema = createForm._private.buildFormSchema(
      'Column 对象兼容测试',
      fields,
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);

    const layouts = formContainer.children.filter(child => child.componentName === 'ColumnsLayout');
    expect(layouts[0].children[0].children[0].componentName).toBe('TextField');
    expect(layouts[0].children[1].children[0].componentName).toBe('SelectField');
    expect(layouts[1].children[0].children[0].componentName).toBe('NumberField');
  });

  test('field JSON gate intentionally rejects top-level Column without reporting unsupported type', () => {
    const diagnostics = createForm._private.collectFormFieldValidationDiagnostics([
      {
        type: 'Column',
        children: [
          { type: 'TextField', label: '姓名' },
        ],
      },
    ]);

    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'COLUMN_OUTSIDE_COLUMN_CONTAINER',
        path: 'fields[0]',
      }),
    ]));
    expect(diagnostics).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'UNSUPPORTED_FIELD_TYPE',
      }),
    ]));
  });

  test('field JSON validator accepts one-dimensional TableField children and rejects nested TableField', () => {
    expect(createForm._private.collectFormFieldValidationDiagnostics([
      {
        type: 'TableField',
        label: '明细',
        children: [
          { type: 'TextField', label: '项目' },
        ],
      },
    ])).toEqual([]);

    expect(createForm._private.collectFormFieldValidationDiagnostics([
      {
        type: 'TableField',
        label: '明细',
        children: [
          { type: 'TableField', label: '嵌套明细', children: [] },
        ],
      },
    ])).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'NESTED_TABLE_FIELD_UNSUPPORTED',
        path: 'fields[0].children[0]',
      }),
    ]));
  });

  test('field JSON validator rejects SelectField without fixed or remote data source', () => {
    expect(createForm._private.collectFormFieldValidationDiagnostics([
      { type: 'SelectField', label: '状态' },
    ])).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'OPTION_FIELD_DATASOURCE_MISSING',
        path: 'fields[0].dataSource',
      }),
    ]));
  });

  test('field JSON validator does not require Divider label', () => {
    expect(createForm._private.collectFormFieldValidationDiagnostics([
      { type: 'Divider', title: '基础信息', dividerType: 'solid' },
    ])).toEqual([]);
  });

  test('field JSON validator accepts non-empty i18n object labels and rejects empty labels', () => {
    expect(createForm._private.collectFormFieldValidationDiagnostics([
      { type: 'TextField', label: { zh_CN: '姓名', en_US: 'Name' } },
      {
        type: 'ColumnContainer',
        layout: '12',
        children: [
          [{ type: 'TextField', label: { zh_CN: '手机号' } }],
        ],
      },
    ])).toEqual([]);

    expect(createForm._private.collectFormFieldValidationDiagnostics([
      { type: 'TextField', label: '' },
      { type: 'TextField', label: {} },
      { type: 'TextField' },
      { type: 'TextField', label: { type: 'i18n', envLocale: 'zh_CN', key: 'name' } },
    ])).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'BUSINESS_FIELD_LABEL_MISSING',
        path: 'fields[0].label',
      }),
      expect.objectContaining({
        code: 'BUSINESS_FIELD_LABEL_MISSING',
        path: 'fields[1].label',
      }),
      expect.objectContaining({
        code: 'BUSINESS_FIELD_LABEL_MISSING',
        path: 'fields[2].label',
      }),
      expect.objectContaining({
        code: 'BUSINESS_FIELD_LABEL_MISSING',
        path: 'fields[3].label',
      }),
    ]));
  });

  test('TableField children reject presentation components before schema build', () => {
    const fields = [
      {
        type: 'TableField',
        label: '明细',
        children: [
          { type: 'Divider', title: '子表分组' },
        ],
      },
    ];

    expect(() => createForm._private.validateFormFieldDefinitions(fields)).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_TABLE_CHILD_PRESENTATION_UNSUPPORTED',
      details: expect.objectContaining({
        path: 'fields[0].children[0]',
        title: '子表分组',
      }),
    }));
  });

  test('counts only business fields inside presentation containers', () => {
    expect(createForm._private.countDataFieldDefinitions([
      { type: 'Divider', title: '分割线' },
      {
        type: 'ColumnContainer',
        layout: '6:6',
        children: [
          [{ type: 'TextField', label: '姓名' }],
          [{ type: 'SelectField', label: '状态' }],
        ],
      },
    ])).toBe(2);
  });

  test('creates phone input as TextField with regex-backed custom validation and rejects PhoneField', () => {
    const phoneDefinition = {
      type: 'TextField',
      label: '联系电话',
      validation: [{
        type: 'regex',
        pattern: '^1[3-9]\\d{9}$',
        message: '请输入正确的 11 位手机号码',
      }],
    };
    const schema = createForm._private.buildFormSchema(
      '电话字段测试',
      [phoneDefinition],
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);
    const phoneField = findDirectChildByComponentName(formContainer, 'TextField');

    expect(phoneField).toMatchObject({
      componentName: 'TextField',
      props: {
        validationType: 'text',
        validation: [expect.objectContaining({
          type: 'customValidate',
          message: '请输入正确的 11 位手机号码',
          param: expect.objectContaining({ type: 'js' }),
        })],
      },
    });
    expect(phoneField.props.validation[0].param.source).toContain('var PATTERN = "^1[3-9]\\\\d{9}$";');
    const validatePhone = new Function(`return (${phoneField.props.validation[0].param.source});`)();
    expect(validatePhone('13800138000')).toBe(true);
    expect(validatePhone('12345')).toBe(false);
    expect(() => createForm._private.validateFormFieldDefinitions([
      { type: 'PhoneField', label: '联系电话' },
    ])).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_UNSUPPORTED_FIELD_TYPE',
    }));
  });

  test('Divider omissions use bold-with-thin as the CLI fallback', () => {
    const schema = createForm._private.buildFormSchema(
      '分割线测试',
      [{ type: 'Divider', title: '默认分割线' }],
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);
    const divider = findDirectChildByComponentName(formContainer, 'Divider');

    expect(divider.componentName).toBe('Divider');
    expect(divider.props.type).toBe('bold-with-thin');
    expect(divider.props.title.zh_CN).toBe('默认分割线');
  });

  test('Divider preserves supported styles rather than replacing solid-center with the old default', () => {
    const schema = createForm._private.buildFormSchema(
      '分割线样式白名单测试',
      [
        { type: 'Divider', title: '品牌分组', dividerType: 'left-dot-title' },
        { type: 'Divider', title: '强分区', dividerType: 'multi-parallelograms-end' },
        { type: 'Divider', title: '旧样式', dividerType: 'solid-center' },
      ],
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);

    const dividers = formContainer.children.filter(child => child.componentName === 'Divider');
    expect(dividers[0].props.type).toBe('left-dot-title');
    expect(dividers[1].props.type).toBe('multi-parallelograms-end');
    expect(dividers[2].props.type).toBe('solid-center');
  });

  test.each([
    'solid', 'dashed', 'thick', 'dotted', 'bold-with-thin',
    'solid-center', 'solid-left', 'left-dot-title', 'light-left-bar',
    'light-bar', 'dark-bar', 'light-left-title', 'light-center-title',
    'light-house-title', 'light-hexagon-title', 'hexagon-title', 'badge-line',
    'multi-parallelograms-end', 'center-title-with-bar', 'double-color-trapezoid',
    'arrow-right-title', 'square-blocks-title', 'inner-ellipse-title',
  ])('preserves platform Divider style %s in top-level and nested sections', dividerType => {
    const fields = [
      { type: 'Divider', title: '基本信息', dividerType },
      { type: 'ColumnContainer', children: [[{ type: 'Divider', title: '补充信息', dividerType }]] },
    ];
    expect(() => createForm._private.validateFormFieldDefinitions(fields)).not.toThrow();
    const schema = createForm._private.buildFormSchema('登记', fields, 'FORM_TEST', 'CORP_TEST', 'APP_TEST', 'single', 'default', 'top');
    const root = findFormContainer(schema.pages[0].componentsTree[0]);
    expect(root.children[0].props.type).toBe(dividerType);
    expect(root.children[1].children[0].children[0].props.type).toBe(dividerType);
  });

  test.each(['dividerType', 'dividerStyle', 'styleType', 'typeStyle', 'props.type'])('validates the supported styles supplied through %s', key => {
    const field = value => ({ type: 'Divider', title: '资料', ...(key === 'props.type' ? { props: { type: value } } : { [key]: value }) });
    expect(() => createForm._private.validateFormFieldDefinitions([field('light-house-title')])).not.toThrow();
    const schema = createForm._private.buildFormSchema('资料', [field('light-house-title')], 'FORM_TEST', 'CORP_TEST', 'APP_TEST', 'single', 'default', 'top');
    expect(findFormContainer(schema.pages[0].componentsTree[0]).children[0].props.type).toBe('light-house-title');
    expect(() => createForm._private.validateFormFieldDefinitions([field('light-huose-title')])).toThrow(expect.objectContaining({ code: 'CREATE_FORM_INVALID_DIVIDER_TYPE' }));
    expect(() => createForm._private.validateFormFieldDefinitions([field('none')])).toThrow(expect.objectContaining({ code: 'CREATE_FORM_INVALID_DIVIDER_TYPE' }));
  });

  test('update add can insert presentation components inside nested containers', () => {
    const schema = createForm._private.buildFormSchema(
      '布局测试',
      [
        {
          type: 'ColumnContainer',
          layout: '6:6',
          children: [
            [{ type: 'TextField', label: '姓名' }],
            [{ type: 'TextField', label: '工号' }],
          ],
        },
      ],
      'FORM_TEST',
      'CORP_TEST',
      'APP_TEST',
      'single',
      'default',
      'top'
    );
    createForm._private.applyChangesToSchema(schema, [
      {
        action: 'add',
        after: '姓名',
        field: { type: 'Divider', title: '联系方式', dividerType: 'solid' },
      },
    ]);

    const formContainer = findFormContainer(schema.pages[0].componentsTree[0]);
    const columnsLayout = findDirectChildByComponentName(formContainer, 'ColumnsLayout');
    const firstColumnChildren = columnsLayout.children[0].children;
    expect(firstColumnChildren.map((child) => child.componentName)).toEqual(['TextField', 'Divider']);
    expect(firstColumnChildren[1].props.title.zh_CN).toBe('联系方式');
    expect(schema.pages[0].componentsMap.map((item) => item.componentName)).toContain('Divider');
    expect(schema.pages[0].componentsMap.find((item) => item.componentName === 'Divider')).not.toHaveProperty('version');
  });

  test('form schema generators leave vc-deep-yida version selection to the runtime', () => {
    const compiled = formCompiler.compileFormDefinition({
      formTitle: '运行时版本测试',
      fields: [{ type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RUNTIME_VERSION',
    });
    const emptySchema = formCompiler.buildEmptyFormSchema();

    [compiled.schema, emptySchema].forEach((schema) => {
      const entries = schema.pages[0].componentsMap.filter(
        (entry) => entry.package === '@ali/vc-deep-yida'
      );
      expect(entries.length).toBeGreaterThan(0);
      entries.forEach((entry) => {
        expect(entry).not.toHaveProperty('version');
      });
    });
    expect(sourceCode).not.toMatch(/package:\s*'@ali\/vc-deep-yida',\s*version:/);
    expect(compilerSourceCode).not.toMatch(/package:\s*'@ali\/vc-deep-yida',\s*version:/);
  });

});

// ── JS 语法检查 ──

describe('create-form.js syntax', () => {
  test('passes Node.js syntax check', () => {
    const { execSync } = require('child_process');
    expect(() => {
      execSync('node --check ' + CREATE_FORM_PATH, { stdio: 'pipe' });
    }).not.toThrow();
  });
});

describe('create-form module API', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('exports run and parseArgs without executing the command on require', () => {
    expect(createForm).toEqual(expect.objectContaining({
      run: expect.any(Function),
      parseArgs: expect.any(Function),
    }));
  });

  test('parseArgs throws CliError for invalid usage instead of exiting', () => {
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit should not be called');
    });
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);

    let thrown;
    try {
      createForm.parseArgs(['create', 'APP_XXX']);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({
      code: 'CREATE_FORM_INVALID_ARGUMENTS',
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('parseArgs supports validation mode without process.argv mutation', () => {
    expect(createForm.parseArgs([
      'validation',
      'APP_XXX',
      'FORM_XXX',
      '.cache/openyida/forms/validations.json',
    ])).toMatchObject({
      mode: 'validation',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      validationJsonOrFile: '.cache/openyida/forms/validations.json',
    });
  });

  test('parseArgs keeps validate three-argument compatibility for validation rules', () => {
    expect(createForm.parseArgs([
      'validate',
      'APP_XXX',
      'FORM_XXX',
      '.cache/openyida/forms/validations.json',
    ])).toMatchObject({
      mode: 'validation',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      validationJsonOrFile: '.cache/openyida/forms/validations.json',
    });
  });

  test('parseArgs treats validate-fields with one target as local field JSON validation', () => {
    expect(createForm.parseArgs([
      'validate-fields',
      '.cache/openyida/forms/fields.json',
      '--json',
    ])).toMatchObject({
      mode: 'validate-fields',
      fieldsJsonOrFile: '.cache/openyida/forms/fields.json',
      json: true,
    });
  });

  test('parseArgs supports explicit form navigation icons and local icon listing', () => {
    expect(createForm.parseArgs([
      'create',
      'APP_XXX',
      '客户登记',
      '.cache/openyida/forms/fields.json',
      '--icon',
      'name-card',
    ])).toMatchObject({
      mode: 'create',
      icon: 'name-card',
    });
    expect(createForm.parseArgs(['icons', '--json'])).toMatchObject({
      mode: 'icons',
      json: true,
    });
  });

  test('parseArgs supports every documented create layout option', () => {
    const previousLocale = process.env.OPENYIDA_CONTENT_LOCALE;
    try {
      expect(createForm.parseArgs([
        'create',
        'APP_XXX',
        '客户登记',
        '.cache/openyida/forms/fields.json',
        '--layout',
        'section',
        '--theme',
        'comfortable',
        '--label-align',
        'right',
        '--locale',
        'en_US',
        '--no-open',
      ])).toMatchObject({
        mode: 'create',
        layout: 'section',
        theme: 'comfortable',
        labelAlign: 'right',
        contentLocale: 'en_US',
        browserOpenMode: false,
      });
    } finally {
      if (previousLocale === undefined) {
        delete process.env.OPENYIDA_CONTENT_LOCALE;
      } else {
        process.env.OPENYIDA_CONTENT_LOCALE = previousLocale;
      }
    }
  });

  test.each([
    ['--layout', 'grid'],
    ['--theme', 'dark'],
    ['--label-align', 'center'],
  ])('parseArgs rejects unsupported create option %s=%s', (option, value) => {
    expect(() => createForm.parseArgs([
      'create',
      'APP_XXX',
      '客户登记',
      '.cache/openyida/forms/fields.json',
      option,
      value,
    ])).toThrow(expect.objectContaining({ code: 'CREATE_FORM_INVALID_ARGUMENTS' }));
  });

  test('parseArgs accepts update --data-file as the same changesJsonOrFile input', () => {
    expect(createForm.parseArgs([
      'update',
      'APP_XXX',
      'FORM_XXX',
      '--data-file',
      '.cache/openyida/forms/changes.json',
      '--json',
    ])).toMatchObject({
      mode: 'update',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      changesJsonOrFile: '.cache/openyida/forms/changes.json',
      json: true,
    });
  });

  test.each([
    ['both positional and --data-file', ['update', 'APP_XXX', 'FORM_XXX', 'positional.json', '--data-file', 'flag.json']],
    ['missing --data-file value', ['update', 'APP_XXX', 'FORM_XXX', '--data-file']],
    ['duplicate --data-file', ['update', 'APP_XXX', 'FORM_XXX', '--data-file', 'one.json', '--data-file', 'two.json']],
  ])('parseArgs rejects %s before login or remote calls', (_label, args) => {
    expect(() => createForm.parseArgs(args)).toThrow(expect.objectContaining({
      code: 'CREATE_FORM_INVALID_ARGUMENTS',
    }));
  });

  test('parseArgs accepts the conservative resume command', () => {
    expect(createForm.parseArgs([
      'resume',
      'APP_XXX',
      'FORM_XXX',
      '.cache/openyida/forms/fields.json',
      '--json',
    ])).toMatchObject({
      mode: 'resume',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      fieldsJsonOrFile: '.cache/openyida/forms/fields.json',
      json: true,
    });
  });

  test('parseArgs keeps validate inline rule compatibility', () => {
    expect(createForm.parseArgs([
      'validate',
      'APP_XXX',
      'FORM_XXX',
      '--field',
      '手机号',
      '--type',
      'phone',
    ])).toMatchObject({
      mode: 'validation',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      validationJsonOrFile: '',
      inlineValidationRule: expect.objectContaining({
        field: '手机号',
        type: 'phone',
      }),
    });
  });

  test('parseArgs keeps legacy positional create compatibility', () => {
    expect(createForm.parseArgs([
      'APP_XXX',
      '访客登记',
      '.cache/openyida/visitor/fields.json',
    ])).toMatchObject({
      mode: 'create',
      appType: 'APP_XXX',
      formTitle: '访客登记',
      fieldsJsonOrFile: '.cache/openyida/visitor/fields.json',
    });
  });

  test('parseArgs rejects create-form name fields option hallucination before legacy fallback', () => {
    let thrown;
    try {
      createForm.parseArgs([
        'APP_XXX',
        '--name',
        '访客登记',
        '--fields',
        '[{"type":"TextField","label":"姓名"}]',
        '--json',
      ]);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toMatchObject({
      code: 'CREATE_FORM_DEPRECATED_OPTION_SHAPE',
      details: {
        command_id: 'create-form.create',
        canonical: {
          display: 'openyida create-form create <appType> "<formTitle>" <fieldsJsonFile>',
        },
        suggestion: {
          argv: ['create-form', 'create', 'APP_XXX', '访客登记', '<fieldsJsonFile>'],
          fields_inline_value_present: true,
        },
        pattern: {
          id: 'deprecated.create-form.name-fields-options',
        },
      },
    });
  });
});

describe('phase 6 actual five-form batch fixture', () => {
  test('preflights three independent forms before one dependent group', () => {
    const batch = require('../lib/app/create-form/batch');
    const plan = batch.loadPlan(path.join(
      __dirname,
      'fixtures/create-form/five-form-batch.json',
    ));

    expect(plan.forms).toHaveLength(5);
    expect(plan.groups).toEqual([
      ['customer', 'contact', 'product'],
      ['customerContact', 'customerProduct'],
    ]);
  });
});

describe('create-form create recovery guardrails', () => {
  afterEach(() => {
    process.exitCode = undefined;
    jest.restoreAllMocks();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('hallucinated name fields shape fails before remote write', async () => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'APP_TEST',
      '--name',
      '访客登记',
      '--fields',
      '[{"type":"TextField","label":"姓名"}]',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_DEPRECATED_OPTION_SHAPE',
    });

    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.requestWithAutoLogin).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  test('invalid field definitions fail before saveFormSchemaInfo creates a blank form', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-invalid-fields-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      {
        type: 'ColumnContainer',
        children: [
          [{ type: 'TextField', label: '姓名' }],
          [{ label: '缺类型字段' }],
        ],
      },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '坏字段表单',
      fieldsPath,
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_FIELD_TYPE_MISSING',
      details: expect.objectContaining({
        path: 'fields[0].children[1][0]',
        label: '缺类型字段',
      }),
    });

    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('missing AssociationFormField formUuid fails before saveFormSchemaInfo creates a blank form', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-missing-association-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      {
        type: 'AssociationFormField',
        label: '关联车辆',
        associationForm: { appType: 'APP_TEST' },
      },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '用车申请',
      fieldsPath,
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        path: 'fields[0]',
        label: '关联车辆',
      }),
    });

    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create-form create stops locally when field JSON gate fails and does not call platform APIs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-field-gate-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'SelectField', label: '状态' },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '字段 Gate 测试',
      fieldsPath,
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_OPTION_FIELD_DATASOURCE_MISSING',
      details: expect.objectContaining({
        stage: 'preflight',
        retrySafe: true,
        sideEffectState: 'not_started',
        mutationAccepted: false,
        mutationPerformed: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'OPTION_FIELD_DATASOURCE_MISSING',
            path: 'fields[0].dataSource',
          }),
        ]),
      }),
    });

    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    expect(mockUtils.requestWithAutoLogin).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create-form update validates add fields before getFormSchema or save calls', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-update-field-gate-'));
    const changesPath = path.join(tmpDir, 'changes.json');
    fs.writeFileSync(changesPath, JSON.stringify([
      {
        action: 'add',
        field: {
          type: 'ColumnContainer',
          children: [
            [[{ type: 'TextField', label: '姓名' }]],
          ],
        },
      },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_TEST',
      changesPath,
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
      details: expect.objectContaining({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
            path: 'changes[0].field.children[0][0]',
          }),
        ]),
      }),
    });

    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.requestWithAutoLogin).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create-form resume reads the exact form, adds only missing fields, and verifies the final schema', async () => {
    let currentSchema = formCompiler.compileFormDefinition({
      formTitle: '半成功表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_HALF_CREATED',
    }).schema;
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_HALF_CREATED',
      gmtModified: 100,
      content: currentSchema,
    }));
    const mockHttpPost = jest.fn((baseUrl, requestPath, postData) => {
      if (requestPath.includes('/saveFormSchema.json')) {
        currentSchema = JSON.parse(querystring.parse(postData).content);
      }
      return Promise.resolve({ success: true });
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    const output = await isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_HALF_CREATED',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ]);

    expect(output).toMatchObject({
      success: true,
      formUuid: 'FORM_HALF_CREATED',
      existingFieldCount: 1,
      addedFieldCount: 1,
      requestedFieldCount: 2,
      completedStages: [
        'read_target',
        'verify_ownership',
        'compare_fields',
        'add_missing_fields',
        'save_schema',
        'verify_final_schema',
        'configure_default_view',
      ],
      url: 'https://example.test/APP_TEST/workbench/FORM_HALF_CREATED',
      formUrl: 'https://example.test/APP_TEST/workbench/FORM_HALF_CREATED',
      appUrl: 'https://example.test/APP_TEST/workbench',
    });
    expect(mockHttpGet).toHaveBeenCalledTimes(2);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('saveFormSchemaInfo'))).toHaveLength(0);
    expect(JSON.stringify(currentSchema)).toContain('手机号');
    consoleSpy.mockRestore();
  });

  test('create-form resume safely retries one server-side save failure after exact readback proves fields are missing', async () => {
    let currentSchema = formCompiler.compileFormDefinition({
      formTitle: '半成功表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RETRY_SAVE',
    }).schema;
    let revision = 100;
    let saveCount = 0;
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_RETRY_SAVE',
      gmtModified: revision,
      content: JSON.parse(JSON.stringify(currentSchema)),
    }));
    const mockHttpPost = jest.fn((baseUrl, requestPath, postData) => {
      if (!requestPath.includes('/saveFormSchema.json')) { return Promise.resolve({ success: true }); }
      saveCount++;
      if (saveCount === 1) {
        revision = 101;
        return Promise.resolve({ success: false, errorMsg: 'HTTP 500', __httpStatus: 500 });
      }
      currentSchema = JSON.parse(querystring.parse(postData).content);
      return Promise.resolve({ success: true });
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    const output = await isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_RETRY_SAVE',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ]);

    expect(output).toMatchObject({
      success: true,
      formUuid: 'FORM_RETRY_SAVE',
      addedFieldCount: 1,
      completedStages: expect.arrayContaining(['save_schema_retried']),
    });
    expect(mockHttpGet).toHaveBeenCalledTimes(3);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(2);
    expect(querystring.parse(mockHttpPost.mock.calls[1][2]).gmtModified).toBe('101');
    expect(JSON.stringify(currentSchema)).toContain('手机号');
    const structuredOutput = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line));
    expect(structuredOutput).toHaveLength(1);
    expect(structuredOutput[0]).toMatchObject({ success: true, formUuid: 'FORM_RETRY_SAVE' });
    consoleSpy.mockRestore();
  });

  test.each([{ success: false, errorMsg: 'HTTP 500', __httpStatus: 500 },
    { success: false, errorMsg: 'business 500', __httpStatus: 200, errorCode: 500 }])('resume verifies an applied write after server failure %j', async failure => {
    let currentSchema = formCompiler.compileFormDefinition({
      formTitle: '半成功表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RESULT_UNKNOWN',
    }).schema;
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_RESULT_UNKNOWN',
      gmtModified: 100,
      content: JSON.parse(JSON.stringify(currentSchema)),
    }));
    const mockHttpPost = jest.fn((baseUrl, requestPath, postData) => {
      if (requestPath.includes('/saveFormSchema.json')) {
        currentSchema = JSON.parse(querystring.parse(postData).content);
        return Promise.resolve(failure);
      }
      return Promise.resolve({ success: true });
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    const output = await isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_RESULT_UNKNOWN',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ]);

    expect(output).toMatchObject({
      success: true,
      completedStages: expect.arrayContaining(['save_schema_recovered_by_readback']),
    });
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    expect(mockHttpGet).toHaveBeenCalledTimes(3);
    consoleSpy.mockRestore();
  });

  test('create-form resume does not retry a non-server save failure', async () => {
    const currentSchema = formCompiler.compileFormDefinition({
      formTitle: '半成功表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_NO_RETRY',
    }).schema;
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_NO_RETRY',
      gmtModified: 100,
      content: currentSchema,
    }));
    const mockHttpPost = jest.fn(() => Promise.resolve({
      success: false,
      errorMsg: 'HTTP 409',
      __httpStatus: 409,
    }));
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    await expect(isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_NO_RETRY',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ])).rejects.toMatchObject({ code: 'CREATE_FORM_SAVE_SCHEMA_FAILED' });

    expect(mockHttpGet).toHaveBeenCalledTimes(1);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    consoleSpy.mockRestore();
  });

  test('create-form resume stops after one safe retry and preserves the original server failure', async () => {
    const currentSchema = formCompiler.compileFormDefinition({
      formTitle: '半成功表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_RETRY_FAILED',
    }).schema;
    let revision = 100;
    let saveCount = 0;
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_RETRY_FAILED',
      gmtModified: revision,
      content: JSON.parse(JSON.stringify(currentSchema)),
    }));
    const mockHttpPost = jest.fn(() => {
      saveCount++;
      if (saveCount === 1) {
        revision = 101;
        return Promise.resolve({ success: false, errorMsg: 'HTTP 500 first', __httpStatus: 500 });
      }
      return Promise.resolve({ success: false, errorMsg: 'HTTP 503 retry', __httpStatus: 503 });
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    await expect(isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_RETRY_FAILED',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_SAVE_SCHEMA_FAILED',
      message: 'HTTP 500 first',
      details: expect.objectContaining({
        safeRetryAttempted: true,
        retryErrorCode: 'CREATE_FORM_SAVE_SCHEMA_FAILED',
        result: expect.objectContaining({ __httpStatus: 500 }),
        retryResult: expect.objectContaining({ __httpStatus: 503 }),
      }),
    });

    expect(mockHttpGet).toHaveBeenCalledTimes(2);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(2);
    consoleSpy.mockRestore();
  });

  test('create-form resume is a read-only no-op when every requested field already exists', async () => {
    const currentSchema = formCompiler.compileFormDefinition({
      formTitle: '完整表单',
      fields: [
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_COMPLETE',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(() => Promise.resolve({
        success: true,
        appType: 'APP_TEST',
        formUuid: 'FORM_COMPLETE',
        gmtModified: 100,
        content: currentSchema,
      })),
    });

    const output = await isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_COMPLETE',
      JSON.stringify([
        { key: 'name', type: 'TextField', label: '姓名' },
        { key: 'phone', type: 'TextField', label: '手机号' },
      ]),
      '--json',
    ]);

    expect(output).toMatchObject({
      success: true,
      existingFieldCount: 2,
      addedFieldCount: 0,
    });
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  const scopedAssociationFields = () => {
    const association = key => ({ key, type: 'AssociationFormField', label: '关联商机',
      associationForm: { appType: 'APP_TARGET', formUuid: 'FORM-TARGET' } });
    return [
      association('opportunity'),
      { key: 'amount', type: 'NumberField', label: '金额' },
      { key: 'delivery', type: 'TableField', label: '交付明细', children: [
        association('opportunity'), { key: 'amount', type: 'NumberField', label: '金额' },
      ] },
      { key: 'payment', type: 'TableField', label: '回款明细', children: [
        association('opportunity'), { key: 'amount', type: 'TextField', label: '金额' },
      ] },
    ];
  };

  test('create accepts the same field labels in the main form and two different tables without recovery writes', async () => {
    const mocks = createSuccessfulFormHttpMocks('FORM_SCOPED');
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand(mocks);
    try {
      await isolatedCreateForm.run(['create', 'APP_TEST', '主子表同名', JSON.stringify(scopedAssociationFields()), '--json']);
      expect(mocks.httpPost.mock.calls.filter(call => call[1].includes('saveFormSchemaInfo'))).toHaveLength(1);
      expect(mocks.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    } finally {consoleSpy.mockRestore();}
  });

  test('resume treats main/table scope as identity and does not write a fully saved form', async () => {
    const fields = scopedAssociationFields();
    const currentSchema = formCompiler.compileFormDefinition({ formTitle: '同名字段', fields }, {
      appType: 'APP_TEST', formUuid: 'FORM_SCOPED',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', content: currentSchema })),
    });
    try {
      const result = await isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']);
      expect(result).toMatchObject({ success: true, existingFieldCount: 4, addedFieldCount: 0, finalFieldCount: 8 });
      expect(mockUtils.httpGet).toHaveBeenCalledTimes(2);
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally {consoleSpy.mockRestore();}
  });

  test.each(['missing', 'wrong-type', 'duplicate'])('a %s child cannot be verified by a same-named main/other-table field', async fault => {
    const fields = scopedAssociationFields(), observed = scopedAssociationFields();
    if (fault === 'missing') {observed[2].children.shift();}
    if (fault === 'wrong-type') {observed[2].children[0] = { key: 'opportunity', type: 'TextField', label: '关联商机' };}
    if (fault === 'duplicate') {observed[2].children.push({ ...observed[2].children[0], key: 'otherOpportunity' });}
    const currentSchema = formCompiler.compileFormDefinition({ formTitle: '故障子表', fields: observed }, {
      appType: 'APP_TEST', formUuid: 'FORM_SCOPED',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', content: currentSchema })),
    });
    try {
      await expect(isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']))
        .rejects.toMatchObject({ code: 'CREATE_FORM_RESUME_READBACK_MISMATCH', details: fault === 'missing'
          ? { missingFieldCount: 1 } : { diagnostics: expect.arrayContaining([
            expect.objectContaining({ label: '关联商机', tablePath: ['交付明细'] }),
          ]) } });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally {consoleSpy.mockRestore();}
  });

  test('duplicate desired labels within the same table remain a conflict', async () => {
    const fields = scopedAssociationFields();
    const currentSchema = formCompiler.compileFormDefinition({ formTitle: '重复子字段', fields }, {
      appType: 'APP_TEST', formUuid: 'FORM_SCOPED',
    }).schema;
    fields[2].children.push({ ...fields[2].children[0], key: 'otherOpportunity' });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', content: currentSchema })),
    });
    try {
      await expect(isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']))
        .rejects.toMatchObject({ code: 'CREATE_FORM_RESUME_READBACK_MISMATCH', details: {
          diagnostics: expect.arrayContaining([expect.objectContaining({
            code: 'CREATE_FORM_RESUME_DUPLICATE_DESIRED_FIELD', label: '关联商机', tablePath: ['交付明细'],
          })]),
        } });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally {consoleSpy.mockRestore();}
  });

  test('layout containers stay transparent and punctuation in labels cannot collide with a table path', async () => {
    const fields = [
      { key: 'one', type: 'TableField', label: '交付.明细', children: [{ key: 'item', type: 'TextField', label: '金额' }] },
      { key: 'two', type: 'TableField', label: '交付', children: [{ key: 'item', type: 'TextField', label: '明细.金额' }] },
    ];
    const observed = [{ type: 'ColumnContainer', children: [[fields[0]], [fields[1]]] }];
    const currentSchema = createForm._private.buildFormSchema('布局范围', observed, 'FORM_SCOPED', 'corp', 'APP_TEST');
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', content: currentSchema })),
    });
    try {
      const result = await isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']);
      expect(result).toMatchObject({ success: true, addedFieldCount: 0, finalFieldCount: 4 });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally {consoleSpy.mockRestore();}
  });

  test('resume adds a missing whole table with its original scoped children', async () => {
    const fields = scopedAssociationFields();
    let currentSchema = formCompiler.compileFormDefinition({ formTitle: '缺少子表', fields: fields.slice(0, 3) }, {
      appType: 'APP_TEST', formUuid: 'FORM_SCOPED',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', gmtModified: 100, content: currentSchema })),
      httpPost: jest.fn(async (_base, url, body) => {
        if (url.includes('/saveFormSchema.json')) {currentSchema = JSON.parse(querystring.parse(body).content);}
        return { success: true };
      }),
    });
    try {
      const result = await isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']);
      expect(result).toMatchObject({ success: true, existingFieldCount: 3, addedFieldCount: 1, finalFieldCount: 8 });
      expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
      expect(mockUtils.httpPost.mock.calls.some(call => call[1].includes('saveFormSchemaInfo'))).toBe(false);
      expect(JSON.stringify(currentSchema)).not.toContain('"tablePath":');
    } finally {consoleSpy.mockRestore();}
  });

  test.each(['saved', 'missing-child'])('server failure readback respects scoped children: %s', async scenario => {
    const fields = scopedAssociationFields();
    let currentSchema = formCompiler.compileFormDefinition({ formTitle: '故障回读', fields: fields.slice(0, 1) }, {
      appType: 'APP_TEST', formUuid: 'FORM_SCOPED',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, appType: 'APP_TEST', formUuid: 'FORM_SCOPED', gmtModified: 100, content: currentSchema })),
      httpPost: jest.fn(async (_base, url, body) => {
        if (!url.includes('/saveFormSchema.json')) {return { success: true };}
        currentSchema = JSON.parse(querystring.parse(body).content);
        if (scenario === 'missing-child') {
          const remove = nodes => nodes.forEach(node => {
            if (node.componentName === 'TableField' && node.props.label.zh_CN === '交付明细') {node.children.shift();}
            else if (node.children) {remove(node.children);}
          });
          remove(currentSchema.pages[0].componentsTree);
        }
        return { success: false, errorMsg: 'server unavailable', __httpStatus: 503 };
      }),
    });
    try {
      const operation = isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_SCOPED', JSON.stringify(fields), '--json']);
      if (scenario === 'saved') {
        expect(await operation).toMatchObject({ success: true,
          completedStages: expect.arrayContaining(['save_schema_recovered_by_readback']) });
      } else {await expect(operation).rejects.toMatchObject({ code: 'CREATE_FORM_SAVE_SCHEMA_FAILED' });}
      expect(mockUtils.httpPost.mock.calls.filter(call => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    } finally {consoleSpy.mockRestore();}
  });

  test.each([
    ['blank', 'CREATE_FORM_RESUME_SCHEMA_INVALID'],
    ['missing', 'CREATE_FORM_RESUME_READBACK_MISMATCH'],
    ['conflict', 'CREATE_FORM_RESUME_CONFLICT'],
    ['foreign', 'CREATE_FORM_RESUME_OWNERSHIP_UNVERIFIED'],
    ['lost-on-final-read', 'CREATE_FORM_RESUME_SCHEMA_INVALID'],
  ])('guarded resume never writes through an uncertain %s read', async (scenario, code) => {
    const formUuid = 'FORM_UNCERTAIN';
    const fields = [{ type: 'TextField', label: '名称' }];
    const schema = formCompiler.compileFormDefinition({ formTitle: '已有表单', fields },
      { appType: 'APP_TEST', formUuid }).schema;
    const blank = { pages: [{ componentsTree: [{ componentName: 'Page', children: [] }] }] };
    let reads = 0;
    const httpGet = jest.fn(async () => ({
      success: true, appType: 'APP_TEST', formUuid: scenario === 'foreign' ? 'FORM_OTHER' : formUuid,
      content: scenario === 'blank' || (scenario === 'lost-on-final-read' && reads++ > 0) ? blank : schema,
      gmtModified: 101,
    }));
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({ httpGet });
    const requested = scenario === 'missing' ? [...fields, { type: 'TextField', label: '备注' }]
      : scenario === 'conflict' ? [{ type: 'NumberField', label: '名称' }] : fields;
    try {
      await expect(isolatedCreateForm.run(['resume', 'APP_TEST', formUuid, JSON.stringify(requested),
        '--require-saved-schema', '--json'])).rejects.toMatchObject({ code });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally {consoleSpy.mockRestore();}
  });

  test('create-form resume rebuilds a verified blank shell without creating a replacement form', async () => {
    let currentSchema = {
      schemaType: 'superform',
      schemaVersion: '5.0',
      pages: [{
        componentsTree: [{ componentName: 'Page', children: [] }],
        componentsMap: [{ package: '@ali/vc-deep-yida', componentName: 'Page' }],
      }],
    };
    const mockHttpGet = jest.fn(() => Promise.resolve({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_BLANK_SHELL',
      title: '产品',
      gmtModified: 100,
      content: currentSchema,
    }));
    const mockHttpPost = jest.fn((baseUrl, requestPath, postData) => {
      if (requestPath.includes('/saveFormSchema.json')) {
        currentSchema = JSON.parse(querystring.parse(postData).content);
      }
      return Promise.resolve({ success: true });
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: mockHttpGet,
      httpPost: mockHttpPost,
    });

    const output = await isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_BLANK_SHELL',
      JSON.stringify([
        { type: 'Divider', title: '基本信息' },
        {
          type: 'ColumnContainer',
          children: [[
            { type: 'TextField', label: '产品名称' },
          ], [
            { type: 'NumberField', label: '标准价格' },
          ]],
        },
      ]),
      '--json',
    ]);

    expect(output).toMatchObject({
      success: true,
      formUuid: 'FORM_BLANK_SHELL',
      recoveredBlankShell: true,
      existingFieldCount: 0,
      addedFieldCount: 2,
      finalFieldCount: 2,
      completedStages: [
        'read_target',
        'verify_ownership',
        'rebuild_blank_schema',
        'save_schema',
        'verify_final_schema',
        'configure_default_view',
      ],
    });
    expect(mockHttpGet).toHaveBeenCalledTimes(2);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('/saveFormSchema.json'))).toHaveLength(1);
    expect(mockHttpPost.mock.calls.filter((call) => call[1].includes('saveFormSchemaInfo'))).toHaveLength(0);
    expect(JSON.stringify(currentSchema)).toContain('产品名称');
    expect(JSON.stringify(currentSchema)).toContain('标准价格');
    consoleSpy.mockRestore();
  });

  test('create-form resume rejects a mismatched readback identity without writing', async () => {
    const currentSchema = formCompiler.compileFormDefinition({
      formTitle: '其他应用表单',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_OTHER',
      formUuid: 'FORM_OTHER',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(() => Promise.resolve({
        success: true,
        appType: 'APP_OTHER',
        formUuid: 'FORM_OTHER',
        gmtModified: 100,
        content: currentSchema,
      })),
    });

    await expect(isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_EXPECTED',
      JSON.stringify([{ key: 'name', type: 'TextField', label: '姓名' }]),
      '--json',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_RESUME_OWNERSHIP_UNVERIFIED',
    });
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  test('create-form resume fails closed on same-label type conflict without writing', async () => {
    const currentSchema = formCompiler.compileFormDefinition({
      formTitle: '冲突表单',
      fields: [{ key: 'phone', type: 'NumberField', label: '手机号' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_CONFLICT',
    }).schema;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(() => Promise.resolve({
        success: true,
        appType: 'APP_TEST',
        formUuid: 'FORM_CONFLICT',
        gmtModified: 100,
        content: currentSchema,
      })),
    });

    await expect(isolatedCreateForm.run([
      'resume',
      'APP_TEST',
      'FORM_CONFLICT',
      JSON.stringify([{ key: 'phone', type: 'TextField', label: '手机号' }]),
      '--json',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_RESUME_CONFLICT',
      details: expect.objectContaining({
        retryable: false,
        remoteWrites: 0,
      }),
    });
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  test('create-form validate-fields runs local JSON gate and returns diagnostics without login or platform APIs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-field-validate-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      {
        type: 'ColumnContainer',
        children: [
          [[{ type: 'TextField', label: '姓名' }]],
        ],
      },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    const previousExitCode = process.exitCode;
    await expect(isolatedCreateForm.run([
      'validate-fields',
      fieldsPath,
      '--json',
    ])).resolves.toMatchObject({
      success: false,
      valid: false,
    });

    const payload = JSON.parse(consoleSpy.mock.calls[0][0]);
    expect(payload).toMatchObject({
      success: false,
      valid: false,
      diagnostics: [
        expect.objectContaining({
          code: 'INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
          path: 'fields[0].children[0][0]',
        }),
      ],
    });
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    expect(mockUtils.requestWithAutoLogin).not.toHaveBeenCalled();
    process.exitCode = previousExitCode;
    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create-form icons lists the local yida-next catalog without login or platform APIs', async () => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run(['icons', '--json'])).resolves.toMatchObject({
      success: true,
      count: 86,
      default: 'auto',
    });

    const payload = JSON.parse(consoleSpy.mock.calls[0][0]);
    expect(payload.groups).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'defaultIcons', icons: expect.any(Array) }),
      expect.objectContaining({ key: 'systemIcons', icons: expect.any(Array) }),
    ]));
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    expect(mockUtils.requestWithAutoLogin).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  test('invalid explicit navigation icon fails before creating a blank form', async () => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '客户登记',
      JSON.stringify([{ type: 'TextField', label: '客户姓名' }]),
      '--icon',
      'not-an-icon',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_NAV_ICON_INVALID',
      details: expect.objectContaining({ availableIconCount: 86 }),
    });

    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(mockUtils.httpGet).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  test('create-form validate-fields CLI emits exactly one JSON payload for invalid input', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-validate-cli-invalid-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      {
        type: 'ColumnContainer',
        children: [
          [[{ type: 'TextField', label: '姓名' }]],
        ],
      },
    ]));

    const result = spawnSync(process.execPath, [
      BIN_PATH,
      'create-form',
      'validate-fields',
      fieldsPath,
      '--json',
    ], {
      encoding: 'utf8',
      env: Object.assign({}, process.env, {
        OPENYIDA_SKIP_UPDATE_CHECK: '1',
        NO_UPDATE_NOTIFIER: '1',
      }),
    });

    expect(result.status).toBe(1);
    expect(stripNodeRuntimeWarnings(result.stderr)).toBe('');
    const payload = JSON.parse(result.stdout);
    expect(payload).toMatchObject({
      success: false,
      valid: false,
      diagnostics: [
        expect.objectContaining({
          code: 'INVALID_COLUMN_CONTAINER_CHILDREN_DEPTH',
          path: 'fields[0].children[0][0]',
        }),
      ],
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create-form validate-fields CLI emits success JSON and exit code 0 for valid input', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-validate-cli-valid-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: { zh_CN: '姓名', en_US: 'Name' } },
    ]));

    const result = spawnSync(process.execPath, [
      BIN_PATH,
      'create-form',
      'validate-fields',
      fieldsPath,
      '--json',
    ], {
      encoding: 'utf8',
      env: Object.assign({}, process.env, {
        OPENYIDA_SKIP_UPDATE_CHECK: '1',
        NO_UPDATE_NOTIFIER: '1',
      }),
    });

    expect(result.status).toBe(0);
    expect(stripNodeRuntimeWarnings(result.stderr)).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      success: true,
      valid: true,
      fieldCount: 1,
      diagnostics: [],
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('failed create save points to a read-only check of the original form', async () => {
    const httpPost = jest.fn()
      .mockResolvedValueOnce({ success: true, content: { formUuid: 'FORM_SAVED' } })
      .mockResolvedValueOnce({ success: false, errorMsg: 'save outcome unknown' });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({ httpPost });
    try {
      await expect(isolatedCreateForm.run(['create', 'APP_TEST', '单据',
        JSON.stringify([{ type: 'TextField', label: '编号' }]), '--json']))
        .rejects.toMatchObject({ code: 'CREATE_FORM_SAVE_SCHEMA_FAILED' });
      const receipt = consoleSpy.mock.calls.map(([line]) => line).filter(line => line?.startsWith('{'))
        .map(line => JSON.parse(line)).find(item => item.formUuid === 'FORM_SAVED');
      expect(receipt).toMatchObject({ retrySafe: false, schemaReadbackPending: true,
        nextAction: { argv: ['get-schema', 'APP_TEST', 'FORM_SAVED', '--field-map-json'] } });
      expect(receipt.retryAdvice).toBeUndefined();
      expect(httpPost).toHaveBeenCalledTimes(2);
    } finally {consoleSpy.mockRestore();}
  });

  test('post-create getFormSchema failure emits structured recovery JSON with formUuid', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-post-create-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: '姓名' },
    ]));

    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn()
        .mockResolvedValueOnce({ success: true, content: [] })
        .mockResolvedValueOnce({
          success: false,
          errorMsg: 'schema read failed',
          errorCode: 'READ_FAILED',
          content: { shouldNotLeak: true },
        }),
    });

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '半成功表单',
      fieldsPath,
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_GET_SCHEMA_FAILED',
    });

    const recoveryPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.success === false && payload.formUuid === 'FORM_HALF_CREATED');

    expect(recoveryPayload).toMatchObject({
      success: false,
      appType: 'APP_TEST',
      formTitle: '半成功表单',
      formUuid: 'FORM_HALF_CREATED',
      stage: 'getFormSchema',
      error: 'schema read failed',
      errorCode: 'CREATE_FORM_GET_SCHEMA_FAILED',
    });
    expect(recoveryPayload.retryAdvice).toContain('list-forms APP_TEST');
    expect(JSON.stringify(recoveryPayload)).not.toContain('shouldNotLeak');
    expect(mockUtils.httpPost).toHaveBeenCalledTimes(1);

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create mode saves the schema without updateFormConfig', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-config-retry-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: '姓名' },
    ]));

    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_CONFIG_RETRY', { formTitle: '配置重试表单' });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(formHttpMocks);

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '配置重试表单',
      fieldsPath,
    ])).resolves.toBeUndefined();

    const payload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((item) => item && item.formUuid === 'FORM_CONFIG_RETRY');

    expect(payload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formTitle: '配置重试表单',
      formUuid: 'FORM_CONFIG_RETRY',
      fieldCount: 1,
      icon: 'shezhi',
      iconSource: 'auto',
    });
    expect(payload).not.toHaveProperty('configWarning');
    expect(formHttpMocks.getNavigationIcon()).toBe('shezhi');
    const navigationUpdateCalls = mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormNavigation'));
    expect(navigationUpdateCalls).toHaveLength(1);
    expect(navigationUpdateCalls[0][1]).toMatch(
      /updateFormNavigation\.json\?_api=Nav\.update&_mock=false&_stamp=\d+$/
    );
    expect(querystring.parse(navigationUpdateCalls[0][2])).toMatchObject({
      _locale_time_zone_offset: '28800000',
      gmtModified: '1787765189000',
      parentNavUuid: 'NAV-SYSTEM-PARENT-UUID',
      hidden: 'n',
      mobileHidden: 'n',
      i18nTitle: '[object Object]',
      isNewReport: '',
      isNewForm: 'y',
      slug: '',
      formType: 'receipt',
      formUuid: 'FORM_CONFIG_RETRY',
      navUuid: 'FORM_CONFIG_RETRY',
      navType: 'PAGE',
      isNew: 'n',
      gmtCreate: '1787284627000',
      parentId: '0',
      url: '',
      topicId: '',
      displayType: '',
      relateFormUuid: 'FORM_CONFIG_RETRY',
      processCode: '',
      listOrder: '21',
      formStatus: 'ONLINE',
      relateFormType: '',
      icon: 'shezhi',
    });
    expect(querystring.parse(navigationUpdateCalls[0][2])).not.toHaveProperty('appType');
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create mode reports a partial-create failure when navigation icon readback mismatches', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-icon-readback-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: '客户姓名' },
    ]));
    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_ICON_MISMATCH', {
      formTitle: '客户登记',
      ignoreNavigationUpdate: true,
    });
    const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand(formHttpMocks);

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '客户登记',
      fieldsPath,
      '--icon',
      'name-card',
    ])).rejects.toMatchObject({
      code: 'CREATE_FORM_NAV_ICON_READBACK_MISMATCH',
    });

    const recoveryPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_ICON_MISMATCH');
    expect(recoveryPayload).toMatchObject({
      success: false,
      formUuid: 'FORM_ICON_MISMATCH',
      stage: 'updateFormNavigationIcon',
      errorCode: 'CREATE_FORM_NAV_ICON_READBACK_MISMATCH',
    });

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create mode ignores obsolete updateFormConfig responses', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-config-failed-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: '姓名' },
    ]));

    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_CONFIG_FAILED', {
      formTitle: '配置失败表单',
      updateFormConfigResponse: { success: false, errorMsg: '表单不存在', content: { shouldNotLeak: true } },
    });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(formHttpMocks);

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '配置失败表单',
      fieldsPath,
    ])).resolves.toBeUndefined();

    const recoveryPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_CONFIG_FAILED');

    expect(recoveryPayload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formTitle: '配置失败表单',
      formUuid: 'FORM_CONFIG_FAILED',
    });
    expect(recoveryPayload).not.toHaveProperty('configWarning');
    expect(recoveryPayload.retryAdvice).toBeUndefined();
    expect(JSON.stringify(recoveryPayload)).not.toContain('shouldNotLeak');
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('create mode does not call updateFormConfig for permission responses', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-config-permission-'));
    const fieldsPath = path.join(tmpDir, 'fields.json');
    fs.writeFileSync(fieldsPath, JSON.stringify([
      { type: 'TextField', label: '姓名' },
    ]));

    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_CONFIG_PERMISSION', {
      formTitle: '配置权限表单',
      updateFormConfigResponse: { success: false, errorMsg: '权限不足', errorCode: 'PERMISSION_DENIED' },
    });
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(formHttpMocks);

    await expect(isolatedCreateForm.run([
      'create',
      'APP_TEST',
      '配置权限表单',
      fieldsPath,
    ])).resolves.toBeUndefined();

    const warningPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_CONFIG_PERMISSION');

    expect(warningPayload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formTitle: '配置权限表单',
      formUuid: 'FORM_CONFIG_PERMISSION',
    });
    expect(warningPayload).not.toHaveProperty('configWarning');
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('update mode saves the schema without updateFormConfig', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Update Warning',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_UPDATE_WARNING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);
    mockUtils.httpPost.mockImplementation((baseUrl, requestPath) => {
      if (requestPath.includes('updateFormConfig')) {
        return Promise.resolve({ success: false, errorMsg: '权限不足', errorCode: 'PERMISSION_DENIED' });
      }
      return Promise.resolve({ success: true });
    });

    await expect(isolatedCreateForm.run([
      'update',
      'APP_TEST',
      'FORM_UPDATE_WARNING',
      JSON.stringify([{ action: 'add', field: { type: 'TextField', label: '备注' } }]),
    ])).resolves.toBeUndefined();

    const warningPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_UPDATE_WARNING');

    expect(warningPayload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_UPDATE_WARNING',
    });
    expect(warningPayload).not.toHaveProperty('configWarning');
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
  });

  test('patch mode saves the schema without updateFormConfig', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Patch Warning',
      fields: [{ key: 'name', type: 'TextField', label: '姓名' }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_PATCH_WARNING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy, mockChalk } = loadIsolatedLegacyForm(initial);
    mockUtils.httpPost.mockImplementation((baseUrl, requestPath) => {
      if (requestPath.includes('updateFormConfig')) {
        return Promise.resolve({ success: false, errorMsg: '权限不足', errorCode: 'PERMISSION_DENIED' });
      }
      return Promise.resolve({ success: true });
    });

    await expect(isolatedCreateForm.run([
      'patch',
      'APP_TEST',
      'FORM_PATCH_WARNING',
      JSON.stringify([{ action: 'add', path: '/postSaveWarningProbe', value: true }]),
    ])).resolves.toBeUndefined();

    const warningPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_PATCH_WARNING');

    expect(warningPayload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_PATCH_WARNING',
    });
    expect(warningPayload).not.toHaveProperty('configWarning');
    expect(mockChalk.result.mock.calls.some((call) => call[0] === false)).toBe(false);
    expect(mockChalk.result).toHaveBeenCalledWith(true, 'Schema 补丁保存成功', expect.any(Array));
    expect(mockChalk.warn).not.toHaveBeenCalledWith(expect.stringContaining('权限不足'));
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
  });

  test('field-action patch performs an exact post-save binding readback', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Action Readback',
      fields: [{ key: 'status', type: 'SelectField', label: '状态', options: ['A', 'B'] }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_ACTION_READBACK',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);

    await isolatedCreateForm.run([
      'patch',
      'APP_TEST',
      'FORM_ACTION_READBACK',
      JSON.stringify([{
        action: 'field-action',
        field: '状态',
        name: 'handleStatusChange',
        source: 'export function handleStatusChange(event) { return event && event.value === "A"; }',
      }]),
    ]);

    const payload = parseConsoleJsonPayloads(consoleSpy).find(item => item && item.formUuid === 'FORM_ACTION_READBACK');
    expect(payload).toMatchObject({
      success: true,
      readbackVerified: true,
      eventBindings: [{
        fieldId: expect.stringMatching(/^selectField_/),
        event: 'onChange',
        actionName: 'handleStatusChange',
        verified: true,
      }],
    });
    expect(mockUtils.requestWithAutoLogin).toHaveBeenCalledTimes(3);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('field-action patch reports semantic failure when remote readback loses the binding', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Action Readback Mismatch',
      fields: [{ key: 'status', type: 'SelectField', label: '状态', options: ['A', 'B'] }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_ACTION_READBACK_MISMATCH',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedLegacyForm(initial);
    let savedSchema;
    let getCount = 0;
    mockUtils.httpPost.mockImplementation((baseUrl, requestPath, body) => {
      if (requestPath.includes('/saveFormSchema.json')) {
        savedSchema = JSON.parse(querystring.parse(body).content);
      }
      return Promise.resolve({ success: true });
    });
    mockUtils.httpGet.mockImplementation(() => {
      getCount++;
      if (getCount === 1) {
        return Promise.resolve({ success: true, content: initial });
      }
      const readback = JSON.parse(JSON.stringify(savedSchema));
      const container = findFormContainer(readback.pages[0].componentsTree[0]);
      delete findDirectChildByLabel(container, '状态').props.onChange;
      return Promise.resolve({ success: true, content: readback });
    });

    await expect(isolatedCreateForm.run([
      'patch',
      'APP_TEST',
      'FORM_ACTION_READBACK_MISMATCH',
      JSON.stringify([{
        action: 'field-action',
        field: '状态',
        name: 'handleStatusChange',
        source: 'export function handleStatusChange() {}',
      }]),
      '--json',
    ])).rejects.toMatchObject({
      code: 'FORM_ACTION_BINDING_READBACK_MISMATCH',
      details: {
        status: 'SEMANTIC_FAILURE',
        mutationAccepted: true,
        readbackVerified: false,
        sideEffectState: 'committed',
      },
    });
    expect(parseConsoleJsonPayloads(consoleSpy).some(item => item && item.success === true)).toBe(false);

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });

  test('add-option mode saves the schema without updateFormConfig', async () => {
    const initial = formCompiler.compileFormDefinition({
      formTitle: 'Add Option Warning',
      fields: [{ key: 'status', type: 'SelectField', label: '状态', options: ['待处理'] }],
    }, {
      appType: 'APP_TEST',
      formUuid: 'FORM_ADD_OPTION_WARNING',
    }).schema;
    initial.gmtModified = 100;
    const { isolatedCreateForm, mockUtils, consoleSpy, mockChalk } = loadIsolatedLegacyForm(initial);
    mockUtils.httpPost.mockImplementation((baseUrl, requestPath) => {
      if (requestPath.includes('updateFormConfig')) {
        return Promise.resolve({ success: false, errorMsg: '权限不足', errorCode: 'PERMISSION_DENIED' });
      }
      return Promise.resolve({ success: true });
    });

    await expect(isolatedCreateForm.run([
      'add-option',
      'APP_TEST',
      'FORM_ADD_OPTION_WARNING',
      '状态',
      '已完成',
    ])).resolves.toBeUndefined();

    const warningPayload = consoleSpy.mock.calls
      .map((call) => call[0])
      .filter((line) => typeof line === 'string' && line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .find((payload) => payload && payload.formUuid === 'FORM_ADD_OPTION_WARNING');

    expect(warningPayload).toMatchObject({
      success: true,
      appType: 'APP_TEST',
      formUuid: 'FORM_ADD_OPTION_WARNING',
      fieldLabel: '状态',
      added: ['已完成'],
    });
    expect(warningPayload).not.toHaveProperty('configWarning');
    expect(mockChalk.result.mock.calls.some((call) => call[0] === false)).toBe(false);
    expect(mockChalk.result).toHaveBeenCalledWith(true, '选项追加成功', expect.any(Array));
    expect(mockChalk.warn).not.toHaveBeenCalledWith(expect.stringContaining('权限不足'));
    expect(mockUtils.httpPost.mock.calls.filter((call) => call[1].includes('updateFormConfig'))).toHaveLength(0);

    consoleSpy.mockRestore();
  });
});

function loadIsolatedCreateFormCommand(overrides = {}) {
  jest.resetModules();
  const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  const mockUtils = Object.assign({
    loadAuthData: jest.fn(() => ({
      corp_id: 'corp',
      base_url: 'https://example.test',
      auth_mode: 'token',
      auth_source: 'token',
    })),
    triggerLogin: jest.fn(),
    resolveBaseUrl: jest.fn(() => 'https://example.test'),
    httpGet: jest.fn(() => Promise.resolve({ success: true, content: { gmtModified: 100 } })),
    httpPost: jest.fn((baseUrl, requestPath) => {
      if (requestPath.includes('saveFormSchemaInfo')) {
        return Promise.resolve({ success: true, content: { formUuid: 'FORM_HALF_CREATED' } });
      }
      return Promise.resolve({ success: true });
    }),
    requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
    requestNonIdempotentWithAuthPreflight: jest.fn(requestNonIdempotentOnce),
    detectActiveTool: jest.fn(() => null),
  }, overrides);
  jest.doMock('../lib/core/utils', () => mockUtils);
  jest.doMock('../lib/core/chalk', () => ({
    banner: jest.fn(),
    step: jest.fn(),
    label: jest.fn(),
    success: jest.fn(),
    fail: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    result: jest.fn(),
    usage: jest.fn(),
    hint: jest.fn(),
    listItem: jest.fn(),
  }));
  return {
    isolatedCreateForm: require('../lib/app/create-form'),
    mockUtils,
    consoleSpy,
  };
}

describe('form-action patch', () => {
  const mount = { action: 'form-action', event: 'didMount', name: 'loadHint', after: 'didMount',
    source: 'export function loadHint() { this.trace.push("hint"); }' };
  const before = { action: 'form-action', event: 'beforeSubmit', name: 'guard',
    source: 'export function guard({formData}) { return formData.qty > 0; }' };
  const after = { action: 'form-action', event: 'afterSubmit', name: 'refresh',
    source: 'export function refresh(event) { this.trace.push(event.submitResult); }' };

  function fixture(fault) {
    const old = 'export function didMount() { this.trace.push("previous"); }\nexport function onChange() {}';
    let schema = {
      gmtModified: 100,
      pages: [{ componentsTree: [{ lifeCycles: { componentDidMount: {
        name: 'didMount', type: 'actionRef', params: {}, id: 'didMount',
      } }, children: [{ componentName: 'FormContainer', props: { beforeSubmit: false, afterSubmit: false },
        children: [{ props: { onChange: { type: 'actionRef', name: 'onChange' } } }] }] }] }],
      actions: { type: 'FUNCTION', list: [{ id: 'x', name: 'didMount' }], module: { source: old } },
    };
    let reads = 0;
    const { isolatedCreateForm, consoleSpy, mockUtils } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async (_, url) => {
        if (url.includes('searchFormDatas')) { return { success: true, totalCount: fault === 'records' ? 1 : 0 }; }
        reads++;
        const content = JSON.parse(JSON.stringify(schema));
        if (reads === 2 && fault === 'stale') { content.actions.module.source += ' // concurrent'; }
        if (reads === 3 && fault === 'dropped') { delete content.pages[0].componentsTree[0].children[0].props.beforeSubmit; }
        if (reads === 3 && fault === 'field') { delete content.pages[0].componentsTree[0].children[0].children[0].props.onChange; }
        if (reads === 3 && fault === 'compiled') { delete content.actions.module.compiled; }
        if (reads === 3 && fault === 'catalog') { content.actions.list.pop(); }
        return { success: true, content };
      }),
      httpPost: jest.fn(async (_, url, data) => {
        if (fault === 'timeout') { throw new Error('timeout'); }
        schema = JSON.parse(new URLSearchParams(data).get('content'));
        return { success: true };
      }),
    });
    return { consoleSpy, mockUtils, old, isolatedCreateForm, read: () => schema, send: ops => isolatedCreateForm.run([
      'patch', 'APP_TEST', 'FORM_TEST', JSON.stringify(ops),
    ]) };
  }

  afterEach(() => { jest.restoreAllMocks(); });

  test('compiles all events and retains old actions, fields, and the raw beforeSubmit result', async () => {
    const { send, read, old, mockUtils, consoleSpy } = fixture();
    await send([mount, before, after]);
    const { pages, actions } = read();
    const root = pages[0].componentsTree[0];
    expect(root.children[0].children[0].props.onChange.name).toBe('onChange');
    expect(actions.module.source.startsWith(old)).toBe(true);
    expect(actions.list[0]).toEqual({ id: 'x', name: 'didMount' });
    const context = { trace: [] };
    require('node:vm').runInNewContext(actions.module.compiled, { exports: context });
    context[root.lifeCycles.componentDidMount.name]({});
    const props = root.children[0].props;
    expect(context[props.beforeSubmit.name]({ formData: { qty: 0 } })).toBe(false);
    expect(context[props.beforeSubmit.name]({ formData: { qty: 1 } })).toBe(true);
    context[props.afterSubmit.name]({ submitResult: 'saved' });
    expect(context.trace).toEqual(['previous', 'hint', 'saved']);
    await send([mount, before, after]);
    expect(mockUtils.httpPost).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('"mutationPerformed":false,"readbackVerified":true'));
  });

  test.each([
    [{ ...mount, after: undefined }], [{ ...mount, after: 'other' }], [{ ...mount, event: 'constructor' }],
    [{ ...before, name: 'utils', source: 'export function utils() {}' }],
    [{ ...before, source: '// export function guard() {}' }], [{ ...before, name: 'onChange', source: 'export function onChange(){return false;}' }],
    [{ ...before, source: 'export function guard(){document.body.innerHTML = "";}' }],
    [before, before], [before, { action: 'actions-module' }], [{ ...before, replaceExisting: true }],
  ])('rejects unsafe patch %j before writes', async (...ops) => {
    const { send, mockUtils } = fixture();
    await expect(send(ops)).rejects.toThrow();
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
  });

  test.each(['timeout', 'compiled', 'catalog', 'dropped', 'field', 'stale'])('detects %s without replay', async fault => {
    const { send, mockUtils } = fixture(fault);
    await expect(send([before])).rejects.toMatchObject({ code: fault === 'stale' ? 'FORM_ACTION_STALE' : 'FORM_ACTION_UNVERIFIED' });
    expect(mockUtils.httpPost).toHaveBeenCalledTimes(fault === 'stale' ? 0 : 1);
  });

  test('runs the previous promise guard first and keeps its false result', async () => {
    const { send, read } = fixture();
    await send([{ ...before, name: 'firstGuard',
      source: 'export function firstGuard(event) { this.trace.push(event.qty); return Promise.resolve(event.qty >= 0); }' }]);
    await send([{ ...before, after: 'firstGuard',
      source: 'export function guard(event) { this.trace.push("new"); return event.qty > 0; }' }]);
    const context = { trace: [] };
    require('node:vm').runInNewContext(read().actions.module.compiled, { exports: context });
    const ref = read().pages[0].componentsTree[0].children[0].props.beforeSubmit;
    expect(await context[ref.name]({ qty: -1 })).toBe(false);
    expect(await context[ref.name]({ qty: 0 })).toBe(false);
    expect(await context[ref.name]({ qty: 7 })).toBe(true);
    expect(context.trace).toEqual([-1, 0, 'new', 7, 'new']);
  });

  test('rules refuse to discard an existing custom mount chain', async () => {
    const { send, isolatedCreateForm, mockUtils } = fixture();
    await send([mount]);
    await expect(isolatedCreateForm.run([
      'rule', 'APP_TEST', 'FORM_TEST', JSON.stringify([{ type: 'visibility' }]),
    ])).rejects.toThrow('EVENT_CONFLICT');
    expect(mockUtils.httpPost).toHaveBeenCalledTimes(1);
  });

  test('rejects a multi-function source and binding an unexported handler', async () => {
    const { send, mockUtils } = fixture();
    await expect(send([{ ...before, source: before.source + '\nexport function other() {}' }]))
      .rejects.toMatchObject({ code: 'FORM_ACTION_INVALID_SOURCE' });
    await expect(send([{ ...before, source: undefined }])).rejects.toMatchObject({ code: 'FORM_ACTION_FUNCTION_MISSING' });
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
  });

  test('can bind an existing exported action without editing its source', async () => {
    const { send, read, old } = fixture();
    await send([{ ...after, name: 'onChange', source: undefined }]);
    expect(read().actions.module.source).toBe(old);
    expect(read().pages[0].componentsTree[0].children[0].props.afterSubmit.name).toBe('onChange');
  });

  test('requires confirmation for a populated form', async () => {
    const { send, mockUtils, consoleSpy } = fixture('records');
    await send([before]);
    expect(mockUtils.httpPost).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('"requiresConfirmation":true'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('create-form patch'));
  });
});

describe('create-form definition readers', () => {
  function createTestReaders() {
    return createDefinitionReaders({
      fs,
      path,
      safeParseJson: JSON.parse,
      error(message) {
        throw new Error(message);
      },
      t(key) {
        return key;
      },
    });
  }

  test('create fields unwrap update-style add changes produced by agents', () => {
    const { readFieldsDefinition } = createTestReaders();

    const result = readFieldsDefinition(JSON.stringify([
      { action: 'add', field: { type: 'Divider', title: '访客信息' } },
      { action: 'add', field: { type: 'TextField', label: '访客姓名', required: true } },
    ]));

    expect(result).toMatchObject({
      columns: 1,
      validations: [],
      fields: [
        { type: 'Divider', title: '访客信息' },
        { type: 'TextField', label: '访客姓名', required: true },
      ],
    });
  });
});

describe('form compiler field bindings', () => {
  test('compileFormDefinition reuses existing field bindings by semantic path', () => {
    const compiled = formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      appType: 'APP_XXX',
      formUuid: 'FORM_XXX',
      fields: [
        { key: 'visitorName', type: 'TextField', label: '访客姓名' },
        {
          key: 'items',
          type: 'TableField',
          label: '明细',
          children: [
            { key: 'productName', type: 'TextField', label: '产品名称' },
          ],
        },
      ],
    }, {
      existingBindings: {
        visitorName: 'textField_keep',
        items: 'tableField_keep',
        'items.productName': 'textField_child_keep',
      },
    });

    expect(compiled.fieldBindings).toEqual({
      visitorName: 'textField_keep',
      items: 'tableField_keep',
      'items.productName': 'textField_child_keep',
    });
    expect(JSON.stringify(compiled.schema)).toContain('textField_keep');
    expect(JSON.stringify(compiled.schema)).toContain('textField_child_keep');
  });

  test('compileFormDefinition accepts componentType for business field definitions', () => {
    const compiled = formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      fields: [
        { key: 'visitorName', componentType: 'TextField', label: '访客姓名' },
      ],
    });

    expect(compiled.fieldBindingComponents).toEqual({
      visitorName: 'TextField',
    });
    expect(JSON.stringify(compiled.schema)).toContain('textField_');
  });

  test('compileFormDefinition rejects missing and unsupported field types with stable compiler errors', () => {
    expect(() => formCompiler.compileFormDefinition({
      formTitle: '缺类型',
      fields: [
        { key: 'badField', label: '缺类型字段' },
      ],
    })).toThrow(expect.objectContaining({
      code: 'FORM_COMPILER_FIELD_TYPE_MISSING',
    }));

    expect(() => formCompiler.compileFormDefinition({
      formTitle: '展示布局不支持',
      fields: [
        { key: 'layout', componentName: 'ColumnContainer', label: '低层布局' },
      ],
    })).toThrow(expect.objectContaining({
      code: 'FORM_COMPILER_UNSUPPORTED_FIELD_TYPE',
    }));
  });

  test('compileFormDefinition rejects emoji before returning a schema', () => {
    expect(() => formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      fields: [
        { key: 'status', type: 'TextField', label: '✅ 状态' },
      ],
    })).toThrow(expect.objectContaining({
      code: 'OPENYIDA_FORM_SCHEMA_EMOJI_FORBIDDEN',
      details: expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: expect.stringContaining('label'),
            emoji: '✅',
          }),
        ]),
      }),
    }));
  });

  test('compileFormDefinition validates AssociationFormField association targets', () => {
    expect(() => formCompiler.compileFormDefinition({
      formTitle: '缺关联配置',
      fields: [
        { key: 'customer', type: 'AssociationFormField', label: '关联客户', associationForm: {} },
      ],
    })).toThrow(expect.objectContaining({
      code: 'FORM_COMPILER_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        semanticPath: 'customer',
        label: '关联客户',
      }),
    }));

    expect(() => formCompiler.compileFormDefinition({
      formTitle: '子表缺关联配置',
      fields: [
        {
          key: 'items',
          type: 'TableField',
          label: '明细',
          children: [
            { key: 'vehicle', type: 'AssociationFormField', label: '关联车辆', associationForm: { formUuid: ' ' } },
          ],
        },
      ],
    })).toThrow(expect.objectContaining({
      code: 'FORM_COMPILER_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        semanticPath: 'items.vehicle',
        label: '关联车辆',
      }),
    }));

    expect(() => formCompiler.compileFormDefinition({
      formTitle: '非法 manifest 引用',
      fields: [
        { key: 'customer', type: 'AssociationFormField', label: '关联客户', form: 'customer' },
      ],
    })).toThrow(expect.objectContaining({
      code: 'FORM_COMPILER_ASSOCIATION_FORM_UUID_MISSING',
      details: expect.objectContaining({
        semanticPath: 'customer',
        form: 'customer',
      }),
    }));

    const manifestReferenceCompiled = formCompiler.compileFormDefinition({
      formTitle: 'manifest 引用',
      fields: [
        {
          key: 'customer',
          type: 'AssociationFormField',
          label: '关联客户',
          form: 'form:customer',
        },
      ],
    });

    expect(manifestReferenceCompiled.fieldBindingComponents.customer).toBe('AssociationFormField');

    const compiled = formCompiler.compileFormDefinition({
      formTitle: '合法关联配置',
      fields: [
        {
          key: 'customer',
          type: 'AssociationFormField',
          label: '关联客户',
          associationForm: { appType: 'APP_CUSTOMER', formUuid: 'FORM_CUSTOMER' },
        },
      ],
    });

    expect(JSON.stringify(compiled.schema)).toContain('FORM_CUSTOMER');
    expect(compiled.fieldBindingComponents.customer).toBe('AssociationFormField');
  });

  test.each(['receipt', 'process'])('association builders preserve the configured target form type: %s', formType => {
    const definition = { key: 'customer', type: 'AssociationFormField', label: '关联记录', multiple: true,
      associationForm: { appType: 'APP_REMOTE', formUuid: 'FORM-REMOTE', formType } };
    const direct = createForm._private.buildFormNodeComponent(definition);
    expect(direct.props).toMatchObject({ multiple: true, associationForm: { formType, appType: 'APP_REMOTE', formUuid: 'FORM-REMOTE' } });
    const compiled = formCompiler.compileFormDefinition({ formTitle: '关联格式', fields: [definition] });
    const relations = [];
    const visit = value => {
      if (!value || typeof value !== 'object') {return;}
      if (value.componentName === 'AssociationFormField' && value.props?.fieldId) {relations.push(value.props.associationForm);}
      Object.values(value).forEach(child => { if (typeof child === 'object') {visit(child);} });
    };
    visit(compiled.schema);
    expect(relations).toEqual([expect.objectContaining({ formType, appType: 'APP_REMOTE', formUuid: 'FORM-REMOTE' })]);
    expect(createForm._private.buildFormNodeComponent({ ...definition, associationForm: { formUuid: 'FORM-REMOTE' } })
      .props.associationForm.formType).toBe('receipt');
  });

  test('compileFormDefinition rejects dots inside semantic keys', () => {
    expect(() => formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      fields: [
        { key: 'bad.key', type: 'TextField', label: '访客姓名' },
      ],
    })).toThrow(/semantic key/);
  });

  test('object-style fields keep property name as authoritative semantic key', () => {
    const compiled = formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      fields: {
        visitorName: { key: 'visitorName', type: 'TextField', label: '访客姓名' },
      },
    }, {
      existingBindings: {
        visitorName: 'textField_keep',
      },
    });

    expect(compiled.fieldBindings).toEqual({ visitorName: 'textField_keep' });
  });

  test('object-style fields reject conflicting internal semantic keys', () => {
    let thrown;
    try {
      formCompiler.compileFormDefinition({
        formTitle: '访客登记',
        fields: {
          visitorName: { key: 'customerName', type: 'TextField', label: '访客姓名' },
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      code: 'FORM_COMPILER_SEMANTIC_KEY_CONFLICT',
    });
  });

  test('compileFormDefinition rejects duplicate top-level semantic paths', () => {
    let thrown;
    try {
      formCompiler.compileFormDefinition({
        formTitle: '访客登记',
        fields: [
          { key: 'visitorName', type: 'TextField', label: '访客姓名' },
          { key: 'visitorName', type: 'TextField', label: '联系人姓名' },
        ],
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      code: 'FORM_COMPILER_DUPLICATE_SEMANTIC_PATH',
    });
  });

  test('compileFormDefinition rejects duplicate table child semantic paths', () => {
    let thrown;
    try {
      formCompiler.compileFormDefinition({
        formTitle: '访客登记',
        fields: [
          {
            key: 'items',
            type: 'TableField',
            label: '明细',
            children: [
              { key: 'productName', type: 'TextField', label: '产品名称' },
              { key: 'productName', type: 'TextField', label: '商品名称' },
            ],
          },
        ],
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      code: 'FORM_COMPILER_DUPLICATE_SEMANTIC_PATH',
      details: expect.objectContaining({
        semanticPath: 'items.productName',
      }),
    });
  });

  test('verifyFieldBindings checks read-back schema by fieldId', () => {
    const compiled = formCompiler.compileFormDefinition({
      formTitle: '访客登记',
      fields: [
        { key: 'visitorName', type: 'TextField', label: '访客姓名' },
      ],
    }, {
      existingBindings: {
        visitorName: 'textField_keep',
      },
    });
    const verification = verifyFieldBindings({ content: compiled.schema }, {
      visitorName: 'textField_keep',
      missingField: 'textField_missing',
      wrongType: 'textField_keep',
    }, {
      expectedComponentTypes: {
        visitorName: 'TextField',
        wrongType: 'NumberField',
      },
    });

    expect(verification.verified).toEqual(['visitorName']);
    expect(verification.missing).toEqual([{ semanticPath: 'missingField', fieldId: 'textField_missing' }]);
    expect(verification.mismatched).toEqual([{
      semanticPath: 'wrongType',
      fieldId: 'textField_keep',
      expectedComponentType: 'NumberField',
      actualComponentType: 'TextField',
    }]);
  });
});

// ── 辅助函数：提取函数体 ──

function extractFunctionBody(source, functionName) {
  const pattern = new RegExp('function\\s+' + functionName + '\\s*\\(');
  const match = pattern.exec(source);
  if (!match) {return null;}

  let braceCount = 0;
  let started = false;
  const startIndex = match.index;

  for (let charIndex = match.index; charIndex < source.length; charIndex++) {
    if (source[charIndex] === '{') {
      braceCount++;
      started = true;
    } else if (source[charIndex] === '}') {
      braceCount--;
      if (started && braceCount === 0) {
        return source.slice(startIndex, charIndex + 1);
      }
    }
  }
  return null;
}

function findFormContainer(node) {
  if (node.componentName === 'FormContainer') {
    return node;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findFormContainer(child);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function findDirectChildByComponentName(parent, componentName) {
  return parent.children.find(child => child.componentName === componentName);
}

function findDirectChildByLabel(parent, label) {
  return parent.children.find(child => child.props && child.props.label && child.props.label.zh_CN === label);
}

function parseConsoleJsonPayloads(consoleSpy) {
  return consoleSpy.mock.calls
    .map(call => call[0])
    .filter(line => typeof line === 'string' && line.startsWith('{'))
    .map(line => JSON.parse(line));
}

// ── add-option 模式 parseArgs 测试 ──────────────────

describe('add-option mode in source code', () => {
  test('parseArgs recognizes add-option mode', () => {
    expect(combinedCreateFormSource).toContain("mode === 'add-option'");
    expect(combinedCreateFormSource).toContain("if (mode === 'add-option')");
  });

  test('mainAddOption function is defined', () => {
    expect(sourceCode).toContain('async function mainAddOption(');
  });

  test('main routes to mainAddOption for add-option mode', () => {
    expect(combinedCreateFormSource).toContain("case 'add-option'");
    expect(sourceCode).toContain('addOption: mainAddOption');
  });

  test('add-option validates OPTION_FIELD_TYPES', () => {
    expect(sourceCode).toContain('OPTION_FIELD_TYPES.indexOf(targetComponent.componentName)');
  });

  test('add-option deduplicates options by value', () => {
    expect(sourceCode).toContain('existingValues.has(optionText)');
  });

  test('add-option appends to existing dataSource', () => {
    expect(sourceCode).toContain('existingDataSource.push(newItem)');
  });
});

describe('patch mode in source code', () => {
  test('parseArgs recognizes patch mode', () => {
    expect(combinedCreateFormSource).toContain("mode === 'patch'");
    expect(combinedCreateFormSource).toContain('patchJsonOrFile');
  });

  test('mainPatch function is defined and routed', () => {
    expect(sourceCode).toContain('async function mainPatch(');
    expect(combinedCreateFormSource).toContain("case 'patch'");
    expect(sourceCode).toContain('patch: mainPatch');
  });

  test('patch mode supports field props and JSON pointer operations', () => {
    expect(sourceCode).toContain("action === 'field-props'");
    expect(sourceCode).toContain('applyJsonPointerOperation(schema, operation)');
  });
});

describe('rule mode in source code', () => {
  test('parseArgs recognizes rule mode', () => {
    expect(combinedCreateFormSource).toContain("mode === 'rule'");
    expect(combinedCreateFormSource).toContain('rulesJsonOrFile');
  });

  test('mainRule function is defined and routed', () => {
    expect(sourceCode).toContain('async function mainRule(');
    expect(combinedCreateFormSource).toContain("case 'rule'");
    expect(sourceCode).toContain('rule: mainRule');
  });

  test('rule mode generates action source and binds field onChange', () => {
    expect(sourceCode).toContain('function applyFormRules(');
    expect(sourceCode).toContain('openyidaApplyRules');
    expect(sourceCode).toContain('openyidaRuleChange_');
    expect(sourceCode).toContain("const eventName = 'onChange'");
  });

  test('rule mode supports visibility and set value rules', () => {
    expect(sourceCode).toContain("type: 'visibility'");
    expect(sourceCode).toContain("type: 'setValue'");
    expect(sourceCode).toContain('openyidaRuleSetBehavior');
    expect(sourceCode).toContain('openyidaRuleSetValue');
    expect(sourceCode).toContain("operator: 'always'");
  });
});

describe('validation mode in source code', () => {
  test('parseArgs recognizes validation mode and add-validation inline options', () => {
    expect(combinedCreateFormSource).toContain("mode === 'validation'");
    expect(combinedCreateFormSource).toContain('inlineValidationRule');
    expect(combinedCreateFormSource).toContain('parseInlineValidationOptions');
  });

  test('validation mode uses native field validation first', () => {
    expect(sourceCode).toContain('function applySmartValidations(');
    expect(sourceCode).toContain('toDesignerValidationRule');
    expect(createFormSplitSource).toContain('function normalizeDesignerValidationRule');
    expect(validationSourceCode).toContain('isNativeFieldValidationRule');
    expect(sourceCode).toContain('function resetGeneratedTextFieldValidationType');
    expect(sourceCode).toContain("field.props.validationType = 'text'");
    expect(sourceCode).not.toContain('field.props.validationType = rule.type');
    expect(sourceCode).toContain('found.field.props.validation = dedupeValidationRules');
    expect(validationSourceCode).toContain('customValidate');
    expect(sourceCode).toContain('cleanupLegacySmartValidationArtifacts');
  });

  test('smart validation emits native customValidate functions without submit hooks', () => {
    expect(validationSourceCode).toContain('function buildCustomValidateParam');
    expect(validationSourceCode).toContain("type: 'js'");
    expect(validationSourceCode).toContain('function validateRule(value, currentRule)');
    expect(validationSourceCode).toContain("=== 'idCard'");
    expect(validationSourceCode).toContain("=== 'bankCard'");
    expect(validationSourceCode).toContain("=== 'unifiedSocialCreditCode'");
    expect(validationSourceCode).toContain("=== 'compare'");
    expect(validationSourceCode).toContain("=== 'async'");
    expect(sourceCode).not.toContain('function buildSmartValidationActionSource');
  });

  test('create fields preserve validation definitions', () => {
    expect(compilerSourceCode).toContain('normalizeFieldValidationRules(field)');
    expect(compilerSourceCode).toContain("require('./form-validation')");
    expect(validationSourceCode).toContain('normalizeDesignerValidationRule');
    expect(combinedCreateFormSource).toContain('normalizeDesignerValidationRule');
  });
});

describe('bind-datasource mode in source code', () => {
  test('parseArgs recognizes bind-datasource aliases', () => {
    expect(combinedCreateFormSource).toContain("mode === 'bind-datasource'");
    expect(combinedCreateFormSource).toContain("mode === 'datasource'");
    expect(combinedCreateFormSource).toContain('dataSourceJsonOrFile');
  });

  test('mainBindDataSource is defined and routed', () => {
    expect(sourceCode).toContain('async function mainBindDataSource(');
    expect(combinedCreateFormSource).toContain("case 'bind-datasource'");
    expect(sourceCode).toContain('bindDataSource: mainBindDataSource');
  });

  test('datasource binding updates searchConfig and defaultDataSource', () => {
    expect(compilerSourceCode).toContain('function applySelectDataSourceConfig(');
    expect(formCompiler.applySelectDataSourceConfig).toEqual(expect.any(Function));
    expect(sourceCode).toContain('applySelectDataSourceConfig,');
    expect(compilerSourceCode).toContain('props.searchConfig = {');
    expect(compilerSourceCode).toContain('props.defaultDataSource = Object.assign');
    expect(sourceCode).toContain("action: 'bind-datasource'");
  });

  test('shared datasource helper normalizes remote option config into field props', () => {
    const props = {
      defaultDataSource: {
        customStashOptions: [],
        formula: { data: [], event: { 'onPageReady,onChange': [] } },
      },
    };

    const normalized = formCompiler.applySelectDataSourceConfig(props, {
      url: '/gateway/options.json',
      dataType: 'jsonp',
      queryParam: 'keyword',
      listPath: 'content.items',
      labelField: 'name',
      valueField: 'id',
      options: [{ label: 'Seed option', value: 'seed' }],
      props: {
        searchConfig: {
          url: '/gateway/override.json',
        },
        defaultDataSource: {
          searchConfig: {
            beforeFetch: 'function willFetch(params) { params.keyword = params.key; return params; }',
          },
        },
      },
    });

    expect(normalized).toMatchObject({
      url: '/gateway/options.json',
      dataType: 'jsonp',
      dataSourceType: 'custom',
      filterLocal: false,
      showSearch: true,
    });
    expect(props.dataSource).toEqual([
      expect.objectContaining({
        value: 'seed',
        text: expect.objectContaining({ zh_CN: 'Seed option' }),
      }),
    ]);
    expect(props.dataSourceType).toBe('custom');
    expect(props.filterLocal).toBe(false);
    expect(props.showSearch).toBe(true);
    expect(props.searchConfig).toMatchObject({
      dataType: 'jsonp',
      url: '/gateway/override.json',
      afterFetch: expect.any(String),
      beforeFetch: expect.any(String),
    });
    expect(props.defaultDataSource).toMatchObject({
      complexType: 'custom',
      url: '/gateway/options.json',
      searchConfig: {
        type: 'JSONP',
        url: '/gateway/options.json',
        afterFetch: expect.any(String),
        beforeFetch: 'function willFetch(params) { params.keyword = params.key; return params; }',
      },
    });
  });
});

describe('legacy create-form compatibility', () => {
  test('shared field reference helper resolves main and table filling rules', () => {
    expect(formCompiler.resolveFieldIdReferences).toEqual(expect.any(Function));
    expect(sourceCode).toContain('function resolveFieldIdReferences(');

    const formFields = [
      {
        componentName: 'TextField',
        props: {
          fieldId: 'textField_customerName',
          label: { zh_CN: '客户名称' },
        },
      },
      {
        componentName: 'TableField',
        props: {
          fieldId: 'tableField_lineItems',
          label: { zh_CN: '明细子表' },
        },
        children: [
          {
            componentName: 'TextField',
            props: {
              fieldId: 'textField_itemName',
              label: { zh_CN: '明细名称' },
            },
          },
        ],
      },
      {
        componentName: 'AssociationFormField',
        props: {
          fieldId: 'associationFormField_customer',
          label: { zh_CN: '关联客户' },
          dataFillingRules: {
            mainRules: [{
              source: 'remoteCustomerName',
              target: '@label:客户名称',
              targetFieldId: '@label:客户名称',
            }],
            tableRules: [{
              tableId: 'remoteLines',
              rules: [{
                source: 'remoteLineItems',
                target: '@label:明细子表',
                targetFieldId: '@label:明细子表',
              }],
            }],
          },
        },
      },
    ];

    formCompiler.resolveFieldIdReferences(formFields);

    const fillingRules = formFields[2].props.dataFillingRules;
    expect(fillingRules.mainRules[0]).toMatchObject({
      target: 'textField_customerName',
      targetFieldId: 'textField_customerName',
      targetType: 'TextField',
    });
    expect(fillingRules.tableRules[0].rules[0]).toMatchObject({
      target: 'tableField_lineItems',
      targetFieldId: 'tableField_lineItems',
      targetType: 'TableField',
    });
    expect(JSON.stringify(fillingRules)).not.toContain('@label:');
  });

  test('create mode verifies saved and final schemas without discovering semantic keys', async () => {
    jest.resetModules();
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const formHttpMocks = createSuccessfulFormHttpMocks('FORM_TEST', { formTitle: '访客登记' });
    const mockUtils = {
      loadAuthData: jest.fn(() => ({
        corp_id: 'corp',
        base_url: 'https://example.test',
        auth_mode: 'token',
        auth_source: 'token',
      })),
      triggerLogin: jest.fn(),
      resolveBaseUrl: jest.fn(() => 'https://example.test'),
      httpGet: formHttpMocks.httpGet,
      httpPost: formHttpMocks.httpPost,
      requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
      requestNonIdempotentWithAuthPreflight: jest.fn(requestNonIdempotentOnce),
      detectActiveTool: jest.fn(() => null),
    };

    jest.doMock('../lib/core/utils', () => mockUtils);
    jest.doMock('../lib/core/chalk', () => ({
      banner: jest.fn(),
      step: jest.fn(),
      label: jest.fn(),
      success: jest.fn(),
      fail: jest.fn(),
      warn: jest.fn(),
      info: jest.fn(),
      error: jest.fn(),
      result: jest.fn(),
      usage: jest.fn(),
      hint: jest.fn(),
      listItem: jest.fn(),
    }));

    const isolatedCreateForm = require('../lib/app/create-form');
    await isolatedCreateForm.run([
      'create',
      'APP_XXX',
      '访客登记',
      JSON.stringify([{ key: 'visitorName', type: 'TextField', label: '访客姓名' }]),
    ]);

    expect(mockUtils.httpGet).toHaveBeenCalledTimes(6);
    expect(mockUtils.httpGet.mock.calls[0][1]).toContain(
      'getFormNavigationListByOrder.json'
    );
    expect(mockUtils.httpGet.mock.calls[1][1]).toContain('getFormSchema.json');
    expect(mockUtils.httpGet.mock.calls[2][1]).toContain('getFormSchema.json');
    expect(mockUtils.httpGet.mock.calls[3][1]).toContain('getFormNavigationListByOrder.json');
    expect(mockUtils.httpGet.mock.calls[4][1]).toContain('getFormNavigationListByOrder.json');
    expect(mockUtils.httpGet.mock.calls[5][1]).toContain('getFormSchema.json');
    expect(
      mockUtils.httpPost.mock.calls.filter((call) =>
        call[1].includes('saveFormSchemaInfo.json')
      )
    ).toHaveLength(1);
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(consoleSpy.mock.calls[0][0])).toMatchObject({
      success: true,
      formUuid: 'FORM_TEST',
      formTitle: '访客登记',
      appType: 'APP_XXX',
      fieldCount: 1,
      icon: 'name-card',
      iconSource: 'auto',
      url: 'https://example.test/APP_XXX/workbench/FORM_TEST',
      formUrl: 'https://example.test/APP_XXX/workbench/FORM_TEST',
      appUrl: 'https://example.test/APP_XXX/workbench',
    });

    consoleSpy.mockRestore();
    jest.dontMock('../lib/core/utils');
    jest.dontMock('../lib/core/chalk');
    jest.resetModules();
  });
});

describe('option defaults survive schema construction', () => {
  test.each([
    [{ options: [{ value: 'low' }, { value: 'mid', defaultChecked: true }] }, 'mid'],
    [{ options: ['low', 'mid'], defaultValue: 'mid' }, 'mid'],
    [{ options: ['low', 'mid'], value: 'mid' }, 'mid'],
    [{ options: ['low', 'mid'], props: { value: 'mid' } }, 'mid'],
    [{ options: [{ value: 0, defaultChecked: true }] }, 0],
    [{ options: ['mid'], value: '' }, ''],
  ])('SelectField persists the effective default %j', (definition, expected) => {
    const component = createForm._private.buildFormNodeComponent({ type: 'SelectField', label: 'priority', ...definition });
    expect(component.props.value).toEqual(expected);
    expect(component.props.complexValue.value).toEqual(expected);
  });
  test('MultiSelect defaults preserve all selected values', () => {
    const component = createForm._private.buildFormNodeComponent({ type: 'MultiSelectField', label: 'tags', options: [
      { value: 'a', defaultChecked: true }, { value: 'b' }, { value: 'c', defaultChecked: true },
    ] });
    expect(component.props.value).toEqual(['a', 'c']);
    expect(component.props.complexValue.value).toEqual(['a', 'c']);
  });
});


test.each(['missing', 'unavailable'])('business 500 uses readback without retrying writes: %s', async readbackState => {
  const schema = formCompiler.compileFormDefinition({ formTitle: 'existing', fields: [{ key: 'name', type: 'TextField', label: 'name' }] }, { appType: 'APP_TEST', formUuid: 'FORM_BUSINESS_500' }).schema;
  let reads = 0;
  const httpGet = jest.fn(async () => {
    reads++;
    if (reads > 1 && readbackState === 'unavailable') { throw new Error('read unavailable'); }
    return { success: true, appType: 'APP_TEST', formUuid: 'FORM_BUSINESS_500', gmtModified: 100, content: JSON.parse(JSON.stringify(schema)) };
  });
  const httpPost = jest.fn(async () => ({ success: false, errorCode: 500, __httpStatus: 200, errorMsg: 'save rejected' }));
  const { isolatedCreateForm, consoleSpy } = loadIsolatedCreateFormCommand({ httpGet, httpPost });
  try {
    await expect(isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_BUSINESS_500', JSON.stringify([
      { key: 'name', type: 'TextField', label: 'name' }, { key: 'phone', type: 'TextField', label: 'phone' },
    ]), '--json'])).rejects.toMatchObject({ code: 'CREATE_FORM_SAVE_SCHEMA_FAILED', details: { remoteSaveState: readbackState === 'missing' ? 'not_saved' : 'unknown' } });
    expect(httpGet).toHaveBeenCalledTimes(2);
    expect(httpPost).toHaveBeenCalledTimes(1);
  } finally { consoleSpy.mockRestore(); }
});

describe('editable native initialValue', () => {
  const current = { type: 'EmployeeField', label: 'Owner', initialValue: { variable: 'currentUser' } };
  const amount = { type: 'NumberField', label: 'Amount', initialValue: { value: 0 } };
  const status = { type: 'SelectField', label: 'Status',
    options: [{ text: 'Draft', value: 'draft' }, { text: 'Done', value: 'done' }], initialValue: { value: 'draft' } };
  const date = { type: 'DateField', label: 'Date', initialValue: { variable: 'today' } };
  const compile = (input, builder = createForm._private.buildFormNodeComponent) => builder(input).props;
  const newSchema = () => createForm._private.buildFormSchema('Claims', [current, amount, status],
    'FORM_TEST', 'corp', 'APP_TEST');
  const update = (label, initialValue) => ({ action: 'update', label, changes: { initialValue } });

  test.each([['create-form', createForm._private.buildFormNodeComponent],
    ['shared', formCompiler.buildFieldComponent]])('%s uses runtime variables and preserves falsy values', (_, build) => {
    const props = field => compile(field, build);
    expect(props(current)).toMatchObject({ value: [], valueType: 'variable', variable: { type: 'user' },
      complexValue: { complexType: 'formula', formula: 'USER()' } });
    expect(props({ type: 'DepartmentSelectField', label: 'Dept', initialValue: { variable: 'currentDepartment' } }))
      .toMatchObject({ value: [], valueType: 'variable', variable: { type: 'deptBuilder' }, fillRule: 'main',
        complexValue: { formula: 'DeptBuilder()' } });
    expect(props(date)).toMatchObject({ value: '', variable: { type: 'today' },
      complexValue: { formula: 'TIMESTAMP(TODAY())' } });
    expect(props({ ...date, initialValue: { value: 0 } })).toMatchObject({ value: 0, valueType: 'custom' });
    expect(props(amount)).toMatchObject({ value: 0, complexValue: { value: 0 } });
    expect(props(status)).toMatchObject({ value: 'draft', complexValue: { value: 'draft' },
      dataSource: [{ defaultChecked: true }, { defaultChecked: false }] });
    expect(props({ ...status, type: 'MultiSelectField', initialValue: { value: [] } }).value).toEqual([]);
    expect(props({ ...status, type: 'CheckboxField', options: [{ value: 0 }], initialValue: { value: [0] } }).value).toEqual([0]);
    expect(props({ type: 'TextField', label: 'Name', initialValue: { value: '' } }).value.zh_CN).toBe('');
    const identity = [{ value: 'u-1', text: 'Example' }];
    expect(props({ ...current, initialValue: { value: identity } })).toMatchObject({
      valueType: 'custom', variable: '', value: [{ value: 'u-1', name: 'Example', displayName: 'Example' }],
      complexValue: { value: [{ name: 'Example' }], formula: '' },
    });
    expect(props({ type: 'EmployeeField', label: 'Legacy' }).variable).toEqual({ type: 'user' });
    expect(props({ type: 'RadioField', label: 'Legacy', options: ['a', 'b'], defaultValue: 'a' }).value).toBe('a');
    expect(props({ type: 'NumberField', label: 'Legacy', formula: 'SUM(1,2)' }).valueType).toBe('formula');
  });

  test.each([
    { ...status, initialValue: { value: 'Draft' } },
    { ...status, initialValue: { value: ['draft'] } },
    { ...status, options: [{ value: 'draft', defaultChecked: true }] },
    { ...status, dataSourceUrl: 'https://example.test' },
    { ...date, initialValue: { value: '2026-02-31' } },
    { ...amount, initialValue: { value: '0' } },
    { ...current, initialValue: { variable: 'today' } },
    { ...current, initialValue: { value: ['Name'] } },
    { ...current, initialValue: { value: [{ value: '1', text: 'A' }, { value: '2', text: 'B' }] } },
    { ...amount, initialValue: { clear: true, value: 0 } },
    { ...amount, props: { value: 12 } },
    { ...amount, formula: 'SUM(1,2)' },
    { type: 'SerialNumberField', label: 'Serial', initialValue: { value: 0 } },
  ])('reports invalid $type at the nested path before creation', async field => {
    const fields = [{ type: 'TableField', label: 'Items', children: [field] }];
    expect(createForm._private.collectFormFieldValidationDiagnostics(fields)).toContainEqual(
      expect.objectContaining({ code: 'INVALID_INITIAL_VALUE', path: 'fields[0].children[0].initialValue' }));
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();
    try {
      await expect(isolatedCreateForm.run(['create', 'APP_TEST', 'Claims', JSON.stringify(fields)]))
        .rejects.toMatchObject({ code: 'CREATE_FORM_INVALID_INITIAL_VALUE' });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally { consoleSpy.mockRestore(); }
  });

  test('protects business formulas and leaves unrelated siblings, labels and validation intact', () => {
    const schema = newSchema();
    const apply = changes => createForm._private.applyChangesToSchema(schema, changes);
    apply([{ action: 'update', label: 'Amount', changes: { formula: 'SUM(1,2)' } }]);
    expect(() => apply([update('Amount', { clear: true })])).toThrow(/replaceFormula/);
    apply([update('Amount', { value: 0, replaceFormula: true }), update('Owner', { clear: true }),
      update('Status', { clear: true })]);
    const { fieldSnapshot } = require('../lib/app/create-form/initial-value');
    const fields = [...fieldSnapshot(schema).values()].map(([, props]) => props);
    expect(fields.find(p => p.label?.zh_CN === 'Amount')).toMatchObject({ value: 0, valueType: 'custom', formula: '' });
    expect(fields.find(p => p.label?.zh_CN === 'Owner')).toMatchObject({
      variable: '', value: [], complexValue: { formula: '', complexType: 'custom' },
    });
    expect(fields.find(p => p.label?.zh_CN === 'Status')).toMatchObject({
      value: '', defaultDataSource: { options: [{ defaultChecked: false }, { defaultChecked: false }] },
    });
    expect(fields.every(p => !Object.hasOwn(p, 'initialValue'))).toBe(true);
  });

  test('protects a same-named parent when setting a subtable default', () => {
    const schema = createForm._private.buildFormSchema('Claims', [amount, { type: 'TableField',
      label: 'Items', children: [amount] }], 'FORM_TEST', 'corp', 'APP_TEST');
    const { fieldSnapshot, changedFields } = require('../lib/app/create-form/initial-value');
    const before = fieldSnapshot(schema);
    createForm._private.applySchemaPatchOperations(schema, [{ action: 'field-props', tableLabel: 'Items',
      field: 'Amount', props: { initialValue: { value: 5 } } }]);
    const after = fieldSnapshot(schema);
    const paths = changedFields(before, after);
    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain('tableField_');
    expect(after.get(paths[0])[1].value).toBe(5);
  });

  test('resume refuses to mark a form complete if the default was dropped', async () => {
    const schema = newSchema();
    createForm._private.applyChangesToSchema(schema, [update('Owner', { clear: true })]);
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async () => ({ success: true, content: schema, gmtModified: 100 })),
    });
    try {
      await expect(isolatedCreateForm.run(['resume', 'APP_TEST', 'FORM_TEST',
        JSON.stringify([current, amount, status]), '--require-saved-schema', '--json']))
        .rejects.toMatchObject({ code: 'CREATE_FORM_RESUME_CONFLICT',
          details: { diagnostics: [expect.objectContaining({ code: 'CREATE_FORM_INITIAL_VALUE_MISMATCH' })] } });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally { consoleSpy.mockRestore(); }
  });

  test('does not accept an unrelated directory result with the same display name', async () => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand();
    const search = jest.spyOn(require('../lib/corp-manager/api'), 'searchUsers')
      .mockResolvedValue({ users: [{ userId: 'other', userName: 'Example' }] });
    try {
      const field = { ...current, initialValue: { value: [{ value: 'expected', text: 'Example' }] } };
      await expect(isolatedCreateForm.run(['create', 'APP_TEST', 'Claims', JSON.stringify([field])]))
        .rejects.toMatchObject({ code: 'CREATE_FORM_INITIAL_IDENTITY_UNVERIFIED' });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally { search.mockRestore(); consoleSpy.mockRestore(); }
  });

  function transport(fault) {
    let schema = newSchema();
    let reads = 0;
    return {
      httpGet: jest.fn(async (_, url) => {
        if (url.includes('searchFormDatas')) {
          return { success: true, content: { totalCount: fault === 'unknown' ? undefined : 1 } };
        }
        reads++;
        const content = JSON.parse(JSON.stringify(schema));
        if (reads === 3 && fault === 'dropped') {
          createForm._private.applyChangesToSchema(content, [update('Owner', { variable: 'currentUser' })]);
        }
        return { success: true, content, gmtModified: reads === 2 && fault === 'stale' ? 101 : 100 };
      }),
      httpPost: jest.fn(async (_, url, data) => {
        if (fault === 'timeout') { throw new Error('timeout'); }
        schema = JSON.parse(querystring.parse(data).content);
        return { success: true };
      }),
    };
  }

  test.each([
    ['unknown', 'CREATE_FORM_RECORD_COUNT_UNKNOWN', 0],
    ['stale', 'CREATE_FORM_INITIAL_VALUE_STALE', 0],
    ['timeout', 'CREATE_FORM_INITIAL_VALUE_UNVERIFIED', 1],
    ['dropped', 'CREATE_FORM_INITIAL_VALUE_UNVERIFIED', 1],
  ])('fails closed on %s without replay', async (fault, code, writes) => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(transport(fault));
    try {
      await expect(isolatedCreateForm.run(['update', 'APP_TEST', 'FORM_TEST',
        JSON.stringify([update('Owner', { clear: true })]), '--force'])).rejects.toMatchObject({ code,
        ...(writes ? { details: { retrySafe: false, nextAction: { commandId: 'get-schema' } } } : {}) });
      expect(mockUtils.httpPost).toHaveBeenCalledTimes(writes);
    } finally { consoleSpy.mockRestore(); }
  });

  test('patch confirms existing records, saves once, reads back and skips repeated edits', async () => {
    const { isolatedCreateForm, mockUtils, consoleSpy } = loadIsolatedCreateFormCommand(transport());
    const args = ['patch', 'APP_TEST', 'FORM_TEST', JSON.stringify([
      { action: 'field-props', field: 'Owner', props: { initialValue: { clear: true } } },
    ])];
    try {
      await isolatedCreateForm.run([...args]);
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
      await isolatedCreateForm.run([...args, '--force']);
      await isolatedCreateForm.run([...args, '--force']);
      expect(mockUtils.httpPost).toHaveBeenCalledTimes(1);
      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('"mutationPerformed":false'));
    } finally { consoleSpy.mockRestore(); }
  });
});

describe('published aggregate linkage patch', () => {
  const op = { action: 'aggregate-linkage', sourceFormUuid: 'FORM-STOCK', metricId: 'numberField_qty',
    fieldId: 'numberField_stock', match: { textField_key: 'textField_sku' } };
  const live = { appType: 'APP_TEST', formUuid: 'FORM-STOCK', gmtModified: 10, isDeleted: 'n',
    status: 'ENABLE', isStashConfig: 'n', auxFields: [],
    formulaFields: [{ id: op.metricId }], aggregatedFields: [{ id: 'textField_key', componentName: 'TextField' }] };
  function fixture(fault) {
    const schema = { pages: [{ componentsTree: [{ componentName: 'FormContainer', children: [
      { componentName: 'TextField', props: { fieldId: 'textField_sku' } },
      { componentName: 'NumberField', props: { fieldId: op.fieldId, value: fault === 'occupied' ? 0 : '' } },
    ] }] }] };
    let current = schema;
    let sourceReads = 0;
    const { isolatedCreateForm, consoleSpy, mockUtils } = loadIsolatedCreateFormCommand({
      httpGet: jest.fn(async (_, url) => {
        if (url.includes('virtualview/get')) {
          sourceReads++;
          if (fault === 'changed' && sourceReads > 1) {
            return { success: true, content: { ...live, formulaFields: [{ id: op.metricId, formula: 'SUM(other)' }] } };
          }
          return { success: true, content: { ...live, gmtModified: fault === 'moved' && sourceReads > 1 ? 11 : 10 } };
        }
        if (url.includes('queryBuildState')) { return { success: true, content: { status: 'SUCCESS' } }; }
        if (url.includes('searchFormDatas')) { return { success: true, content: { totalCount: 0 } }; }
        return { success: true, content: JSON.parse(JSON.stringify(current)), gmtModified: 123 };
      }),
      httpPost: jest.fn(async (_, url, body) => {
        if (fault === 'timeout') { throw new Error('timeout'); }
        if (fault !== 'dropped') { current = JSON.parse(querystring.parse(body).content); }
        return { success: true };
      }),
    });
    return {
      send: (patch = [op]) => isolatedCreateForm.run(['patch', 'APP_TEST', 'FORM-REQUEST', JSON.stringify(patch)]),
      consoleSpy, mockUtils, target: () => current.pages[0].componentsTree[0].children[1].props,
    };
  }

  test('saves native field linkage once and verifies the readback before reporting success', async () => {
    const { send, consoleSpy, mockUtils, target } = fixture();
    try {
      await send();
      const { linkage, valueType, complexValue } = target();
      expect(valueType).toBe('linkage');
      expect(linkage.event.onChange[0].params.value).toBe(
        'FETCHDISTINCTDATA("FORM-STOCK","numberField_qty",false,QUERYAND(QUERYEQ("textField_key",#{textField_sku})))');
      expect(complexValue).toEqual({ complexType: 'linkage', formula: linkage });
      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('"aggregateLinkageVerified":true'));
      await send();
      expect(mockUtils.httpPost).toHaveBeenCalledTimes(1);
      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('"mutationPerformed":false'));
    } finally { consoleSpy.mockRestore(); }
  });

  test.each([
    ['moved', 'REVISION_CHANGED', 0], ['changed', 'REVISION_CHANGED', 0], ['occupied', 'FIELD_OCCUPIED', 0],
    ['timeout', 'LINKAGE_UNVERIFIED', 1], ['dropped', 'LINKAGE_UNVERIFIED', 1],
  ])('does not overwrite or replay on %s', async (fault, code, count) => {
    const { send, consoleSpy, mockUtils } = fixture(fault);
    try {
      await expect(send()).rejects.toMatchObject({ code: 'AGGREGATE_' + code });
      expect(mockUtils.httpPost).toHaveBeenCalledTimes(count);
    } finally { consoleSpy.mockRestore(); }
  });

  test.each([
    [{ ...op, match: {} }], [{ ...op, metricId: 'numberField_unknown' }],
    [{ ...op, match: { textField_key: 'numberField_stock' } }], [{ ...op, fieldId: 'textField_sku' }],
    [op, { action: 'remove', path: '/pages' }],
  ])('rejects invalid binding %j before any write', async (...patch) => {
    const { send, consoleSpy, mockUtils } = fixture();
    try {
      await expect(send(patch)).rejects.toMatchObject({ code: expect.stringMatching(/^AGGREGATE_/) });
      expect(mockUtils.httpPost).not.toHaveBeenCalled();
    } finally { consoleSpy.mockRestore(); }
  });
});
