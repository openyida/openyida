'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
jest.mock('../lib/core/yida-client', () => ({ createAuthRef: jest.fn() }));
jest.mock('../lib/integration/integration-api', () => ({
  getFormSchema: jest.fn(), readPublishedAutomationView: jest.fn(), saveProcess: jest.fn(), getLogicflowDetail: jest.fn(),
}));
jest.mock('../lib/integration/integration-manage', () => ({
  ...jest.requireActual('../lib/integration/integration-manage'), binding: jest.fn(),
}));
jest.mock('../lib/process/services/process-service', () => ({
  assertAutomationCycle: jest.fn(), queryProcessVersions: jest.fn(),
}));
jest.mock('../lib/process/services/process-native-compiler', () => ({
  ...jest.requireActual('../lib/process/services/process-native-compiler'), compileLogicflow: jest.fn(),
}));
jest.mock('../lib/corp-manager/api', () => ({ searchUsers: jest.fn() }));

const api = require('../lib/integration/integration-api');
const { binding } = require('../lib/integration/integration-manage');
const { queryProcessVersions } = require('../lib/process/services/process-service');
const { compileLogicflow, decodeSave } = require('../lib/process/services/process-native-compiler');
const { createAuthRef } = require('../lib/core/yida-client');
const { searchUsers } = require('../lib/corp-manager/api');
const baseline = require('../lib/integration/integration-baseline');
const { run } = require('../lib/integration/integration-update');
const { buildSpecProcessAndViewJson } = require('../lib/integration/integration-spec-builder');

const target = { appType: 'APP_T', formUuid: 'FORM-STOCK', processCode: 'LPROC-TEST' };
const auth = { corpId: 'tenant', userId: 'self' };
const columns = [{ componentName: 'NumberField', props: { fieldId: 'qty', label: '数量' } }];
const assignment = value => ({ column: 'qty', value });
const insert = { name: '补货', formUuid: 'FORM-ORDERS', assignments: [assignment(99)] };
const rule = value => [{ fieldId: 'qty', value, opCode: 'Lesser', componentType: 'NumberField' }];
const copy = x => JSON.parse(JSON.stringify(x));
const inspect = [...Object.values(target), '--remote'];
let dir, state, version, edits;

function fixture() {
  const add = value => ({ ...insert, assignments: [assignment(value)], type: 'dataCreate', nodeId: 'add_' + value });
  const { viewJson } = buildSpecProcessAndViewJson({
    ...target, triggerNodeId: 'start', endNodeId: 'end',
    formSchemasByUuid: new Map([[insert.formUuid, columns]]),
    spec: { events: ['insert'], triggerConditions: rule(10), nodes: [
      { type: 'route', nodeId: 'route', branches: [
        { nodeId: 'low', conditions: rule(8), nodes: [add(41), add(55), add(33)] },
        { nodeId: 'rest', default: true, nodes: [add(12)] },
      ] },
      { type: 'sendMessage', nodeId: 'notice', toUsers: ['u1'], title: '通知', content: '消息' },
    ] },
  });
  viewJson.globalSetting.keep = true;
  return copy(viewJson);
}

// Model the native designer save payload without launching a browser or touching a tenant.
function compile(view) {
  const types = { StartNode: 'trigger', ConditionNode: 'condition', ConditionContainer: 'route',
    EndNode: 'finish', AddDataNode: 'dataCreate', SendMessageNode: 'sendMessage' };
  function nodesOf(nodes, exit = [], parent) {
    return nodes.map((v, i) => {
      const type = types[v.componentName];
      const next = nodes[i + 1] ? [nodes[i + 1].id] : exit;
      const children = v.children || [];
      const data = v.props.addDataRules;
      let props = {};
      if (data) {
        props = { appType: data.appType, formUuid: data.formUuid, type: data.type, insertType: data.insertType,
          assignments: data.rules.rules.map(a =>
            ({ column: a.name, value: a.value, valueType: a.valueType, assignments: [] })) };
      } else if (type === 'condition') { props = v.props.conditions || {}; }
      else if (type === 'trigger') { props = { inputs: { conditions: v.props.start.conditions } }; }
      else if (type === 'sendMessage') { props = v.props.sendMessageRules; }
      return { nodeId: v.id, type, props, prevId: type === 'condition' ? parent : '',
        nextId: type === 'route' ? children.map(c => c.id) : type === 'condition' ? [children[0].id] : next,
        childNodes: nodesOf(children, type === 'condition' ? exit : next, v.id) };
    });
  }
  return copy({ view, runtime: { props: { processCode: target.processCode }, nodes: nodesOf(view.schema.children) } });
}

function execute(patch, flags = ['--dry-run']) {
  const file = path.join(dir, 'edit.json');
  fs.writeFileSync(file, JSON.stringify({ edits: patch }));
  return run([...inspect, '--patch', file, ...flags]);
}

