'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(() => ({
    auth_mode: 'token',
    auth_source: 'token',
    corp_id: 'corp-1',
    user_id: 'user-1',
    base_url: 'https://example.com',
  })),
  triggerLogin: jest.fn(),
  httpGet: jest.fn(),
  requestWithAutoLogin: jest.fn((request, auth) => request(auth)),
  resolveBaseUrl: jest.fn(() => 'https://example.com'),
}));

jest.mock('../lib/app/form-navigation', () => ({
  fetchFormPageList: jest.fn(),
  resolveLocalizedText: jest.fn((value, fallback = '') => {
    if (!value) { return fallback; }
    if (typeof value === 'string') { return value; }
    return value.zh_CN || value.en_US || fallback;
  }),
}));

jest.mock('../lib/integration/integration-node-ids', () => {
  let counter = 0;
  return {
    generateNodeId: jest.fn(() => `node-${++counter}`),
    generateRuleGroupId: jest.fn(() => 'group-fixed'),
    generateRuleItemId: jest.fn(() => 'item-fixed'),
    generateDataRuleId: jest.fn(() => 'rule-fixed'),
    generateButtonUuid: jest.fn(() => 'button-fixed'),
  };
});

jest.mock('../lib/integration/integration-api', () => ({
  getFormSchema: jest.fn(),
  createLogicflow: jest.fn(),
  saveProcess: jest.fn(),
}));
jest.mock('../lib/integration/integration-readback', () => ({
  verifyLogicflowFinalState: jest.fn(),
  verifyDataDeleteVersion: jest.fn(),
  verifyCustomButtonVersion: jest.fn(),
  projectAddDataAssignments: jest.fn(() => []),
  projectConnectorAssignments: jest.fn(() => []),
  projectSystemTokenBindings: jest.fn(() => []),
}));
jest.mock('../lib/integration/integration-connector-schema', () => ({
  resolveConnectorActionSchema: jest.fn(),
  validateConnectorAssignmentsAgainstSchema: jest.fn(),
}));
jest.mock('../lib/connector/yida-system-token', () => {
  const actual = jest.requireActual('../lib/connector/yida-system-token');
  return { ...actual, resolveYidaSystemToken: jest.fn() };
});

const { httpGet } = require('../lib/core/utils');
const { fetchFormPageList } = require('../lib/app/form-navigation');
const integrationApi = require('../lib/integration/integration-api');
const integrationReadback = require('../lib/integration/integration-readback');
const connectorSchema = require('../lib/integration/integration-connector-schema');
const systemToken = require('../lib/connector/yida-system-token');
const { run } = require('../lib/integration/integration-create');
const { loadIntegrationScenarios } = require('../scripts/eval/integration-contract/scenario-loader');
const { deleteFixture } = require('./helpers/integration-delete-fixture');

