'use strict';

const { mkdtempSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyFlowDraft } = require('../lib/process/flow-draft');

function canvas(start, ...nodes) {
  return {
    schema: {
      componentName: 'CanvasEngine', id: 'canvas', props: { layout: 'native' },
      children: [start, ...nodes, { componentName: 'EndNode', id: 'end', props: {} }],
    },
    formulaRules: [{ id: 'rule' }],
    globalSetting: { feature: true },
  };
}

const apply = { componentName: 'ApplyNode', id: 'apply', props: { initiator: true } };
const trigger = {
  componentName: 'StartNode', id: 'trigger',
  props: { start: { type: 'form', formUuid: 'FORM_EXAMPLE' } },
};
const approval = { type: 'approval', name: '负责人审批', approver: 'originator' };
const notice = {
  type: 'sendMessage', id: 'notification', name: '通知', content: '已提交',
  toRoles: [{ roleCode: 'ROLE_TEST', roleName: '财务' }],
};

test('compiles a native ApprovalNode while preserving the surrounding designer draft', () => {
  const opaque = { componentName: 'ConnectorNode', id: 'connector', props: { extra: { data: 1 } } };
  const draft = { ...canvas(apply, opaque), bindingForm: 'FORM_EXAMPLE' };
  const result = applyFlowDraft({
    kind: 'approval_flow', draft, changes: [{ op: 'insert', afterId: 'apply', nodes: [approval] }],
  }).draft;
  const [start, newNode, previous, end] = result.schema.children;
  expect(newNode).toMatchObject({
    componentName: 'ApprovalNode',
    props: { name: { zh_CN: '负责人审批' }, actions: expect.any(Object), approverRules: expect.any(Object) },
  });
  expect({ ...result, schema: { ...result.schema, children: [start, previous, end] } }).toEqual(draft);
  expect(draft.schema.children).toHaveLength(3);
});

test('inserts, moves and updates a native logic notification within a compiled branch', () => {
  const draft = canvas(trigger);
  const withBranch = applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft,
    changes: [{
      op: 'insert', nodes: [{
        type: 'route', id: 'route', branches: [{
          id: 'condition', name: '已提交',
          condition: [{
            fieldId: 'textField_status', componentType: 'TextField', opCode: 'Equal', value: 'submitted',
          }],
          nodes: [notice],
        }, { id: 'default', default: true }],
      }],
    }],
  }).draft;
  const branch = withBranch.schema.children[1].children[0];
  const previous = branch.children[0];
  expect(previous).toMatchObject({
    componentName: 'SendMessageNode',
    props: { sendMessageRules: { messageInfo: { content: '已提交' }, toRoles: notice.toRoles } },
  });
  const result = applyFlowDraft({
    kind: 'logic_flow', draft: withBranch, changes: [
      { op: 'move', nodeId: previous.id, afterId: 'trigger' },
      { op: 'update', nodeId: previous.id, changes: { content: '已归档' } },
    ],
  }).draft;
  const edited = result.schema.children[1];
  expect(edited).toEqual({
    ...previous, props: {
      ...previous.props, sendMessageRules: {
        ...previous.props.sendMessageRules, messageInfo: {
          ...previous.props.sendMessageRules.messageInfo, content: '已归档',
        },
      },
    },
  });
  expect(result.schema.children[2].children[0].children).toEqual([]);
  expect(withBranch.schema.children[1].children[0].children).toEqual([previous]);
});

test('limits a selected edit to that native node and preserves other language values', () => {
  const draft = canvas(apply, {
    componentName: 'ApprovalNode', id: 'approval',
    props: { name: { type: 'i18n', zh_CN: '旧名', en_US: 'Original' }, actions: { forward: true } },
  });
  const selected = { kind: 'approval_flow', draft, selectedNodeIds: ['approval'] };
  expect(applyFlowDraft({
    ...selected, changes: [{ op: 'update', nodeId: 'approval', changes: { name: '新名' } }],
  }).draft.schema.children[1].props).toEqual({
    name: { type: 'i18n', zh_CN: '新名', en_US: 'Original' }, actions: { forward: true },
  });
  expect(() => applyFlowDraft({
    ...selected, changes: [{ op: 'insert', nodes: [approval] }],
  })).toThrow('Only selected');
  expect(() => applyFlowDraft({
    ...selected, changes: [{ op: 'update', nodeId: 'approval', changes: { props: {} } }],
  })).toThrow();
});

test('compiles a single-record lookup condition as a literal with the native builder', () => {
  const condition = {
    bFieldId: 'textField_code', componentType: 'TextField', opCode: 'Equal', value: 'ABC',
  };
  const result = applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger),
    changes: [{ op: 'insert', nodes: [{
      type: 'dataRetrieve', formUuid: 'FORM_LOOKUP', formType: 'receipt', conditions: [condition],
    }] }],
  }).draft;
  expect(result.schema.children[1]).toMatchObject({
    componentName: 'GetSingleDataNode',
    props: { getData: {
      sourceId: 'FORM_LOOKUP',
      condition: { rules: [{ id: 'textField_code', ruleValue: 'ABC', valueType: 'literal' }] },
      quantity: 1,
    } },
  });
  expect(condition).not.toHaveProperty('valueType');
});

test('rejects raw nodes and boundary or opaque mutations', () => {
  const opaque = { componentName: 'ConnectorNode', id: 'connector', props: {} };
  const draft = canvas(trigger, opaque);
  const request = { kind: 'logic_flow', draft, appType: 'APP_EXAMPLE' };
  for (const changes of [
    [{ op: 'insert', nodes: [{ componentName: 'SendMessageNode', props: {} }] }],
    [{ op: 'remove', nodeId: 'trigger' }],
    [{ op: 'move', nodeId: 'connector', afterId: 'trigger' }],
    [{ op: 'insert', afterId: 'end', nodes: [notice] }],
  ]) {
    expect(() => applyFlowDraft({ ...request, changes })).toThrow();
    expect(draft.schema.children).toEqual([trigger, opaque, draft.schema.children.at(-1)]);
  }
});

test('runs the actual stdin CLI in an empty home with JSON-only stdout', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-flow-draft-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const options = {
    cwd: directory, env: { PATH: process.env.PATH, HOME: directory, OPENYIDA_LANG: 'en' },
    encoding: 'utf8', timeout: 5000,
  };
  try {
    const help = spawnSync(process.execPath, [bin, 'process', 'draft', '--help'], options);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('openyida process draft < request.json');
    const cli = spawnSync(process.execPath, [bin, 'process', 'draft'], {
      ...options,
      input: JSON.stringify({
        kind: 'approval_flow', draft: canvas(apply), changes: [{ op: 'insert', nodes: [approval] }],
      }),
    });
    expect(cli.stderr).toBe('');
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout).draft.schema.children[1].componentName).toBe('ApprovalNode');
    expect(readdirSync(directory)).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