beforeEach(() => {
  jest.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(baseline, 'writePrivate').mockImplementation(() => {});
  jest.spyOn(baseline, 'loadBaseline').mockImplementation(() => { throw new Error('no local baseline'); });
  jest.spyOn(baseline, 'recordBaseline').mockImplementation(async () => ({ flowStatus: state.binding.status }));
  createAuthRef.mockReturnValue(auth);
  state = { viewJson: fixture(), binding: { ...target, status: 'n' } };
  version = { id: 10, version: 3, modifiedTime: 42, status: 'SAVED', code: target.processCode };
  binding.mockImplementation(async () => ({ ...state.binding }));
  queryProcessVersions.mockImplementation(async () => ({ success: true, content: { data: [version] } }));
  api.getLogicflowDetail.mockImplementation(async () => ({ success: true, content: copy(state.viewJson) }));
  api.getFormSchema.mockResolvedValue(columns);
  api.saveProcess.mockImplementation(async (_, input) => {
    state.viewJson = copy(input.viewJson);
    state.binding.status = input.isOnline ? 'y' : 'n';
    return { success: true };
  });
  api.readPublishedAutomationView.mockImplementation(async () => copy(state.viewJson));
  compileLogicflow.mockImplementation(async (_, __, schema) =>
    ({ before: compile(state.viewJson), after: compile({ ...state.viewJson, schema }) }));
  searchUsers.mockResolvedValue({ users: [{ userId: 'u2', userName: 'B' }] });
  const [start, route] = state.viewJson.schema.children;
  edits = [
    { id: 'start', ruleId: start.props.start.conditions.rules[0].ruleId, value: 20 },
    { id: 'low', ruleId: route.children[0].props.conditions.conditions.rules[0].ruleId, value: 18 },
    { id: 'add_41', column: 'qty', fromField: 'qty' },
    { id: 'add_55', remove: true },
    { id: 'add_41', moveAfter: 'add_33' },
    { id: 'add_41', insertAfter: insert },
    { id: 'notice', toUsers: ['u2'] },
  ];
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

test('inspects a remote graph without browser, local baseline or writes, skipping stale versions', async () => {
  queryProcessVersions.mockResolvedValueOnce({ success: true, content: { data: [
    { ...version, version: 2, status: 'INVALID' }, version,
  ] } });
  const value = await run([...inspect, '--dry-run']);
  expect(value).toMatchObject({ version: 3, flowStatus: 'n', remoteWrites: 0 });
  expect(value.nodes[0].rules[0]).toMatchObject({ field: 'qty', value: 10 });
  expect(compileLogicflow).not.toHaveBeenCalled();
  expect(baseline.loadBaseline).not.toHaveBeenCalled();
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test('compiles, previews and publishes the confirmed edits while retaining all unrelated configuration', async () => {
  const original = copy(state.viewJson);
  const { preview, changes } = await execute(edits, ['--dry-run', '--publish']);
  expect(state.viewJson).toEqual(original);
  expect(api.saveProcess).not.toHaveBeenCalled();
  const result = await execute(edits, ['--confirm', '--expect', preview, '--publish']);
  expect(result).toMatchObject({ remoteWrites: 1, readbackVerified: true, published: true });
  expect(api.saveProcess).toHaveBeenCalledTimes(1);
  const input = api.saveProcess.mock.calls[0][1];
  expect(input).toMatchObject({ ...target, isOnline: true, oneShot: true });
  const [start, route, notice] = input.processJson.nodes;
  expect(start.props.inputs.conditions.rules[0].value).toBe(20);
  expect(route.childNodes[0].props.conditions.rules[0].ruleValue).toBe(18);
  const children = route.childNodes[0].childNodes;
  expect(children.map(n => n.nodeId)).toEqual(['add_33', 'add_41', changes[5].added]);
  expect(children[1].props.assignments[0]).toMatchObject({ value: 'qty', valueType: 'processVar' });
  expect(children[2].props.assignments[0].value).toBe(99);
  expect(notice.props.toUsers[0].userId).toBe('u2');
  expect(input.viewJson.globalSetting).toEqual(original.globalSetting);
  expect(input.viewJson.schema.children[1].children[1]).toEqual(original.schema.children[1].children[1]);
  expect(api.readPublishedAutomationView).toHaveBeenCalledWith(auth, target);
});

test.each([
  { id: 'start', remove: true }, { id: 'low', insertAfter: insert }, { id: 'missing', remove: true },
  { id: 'add_55', moveAfter: 'notice' }, { id: 'notice', toUsers: ['unknown'] },
  { id: 'add_55', column: 'qty', value: '99' }, { id: 'add_55', column: 'qty', fromField: 'unknown' },
  { id: 'add_41', insertAfter: { ...insert, formUuid: target.formUuid } },
  { id: 'add_41', remove: true, extra: 'unsafe' }, { id: 'rest', ruleId: 'x', value: 20 },
])('invalid edit %j is refused before compiling', async edit => {
  await expect(execute([edit])).rejects.toMatchObject({ code: 'INTEGRATION_BASELINE_UNSAFE' });
  expect(compileLogicflow).not.toHaveBeenCalled();
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test('rejects broken links, references and native compiler drift', async () => {
  compileLogicflow.mockImplementationOnce(async (_, __, schema) => {
    const after = compile({ ...state.viewJson, schema });
    after.runtime.nodes[0].nextId = ['end'];
    return { before: compile(state.viewJson), after };
  });
  await expect(execute(edits)).rejects.toThrow(/invalid next node/);
  state.viewJson.schema.children[2].props.ref = '${add_55}.value';
  await expect(execute(edits)).rejects.toThrow(/referenced/);
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test.each(['active', 'version', 'target', 'publication', 'unconfirmed', 'recheck'])('blocks stale or mismatched previews: %s', async mode => {
  const { preview } = await execute(edits);
  const flags = ['--expect', preview];
  if (mode !== 'unconfirmed') { flags.push('--confirm'); }
  if (mode === 'active') { state.binding.status = 'y'; }
  if (mode === 'version') { version.version++; }
  if (mode === 'target') { edits[0].value = 15; }
  if (mode === 'publication') { flags.push('--publish'); }
  if (mode === 'recheck') {
    binding.mockResolvedValueOnce(state.binding).mockResolvedValueOnce({ ...state.binding, status: 'y' });
  }
  await expect(execute(edits, flags)).rejects.toMatchObject({ code: 'INTEGRATION_BASELINE_UNSAFE' });
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test('a missing published edit retains a non-retryable journal and never reports success', async () => {
  const { preview } = await execute(edits, ['--publish', '--dry-run']);
  api.readPublishedAutomationView.mockResolvedValueOnce(copy(state.viewJson));
  await expect(execute(edits, ['--publish', '--confirm', '--expect', preview])).rejects.toMatchObject({
    details: { retrySafe: false, mutationAccepted: true, journal: expect.any(String) },
  });
  expect(baseline.recordBaseline).not.toHaveBeenCalled();
  expect(api.saveProcess).toHaveBeenCalledTimes(1);
});

test('native save capture enforces flow identity and separates process mode', () => {
  const compiled = compile(state.viewJson);
  const body = new URLSearchParams({ ...target, isLogic: 'true', json: JSON.stringify(compiled.runtime),
    viewJson: JSON.stringify(compiled.view) });
  const decode = logic => decodeSave({ postData: body.toString() }, target, logic);
  expect(decode(true)).toEqual(compiled);
  expect(() => decode(false)).toThrow();
  body.set('processCode', 'OTHER');
  expect(() => decode(true)).toThrow();
});

test('draft save and publication require independent confirmations even when the content is unchanged', async () => {
  const patch = [{ id: 'add_33', column: 'qty', value: 0 }];
  const draft = await execute(patch);
  const saved = await execute(patch, ['--confirm', '--expect', draft.preview]);
  expect(saved).toMatchObject({ readbackVerified: true, published: false, remoteWrites: 1 });
  expect(api.saveProcess.mock.calls[0][1].processJson.nodes[1].childNodes[0].childNodes[2]
    .props.assignments[0].value).toBe(0);
  expect(api.readPublishedAutomationView).not.toHaveBeenCalled();
  const plan = await execute(patch, ['--dry-run', '--publish']);
  expect(plan.changed).toBe(false);
  await expect(execute(patch, ['--confirm', '--publish', '--expect', draft.preview])).rejects.toThrow();
  const result = await execute(patch, ['--confirm', '--publish', '--expect', plan.preview]);
  expect(result).toMatchObject({ changed: false, published: true, readbackVerified: true, remoteWrites: 1 });
  expect(api.saveProcess).toHaveBeenCalledTimes(2);
});

test('neither duplicate edits nor an unknown role can change message recipients', async () => {
  await expect(execute([edits[0], edits[0]])).rejects.toThrow(/conflicting edits/);
  state.viewJson.schema.children[2].props.sendMessageRules.toRoles = [{ roleCode: 'role' }];
  await expect(execute([edits[6]])).rejects.toThrow(/fixed recipients/);
  expect(compileLogicflow).not.toHaveBeenCalled();
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test('a flow with a delete action cannot use an untrusted runtime for remote editing', async () => {
  state.viewJson.schema.children.splice(1, 0, { componentName: 'DeleteDataNode', id: 'erase', props: {} });
  await expect(execute([edits[0]])).rejects.toThrow(/without delete actions/);
  expect(compileLogicflow).not.toHaveBeenCalled();
  expect(api.saveProcess).not.toHaveBeenCalled();
});

test('does not apply a different member resolution, even with a previously valid digest', async () => {
  const { preview } = await execute([edits[6]]);
  searchUsers.mockResolvedValueOnce({ users: [{ userId: 'u2', userName: 'Changed' }] });
  await expect(execute([edits[6]], ['--confirm', '--expect', preview])).rejects.toThrow(/preview changed/);
  expect(api.saveProcess).not.toHaveBeenCalled();
});
