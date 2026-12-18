'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const BIN = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');

function invoke(baseUrl, workspace, data, command = ['create', 'form', 'APP_TEST', 'FORM-TEST']) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^OPENYIDA_|QWENWORK|QODER|MULE|AGENT_PLATFORM|__CFBundleIdentifier/.test(key)) {delete env[key];}
  }
  Object.assign(env, {
    OPENYIDA_AUTH_MODE: 'token', OPENYIDA_ACCESS_TOKEN: 'test-only-access',
    OPENYIDA_AUTH_DIR: path.join(workspace, 'auth'), OPENYIDA_ENDPOINT: baseUrl,
    OPENYIDA_TOKEN_CORP_ID: 'ding-test', OPENYIDA_TOKEN_USER_ID: 'user-test',
    OPENYIDA_LANG: 'en', OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_SKIP_UPDATE_CHECK: '1',
    NODE_NO_WARNINGS: '1', NO_COLOR: '1', FORCE_COLOR: '0',
  });
  return new Promise((resolve, reject) => execFile(process.execPath, [BIN, 'data', ...command,
    '--expect-form-name', 'Verification', '--expect-form-type', command[1] === 'process' ? 'process' : 'receipt', '--verify-write', '--json',
    '--data-json', JSON.stringify(data)], { cwd: workspace, env, encoding: 'utf8', timeout: 20000 },
  (error, stdout, stderr) => {
    if (error && typeof error.code !== 'number') {reject(error);}
    else {resolve({ code: error ? error.code : 0, stdout, stderr });}
  }));
}

test.each(['verified', 'empty', 'foreign', 'conflicting-ids', 'preflight'])('CLI verifies the persisted fields and preserves accepted writes: %s', async scenario => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-data-verify-cli-'));
  let writes = 0, readbacks = 0, persisted;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) {body += chunk;}
    const route = req.url.split('?')[0];
    let result = { success: true, content: {} };
    if (route.endsWith('getFormNavigationListByOrder.json')) {
      result.content = [{ formUuid: 'FORM-TEST', title: 'Verification', formType: 'receipt' }];
    } else if (route.endsWith('getFormSchema.json')) {
      result.content = { pages: [{ componentsTree: [
        { componentName: 'TextField', props: { fieldId: 'textField_name', label: 'Customer' } },
        { componentName: 'NumberField', props: { fieldId: 'numberField_total', label: 'Total' } },
      ] }] };
    } else if (route.endsWith('saveFormData.json')) {
      writes++;
      persisted = JSON.parse(new URLSearchParams(body).get('formDataJson'));
      result = scenario === 'conflicting-ids'
        ? { success: true, formInstId: 'FINST-A', content: { formInstId: 'FINST-B' } }
        : { success: true, content: 'FINST-NEW' };
    } else if (route.endsWith('getFormDataById.json')) {
      readbacks++;
      result.content = { formInstId: 'FINST-NEW', modelUuid: scenario === 'foreign' ? 'FORM-OTHER' : 'FORM-TEST',
        formData: scenario === 'empty' ? {} : { ...persisted, numberField_total: '0' } };
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const result = await invoke(`http://127.0.0.1:${server.address().port}`, workspace,
      scenario === 'preflight' ? { Customer: 'do-not-echo', numberField_total: '0' } : { textField_name: 'do-not-echo', numberField_total: 0 });
    if (scenario === 'verified') {
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ formInstId: 'FINST-NEW', readbackVerified: true });
    } else {
      expect(result.code).toBe(1);
      const start = result.stderr.indexOf('{\n  "success"');
      expect(start).toBeGreaterThanOrEqual(0);
      const payload = JSON.parse(result.stderr.slice(start));
      const errorCode = scenario === 'preflight' ? 'DATA_WRITE_PREFLIGHT_FAILED'
        : scenario === 'empty' ? 'DATA_WRITE_READBACK_MISMATCH' : 'DATA_WRITE_READBACK_UNVERIFIED';
      expect(payload.errorCode).toBe(errorCode);
      expect(JSON.stringify(payload)).not.toContain('do-not-echo');
      expect(JSON.stringify(payload)).not.toContain('test-only-access');
      if (scenario === 'preflight') {
        expect(payload.details.issues).toHaveLength(2);
        expect(payload.details.sideEffectState).toBe('none');
      } else {
        expect(payload.details).toMatchObject({ mutationAccepted: true, retrySafe: false, readbackVerified: false });
        expect(payload.details.partial).toMatchObject(scenario === 'conflicting-ids'
          ? { formInstId: null, candidateIds: ['FINST-A', 'FINST-B'] } : { formInstId: 'FINST-NEW' });
      }
    }
    expect(writes).toBe(scenario === 'preflight' ? 0 : 1);
    expect(readbacks).toBe(['preflight', 'conflicting-ids'].includes(scenario) ? 0 : 1);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}, 30000);

test('CLI starts a process, changes a same-title association and clears it on the same instance', async () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-process-verify-'));
  const source = { appType: 'APP_SOURCE', formUuid: 'FORM-SOURCE', formType: 'receipt' };
  const writes = [];
  let current;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) {body += chunk;}
    const endpoint = req.url.split('?')[0].split('/').pop();
    let content;
    if (endpoint === 'getFormNavigationListByOrder.json') {
      content = [{ formUuid: 'FORM-TEST', title: 'Verification', formType: 'process' }];
    } else if (endpoint === 'getBindingByFormUuid.json') {
      content = { formUuid: 'FORM-TEST', procCode: 'PROC' };
    } else if (endpoint === 'getFormSchema.json') {
      content = { pages: [{ componentsTree: [{ componentName: 'AssociationFormField',
        props: { fieldId: 'supplier', multiple: false, associationForm: source } }] }] };
    } else if (endpoint === 'startInstance.json' || endpoint === 'updateInstance.json') {
      const params = new URLSearchParams(body);
      const create = endpoint === 'startInstance.json';
      current = JSON.parse(params.get(create ? 'formDataJson' : 'updateFormDataJson')).supplier;
      writes.push([endpoint, params.get('processInstanceId'), current.map(item => item.instanceId)]);
      content = create ? 'INSTANCE' : null;
    } else if (endpoint === 'getInstanceById.json') {
      content = { processInstanceId: 'INSTANCE', formUuid: 'FORM-TEST', processCode: 'PROC',
        data: { supplier_id: JSON.stringify(JSON.stringify(current)) } };
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ success: content !== undefined, content }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const id of ['A', 'B', null]) {
      const command = id === 'A'
        ? ['create', 'process', 'APP_TEST', 'FORM-TEST', '--process-code', 'PROC']
        : ['update', 'process', 'APP_TEST', '--form-uuid', 'FORM-TEST', '--process-inst-id', 'INSTANCE'];
      const supplier = id ? [{ ...source, title: 'same name', instanceId: id }] : [];
      const result = await invoke(`http://127.0.0.1:${server.address().port}`, workspace, { supplier }, command);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ processInstanceId: 'INSTANCE', readbackVerified: true,
        verification: { verifiedFields: ['supplier'] } });
    }
    expect(writes).toEqual([
      ['startInstance.json', null, ['A']], ['updateInstance.json', 'INSTANCE', ['B']], ['updateInstance.json', 'INSTANCE', []],
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}, 60000);
