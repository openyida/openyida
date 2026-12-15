'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const BIN = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');

function invoke(baseUrl, cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^OPENYIDA_|QWENWORK|QODER|MULE|AGENT_PLATFORM|__CFBundleIdentifier/.test(key)) {delete env[key];}
  }
  Object.assign(env, { OPENYIDA_AUTH_MODE: 'token', OPENYIDA_ACCESS_TOKEN: 'test-only-access',
    OPENYIDA_AUTH_DIR: path.join(cwd, 'auth'), OPENYIDA_ENDPOINT: baseUrl,
    OPENYIDA_TOKEN_CORP_ID: 'ding-test', OPENYIDA_TOKEN_USER_ID: 'user-test',
    OPENYIDA_LANG: 'en', OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_SKIP_UPDATE_CHECK: '1',
    CODEX_THREAD_ID: 'host-session', QODERWORK_SOURCE_CHAT_ID: 'qwenwork-session',
    NODE_NO_WARNINGS: '1', NO_COLOR: '1', FORCE_COLOR: '0' });
  return new Promise((resolve, reject) => execFile(process.execPath, [BIN, '--session-id=explicit-session', ...args],
    { cwd, env, encoding: 'utf8', timeout: 25000 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {reject(error);}
      else {resolve({ code: error ? error.code : 0, stdout, stderr });}
    }));
}

