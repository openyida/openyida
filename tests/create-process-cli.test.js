'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const BIN = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');
const execFileAsync = promisify(execFile);
const APP = 'APP_TEST';
const FORM = 'FORM-LEAVE';
const PROCESS = 'TPROC-LEAVE';
const TITLE = '请假申请';

async function invoke(baseUrl, cwd, args) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^OPENYIDA_|QWENWORK|QODER|MULE|AGENT_PLATFORM|__CFBundleIdentifier/.test(key)));
  Object.assign(env, {
    OPENYIDA_AUTH_MODE: 'token', OPENYIDA_ACCESS_TOKEN: 'test-only-access',
    OPENYIDA_AUTH_DIR: path.join(cwd, 'auth'), OPENYIDA_ENDPOINT: baseUrl,
    OPENYIDA_TOKEN_CORP_ID: 'ding-test', OPENYIDA_TOKEN_USER_ID: 'user-test',
    OPENYIDA_LANG: 'en', OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_SKIP_UPDATE_CHECK: '1', NO_COLOR: '1',
  });
  const { stdout } = await execFileAsync(process.execPath, [BIN, ...args, '--json'],
    { cwd, env, encoding: 'utf8', timeout: 15000 });
  return JSON.parse(stdout);
}

test.each([false, true])('creates one leave process form and publishes both versions (acknowledged draft: %s)', async acknowledgedDraft => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-create-process-cli-'));
  const writeJson = (name, value) => {
    const file = path.join(workspace, name);
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const fields = writeJson('fields.json', [{ type: 'TextField', label: '请假事由' }]);
  const definition = writeJson('process.json', { nodes: [
    { type: 'approval', name: '直属主管审批', approver: { type: 'directLeader' } },
  ] });
  const requests = [];
  const drafts = new Map();
  let formType, schema, published, instance;
  let icon = '';
  let view = { staticConfig: { columnFilter: ['all'], buttonList: [{ code: 'detail' }] },
    defaultConfig: { showFields: ['processInstanceTitle', 'createTime'] } };

  const routes = {
    'getFormNavigationListByOrder.json': () => formType ? [{ id: 1, appType: APP, navUuid: FORM, formUuid: FORM,
      parentNavUuid: 'NAV-ROOT', parentId: 0, navType: 'PAGE', icon, formType, title: { zh_CN: TITLE, type: 'i18n' },
      hidden: 'n', mobileHidden: 'n', formStatus: 'ONLINE', relateFormUuid: FORM }] : [],
    'saveFormSchemaInfo.json': ({ params }) => {
      expect(formType).toBeUndefined();
      formType = params.get('formType');
      // The native API may create the first workflow draft with the process form.
      if (formType === 'process' && acknowledgedDraft) {
        drafts.set('101', { id: 101, processVersion: 1, status: 'SAVED' });
        return { formUuid: FORM, processCode: PROCESS, processId: 101 };
      }
      return { formUuid: FORM };
    },
    'getFormSchema.json': () => schema || { gmtModified: 100 },
    'saveFormSchema.json': ({ params }) => { schema = { ...JSON.parse(params.get('content')), gmtModified: 101 }; },
    'updateFormNavigation.json': ({ params }) => { icon = params.get('icon'); },
    'getFormSchemaInfo.json': () => ({ multiViewInfos: [{ viewUuid: 'VIEW-LEAVE', viewType: 'table', name: '{}', status: '{}' }] }),
    'getViewConfig.json': () => ({ ...view, viewUuid: 'VIEW-LEAVE' }),
    'getDataViewPanel.json': () => ({ componentValueVoList: [
      { id: 'processInstanceTitle', componentName: 'TextField', supportVisible: true, showTerm: 'y', showOrder: 0 },
      { id: 'createTime', componentName: 'DateField', supportVisible: true, showTerm: 'y', showOrder: 1 },
    ] }),
    'updateConfig.json': ({ params }) => {
      view = { staticConfig: JSON.parse(params.get('staticConfig')), defaultConfig: JSON.parse(params.get('defaultConfig')) };
    },
    'getBindingByFormUuid.json': () => ({ appType: APP, formUuid: FORM, procCode: formType === 'process' ? PROCESS : '' }),
    'pageProcessVersion.json': ({ query }) => ({ data: query.get('status') === 'PUBLISHED'
      ? (published ? [published] : []) : [...drafts.values()].filter(draft => draft.status === 'SAVED') }),
    'newDraftProcess.json': ({ params }) => {
      const processVersion = Number(params.get('processVersion'));
      const processId = 100 + processVersion;
      drafts.set(String(processId), { id: processId, processVersion, status: 'SAVED' });
      return { processId, processVersion };
    },
    'saveProcessById.json': ({ params }) => { drafts.get(params.get('processId')).view = JSON.parse(params.get('viewJson')); },
    'publishProcessById.json': ({ params }) => {
      published = drafts.get(params.get('processId'));
      published.status = 'PUBLISHED';
    },
    'getProcessById.json': ({ query }) => drafts.get(query.get('processId')).view,
    'startInstance.json': ({ params }) => {
      instance = { processInstanceId: 'INST-LEAVE', formUuid: FORM, processCode: PROCESS,
        version: published.processVersion, data: JSON.parse(params.get('formDataJson')) };
      return instance.processInstanceId;
    },
    'getInstanceById.json': () => instance,
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) { body += chunk; }
    const url = new URL(req.url, 'http://127.0.0.1');
    const endpoint = url.pathname.split('/').pop();
    const params = new URLSearchParams(body);
    requests.push({ endpoint, params });
    res.setHeader('Content-Type', 'application/json');
    try {
      const route = routes[endpoint];
      if (!route) { throw new Error(`Unexpected endpoint: ${endpoint}`); }
      res.end(JSON.stringify({ success: true, content: route({ query: url.searchParams, params }) ?? {} }));
    } catch (error) {
      res.end(JSON.stringify({ success: false, errorMsg: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const run = args => invoke(`http://127.0.0.1:${server.address().port}`, workspace, args);
  try {
    const temporary = await run(['create-process', APP, TITLE, fields, '--seed-template']);
    expect(temporary).toMatchObject({ formUuid: FORM, processCode: PROCESS, processVersion: 1, platformViewVerified: true });
    const records = writeJson('records.json', [{ [temporary.fields[0].fieldId]: '示例年假' }]);
    const seed = await run(['data', 'seed', 'process', APP, FORM, '--process-code', PROCESS,
      '--expect-form-name', TITLE, '--records-file', records]);
    expect(seed).toMatchObject({ completed: 1, readbackVerified: true });
    expect(instance.version).toBe(1);
    const final = await run(['configure-process', APP, FORM, definition, PROCESS, '--replace']);
    expect(final).toMatchObject({ formUuid: FORM, processCode: PROCESS, processVersion: 2, platformViewVerified: true });

    const lifecycle = requests.filter(({ endpoint }) => ['saveFormSchemaInfo.json', 'switchFormType.json',
      'publishProcessById.json', 'startInstance.json', 'newDraftProcess.json'].includes(endpoint));
    expect(lifecycle.map(({ endpoint }) => endpoint)).toEqual([
      'saveFormSchemaInfo.json', ...(acknowledgedDraft ? [] : ['newDraftProcess.json']),
      'publishProcessById.json', 'startInstance.json', 'newDraftProcess.json', 'publishProcessById.json',
    ]);
    expect(lifecycle[0].params.get('formType')).toBe('process');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}, 30000);
