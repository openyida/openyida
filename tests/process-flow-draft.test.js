'use strict';

const { mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyFlowDraft, summarizeFlowDraft } = require('../lib/process/flow-draft');
const { deleteFixture } = require('./helpers/integration-delete-fixture');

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

test('treats selectedNodeIds as focus without blocking structural edits and preserves i18n values', () => {
  const draft = canvas(apply, {
    componentName: 'ApprovalNode', id: 'approval',
    props: { name: { type: 'i18n', zh_CN: '旧名', en_US: 'Original' }, actions: { forward: true } },
  });
  const selected = { kind: 'approval_flow', draft, selectedNodeIds: ['approval'] };
  const renamed = applyFlowDraft({
    ...selected, changes: [{ op: 'update', nodeId: 'approval', changes: { name: '新名' } }],
  });
  expect(renamed.draft.schema.children[1].props).toEqual({
    name: { type: 'i18n', zh_CN: '新名', en_US: 'Original' }, actions: { forward: true },
  });
  expect(renamed.diffSummary).toEqual([{ op: 'update', nodeId: 'approval', name: '新名', fields: ['name'] }]);
  const inserted = applyFlowDraft({
    ...selected, changes: [{ op: 'insert', afterId: 'approval', nodes: [approval] }],
  });
  expect(inserted.draft.schema.children.map(node => node.componentName)).toEqual([
    'ApplyNode', 'ApprovalNode', 'ApprovalNode', 'EndNode',
  ]);
  expect(inserted.outline.selectedNodeIds).toEqual(['approval']);
  expect(() => applyFlowDraft({
    ...selected, changes: [{ op: 'update', nodeId: 'approval', changes: { props: {} } }],
  })).toThrow();
});

test('supports replace_flow and update_global_setting while preserving boundary IDs', () => {
  const draft = { ...canvas(apply), bindingForm: 'FORM_EXAMPLE' };
  const result = applyFlowDraft({
    kind: 'approval_flow',
    draft,
    changes: [
      {
        op: 'replace_flow',
        nodes: [
          { type: 'approval', name: 'A审批', approver: 'originator' },
          { type: 'approval', name: 'B审批', approver: { type: 'user', users: ['user-1'] } },
        ],
        startFormConfig: [{ fieldId: 'textField_1', fieldBehavior: 'NORMAL' }],
        globalSetting: { enableSignature: true },
      },
      {
        op: 'update_global_setting',
        changes: { nodeMerge: true },
      },
    ],
  });
  expect(result.ok).toBe(true);
  expect(result.draft.schema.children.map(node => node.componentName)).toEqual([
    'ApplyNode', 'ApprovalNode', 'ApprovalNode', 'EndNode',
  ]);
  expect(result.draft.schema.children[0].id).toBe('apply');
  expect(result.draft.schema.children[0].props.formConfig.behaviorList).toHaveLength(1);
  expect(result.draft.schema.children.at(-1).id).toBe('end');
  expect(result.draft.globalSetting).toMatchObject({ feature: true, enableSignature: true, nodeMerge: true });
  expect(result.outline.isBlank).toBe(false);
  expect(result.outline.nodes).toHaveLength(4);
});

test('summarizes native canvas into a compact outline and marks opaque nodes', () => {
  const opaque = { componentName: 'ConnectorNode', id: 'conn-1', props: { name: '连接器', connectorRules: { secret: 1 } } };
  const draft = { ...canvas(apply, opaque), bindingForm: 'FORM_EXAMPLE' };
  const outline = summarizeFlowDraft(draft, { kind: 'approval_flow', selectedNodeIds: ['conn-1'] });
  expect(outline.bindingForm).toBe('FORM_EXAMPLE');
  expect(outline.isBlank).toBe(false);
  expect(outline.nodes[1]).toMatchObject({ id: 'conn-1', componentName: 'ConnectorNode', opaque: true, editable: false, selected: true });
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

test.each(['dataDelete', 'DeleteDataNode'])('rejects typed deletion %s without online target verification', type => {
  const { nodes: [lookup, deletion] } = deleteFixture();
  expect(() => applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger),
    changes: [{ op: 'insert', nodes: [lookup, { ...deletion, type }] }],
  })).toThrow(`Unsupported logic-flow draft node type: ${type}`);
});