test.each(['complete', 'save-delayed', 'save-visible', 'stale-shell', 'missing-child', 'view-write-fails', 'view-readback-fails'])('public batch create/readback/resume keeps main/table scopes: %s', async scenario => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-scoped-form-cli-'));
  const source = path.join(workspace, 'forms.json');
  const relation = key => ({ key, type: 'AssociationFormField', label: '关联客户',
    associationForm: { appType: 'APP_TEST', formUuid: { $form: 'customer' },
      mainFieldId: { $form: 'customer', field: '客户名称' } } });
  const contractFields = [relation('customer'),
    { key: 'delivery', type: 'TableField', label: '交付明细', children: [relation('customer')] },
    { key: 'payment', type: 'TableField', label: '回款明细', children: [relation('customer')] }];
  fs.writeFileSync(source, JSON.stringify({ forms: [
    { key: 'customer', title: '客户档案', fields: [{ key: 'name', type: 'TextField', label: '客户名称' }] },
    { key: 'contract', title: '合同', fields: contractFields },
  ] }));
  const forms = new Map(), requests = [];
  const pendingViews = new Map();
  let stale = scenario === 'save-delayed' || scenario === 'stale-shell';
  let viewFault = scenario.startsWith('view-');
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) {body += chunk;}
    const url = new URL(req.url, 'http://127.0.0.1'), params = new URLSearchParams(body);
    const endpoint = url.pathname.split('/').pop();
    const id = url.searchParams.get('formUuid') || params.get('formUuid') || params.get('navUuid');
    requests.push({ endpoint, id, sessionId: req.headers['openyida-x-sessionid'] || null });
    const result = { success: true, content: {} };
    if (endpoint === 'getFormNavigationListByOrder.json') {
      result.content = [...forms].map(([formUuid, form], index) => ({ id: index + 1,
        navUuid: formUuid, formUuid, parentNavUuid: 'NAV-ROOT', parentId: 0, navType: 'PAGE',
        formType: 'receipt', title: { zh_CN: form.title, type: 'i18n' }, icon: form.icon,
        hidden: 'n', mobileHidden: 'n', formStatus: 'ONLINE', relateFormUuid: formUuid }));
    } else if (endpoint === 'saveFormSchemaInfo.json') {
      const formUuid = `FORM-LOCAL-${forms.size + 1}`;
      forms.set(formUuid, { title: params.get('formTitle') || params.get('title') || '合同', icon: '', schema: null,
        view: { staticConfig: { columnFilter: ['all'], buttonList: [{ code: 'detail' }] },
          defaultConfig: { showFields: 'all', widths: { name: 280 }, sort: [{ id: 'createTime', isAsc: 'n' }] } } });
      result.content = { formUuid };
    } else if (endpoint === 'saveFormSchema.json') {
      forms.get(id).schema = JSON.parse(params.get('content'));
      if (scenario.startsWith('save-') && id === 'FORM-LOCAL-1') {
        result.success = false;
        result.errorMsg = 'Failed to copy saved schema';
      }
      if (scenario === 'missing-child' && id === 'FORM-LOCAL-2') {
        const remove = nodes => nodes.forEach(node => {
          if (node.componentName === 'TableField' && node.props.label.zh_CN === '交付明细') {node.children = [];}
          else if (node.children) {remove(node.children);}
        });
        remove(forms.get(id).schema.pages[0].componentsTree);
      }
    } else if (endpoint === 'getFormSchemaInfo.json') {
      result.content = { multiViewInfos: [{ viewUuid: `VIEW-${id}`, viewType: 'table', name: '{}', status: '{}' }] };
    } else if (endpoint === 'getViewConfig.json') {
      result.content = { ...forms.get(id).view, viewUuid: `VIEW-${id}` };
    } else if (endpoint === 'getDataViewPanel.json') {
      result.content = { componentValueVoList: [
        { id: 'processInstanceTitle', componentName: 'TextField', supportVisible: true, showTerm: 'y', showOrder: 0 },
        { id: 'name', componentName: 'TextField', supportVisible: true, showTerm: 'y', showOrder: 1 },
        { id: 'createTime', componentName: 'DateField', supportVisible: true, showTerm: 'y', showOrder: 2 },
      ] };
    } else if (endpoint === 'updateConfig.json') {
      if (viewFault && scenario === 'view-write-fails') {
        result.success = false; result.errorMsg = 'View write denied';
      } else {
        const view = { staticConfig: JSON.parse(params.get('staticConfig')), defaultConfig: JSON.parse(params.get('defaultConfig')) };
        if (viewFault && scenario === 'view-readback-fails') {pendingViews.set(id, view);}
        else {forms.get(id).view = view;}
      }
    } else if (endpoint === 'getFormSchema.json') {
      Object.assign(result, { appType: 'APP_TEST', formUuid: id, gmtModified: 101 });
      result.content = forms.get(id)?.schema || { gmtModified: 100 };
      if (stale && id === 'FORM-LOCAL-1' && forms.get(id).schema) {
        result.content = scenario === 'stale-shell' ? { pages: [{ componentsTree: [{ componentName: 'Page', children: [] }] }] } : null;
      }
    } else if (endpoint === 'updateFormNavigation.json') {
      const form = forms.get(id) || [...forms.values()].at(-1);
      form.icon = params.get('icon');
    } else {
      result.success = false; result.errorMsg = `Unexpected endpoint: ${endpoint}`;
    }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const count = endpoint => requests.filter(request => request.endpoint === endpoint).length;
  try {
    const result = await invoke(baseUrl, workspace, ['create-form', 'batch', 'APP_TEST', source, '--concurrency', '1', '--json']);
    // Batch JSON is always written to stdout, including a partial failure.
    const output = JSON.parse(result.stdout);
    // 宿主会话和显式追踪参数都不能把普通建表/保存切入测试态或自动创建检查点。
    expect(requests.every(request => request.sessionId === null)).toBe(true);
    expect(requests.some(request => request.endpoint === 'createAgentDraftVersion.json')).toBe(false);
    if (scenario.startsWith('save-') || stale) {
      let verified = output;
      if (stale) {
        expect(result.code).toBe(1);
        expect(output).toMatchObject({
          success: false, mutations: [], recoveryAction: 'verify_pending_schemas',
          results: {
            customer: { status: 'failed', formUuid: 'FORM-LOCAL-1', schemaReadbackPending: true,
              originalErrorCode: scenario === 'stale-shell' ? 'CREATE_FORM_CREATE_READBACK_MISMATCH' : 'CREATE_FORM_SAVE_SCHEMA_FAILED',
              errorCode: 'CREATE_FORM_RESUME_SCHEMA_INVALID' },
            contract: { status: 'blocked' },
          },
        });
        expect(output.nextAction[0].argv).toEqual(['get-schema', 'APP_TEST', 'FORM-LOCAL-1', '--field-map-json']);
        expect(count('saveFormSchemaInfo.json')).toBe(1);
        expect(count('saveFormSchema.json')).toBe(1);
        expect(count('getFormSchema.json')).toBe(scenario === 'stale-shell' ? 3 : 2);
        expect(count('updateConfig.json')).toBe(0);
        stale = false;
        const retry = await invoke(baseUrl, workspace, ['create-form', 'batch', 'APP_TEST', source, '--json']);
        expect(retry.code).toBe(0);
        verified = JSON.parse(retry.stdout);
      }
      expect(verified).toMatchObject({ success: true, results: {
        customer: { schemaVerified: true, defaultViewVerified: true, formUuid: 'FORM-LOCAL-1' },
        contract: { schemaVerified: true, defaultViewVerified: true, formUuid: 'FORM-LOCAL-2' },
      } });
      expect(count('saveFormSchemaInfo.json')).toBe(2);
      expect(count('saveFormSchema.json')).toBe(2);
      expect(verified.mutations.filter(m => m.operation === 'create_form').map(m => m.formUuid).sort())
        .toEqual(scenario === 'save-visible' ? ['FORM-LOCAL-1', 'FORM-LOCAL-2'] : ['FORM-LOCAL-2']);
      return;
    }
    if (scenario === 'view-readback-fails') {
      expect(result.code).toBe(1);
      expect(output).toMatchObject({
        success: false, recoveryAction: 'verify_pending_default_views',
        results: {
          customer: { status: 'success', formUuid: 'FORM-LOCAL-1', schemaVerified: true, defaultViewVerified: false },
          contract: { status: 'success', formUuid: 'FORM-LOCAL-2', schemaVerified: true, defaultViewVerified: false },
        },
      });
      expect(output.nextAction.map(action => action.argv)).toEqual([
        ['form-view', 'inspect', 'APP_TEST', 'FORM-LOCAL-1', 'VIEW-FORM-LOCAL-1', '--json'],
        ['form-view', 'inspect', 'APP_TEST', 'FORM-LOCAL-2', 'VIEW-FORM-LOCAL-2', '--json'],
      ]);
      // Make the acknowledged writes visible before rerunning the same batch.
      for (const [id, view] of pendingViews) {
        expect(forms.get(id).view.defaultConfig.showFields).toBe('all');
        forms.get(id).view = view;
      }
      const recovered = await invoke(baseUrl, workspace, ['create-form', 'batch', 'APP_TEST', source, '--json']);
      expect(recovered.code).toBe(0);
      expect(JSON.parse(recovered.stdout)).toMatchObject({
        success: true, mutations: [],
        results: { customer: { defaultViewVerified: true }, contract: { defaultViewVerified: true } },
      });
      expect(count('saveFormSchemaInfo.json')).toBe(2);
      expect(count('saveFormSchema.json')).toBe(2);
      expect(count('updateConfig.json')).toBe(2);
      return;
    }
    if (scenario === 'view-write-fails') {
      expect(result.code).toBe(1);
      expect(output.results.customer).toMatchObject({ status: 'failed', formUuid: 'FORM-LOCAL-1' });
      expect(count('saveFormSchemaInfo.json')).toBe(1);
      expect(count('updateConfig.json')).toBe(1);
      expect(forms.get('FORM-LOCAL-1').view.defaultConfig.showFields).toBe('all');
      // Recover the same remote form; never create a replacement after view failure.
      viewFault = false;
      const resumed = await invoke(baseUrl, workspace, ['create-form', 'resume', 'APP_TEST', 'FORM-LOCAL-1',
        JSON.stringify([{ key: 'name', type: 'TextField', label: '客户名称' }]), '--json']);
      expect(resumed.code).toBe(0);
      expect(JSON.parse(resumed.stdout)).toMatchObject({ defaultView: {
        readbackVerified: true, showFields: ['name', 'createTime', 'processInstanceTitle'],
      } });
      expect(count('saveFormSchemaInfo.json')).toBe(1);
      return;
    }
    expect(output).toMatchObject({ success: scenario === 'complete', results: {
      customer: { status: 'success', formUuid: 'FORM-LOCAL-1' },
      contract: { status: scenario === 'complete' ? 'success' : 'failed', formUuid: 'FORM-LOCAL-2' },
    } });
    expect(result.code).toBe(scenario === 'complete' ? 0 : 1);
    expect(count('saveFormSchemaInfo.json')).toBe(2);
    expect(count('saveFormSchema.json')).toBe(2);
    expect(forms.get('FORM-LOCAL-1').view).toEqual({ staticConfig: { columnFilter: ['all'], buttonList: [{ code: 'detail' }] },
      defaultConfig: { showFields: ['name', 'createTime', 'processInstanceTitle'], widths: { name: 280 }, sort: [{ id: 'createTime', isAsc: 'n' }] } });
    if (scenario === 'complete') {
      const fields = output.results.contract.fields.filter(field => field.label === '关联客户');
      expect(fields).toHaveLength(3);
      expect(new Set(fields.map(field => field.fieldId)).size).toBe(3);
      const customerId = output.results.customer.fields.find(field => field.label === '客户名称').fieldId;
      const resolved = JSON.parse(JSON.stringify(contractFields).replaceAll('{"$form":"customer","field":"客户名称"}', JSON.stringify(customerId))
        .replaceAll('{"$form":"customer"}', '"FORM-LOCAL-1"'));
      const resumed = await invoke(baseUrl, workspace, ['create-form', 'resume', 'APP_TEST', 'FORM-LOCAL-2', JSON.stringify(resolved), '--json']);
      expect(resumed.code).toBe(0);
      expect(JSON.parse(resumed.stdout)).toMatchObject({ success: true, addedFieldCount: 0, finalFieldCount: 5 });
      expect((await invoke(baseUrl, workspace, ['create-form', 'batch', 'APP_TEST', source, '--json'])).code).toBe(0);
      expect(count('saveFormSchemaInfo.json')).toBe(2);
      expect(count('saveFormSchema.json')).toBe(2);
    } else {
      expect(output.results.contract.errorCode).toBe('CREATE_FORM_RESUME_READBACK_MISMATCH');
      expect(output.results.contract.errorCode).not.toBe('CREATE_FORM_RESUME_CONFLICT');
    }
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}, 45000);