describe('integration create command', () => {
  let logSpy;
  let exitSpy;
  let tempDirs;

  function writeTempSpec(spec) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-integration-create-'));
    const file = path.join(dir, 'spec.json');
    fs.writeFileSync(file, JSON.stringify(spec), 'utf8');
    tempDirs.push(dir);
    return file;
  }

  beforeEach(() => {
    process.env.YIDA_QUIET = '1';
    jest.clearAllMocks();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('__exit__'); });
    integrationApi.createLogicflow.mockReset();
    integrationApi.getFormSchema.mockReset();
    integrationApi.getFormSchema.mockResolvedValue([]);
    integrationApi.saveProcess.mockReset();
    integrationReadback.verifyDataDeleteVersion.mockReset();
    integrationReadback.verifyCustomButtonVersion.mockReset();
    fetchFormPageList.mockReset();
    integrationReadback.verifyLogicflowFinalState.mockResolvedValue({
      verificationLevel: 'PLATFORM_LIST_EXACT_DETAIL_PRESENT',
      processCode: 'LPROC-TEST',
      status: 'y',
    });
    connectorSchema.resolveConnectorActionSchema.mockResolvedValue({
      inputs: [{ name: 'month', componentName: 'TextField', paramType: 'String' }],
      outputs: [],
      description: 'discovered',
      openDevSchemaType: 'normal',
      verificationLevel: 'PLATFORM_READ_ONLY_DISCOVERY',
    });
    systemToken.resolveYidaSystemToken.mockResolvedValue('secret-system-token');
    tempDirs = [];
  });

  afterEach(() => {
    delete process.env.YIDA_QUIET;
    logSpy.mockRestore();
    exitSpy.mockRestore();
    tempDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  });

  function setupDeletePreflight(targetFormType = 'receipt') {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-TRIGGER', formType: 'receipt', formName: '触发' },
      { formUuid: 'FORM-TARGET', formType: targetFormType, formName: '目标' },
    ]);
    integrationApi.getFormSchema.mockResolvedValue([{ componentName: 'TextField', props: { fieldId: 'textField_batch' } }]);
  }

  test.each([
    ['unfiltered', (nodes) => { nodes[0].filterType = 'all'; nodes[0].conditions = []; }, 'receipt'],
    ['unknown field', (nodes) => { nodes[0].conditions[0].fieldId = 'textField_unknown'; }, 'receipt'],
    ['empty value', (nodes) => { nodes[0].conditions[0].value = ''; }, 'receipt'],
    ['unknown operator', (nodes) => { nodes[0].conditions[0].opCode = 'Unknown'; }, 'receipt'],
    ['batch without a limit', (nodes) => { delete nodes[0].quantity; }, 'receipt'],
    ['cross app', (nodes) => { nodes[0].appType = 'APP-OTHER'; }, 'receipt'],
    ['wrong source order', (nodes) => { nodes.reverse(); }, 'receipt'],
    ['process form', () => {}, 'process'],
  ])('rejects deletion before any remote write: %s', async (_name, edit, formType) => {
    setupDeletePreflight(formType);
    const spec = deleteFixture();
    edit(spec.nodes);
    await expect(run(['APP_TEST', 'FORM-TRIGGER', '删除测试', '--spec', writeTempSpec(spec), '--publish'])).rejects.toThrow();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('checks the exact delete draft before publishing and passes the expected selector to published readback', async () => {
    setupDeletePreflight();
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    const options = ['APP_TEST', 'FORM-TRIGGER', '删除测试', '--spec', writeTempSpec(deleteFixture()), '--publish'];
    await run(options);
    expect(integrationReadback.verifyDataDeleteVersion).toHaveBeenCalledWith(expect.any(Object),
      { appType: 'APP_TEST', formUuid: 'FORM-TRIGGER', processCode: 'LPROC-TEST' }, 'SAVED',
      [expect.objectContaining({ formUuid: 'FORM-TARGET', quantity: 2 })]);
    expect(integrationReadback.verifyDataDeleteVersion.mock.invocationCallOrder[0])
      .toBeLessThan(integrationApi.saveProcess.mock.invocationCallOrder[1]);
    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object),
      expect.objectContaining({ expectedDataDeletes: [expect.objectContaining({ formUuid: 'FORM-TARGET', quantity: 2 })] }));
  });

  test('keeps an unverifiable delete draft disabled', async () => {
    setupDeletePreflight();
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    integrationReadback.verifyDataDeleteVersion.mockRejectedValue(new Error('draft differs'));
    await expect(run(['APP_TEST', 'FORM-TRIGGER', '删除测试', '--spec', writeTempSpec(deleteFixture()), '--publish']))
      .rejects.toMatchObject({ code: 'INTEGRATION_DRAFT_DATA_DELETE_UNVERIFIED', details: { processCode: 'LPROC-TEST', published: false } });
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    expect(integrationApi.saveProcess.mock.calls[0][1]).toMatchObject({ isOnline: false, oneShot: true });
  });

  test.each([
    [[], true, true, 'WORKFLOW_CYCLE_ENTITLEMENT_REQUIRED'],
    [['LOOP_NODE'], true, true, 'WORKFLOW_CYCLE_ENTITLEMENT_REQUIRED'],
    [['LOOP_NODE', 'ADVANCE_PROC'], false, true, 'WORKFLOW_CYCLE_UNAVAILABLE'],
    [['LOOP_NODE', 'ADVANCE_PROC'], true, false, 'WORKFLOW_CYCLE_NODE_UNAVAILABLE'],
    [['LOOP_NODE', 'ADVANCE_PROC'], null, true, 'WORKFLOW_CYCLE_UNVERIFIED'],
    [['LOOP_NODE', 'ADVANCE_PROC'], true, true, null],
  ])('checks cycle entitlement and available nodes before creating a binding (%#)', async (feature, rollout, allowMessage, code) => {
    httpGet.mockImplementation(async (_baseUrl, url) => {
      if (url.endsWith('/query/simpleProcess/getConfig.json')) {
        return { success: true, content: JSON.stringify({
          componentsList: [{ componentName: 'CycleContainer', isAdvance: true }, { componentName: 'SendMessageNode' }],
          cycleValidComponents: allowMessage ? ['SendMessageNode'] : [],
        }) };
      }
      if (url.endsWith('/query/auth/list.json')) { return { success: true, content: { feature } }; }
      if (url.endsWith('/query/compromiseDing/orgInGray.json')) { return { success: true, content: rollout }; }
      throw new Error('unexpected platform read');
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-A', formType: 'receipt', formName: '循环来源' }]);
    integrationApi.getFormSchema.mockResolvedValue([{ componentName: 'TextField', props: { fieldId: 'textField_reference', label: '编号' } }]);
    const file = writeTempSpec({ events: ['insert'], nodes: [
      { id: 'rows', type: 'dataRetrieve', formUuid: 'FORM-A', retrieveType: 'batch', quantity: 3, filterType: 'all' },
      { id: 'loop', type: 'cycle', source: 'rows', nodes: [
        { id: 'notify', type: 'sendMessage', receivers: ['user-1'], content: 'Review the record' },
      ] },
    ] });
    const result = run(['APP_TEST', 'FORM-A', '循环通知', '--spec', file]);
    if (code) {
      await expect(result).rejects.toMatchObject({ code, details: {
        remoteWrites: 0,
        ...(code === 'WORKFLOW_CYCLE_ENTITLEMENT_REQUIRED' && { upgradeUrl: 'https://www.aliwork.com/pricing' }),
      } });
      expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
      expect(integrationApi.saveProcess).not.toHaveBeenCalled();
    } else {
      await result;
      expect(integrationApi.createLogicflow).toHaveBeenCalledTimes(1);
      expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    }
    const preflightCalls = httpGet.mock.calls.filter(([, url]) =>
      ['/query/simpleProcess/getConfig.json', '/query/auth/list.json', '/query/compromiseDing/orgInGray.json']
        .some(endpoint => url.endsWith(endpoint)));
    expect(preflightCalls).toHaveLength(3);
    expect(preflightCalls.every(([, , , options]) => options?.silentStatus === true)).toBe(true);
  });

  test.each([
    [':processVar', 'numberField_minStock', 'processVar', 'processVar', 'numberField_minStock'],
    ['', 'numberField_minStock', 'literal', 'value', 'numberField_minStock'],
    [':literal', '0', 'literal', 'value', 0],
  ])('saves trigger RHS %s %s with matching runtime and designer semantics', async (suffix, rhs, valueType, extValue, expectedValue) => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST', 'FORM-A', '库存不足通知', '--receivers', 'user-1',
      '--events', 'insert,update',
      '--trigger-condition', `numberField_stock:当前库存:LessThan:${rhs}:NumberField${suffix}`,
    ]);

    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    const saved = integrationApi.saveProcess.mock.calls[0][1];
    const runtime = saved.processJson.nodes.find(node => node.type === 'trigger').props.inputs;
    const designer = saved.viewJson.schema.children.find(node => node.componentName === 'StartNode').props.start;
    const expectedRule = {
      id: 'numberField_stock', componentType: 'NumberField', opCode: 'LessThan',
      value: expectedValue, ruleValue: expectedValue, valueType, extValue,
    };
    expect(runtime.conditions.rules).toEqual([expect.objectContaining(expectedRule)]);
    expect(designer.conditions.rules).toEqual([expect.objectContaining(expectedRule)]);
    expect(designer.dataFilterType).toBe('byRule');
  });

  test('rejects malformed message roles before authentication or remote writes', async () => {
    const specPath = writeTempSpec({ nodes: [{ type: 'sendMessage', content: 'test', toRoles: [{}] }] });
    await expect(run(['APP_TEST', 'FORM-A', 'invalid role', '--spec', specPath]))
      .rejects.toMatchObject({ code: 'INTEGRATION_SPEC_INVALID' });
    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    ['form events', { events: ['insert'] }, []],
    ['schedule', { schedule: { startDate: '2030-10-20 09:30:00' } }, []],
    ['changed fields', { changedFields: ['textField_state'] }, []],
    ['CLI events', {}, ['--events', 'insert']],
    ['CLI approval', {}, ['--approval-actions', 'agree']],
    ['CLI recursive trigger', {}, ['--trigger-recursively']],
  ])('rejects manual trigger conflict before remote writes: %s', async (_name, conflict, flags) => {
    const specPath = writeTempSpec({ trigger: { type: 'customButton' }, nodes: [{ type: 'getSelf' }], ...conflict });
    await expect(run(['APP_TEST', 'FORM-A', 'manual', '--spec', specPath, ...flags])).rejects.toMatchObject({
      details: { remoteWrites: 0 },
    });
    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([undefined, 'process'])('rejects unverified or nonordinary form: %s', async (formType) => {
    fetchFormPageList.mockResolvedValue(formType ? [{ formUuid: 'FORM-A', formType }] : []);
    const specPath = writeTempSpec({ trigger: { type: 'customButton' }, nodes: [{ type: 'getSelf' }] });
    await expect(run(['APP_TEST', 'FORM-A', 'manual', '--spec', specPath])).rejects.toMatchObject({
      code: 'INTEGRATION_CUSTOM_BUTTON_FORM_INVALID', details: { remoteWrites: 0 },
    });
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('creates type 6 and verifies the compiled start node before publishing', async () => {
    fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-A', formType: 'receipt' }]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-MANUAL');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    const specPath = writeTempSpec({ trigger: { type: 'customButton' }, nodes: [{ type: 'getSelf' }] });
    integrationReadback.verifyCustomButtonVersion.mockResolvedValue({ processId: '50', processVersion: 1 });
    await run(['APP_TEST', 'FORM-A', 'manual', '--spec', specPath, '--publish']);
    expect(integrationApi.createLogicflow).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ type: '6', oneShot: true }));
    const saved = integrationApi.saveProcess.mock.calls[0][1];
    const startId = saved.viewJson.schema.children[0].id;
    expect(saved.processJson.nodes[0]).toMatchObject({ nodeId: startId, props: { triggerType: 'FormActionEvent', inputs: { formUuid: 'FORM-A' } } });
    expect(saved.processJson.nodes[0].props.inputs).toEqual({ formUuid: 'FORM-A' });
    expect(saved.viewJson.schema.children[0].props.start).toEqual({ triggerType: 'FormActionEvent', formUuid: 'FORM-A' });
    expect(saved.processJson.nodes[1].props.condition.rules).toMatchObject([
      { id: 'form_inst_id', value: '__masterdata_form_inst_id', valueType: 'processVar' },
    ]);
    expect(integrationReadback.verifyCustomButtonVersion).toHaveBeenCalledWith(expect.any(Object),
      { appType: 'APP_TEST', formUuid: 'FORM-A', processCode: 'LPROC-MANUAL' }, 'SAVED', startId);
    expect(integrationReadback.verifyCustomButtonVersion.mock.invocationCallOrder[0])
      .toBeLessThan(integrationApi.saveProcess.mock.invocationCallOrder[1]);
    expect(integrationApi.saveProcess.mock.calls.map(call => [call[1].isOnline, call[1].oneShot])).toEqual([[false, true], [true, true]]);
    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object),
      expect.objectContaining({ expectedStatus: 'y', expectedCustomButton: startId }));
    expect(JSON.parse(logSpy.mock.calls.at(-1)[0])).toMatchObject({ triggerType: 'customButton', formEventTypes: [] });
  });

  test('retains the original flow and stage when the manual publish response is lost', async () => {
    fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-A', formType: 'receipt' }]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-MANUAL');
    integrationApi.saveProcess.mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(new Error('connection lost'));
    integrationReadback.verifyCustomButtonVersion.mockResolvedValue({ processId: '50', processVersion: 1 });
    const specPath = writeTempSpec({ trigger: { type: 'customButton' }, nodes: [{ type: 'getSelf' }] });
    await expect(run(['APP_TEST', 'FORM-A', 'manual', '--spec', specPath, '--publish'])).rejects.toMatchObject({
      code: 'INTEGRATION_CUSTOM_BUTTON_WRITE_UNVERIFIED',
      details: { processCode: 'LPROC-MANUAL', stage: 'publish', writeOutcome: 'unverified', retryable: false },
    });
    expect(integrationApi.createLogicflow).toHaveBeenCalledTimes(1);
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(2);
    expect(integrationReadback.verifyLogicflowFinalState).not.toHaveBeenCalled();
  });

  test('stops before publishing when the manual draft is unverified', async () => {
    fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-A', formType: 'receipt' }]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-MANUAL');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    integrationReadback.verifyCustomButtonVersion.mockRejectedValue(new Error('different version'));
    const specPath = writeTempSpec({ trigger: { type: 'customButton' }, nodes: [{ type: 'getSelf' }] });
    await expect(run(['APP_TEST', 'FORM-A', 'manual', '--spec', specPath, '--publish'])).rejects.toMatchObject({
      code: 'INTEGRATION_DRAFT_CUSTOM_BUTTON_UNVERIFIED', details: { processCode: 'LPROC-MANUAL', published: false },
    });
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
  });

  test('asks for a repeating timer end condition before authentication or remote operations', async () => {
    const specPath = writeTempSpec({
      schedule: { startDate: '2026-10-20 09:30:00', repeat: 'DAILY' },
      nodes: [{ type: 'sendMessage', content: 'test', receivers: ['user-1'] }],
    });
    await expect(run(['APP_TEST', 'FORM-A', 'timer notice', '--spec', specPath]))
      .rejects.toMatchObject({ code: 'INTEGRATION_SPEC_INVALID', message: expect.stringMatching(/maxCount.*expireDate/) });
    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(require('../lib/core/utils').triggerLogin).not.toHaveBeenCalled();
    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    [{ maxCount: 100 }, { maxCount: 100 }, { overTimeType: 'count', overCount: 100 }],
    [{ expireDate: Date.parse('2036-10-20T09:30:00+08:00') },
      { expireDate: Date.parse('2036-10-20T09:30:00+08:00') },
      { overTimeType: 'time', overTime: Date.parse('2036-10-20T09:30:00+08:00') }],
  ])('creates a scheduled binding and saves the selected end condition: %j', async (end, runtime, designer) => {
    const specPath = writeTempSpec({
      schedule: { startDate: '2026-10-20 09:30:00', repeat: 'DAILY', ...end },
      nodes: [{ type: 'sendMessage', content: 'test', receivers: ['user-1'] }],
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    await run(['APP_TEST', 'FORM-A', 'timer notice', '--spec', specPath]);
    expect(integrationApi.createLogicflow).toHaveBeenCalledWith(expect.any(Object),
      expect.objectContaining({ type: '3' }));
    const saved = integrationApi.saveProcess.mock.calls[0][1];
    expect(saved.processJson.nodes[0].props).toMatchObject({ triggerType: 'TimerEvent', inputs: { end: runtime } });
    expect(saved.viewJson.schema.children[0].props.start).toMatchObject(designer);
  });

  test('publishes role-only notifications with exact role readback requested', async () => {
    const roles = [{ roleCode: 'ROLE-FINANCE', roleName: '财务' }];
    const specPath = writeTempSpec({ nodes: [{ type: 'sendMessage', content: 'test', toRoles: roles }] });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    await run(['APP_TEST', 'FORM-A', 'role notice', '--spec', specPath, '--publish']);
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(2);
    const saved = integrationApi.saveProcess.mock.calls[0][1];
    expect(saved.processJson.nodes.find(node => node.type === 'sendMessage').props.toRoles).toEqual(roles);
    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object),
      expect.objectContaining({ expectedMessageRoles: [{ nodeId: expect.any(String), roles }] }));
  });

  test('preflights the complete spec before creating a remote logic-flow binding', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{ id: 'unsupported', type: 'notADeclaredNode' }],
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'invalid spec',
      '--spec',
      specPath,
    ])).rejects.toThrow(/Unsupported integration spec node type/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    ['sendMessage', {
      events: ['insert'],
      nodes: [
        { id: 'notify', type: 'sendMessage', receivers: ['user-1'], content: 'done' },
        {
          id: 'lookupRow',
          type: 'dataRetrieve',
          originalType: 'sub_table',
          source: 'notify',
          subSourceId: 'tableField_history',
          conditions: [{ fieldId: 'textField_dealer_code', value: 'x', valueType: 'literal' }],
        },
      ],
    }, /getSelf or dataRetrieve/],
    ['a downstream node', {
      events: ['insert'],
      nodes: [
        {
          id: 'lookupRow',
          type: 'dataRetrieve',
          originalType: 'sub_table',
          source: 'school',
          subSourceId: 'tableField_history',
          conditions: [{ fieldId: 'textField_dealer_code', value: 'x', valueType: 'literal' }],
        },
        {
          id: 'school',
          type: 'dataRetrieve',
          formUuid: 'FORM-SCHOOL',
          conditions: [{ fieldId: 'serialNumberField_code', value: 'x', valueType: 'literal' }],
        },
      ],
    }, /upstream node/],
    ['an unknown alias', {
      events: ['insert'],
      nodes: [{
        id: 'lookupRow',
        type: 'dataRetrieve',
        originalType: 'sub_table',
        source: 'missing',
        subSourceId: 'tableField_history',
        conditions: [{ fieldId: 'textField_dealer_code', value: 'x', valueType: 'literal' }],
      }],
    }, /Unknown integration spec node alias/],
    ['a conditional branch node after the route', {
      events: ['insert'],
      nodes: [
        {
          type: 'route',
          branches: [
            {
              conditions: [{ fieldId: 'textField_a', opCode: 'ExistValue' }],
              nodes: [{
                id: 'school',
                type: 'dataRetrieve',
                formUuid: 'FORM-SCHOOL',
                conditions: [{ fieldId: 'serialNumberField_code', value: 'x', valueType: 'literal' }],
              }],
            },
            {
              default: true,
              nodes: [{ type: 'sendMessage', receivers: ['user-1'], content: 'other' }],
            },
          ],
        },
        {
          id: 'lookupRow',
          type: 'dataRetrieve',
          originalType: 'sub_table',
          source: 'school',
          subSourceId: 'tableField_history',
          conditions: [{ fieldId: 'textField_dealer_code', value: 'x', valueType: 'literal' }],
        },
      ],
    }, /upstream node/],
    ['a mismatched parentFormUuid', {
      events: ['insert'],
      nodes: [
        {
          id: 'school',
          type: 'dataRetrieve',
          formUuid: 'FORM-A',
          conditions: [{ fieldId: 'serialNumberField_code', value: 'x', valueType: 'literal' }],
        },
        {
          type: 'dataCreate',
          insertType: 'sub_table',
          source: 'school',
          subFormUuid: 'tableField_history',
          parentFormUuid: 'FORM-B',
          assignments: [{ column: 'textField_dealer_code', valueType: 'literal', value: 'D-1' }],
        },
      ],
    }, /parentFormUuid must match the source form/],
  ])('rejects sub_table source %s before any remote write', async (_label, spec, message) => {
    const specPath = writeTempSpec(spec);

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'invalid sub table source',
      '--spec',
      specPath,
    ])).rejects.toThrow(message);

    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects dangling designer source node IDs before any remote write', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [
        {
          id: 'lookup',
          type: 'dataRetrieve',
          formUuid: 'FORM-B',
          conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
        },
        {
          id: 'update',
          type: 'dataUpdate',
          source: 'lookup',
          assignments: [{
            column: 'numberField_total',
            valueType: 'column',
            value: '${lookup}.numberField_total+1',
            __source: '#{node_typo//numberField_total}+1',
          }],
        },
      ],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-B', formName: 'B普通表单', formType: 'receipt' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'dangling designer source',
      '--spec',
      specPath,
    ])).rejects.toThrow(/Unknown integration spec node alias: node_typo/);

    expect(integrationApi.getFormSchema).toHaveBeenCalledWith(expect.any(Object), { appType: 'APP_TEST', formUuid: 'FORM-B' });
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('requires --replace for process-code full replacement before auth or remote writes', async () => {
    const coreUtils = require('../lib/core/utils');

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'unsafe replacement',
      '--process-code',
      'LPROC-EXISTING',
    ])).rejects.toMatchObject({
      code: 'INTEGRATION_FULL_REPLACEMENT_REQUIRES_REPLACE',
    });

    expect(coreUtils.loadAuthData).not.toHaveBeenCalled();
    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('allows an explicitly confirmed process-code full replacement without creating a binding', async () => {
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'confirmed replacement',
      '--process-code',
      'LPROC-EXISTING',
      '--replace',
    ]);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    expect(integrationApi.saveProcess.mock.calls[0][1]).toMatchObject({
      appType: 'APP_TEST',
      formUuid: 'FORM-A',
      processCode: 'LPROC-EXISTING',
      isOnline: false,
    });
  });

  test.each([
    ['ASCII', 'x'.repeat(31)],
    ['Unicode code points', '😀'.repeat(31)],
  ])('rejects %s logic-flow names over 30 characters before auth or remote writes', async (_label, flowName) => {
    const coreUtils = require('../lib/core/utils');

    await expect(run([
      'APP_TEST',
      'FORM-A',
      flowName,
    ])).rejects.toThrow(/30/);

    expect(coreUtils.loadAuthData).not.toHaveBeenCalled();
    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    ['ASCII', 'x'.repeat(30)],
    ['Unicode code points', '😀'.repeat(30)],
  ])('accepts %s logic-flow names at the 30-character boundary', async (_label, flowName) => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run(['APP_TEST', 'FORM-A', flowName]);

    expect(integrationApi.createLogicflow).toHaveBeenCalledTimes(1);
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
  });

  test('fails closed when add-data target metadata cannot be verified', async () => {
    fetchFormPageList.mockRejectedValue(new Error('navigation unavailable'));
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.getFormSchema.mockResolvedValue([
      { componentName: 'TextField', props: { fieldId: 'textField_b', label: 'B' } },
    ]);
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'unverified target',
      '--add-data-form-uuid',
      'FORM-UNKNOWN',
      '--add-data-assignment',
      'textField_b:literal:value',
    ])).rejects.toThrow(/目标表单信息/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('fails closed when an add-data target schema cannot be loaded', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-RECEIPT', formName: 'B普通表单', formType: 'receipt' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.getFormSchema.mockRejectedValue(new Error('schema unavailable'));
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'schema guard',
      '--add-data-form-uuid',
      'FORM-RECEIPT',
      '--add-data-assignment',
      'textField_b:literal:value',
    ])).rejects.toThrow(/Schema/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('applies ordinary-form target validation to spec dataCreate nodes', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        id: 'create',
        type: 'dataCreate',
        formUuid: 'FORM-PROCESS',
        assignments: [{ column: 'textField_b', valueType: 'literal', value: 'value' }],
      }],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'B流程表单', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'spec target guard',
      '--spec',
      specPath,
    ])).rejects.toThrow('__exit__');

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
    const printed = JSON.parse(logSpy.mock.calls[0][0]);
    expect(printed).toMatchObject({
      success: false,
      code: 'ADD_DATA_TARGET_IS_PROCESS_FORM',
      targetFormUuid: 'FORM-PROCESS',
    });
  });

  test('allows sub-table retrieve/create under a verified process-form source', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [
        {
          id: 'approval',
          type: 'dataRetrieve',
          formUuid: 'FORM-PROCESS',
          conditions: [{ fieldId: 'pid', valueType: 'literal', value: 'PROC-1' }],
        },
        {
          id: 'detail',
          type: 'dataRetrieve',
          originalType: 'sub_table',
          source: 'approval',
          subSourceId: 'tableField_detail',
          conditions: [{ fieldId: 'textField_item', valueType: 'literal', value: 'A' }],
        },
        {
          id: 'appendDetail',
          type: 'dataCreate',
          insertType: 'sub_table',
          source: 'approval',
          subFormUuid: 'tableField_detail',
          assignments: [{ column: 'textField_item', valueType: 'literal', value: 'B' }],
        },
      ],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: '采购审批', formType: 'process' },
    ]);
    integrationApi.getFormSchema.mockResolvedValue([
      { componentName: 'TableField', props: { fieldId: 'tableField_detail', label: { zh_CN: '采购明细' } } },
      { componentName: 'TextField', props: { fieldId: 'textField_item', label: { zh_CN: '物品' }, parentId: 'tableField_detail' } },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-PROCESS-SUB-TABLE');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run(['APP_TEST', 'FORM-A', '流程子表组合', '--spec', specPath]);

    expect(integrationApi.createLogicflow).toHaveBeenCalledTimes(1);
    expect(integrationApi.getFormSchema).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST', formUuid: 'FORM-PROCESS',
    });
    const saved = integrationApi.saveProcess.mock.calls[0][1];
    const approvalId = saved.processJson.nodes.find((node) => (
      node.type === 'dataRetrieve' && node.props.originalType === 'process_form'
    )).nodeId;
    const detail = saved.processJson.nodes.find((node) => node.props.originalType === 'sub_table');
    const create = saved.processJson.nodes.find((node) => node.props.insertType === 'sub_table');
    const createView = saved.viewJson.schema.children.find((node) => node.id === create.nodeId);
    expect(detail.props).toMatchObject({ sourceId: approvalId, subSourceId: 'tableField_detail' });
    expect(create.props).toMatchObject({ formUuid: approvalId, subFormUuid: 'tableField_detail' });
    expect(createView.props.addDataRules.targetItem.formItem).toMatchObject({
      formType: 'process', formUuid: 'FORM-PROCESS', title: '采购审批',
    });
  });

  test.each([
    [
      'half-configured connector',
      ['--connector-id', 'G-CONN-ONLY'],
      /connector-id.*action-id|action-id.*connector-id/i,
    ],
    [
      'unsupported connector mode',
      ['--connector-id', 'G-CONN', '--action-id', 'G-ACT', '--connector-mode', '3'],
      /Unsupported connector mode: 3/,
    ],
    [
      'invalid connector assignment valueType',
      ['--connector-id', 'G-CONN', '--action-id', 'G-ACT', '--connector-assignment', 'subject:unknown:value'],
      /assignment valueType/,
    ],
  ])('rejects %s instead of silently dropping or degrading it', async (_label, flags, errorPattern) => {
    await expect(run([
      'APP_TEST',
      'FORM-A',
      'strict connector',
      ...flags,
    ])).rejects.toThrow(errorPattern);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('fails closed before the first write when connector action schema discovery is unverified', async () => {
    const error = new Error('action schema unavailable');
    error.code = 'INTEGRATION_CONNECTOR_SCHEMA_UNVERIFIED';
    connectorSchema.resolveConnectorActionSchema.mockRejectedValue(error);

    await expect(run([
      'APP_TEST', 'FORM-A', 'unknown connector',
      '--connector-id', 'Http_unknown',
      '--action-id', 'missing-action',
    ])).rejects.toMatchObject({ code: 'INTEGRATION_CONNECTOR_SCHEMA_UNVERIFIED' });

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects caller-authored connector input schema instead of trusting guessed field types', async () => {
    await expect(run([
      'APP_TEST', 'FORM-A', 'unverified connector file',
      '--connector-id', 'Http_unknown',
      '--action-id', 'sync',
      '--connector-inputs', '/not/read/inputs.json',
    ])).rejects.toMatchObject({
      code: 'INTEGRATION_CONNECTOR_SCHEMA_UNVERIFIED',
      details: expect.objectContaining({ remoteWrites: 0 }),
    });

    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects unsupported approval actions before any remote write', async () => {
    await expect(run([
      'APP_TEST',
      'FORM-A',
      'invalid approval action',
      '--events',
      'approval',
      '--approval-actions',
      'magic',
    ])).rejects.toThrow(/Unsupported approval action: magic/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('reports publish failure as a failed command while retaining the saved draft result', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, errorMsg: 'publish unavailable' });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'publish failure',
      '--publish',
    ])).rejects.toThrow(/publish unavailable/);

    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(2);
    expect(JSON.parse(logSpy.mock.calls[0][0])).toMatchObject({
      success: false,
      published: false,
      savedAsDraft: true,
      processCode: 'LPROC-TEST',
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('publishes only after exact list/status and detail-presence readback succeeds', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run(['APP_TEST', 'FORM-A', 'publish verified', '--publish']);

    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST', formUuid: 'FORM-A', processCode: 'LPROC-TEST', expectedStatus: 'y',
    });
    expect(JSON.parse(logSpy.mock.calls[0][0])).toMatchObject({
      success: true,
      published: true,
      controlPlaneVerified: true,
      runtimeVerified: false,
      requiresRuntimeVerification: true,
      verificationLevel: 'PLATFORM_LIST_EXACT_DETAIL_PRESENT',
      verification: { verificationLevel: 'PLATFORM_LIST_EXACT_DETAIL_PRESENT' },
    });
  });

  test('publish write success without exact final-state proof fails closed', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    const error = new Error('status mismatch');
    error.code = 'INTEGRATION_READBACK_STATUS_MISMATCH';
    integrationReadback.verifyLogicflowFinalState.mockRejectedValue(error);

    await expect(run(['APP_TEST', 'FORM-A', 'publish unverified', '--publish']))
      .rejects.toMatchObject({ code: 'INTEGRATION_PUBLISH_READBACK_UNVERIFIED' });

    expect(JSON.parse(logSpy.mock.calls[0][0])).toMatchObject({
      success: false,
      published: null,
      publishRequested: true,
      verificationLevel: 'UNVERIFIED',
    });
  });

  test('rejects process forms as add-data targets before creating a broken flow', async () => {
    fetchFormPageList.mockResolvedValue([
      {
        formUuid: 'FORM-PROCESS',
        formName: 'B流程表单',
        formType: 'process',
      },
    ]);

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'A完成后创建B',
      '--add-data-form-uuid',
      'FORM-PROCESS',
      '--add-data-assignment',
      'textField_b:literal:value',
    ])).rejects.toThrow('__exit__');

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
    const printed = JSON.parse(logSpy.mock.calls[0][0]);
    expect(printed).toMatchObject({
      success: false,
      code: 'ADD_DATA_TARGET_IS_PROCESS_FORM',
    });
    expect(printed.error).toContain('流程表单');
    expect(printed.error).toContain('发起审批');
  });

  test('allows receipt forms as add-data targets and keeps the target form name in viewJson', async () => {
    fetchFormPageList.mockResolvedValue([
      {
        formUuid: 'FORM-RECEIPT',
        formName: 'B普通表单',
        formType: 'receipt',
      },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.getFormSchema.mockResolvedValue([
      {
        componentName: 'TextField',
        props: {
          fieldId: 'textField_b',
          label: { zh_CN: 'B字段' },
        },
      },
    ]);
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'A完成后创建B',
      '--add-data-form-uuid',
      'FORM-RECEIPT',
      '--add-data-assignment',
      'textField_b:literal:value',
    ]);

    expect(integrationApi.createLogicflow).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST',
      formUuid: 'FORM-A',
      flowName: 'A完成后创建B',
      type: '1',
    });
    expect(integrationApi.getFormSchema).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST',
      formUuid: 'FORM-RECEIPT',
    });
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    const savedViewJson = integrationApi.saveProcess.mock.calls[0][1].viewJson;
    const addDataNode = savedViewJson.schema.children.find((node) => node.componentName === 'AddDataNode');
    expect(addDataNode.props.description).toContain('B普通表单');
    expect(addDataNode.props.addDataRules.inputs.childList[0]).toMatchObject({
      fieldId: 'textField_b',
      label: 'B字段',
    });
    const printed = JSON.parse(logSpy.mock.calls[0][0]);
    expect(printed).toMatchObject({
      success: true,
      published: false,
      processCode: 'LPROC-TEST',
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('publishes with the exact non-empty AddData assignment projection', async () => {
    const expectedAddDataAssignments = [
      {
        nodeId: 'node-2',
        assignments: [
          { column: 'textField_b', valueType: 'literal', value: 'value' },
        ],
      },
    ];
    fetchFormPageList.mockResolvedValue([
      {
        formUuid: 'FORM-RECEIPT',
        formName: 'B普通表单',
        formType: 'receipt',
      },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.getFormSchema.mockResolvedValue([
      {
        componentName: 'TextField',
        props: {
          fieldId: 'textField_b',
          label: { zh_CN: 'B字段' },
        },
      },
    ]);
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    integrationReadback.projectAddDataAssignments.mockReturnValueOnce(expectedAddDataAssignments);

    await run([
      'APP_TEST',
      'FORM-A',
      'A完成后创建B并发布',
      '--add-data-form-uuid',
      'FORM-RECEIPT',
      '--add-data-assignment',
      'textField_b:literal:value',
      '--publish',
    ]);

    expect(integrationReadback.projectAddDataAssignments).toHaveBeenCalledWith(expect.any(Object));
    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST',
      formUuid: 'FORM-A',
      processCode: 'LPROC-TEST',
      expectedStatus: 'y',
      expectedAddDataAssignments,
    });
  });

  test('reuses form navigation lookup when add-data and initiate-approval targets are both present', async () => {
    fetchFormPageList.mockResolvedValue([
      {
        formUuid: 'FORM-RECEIPT',
        formName: 'B普通表单',
        formType: 'receipt',
      },
      {
        formUuid: 'FORM-PROCESS',
        formName: 'C流程表单',
        formType: 'process',
      },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.getFormSchema.mockResolvedValue([
      { componentName: 'TextField', props: { fieldId: 'textField_b', label: 'B' } },
    ]);
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'A新增后同步并发起审批',
      '--add-data-form-uuid',
      'FORM-RECEIPT',
      '--add-data-assignment',
      'textField_b:literal:value',
      '--initiate-approval-form-uuid',
      'FORM-PROCESS',
      '--initiate-approval-initiator-user',
      'user-1:Alice',
      '--initiate-approval-assignment',
      'textField_c:processVar:textField_a',
    ]);

    expect(fetchFormPageList).toHaveBeenCalledTimes(1);
    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    expect(saveParams.processJson.nodes.map((node) => node.type)).toEqual([
      'trigger',
      'dataCreate',
      'initiateApproval',
      'finish',
    ]);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('passes HTTP connector metadata into processJson and viewJson', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'HTTP connector flow',
      '--connector-id',
      'Http_2ed1618fdc744a288e5cb52bc02e462f',
      '--action-id',
      'publish_month_qs',
      '--connector-mode',
      '5',
      '--connection-id',
      '28336',
      '--connector-name',
      'Http_2ed1618fdc744a288e5cb52bc02e462f',
      '--connector-display-name',
      '加福加德BI后端',
      '--connector-assignment',
      'month:processVar:textField_month',
    ]);

    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'httpConnector');
    expect(processNode).toMatchObject({
      props: {
        inputs: {
          connectorId: 'Http_2ed1618fdc744a288e5cb52bc02e462f',
          actionId: 'publish_month_qs',
          connectionId: '28336',
          connectorMode: 5,
        },
      },
    });

    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'ConnectorNode');
    expect(viewNode.props.name).toBe('加福加德BI后端');
    expect(viewNode.props.connectorRules).toMatchObject({
      connectorId: 'Http_2ed1618fdc744a288e5cb52bc02e462f',
      actionId: 'publish_month_qs',
      connectionId: '28336',
      connector: {
        connectorName: 'Http_2ed1618fdc744a288e5cb52bc02e462f',
        connectorMode: 5,
        mode: 5,
        displayName: '加福加德BI后端',
      },
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('publishes with an exact ConnectorNode assignment projection', async () => {
    const expectedConnectorAssignments = [{
      nodeId: 'node-2',
      connectorId: 'Http_owned',
      actionId: 'queryUser',
      connectionId: '',
      assignments: [{ path: 'Body.userid', valueType: 'processVar', value: 'textField_owner' }],
    }];
    connectorSchema.resolveConnectorActionSchema.mockResolvedValue({
      inputs: [{
        name: 'Body', paramLocation: 'body', componentName: 'ObjectField',
        childList: [{ name: 'userid', required: true, componentName: 'TextField' }],
      }],
      outputs: [],
      verificationLevel: 'PLATFORM_READ_ONLY_DISCOVERY',
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    integrationReadback.projectConnectorAssignments.mockReturnValueOnce(expectedConnectorAssignments);

    await run([
      'APP_TEST', 'FORM-A', 'connector publish verified',
      '--connector-id', 'Http_owned',
      '--action-id', 'queryUser',
      '--connector-assignment', 'Body.userid:processVar:textField_owner',
      '--publish',
    ]);

    expect(integrationReadback.verifyLogicflowFinalState).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST',
      formUuid: 'FORM-A',
      processCode: 'LPROC-TEST',
      expectedStatus: 'y',
      expectedConnectorAssignments,
    });
    expect(connectorSchema.validateConnectorAssignmentsAgainstSchema).toHaveBeenNthCalledWith(
      1, expect.any(Array), expect.any(Array), { requireRequired: false }
    );
    expect(connectorSchema.validateConnectorAssignmentsAgainstSchema).toHaveBeenNthCalledWith(
      2, expect.any(Array), expect.any(Array)
    );
  });

  test('injects yida systemToken only after trusted action preflight and never prints it', async () => {
    connectorSchema.resolveConnectorActionSchema.mockResolvedValue({
      inputs: [{
        name: 'Body', paramLocation: 'body', componentName: 'ObjectField',
        childList: [{ name: 'systemToken', componentName: 'TextField', paramType: 'String' }],
      }],
      outputs: [],
      operation: {
        operationId: 'createData',
        url: '/v1.0/yida/forms/instances',
        inputs: [{
          name: 'Body', paramLocation: 'body',
          childList: [{ name: 'systemToken', componentName: 'TextField' }],
        }],
      },
      connectorTarget: { scheme: 'https', host: 'api.dingtalk.com', baseUrl: '/' },
      verificationLevel: 'PLATFORM_READ_ONLY_DISCOVERY',
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST', 'FORM-A', 'secure yida API flow',
      '--connector-id', 'Http_yida', '--action-id', 'createData',
      '--connector-system-token-app', 'APP_TARGET123',
    ]);

    expect(systemToken.resolveYidaSystemToken).toHaveBeenCalledWith(
      expect.objectContaining({ corpId: 'corp-1' }), 'APP_TARGET123'
    );
    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find(node => node.type === 'httpConnector');
    const body = processNode.props.inputs.assignments.find(item => item.column === 'Body');
    expect(body.valueType).toBe('literal');
    expect(JSON.parse(body.value)).toEqual({ systemToken: 'secret-system-token' });
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('secret-system-token');
    expect(JSON.stringify(logSpy.mock.calls)).toContain('credentialExposed');
  });

  test('rejects explicit systemToken connector assignments before any remote write', async () => {
    await expect(run([
      'APP_TEST', 'FORM-A', 'unsafe yida API flow',
      '--connector-id', 'Http_yida', '--action-id', 'createData',
      '--connector-assignment', 'systemToken:literal:secret',
    ])).rejects.toMatchObject({ code: 'YIDA_SYSTEM_TOKEN_EXPLICIT_VALUE_FORBIDDEN' });

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects untrusted systemToken connector targets before any remote write', async () => {
    connectorSchema.resolveConnectorActionSchema.mockResolvedValue({
      inputs: [{ name: 'systemToken', paramLocation: 'body' }],
      outputs: [],
      operation: {
        url: '/v1.0/yida/forms/instances',
        inputs: [{ name: 'systemToken', paramLocation: 'body' }],
      },
      connectorTarget: { scheme: 'https', host: 'evil.example.com' },
    });

    await expect(run([
      'APP_TEST', 'FORM-A', 'untrusted yida API flow',
      '--connector-id', 'Http_untrusted', '--action-id', 'createData',
      '--connector-system-token-app', 'APP_TARGET123',
    ])).rejects.toMatchObject({ code: 'YIDA_SYSTEM_TOKEN_TARGET_UNTRUSTED' });

    expect(systemToken.resolveYidaSystemToken).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('resolves spec secretBindings and strips the binding metadata before save', async () => {
    connectorSchema.resolveConnectorActionSchema.mockResolvedValue({
      inputs: [{
        name: 'Body', paramLocation: 'body', componentName: 'ObjectField',
        childList: [
          { name: 'systemToken', componentName: 'TextField' },
          { name: 'formUuid', componentName: 'TextField' },
        ],
      }],
      outputs: [],
      operation: {
        url: '/v1.0/yida/forms/instances/search',
        inputs: [{
          name: 'Body', paramLocation: 'body',
          childList: [{ name: 'systemToken' }, { name: 'formUuid' }],
        }],
      },
      connectorTarget: { scheme: 'https', host: 'api.dingtalk.com' },
      verificationLevel: 'PLATFORM_READ_ONLY_DISCOVERY',
    });
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        type: 'connector', connectorId: 'Http_yida', actionId: 'search',
        secretBindings: [{
          target: 'body.systemToken', provider: 'yidaSystemToken', appType: 'APP_TARGET123',
        }],
        assignments: [{ column: 'formUuid', valueType: 'literal', value: 'FORM_TARGET' }],
      }],
    });

    await run(['APP_TEST', 'FORM-A', 'secure spec flow', '--spec', specPath]);

    expect(systemToken.resolveYidaSystemToken).toHaveBeenCalledTimes(1);
    const serializedSave = JSON.stringify(integrationApi.saveProcess.mock.calls[0][1]);
    expect(serializedSave).toContain('secret-system-token');
    expect(serializedSave).not.toContain('secretBindings');
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain('secret-system-token');
  });

  test('infers HTTP connector mode from Http_ connector ids', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'HTTP inferred connector flow',
      '--connector-id',
      'Http_2ed1618fdc744a288e5cb52bc02e462f',
      '--action-id',
      'publish_month_qs',
      '--connection-id',
      '28336',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'httpConnector');
    expect(processNode).toBeTruthy();
    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'ConnectorNode');
    expect(viewNode.props.connectorRules.connector.mode).toBe(5);
    expect(viewNode.props.connectorRules.connector.connectorMode).toBe(5);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('builds a flat HTTP connector without connectionId and keeps mode 5', async () => {
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'HTTP connector no connection',
      '--connector-id',
      'Http_2ed1618fdc744a288e5cb52bc02e462f',
      '--action-id',
      'publish_month_qs',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'httpConnector');
    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'ConnectorNode');
    expect(processNode.props.inputs).toMatchObject({
      connectorMode: 5,
      connection: '',
      connectionId: '',
    });
    expect(viewNode.props.connectorRules).toMatchObject({
      connectionId: '',
      connector: { connectorMode: 5, mode: 5 },
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('creates initiate approval node for process form targets', async () => {
    fetchFormPageList.mockResolvedValue([
      {
        formUuid: 'FORM-PROCESS',
        formName: 'B Process',
        formType: 'process',
      },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'A complete starts B approval',
      '--initiate-approval-form-uuid',
      'FORM-PROCESS',
      '--initiate-approval-initiator-user',
      'user-1:Alice',
      '--initiate-approval-assignment',
      'textField_b:literal:created-by-openyida',
    ]);

    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).toHaveBeenCalledTimes(1);
    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'initiateApproval');
    expect(processNode).toMatchObject({
      type: 'initiateApproval',
      props: {
        formUuid: 'FORM-PROCESS',
        processCode: 'LPROC-TEST',
        appType: 'APP_TEST',
        description: '在 [B Process] 中发起一条审批',
        initiator: {
          type: 'select_user',
          value: JSON.stringify({ id: 'user-1', label: 'Alice', type: 'employee' }),
        },
        assignments: [
          { column: 'textField_b', valueType: 'literal', value: 'created-by-openyida' },
        ],
      },
    });
    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'InitiateApprovalNode');
    expect(viewNode.props).toMatchObject({
      nodeName: 'InitiateApprovalNode',
      signAction: 'one_by_one',
      initiateApprovalRules: {
        formUuid: 'FORM-PROCESS',
        processCode: 'LPROC-TEST',
        appType: 'APP_TEST',
        assignments: [
          {
            column: 'textField_b',
            valueType: 'literal',
            value: 'created-by-openyida',
            required: false,
          },
        ],
      },
    });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  test('fails the declared missing-initiator scenario before any remote write', async () => {
    const scenario = loadIntegrationScenarios().find((item) => item.id === 'integration-initiate-approval');
    expect(scenario.runtimeCases).toContainEqual(expect.objectContaining({
      id: 'missing-initiator-preflight',
      expected: 'validation-error-before-write',
    }));

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'Missing approval initiator',
      '--initiate-approval-form-uuid',
      'FORM-PROCESS',
    ])).rejects.toThrow('__exit__');

    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.getFormSchema).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects structural flags mixed with --spec before auth or remote writes', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{ type: 'sendMessage', receivers: ['user-1'], content: 'done' }],
    });

    await expect(run([
      'APP_TEST', 'FORM-A', 'mixed spec', '--spec', specPath,
      '--initiate-approval-form-uuid', 'FORM-PROCESS',
      '--initiate-approval-initiator-user', 'user-1',
    ])).rejects.toMatchObject({ code: 'INTEGRATION_SPEC_MIXED_STRUCTURAL_FLAGS' });

    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    ['--connector-mode', '5'],
    ['--connection-id', 'connection-1'],
    ['--trigger-condition', 'textField_a:状态:Equal:启用'],
    ['--initiate-approval-initiator-user', 'user-1:Alice'],
    ['--approval-actions', 'agree'],
    ['--approval-node-ids', 'node-1'],
    ['--get-self-field', 'textField_a'],
    ['--get-self-trigger-field', 'textField_a'],
    ['--get-self-query-field', 'textField_b'],
  ])('rejects unsupported %s mixed with --spec before auth or remote writes', async (flag, value) => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{ type: 'sendMessage', receivers: ['user-1'], content: 'done' }],
    });

    await expect(run([
      'APP_TEST', 'FORM-A', 'mixed spec', '--spec', specPath, flag, value,
    ])).rejects.toMatchObject({ code: 'INTEGRATION_SPEC_MIXED_STRUCTURAL_FLAGS' });

    expect(require('../lib/core/utils').loadAuthData).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('hydrates and patches nested spec initiateApproval nodes before the first save', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        type: 'route',
        branches: [{
          id: 'default',
          default: true,
          nodes: [{
            id: 'approval',
            type: 'initiateApproval',
            formUuid: 'FORM-PROCESS',
            initiator: { type: 'current_user' },
            assignments: [{ column: 'textField_title', valueType: 'literal', value: '重大变更审批' }],
          }],
        }],
      }],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: '重大变更审批流程', formType: 'process' },
    ]);
    integrationApi.getFormSchema.mockResolvedValue([
      { componentName: 'TextField', props: { fieldId: 'textField_title', label: '审批标题' } },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run(['APP_TEST', 'FORM-A', 'nested approval spec', '--spec', specPath]);

    const saved = integrationApi.saveProcess.mock.calls[0][1];
    const routeProcess = saved.processJson.nodes.find((node) => node.type === 'route');
    const approvalProcess = routeProcess.childNodes[0].childNodes[0];
    const routeView = saved.viewJson.schema.children.find((node) => node.componentName === 'ConditionContainer');
    const approvalView = routeView.children[0].children[0];
    expect(approvalProcess.props.processCode).toBe('LPROC-TEST');
    expect(approvalProcess.props.formUuid).toBe('FORM-PROCESS');
    expect(approvalView.props.initiateApprovalRules.processCode).toBe('LPROC-TEST');
    expect(integrationApi.getFormSchema).toHaveBeenCalledWith(expect.any(Object), {
      appType: 'APP_TEST', formUuid: 'FORM-PROCESS',
    });
  });

  test('rejects dangling designer source node IDs before any remote write', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [
        {
          id: 'lookup',
          type: 'dataRetrieve',
          formUuid: 'FORM-B',
          conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
        },
        {
          id: 'update',
          type: 'dataUpdate',
          source: 'lookup',
          assignments: [{
            column: 'numberField_total',
            valueType: 'column',
            value: '${lookup}.numberField_total+1',
            __source: '#{node_typo//numberField_total}+1',
          }],
        },
      ],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-B', formName: 'B普通表单', formType: 'receipt' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'dangling designer source',
      '--spec',
      specPath,
    ])).rejects.toThrow(/Unknown integration spec node alias: node_typo/);

    expect(integrationApi.getFormSchema).toHaveBeenCalledWith(expect.any(Object), { appType: 'APP_TEST', formUuid: 'FORM-B' });
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test.each([
    ['process', 'FORM-PROCESS', 'processFinish', 'agree', 'process_form', 'pid', 'proc_inst_id', 'process', '流程实例ID'],
    ['receipt', 'FORM-RECEIPT', 'insert', '', 'form', 'form_inst_id', 'form_inst_id', 'receipt', '表单实例ID'],
  ])('uses source form metadata for simple %s get-self flows', async (
    name, formUuid, event, approvalAction, originalType, queryField, viewQueryField, formType, queryFieldName
  ) => {
    fetchFormPageList.mockResolvedValue([
      { formUuid, formName: `${name} form`, formType },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    const args = ['APP_TEST', formUuid, `${name} get-self`, '--events', event, '--get-self'];
    if (approvalAction) {
      args.push('--approval-actions', approvalAction);
    }
    await run(args);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processDataNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processDataNode.props).toMatchObject({
      originalType,
      condition: { rules: [{ id: queryField, name: queryFieldName }] },
    });
    expect(viewDataNode.props.getData).toMatchObject({
      originalType,
      condition: { rules: [{ id: viewQueryField, name: queryFieldName }] },
      targetItem: { formItem: { formType, title: `${name} form` } },
    });
  });

  test('converts explicit process get-self proc_inst_id override to runtime pid', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'process form', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-PROCESS',
      'explicit proc_inst_id get-self',
      '--events',
      'processFinish',
      '--approval-actions',
      'agree',
      '--get-self',
      '--get-self-query-field',
      'proc_inst_id',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processDataNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processDataNode.props.condition.rules).toMatchObject([
      { id: 'pid', name: '流程实例ID' },
    ]);
    expect(viewDataNode.props.getData.condition.rules).toMatchObject([
      { id: 'proc_inst_id', name: '流程实例ID' },
    ]);
  });

  test('converts explicit process get-self pid override to designer proc_inst_id', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'process form', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-PROCESS',
      'explicit pid get-self',
      '--events',
      'processFinish',
      '--approval-actions',
      'agree',
      '--get-self',
      '--get-self-query-field',
      'pid',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processDataNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processDataNode.props.condition.rules).toMatchObject([
      { id: 'pid', name: '流程实例ID' },
    ]);
    expect(viewDataNode.props.getData.condition.rules).toMatchObject([
      { id: 'proc_inst_id', name: '流程实例ID' },
    ]);
  });

  test('keeps an explicit get-self business query field on both process and view json', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'process form', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-PROCESS',
      'explicit business get-self',
      '--events',
      'processFinish',
      '--approval-actions',
      'agree',
      '--get-self',
      '--get-self-query-field',
      'textField_code',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processDataNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processDataNode.props.condition.rules.map((rule) => rule.id)).toEqual(['textField_code']);
    expect(viewDataNode.props.getData.condition.rules.map((rule) => rule.id)).toEqual(['textField_code']);
  });

  test('converts process dataRetrieve pid conditions for simple parameters', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'B流程表单', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-PROCESS-DATA');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'process data retrieve',
      '--data-form-uuid',
      'FORM-PROCESS',
      '--data-condition',
      'pid:流程实例ID:__masterdata_form_inst_id:TextField:Equal:processVar',
      '--data-condition',
      'textField_code:业务编码:A-1:TextField:Equal:literal',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processNode.props.condition.rules.map((rule) => rule.id)).toEqual(['pid', 'textField_code']);
    expect(viewNode.props.getData.condition.rules.map((rule) => rule.id)).toEqual(['proc_inst_id', 'textField_code']);
  });

  test('converts process dataRetrieve proc_inst_id conditions for simple parameters', async () => {
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: 'B流程表单', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-PROCESS-DATA');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-A',
      'process retrieve designer',
      '--data-form-uuid',
      'FORM-PROCESS',
      '--data-condition',
      'proc_inst_id:流程实例ID:__masterdata_form_inst_id:TextField:Equal:processVar',
      '--data-condition',
      'textField_code:业务编码:A-1:TextField:Equal:literal',
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processNode.props.condition.rules.map((rule) => rule.id)).toEqual(['pid', 'textField_code']);
    expect(viewNode.props.getData.condition.rules.map((rule) => rule.id)).toEqual(['proc_inst_id', 'textField_code']);
  });

  test('fails closed when the source form navigation cannot be read', async () => {
    fetchFormPageList.mockRejectedValue(new Error('navigation unavailable'));
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-PROCESS',
      'unverified source',
      '--get-self',
    ])).rejects.toThrow(/navigation unavailable/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('allows a structured source fallback only with a validated explicit form type', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        id: 'self',
        type: 'getSelf',
        formType: 'process',
        formName: '显式流程来源',
      }],
    });
    fetchFormPageList.mockRejectedValue(new Error('navigation unavailable'));
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-PROCESS',
      'explicit source type',
      '--spec',
      specPath,
    ]);

    expect(integrationApi.createLogicflow).toHaveBeenCalledTimes(1);
    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(viewDataNode.props.getData).toMatchObject({
      originalType: 'process_form',
      targetItem: { formItem: { formType: 'process', title: '显式流程来源' } },
    });
  });

  test('rejects conflicting source form type declarations before any remote write', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [
        {
          id: 'processLookup',
          type: 'dataRetrieve',
          formUuid: 'FORM-B',
          formType: 'process',
          conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
        },
        {
          id: 'receiptLookup',
          type: 'dataRetrieve',
          formUuid: 'FORM-B',
          formType: 'receipt',
          conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
        },
      ],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-B', formName: 'B普通表单', formType: 'receipt' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'conflicting source types',
      '--spec',
      specPath,
    ])).rejects.toThrow(/Conflicting source form types for FORM-B/);

    expect(fetchFormPageList).not.toHaveBeenCalled();
    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects a known non-form navigation target even with an explicit source type', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        id: 'pageLookup',
        type: 'dataRetrieve',
        formUuid: 'PAGE-B',
        formType: 'receipt',
        conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
      }],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'PAGE-B', formName: 'B看板', formType: 'display' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'non-form source target',
      '--spec',
      specPath,
    ])).rejects.toThrow(/display/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('rejects a missing navigation target even with an explicit source type', async () => {
    const specPath = writeTempSpec({
      events: ['insert'],
      nodes: [{
        id: 'missingLookup',
        type: 'dataRetrieve',
        formUuid: 'FORM-MISSING',
        formType: 'receipt',
        conditions: [{ fieldId: 'textField_marker', fieldName: '标记', value: 'x', valueType: 'literal' }],
      }],
    });
    fetchFormPageList.mockResolvedValue([]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-SHOULD-NOT-EXIST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await expect(run([
      'APP_TEST',
      'FORM-A',
      'missing source target',
      '--spec',
      specPath,
    ])).rejects.toThrow(/FORM-MISSING/);

    expect(integrationApi.createLogicflow).not.toHaveBeenCalled();
    expect(integrationApi.saveProcess).not.toHaveBeenCalled();
  });

  test('uses source form metadata for structured process getSelf on insert/update events', async () => {
    integrationApi.getFormSchema.mockResolvedValue([
      { componentName: 'NumberField', props: { fieldId: 'numberField_amount', label: { zh_CN: '金额' } } },
    ]);
    const specPath = writeTempSpec({
      events: ['insert', 'update'],
      nodes: [{ id: 'self', type: 'getSelf' }],
    });
    fetchFormPageList.mockResolvedValue([
      { formUuid: 'FORM-PROCESS', formName: '流程来源表单', formType: 'process' },
    ]);
    integrationApi.createLogicflow.mockResolvedValue('LPROC-TEST');
    integrationApi.saveProcess.mockResolvedValue({ success: true });

    await run([
      'APP_TEST',
      'FORM-PROCESS',
      'structured process get-self',
      '--spec',
      specPath,
    ]);

    const saveParams = integrationApi.saveProcess.mock.calls[0][1];
    const processDataNode = saveParams.processJson.nodes.find((node) => node.type === 'dataRetrieve');
    const viewDataNode = saveParams.viewJson.schema.children.find((node) => node.componentName === 'GetSingleDataNode');
    expect(processDataNode.props).toMatchObject({
      originalType: 'process_form',
      condition: { rules: [{ id: 'pid', name: '流程实例ID' }] },
    });
    expect(viewDataNode.props.getData).toMatchObject({
      originalType: 'process_form',
      condition: { rules: [{ id: 'proc_inst_id', name: '流程实例ID' }] },
      targetItem: { formItem: { formType: 'process', title: '流程来源表单' } },
      outputs: [{ value: 'numberField_amount', text: '金额', componentName: 'NumberField' }],
    });
  });
});