test('runs both file-based and stdin CLI modes with structured JSON output', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-flow-draft-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const options = {
    cwd: directory, env: { PATH: process.env.PATH, HOME: directory, OPENYIDA_LANG: 'en' },
    encoding: 'utf8', timeout: 5000,
  };
  try {
    const help = spawnSync(process.execPath, [bin, 'process', 'draft', '--help'], options);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--draft-file');

    const canvasPath = path.join(directory, 'canvas.json');
    const changesPath = path.join(directory, 'changes.json');
    writeFileSync(canvasPath, JSON.stringify(canvas(apply)), 'utf8');
    writeFileSync(changesPath, JSON.stringify([{ op: 'insert', nodes: [approval] }]), 'utf8');

    const outlineCli = spawnSync(process.execPath, [
      bin, 'process', 'draft', '--draft-file', canvasPath, '--kind', 'approval_flow', '--outline',
    ], options);
    expect(outlineCli.status).toBe(0);
    expect(outlineCli.stderr).toBe('');
    expect(JSON.parse(outlineCli.stdout)).toMatchObject({ ok: true, outline: { kind: 'approval_flow', isBlank: true } });

    const fileCli = spawnSync(process.execPath, [
      bin, 'process', 'draft', '--draft-file', canvasPath, '--data-file', changesPath, '--kind', 'approval_flow',
    ], options);
    expect(fileCli.status).toBe(0);
    expect(fileCli.stderr).toBe('');
    const fileResult = JSON.parse(fileCli.stdout);
    expect(fileResult.ok).toBe(true);
    expect(fileResult.draft.schema.children[1].componentName).toBe('ApprovalNode');
    expect(fileResult.diffSummary).toHaveLength(1);

    const errCli = spawnSync(process.execPath, [
      bin, 'process', 'draft', '--draft-file', canvasPath, '--data-file', '[{"op":"remove","nodeId":"missing"}]', '--kind', 'approval_flow',
    ], options);
    expect(errCli.status).toBe(1);
    expect(JSON.parse(errCli.stdout)).toMatchObject({ ok: false, code: 'FLOW_DRAFT_NODE_NOT_FOUND' });

    const stdinCli = spawnSync(process.execPath, [bin, 'process', 'draft'], {
      ...options,
      input: JSON.stringify({
        kind: 'approval_flow', draft: canvas(apply), changes: [{ op: 'insert', nodes: [approval] }],
      }),
    });
    expect(stdinCli.stderr).toBe('');
    expect(stdinCli.status).toBe(0);
    expect(JSON.parse(stdinCli.stdout).draft.schema.children[1].componentName).toBe('ApprovalNode');
    expect(readdirSync(directory).sort()).toEqual(['canvas.json', 'changes.json']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('compiles full integration node types (dataCreate, dataUpdate, initiateApproval, cycle) and updates logic conditions', () => {
  const draft = canvas(trigger);
  const inserted = applyFlowDraft({
    kind: 'logic_flow',
    appType: 'APP_EXAMPLE',
    draft,
    changes: [{
      op: 'insert',
      nodes: [
        {
          type: 'dataRetrieve',
          id: 'lookup',
          formUuid: 'FORM_TARGET',
          formType: 'receipt',
          retrieveType: 'batch',
          quantity: 50,
          conditions: [{ bFieldId: 'textField_code', componentType: 'TextField', opCode: 'Equal', value: 'A1' }],
        },
        {
          type: 'dataCreate',
          formUuid: 'FORM_LOG',
          assignments: [{ fieldId: 'textField_title', value: '已触发' }],
        },
        {
          type: 'dataUpdate',
          source: 'lookup',
          assignments: [{ fieldId: 'textField_status', value: 'done' }],
        },
        {
          type: 'initiateApproval',
          formUuid: 'FORM_PROC',
          initiator: { type: 'select_user', value: JSON.stringify({ id: 'u1', type: 'employee', name: '张三' }) },
          assignments: [{ fieldId: 'textField_reason', value: '自动发起' }],
        },
        {
          type: 'cycle',
          source: 'lookup',
          nodes: [notice],
        },
      ],
    }],
  }).draft;
  expect(inserted.schema.children.map(node => node.componentName)).toEqual([
    'StartNode',
    'GetBatchDataNode',
    'AddDataNode',
    'UpdateDataNode',
    'InitiateApprovalNode',
    'CycleContainer',
    'EndNode',
  ]);
});
