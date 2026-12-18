'use strict';

const { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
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

test('inserts a native message notification into an approval draft with its configured recipient', () => {
  const sendMessageRules = {
    messageType: 'NORMAL',
    appType: 'APP_EXAMPLE',
    messageInfo: { title: '审批已完成', content: '请查看申请详情', buttons: [] },
    toUsers: [{ userId: 'USER_TEST', userName: '测试成员' }],
  };
  const result = applyFlowDraft({
    kind: 'approval_flow', appType: 'APP_EXAMPLE', draft: canvas(apply),
    changes: [{ op: 'insert', nodes: [{ type: 'sendMessage', name: '消息通知', sendMessageRules }] }],
  }).draft;
  expect(result.schema.children.map(node => node.componentName)).toEqual(['ApplyNode', 'SendMessageNode', 'EndNode']);
  expect(result.schema.children[1].props.sendMessageRules).toEqual(sendMessageRules);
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

test('preserves start permissions updated before replace_flow', () => {
  const draft = canvas(apply);
  const config = [{ fieldId: 'textField_notes', fieldBehavior: 'NORMAL' }];
  const { draft: result } = applyFlowDraft({
    kind: 'approval_flow',
    draft,
    changes: [
      { op: 'update', nodeId: 'apply', changes: { formConfig: config } },
      { op: 'replace_flow', nodes: [approval] },
    ],
  });
  expect(result.schema.children[0].props.formConfig.behaviorList).toMatchObject(config);
  expect(draft.schema.children[0].props.formConfig).toBeUndefined();
});

test('rejects replacement of a canvas with opaque content nested in an editable branch', () => {
  const opaque = { componentName: 'ConnectorNode', id: 'opaque', props: {} };
  const draft = canvas(apply, {
    componentName: 'ConditionContainer', id: 'route',
    children: [{ componentName: 'ConditionNode', id: 'branch', children: [opaque] }],
  });
  expect(() => applyFlowDraft({
    kind: 'approval_flow', draft, changes: [{ op: 'replace_flow', nodes: [approval] }],
  })).toThrow(expect.objectContaining({ code: 'FLOW_DRAFT_NODE_UNSUPPORTED', details: { nodeId: 'opaque' } }));
});

test('resolves exact approval IDs even when labels collide and refuses canvas targets', () => {
  const draft = canvas(apply,
    { componentName: 'ApprovalNode', id: 'original', props: { name: '原有审批' } },
    { componentName: 'ApprovalNode', id: 'second', props: { name: 'original' } },
    { componentName: 'ApprovalNode', id: 'third', props: { name: 'original' } });
  function insert(jumpTo) {
    return applyFlowDraft({
      kind: 'approval_flow', draft,
      changes: [{ op: 'insert', nodes: [{ ...approval, routeRules: [{ when: 'agree', jumpTo }] }] }],
    });
  }
  expect(insert('original').draft.schema.children.at(-2).props.routeRule.rules[0].nextId).toEqual(['original']);
  expect(() => insert('canvas')).toThrow(expect.objectContaining({ code: 'PROCESS_COMPILE_ROUTE_TARGET_INVALID' }));
});

test('rejects an approval jump to a removed node unless its route is updated in the same batch', () => {
  const draft = canvas(apply, {
    componentName: 'ApprovalNode', id: 'origin', props: { routeRule: { rules: [{ nextId: ['target'] }] } },
  }, { componentName: 'ApprovalNode', id: 'target', props: {} });
  const request = { kind: 'approval_flow', draft };
  const removal = { op: 'remove', nodeId: 'target' };
  expect(() => applyFlowDraft({ ...request, changes: [removal] })).toThrow(expect.objectContaining({
    code: 'FLOW_DRAFT_ROUTE_TARGET_MISSING', details: { nodeId: 'origin', targetId: 'target' },
  }));
  const { draft: edited } = applyFlowDraft({
    ...request,
    changes: [removal, { op: 'update', nodeId: 'origin', changes: { routeRules: [{ when: 'agree', jumpTo: 'end' }] } }],
  });
  expect(edited.schema.children[1].props.routeRule.rules[0].nextId).toEqual(['end']);
  expect(draft.schema.children).toHaveLength(4);
});

test('does not expose the first ordinary approval node as apply in a boundaryless draft', () => {
  const draft = canvas({ componentName: 'ApprovalNode', id: 'first', props: {} });
  expect(() => applyFlowDraft({
    kind: 'approval_flow', draft,
    changes: [{ op: 'update', nodeId: 'first', changes: { routeRules: [{ when: 'agree', jumpTo: 'apply' }] } }],
  })).toThrow(expect.objectContaining({ code: 'PROCESS_COMPILE_ROUTE_TARGET_INVALID' }));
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

test('uses the bound form title and the same upstream query in both branches of a draft', () => {
  const start = structuredClone(trigger);
  start.props.start.formTitle = { zh_CN: '采购申请', en_US: 'Request' };
  const update = value => ({
    type: 'dataUpdate', source: 'record', assignments: [{ column: 'textField_status', valueType: 'literal', value }],
  });
  const nodes = [
    { type: 'getSelf', id: 'record', name: '读取申请', formType: 'receipt' },
    { type: 'route', branches: [
      { conditions: [{ fieldId: 'numberField_amount', opCode: 'GreaterThan', value: 100 }], nodes: [update('审批中')] },
      { isDefault: true, nodes: [update('完成')] },
    ] },
  ];
  const { draft } = applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(start), changes: [{ op: 'insert', nodes }],
  });
  const [, query, route] = draft.schema.children;
  expect(query.props.getData.targetItem.formItem).toMatchObject({ formUuid: 'FORM_EXAMPLE', title: '采购申请' });
  expect(query.props.description).toContain('采购申请');
  expect(route.children).toHaveLength(2);
  route.children.forEach((branch, index) => {
    expect(branch.children[0].props).toMatchObject({
      description: '在 [读取申请] 中更新数据',
      updateDataRules: { sourceId: query.id, assignments: [{ value: index ? '完成' : '审批中' }] },
    });
  });
});

test('reuses only matching local form metadata and preserves explicit descriptions', () => {
  const lookup = {
    componentName: 'GetSingleDataNode', id: 'previous',
    props: { name: { zh_CN: '历史记录' }, getData: {
      sourceId: 'FORM_B', appType: 'APP_EXAMPLE',
      targetItem: { formItem: { formUuid: 'FORM_B', title: { zh_CN: '库存' } } },
    } },
  };
  const read = { type: 'dataRetrieve', formUuid: 'FORM_B', formType: 'receipt', filterType: 'all' };
  const run = () => applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger, lookup),
    changes: [{ op: 'insert', nodes: [read, {
      type: 'dataUpdate', source: lookup.id, description: '保留自定义摘要',
      assignments: [{ column: 'textField_status', valueType: 'literal', value: '完成' }],
    }] }],
  }).draft.schema.children;
  const [, original, query, action] = run();
  expect(original).toEqual(lookup);
  expect(query.props.getData.targetItem.formItem.title).toBe('库存');
  expect(action.props.description).toBe('保留自定义摘要');
  lookup.props.getData.appType = 'APP_OTHER';
  expect(run()[2].props).toMatchObject({
    description: '从目标表单中获取单条数据',
    getData: { targetItem: { formItem: { formUuid: 'FORM_B', title: '' } } },
  });
  lookup.props.getData.appType = 'APP_EXAMPLE';
  lookup.props.getData.sourceId = 'FORM_C';
  expect(run()[2].props.getData.targetItem.formItem.title).toBe('');
});

test('uses actual titles for a draft and keeps references distinct when display names match', () => {
  const start = structuredClone(trigger);
  Object.assign(start.props.start, { formTitle: {}, formName: '当前表' });
  const nodes = [
    { type: 'getSelf', id: 'first', name: '查询', formType: 'receipt', formName: 'FORM_EXAMPLE' },
    { type: 'dataRetrieve', id: 'other', name: '查询', formUuid: 'FORM_B', filterType: 'all', formType: 'receipt' },
    { type: 'dataRetrieve', formUuid: 'FORM_B', formType: 'receipt', formName: '关联表', filterType: 'all' },
    { type: 'dataUpdate', source: 'other', assignments: [{ column: 'textField_status', value: '完成' }] },
  ];
  const { draft } = applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(start), changes: [{ op: 'insert', nodes }],
  });
  const [, first, other, , action] = draft.schema.children;
  expect(first.props.getData.targetItem.formItem.title).toBe('当前表');
  expect(other.props.getData.targetItem.formItem.title).toBe('关联表');
  expect(action.props.updateDataRules.sourceId).toBe(other.id);
  expect(action.props.description).toBe('在 [查询] 中更新数据');
});

test('reuses an existing upstream query and detects references broken by later edits', () => {
  const lookup = {
    componentName: 'GetBatchDataNode', id: 'existing-query', props: { name: '已有查询' },
  };
  const request = { kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger, lookup) };
  const update = {
    type: 'dataUpdate', source: '已有查询',
    assignments: [{ fieldId: 'textField_status', value: 'done' }],
  };
  const result = applyFlowDraft({ ...request, changes: [{ op: 'insert', nodes: [update] }] }).draft;
  const action = result.schema.children[2];
  expect(action.props.updateDataRules.sourceId).toBe(lookup.id);
  expect(action.props.description).toBe('在 [已有查询] 中更新数据');
  for (const change of [
    { op: 'remove', nodeId: lookup.id },
    { op: 'move', nodeId: lookup.id, afterId: action.id },
  ]) {
    expect(() => applyFlowDraft({ ...request, draft: result, changes: [change] })).toThrow(expect.objectContaining({
      code: 'FLOW_DRAFT_INVALID_SOURCE', details: expect.objectContaining({ nodeId: action.id, sourceId: lookup.id }),
    }));
  }
  const edited = applyFlowDraft({
    ...request, draft: result, changes: [{ op: 'remove', nodeId: lookup.id }, { op: 'remove', nodeId: action.id }],
  }).draft;
  expect(edited.schema.children.map(node => node.id)).toEqual([trigger.id, 'end']);
});

test('calculates the cycle limit across separately inserted fragments', () => {
  const lookup = { componentName: 'GetBatchDataNode', id: 'query', props: {} };
  const insertCycle = id => ({
    op: 'insert',
    nodes: [{ type: 'cycle', source: lookup.id, nodes: [{ ...notice, id }] }],
  });
  expect(() => applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger, lookup),
    changes: [insertCycle('notice-a'), insertCycle('notice-b')],
  })).toThrow(expect.objectContaining({ code: 'FLOW_DRAFT_CYCLE_LIMIT' }));
});

test('rejects an incomplete binary condition in a draft branch', () => {
  expect(() => applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_EXAMPLE', draft: canvas(trigger),
    changes: [{
      op: 'insert',
      nodes: [{
        type: 'route',
        branches: [
          { condition: [{ fieldId: 'textField_status', componentType: 'TextField', opCode: 'Equal' }] },
          { default: true },
        ],
      }],
    }],
  })).toThrow('A binary condition requires an explicit right-hand value');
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
      '--output', path.join(directory, 'ignored.json'), '--data-file', 'ignored.json',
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

test('uses the explicit application in file and stdin automation drafts', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-logic-flow-draft-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const options = {
    cwd: directory,
    env: {
      PATH: process.env.PATH, HOME: directory, OPENYIDA_LANG: 'en',
    },
    encoding: 'utf8', timeout: 5000,
  };
  const request = { kind: 'logic_flow', draft: canvas(trigger), changes: [{ op: 'insert', nodes: [notice] }] };
  const args = [bin, 'process', 'draft'];
  try {
    const canvasFile = path.join(directory, 'canvas.json');
    const originalDraft = JSON.stringify(request.draft);
    writeFileSync(canvasFile, originalDraft, 'utf8');
    const invalid = spawnSync(process.execPath, [
      ...args, '--draft-file', canvasFile, '--kind', request.kind, '--app-type', 'APP_PAGE',
      '--data-file', JSON.stringify([{ op: 'insert', ...notice }]),
    ], options);
    expect(invalid.status).toBe(1);
    expect(JSON.parse(invalid.stdout)).toMatchObject({
      ok: false,
      code: 'FLOW_DRAFT_INVALID_FIELDS',
      details: { field: 'type', allowedFields: ['op', 'parentId', 'afterId', 'nodes'] },
    });
    expect(readFileSync(canvasFile, 'utf8')).toBe(originalDraft);

    const fileArgs = [
      ...args, '--draft-file', canvasFile, '--data-file', JSON.stringify(request.changes), '--kind', request.kind,
    ];
    const results = [
      spawnSync(process.execPath, [...fileArgs, '--app-type', 'APP_PAGE'], options),
      spawnSync(process.execPath, args, { ...options, input: JSON.stringify({ ...request, appType: 'APP_PAGE' }) }),
    ];
    for (const result of results) {
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout);
      expect(output.outline).toMatchObject({ kind: request.kind, isBlank: false });
      expect(output.draft.schema.children[1]).toMatchObject({
        componentName: 'SendMessageNode',
        props: { sendMessageRules: { appType: 'APP_PAGE' } },
      });
    }
    expect(readdirSync(directory)).toEqual(['canvas.json']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('indexes the canvas and looks up multiple nodes without reading other node configuration', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-flow-draft-view-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const draftFile = path.join(directory, 'canvas.json');
  const draft = canvas(trigger, {
    componentName: 'ConditionContainer', id: 'conditions', props: { name: '按金额分流' },
    children: [{
      componentName: 'ConditionNode', id: 'branch', props: {
        name: '需复核',
        conditions: { conditions: { condition: 'AND', rules: [
          { id: 'numberField_amount', opCode: 'Greater', ruleValue: 1000 },
          { id: 'textField_lookup', opCode: 'Equal', ruleValue: { secret: 'NATIVE_VALUE_SECRET' } },
          ...Array.from({ length: 12 }, (_, position) => ({
            id: `textField_${position}`, opCode: 'Equal', ruleValue: 'extra',
          })),
        ] } },
      },
      children: [{
        componentName: 'GetBatchDataNode', id: 'lookup', props: {
          name: '查询记录', getData: {
            sourceId: 'FORM_LOOKUP', quantity: 10, condition: {
              rules: [{ id: 'selectField_status', opCode: 'Equal', ruleValue: '待处理' }],
            }, nativeSecret: 'UNREQUESTED_CONFIG_SECRET',
          },
        },
      }, {
        componentName: 'CycleContainer', id: 'loop', props: {
          cycleContainerRules: { sourceId: 'lookup', blockType: 'continue' },
          actions: { normalActions: Array.from({ length: 25 }, (_, position) => ({ action: `action-${position}` })) },
          routeRule: { rules: Array.from({ length: 27 }, (_, position) => ({ nextId: `target-${position}` })) },
        },
      }],
    }],
  }, {
    componentName: 'SendMessageNode', id: 'opaque', props: {
      name: '已有连接器', connectorRules: { token: 'CONNECTOR_SECRET' },
      sendMessageRules: { messageInfo: { content: 'OPAQUE_CONTENT' } },
    },
  });
  draft.globalSetting = {
    enableSignature: false, behaviorList: [{ fieldId: 'name', secret: 'SETTINGS_SECRET' }],
    privateFlag: 'SETTINGS_SECRET',
  };
  const options = {
    cwd: directory,
    env: {
      PATH: process.env.PATH, OPENYIDA_LANG: 'en',
      OPENYIDA_DESIGNER_DRAFT_FILE: draftFile,
      OPENYIDA_DESIGNER_KIND: 'logic_flow',
      OPENYIDA_DESIGNER_APP_TYPE: 'APP_EXAMPLE',
      OPENYIDA_DESIGNER_SELECTED: 'branch,removed-selection',
    },
    encoding: 'utf8', timeout: 5000,
  };
  const cli = (...args) => spawnSync(process.execPath, [bin, 'process', 'draft', ...args], options);
  const original = JSON.stringify(draft);
  try {
    writeFileSync(draftFile, original, 'utf8');
    const indexed = cli('--index');
    expect(indexed.status).toBe(0);
    const { index } = JSON.parse(indexed.stdout);
    expect(index).toMatchObject({
      kind: 'logic_flow', bindingForm: 'FORM_EXAMPLE', isBlank: false,
      selectedNodeIds: ['branch'], missingSelectedNodeIds: ['removed-selection'],
      globalSetting: { enableSignature: false, behaviorListCount: 1 },
    });
    expect(index.nodeCount).toBe(7);
    expect(index.nodes.map(node => node.id)).toEqual(['trigger', 'conditions', 'opaque', 'end']);
    const branch = index.nodes[1].children[0];
    expect(branch).toMatchObject({ id: 'branch', name: '需复核', componentName: 'ConditionNode', selected: true });
    expect(branch.children.map(node => node.id)).toEqual(['lookup', 'loop']);
    expect(index.nodes[2]).toMatchObject({ componentName: 'SendMessageNode', opaque: true, editable: false });
    expect(index.nodes[3]).toMatchObject({ boundary: true, editable: false });
    expect(indexed.stdout).not.toContain('"details"');
    expect(indexed.stdout).not.toContain('SETTINGS_SECRET');

    const inspected = cli('--inspect', 'lookup,missing, branch,opaque,loop,lookup');
    expect(inspected.status).toBe(0);
    const { inspection } = JSON.parse(inspected.stdout);
    expect(inspection).toMatchObject({
      kind: 'logic_flow', bindingForm: 'FORM_EXAMPLE', missingIds: ['missing'],
      missingSelectedNodeIds: ['removed-selection'],
    });
    expect(inspection.nodes.map(node => node.id)).toEqual(['lookup', 'branch', 'opaque', 'loop']);
    expect(inspection.nodes[0]).toMatchObject({ parentId: 'branch', position: 0, editable: true, details: { data: {
      sourceId: 'FORM_LOOKUP', quantity: 10,
      condition: { ruleCount: 1, rules: [{ fieldId: 'selectField_status', op: 'Equal', value: '待处理' }] },
    } } });
    expect(inspection.nodes[1]).toMatchObject({ selected: true, details: {
      condition: { logic: 'AND', ruleCount: 14, rules: expect.arrayContaining([
        { fieldId: 'numberField_amount', op: 'Greater', value: 1000 },
        { fieldId: 'textField_lookup', op: 'Equal', valueOmitted: true },
      ]) },
    } });
    expect(inspection.nodes[1].details.condition.rules).toHaveLength(12);
    expect(inspection.nodes[2]).not.toHaveProperty('details');
    const loop = inspection.nodes[3].details;
    expect(loop).toMatchObject({
      data: { sourceId: 'lookup', blockType: 'continue' },
      actionCount: 25,
      route: { ruleCount: 27, targetCount: 27 },
    });
    expect(loop.actions).toHaveLength(24);
    expect(loop.route.targetIds).toHaveLength(24);
    expect(inspected.stdout).not.toMatch(/_SECRET|OPAQUE_CONTENT|children/);
    expect(readFileSync(draftFile, 'utf8')).toBe(original);
    expect(readdirSync(directory)).toEqual(['canvas.json']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('writes the same validated candidate with only the change summary on request', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-flow-draft-summary-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const draftFile = path.join(directory, 'canvas.json');
  const normalFile = path.join(directory, 'normal.json');
  const summaryFile = path.join(directory, 'summary.json');
  const options = {
    cwd: directory,
    env: { PATH: process.env.PATH, OPENYIDA_LANG: 'en' },
    encoding: 'utf8', timeout: 5000,
  };
  const cli = (...args) => spawnSync(process.execPath, [
    bin, 'process', 'draft', '--kind', 'approval_flow', '--draft-file', draftFile, ...args,
  ], options);
  const changes = JSON.stringify([{ op: 'update', nodeId: 'original-approval', changes: { name: '复核审批' } }]);
  const original = JSON.stringify(canvas(apply, {
    componentName: 'ApprovalNode', id: 'original-approval', props: { name: '原审批' },
  }));
  try {
    writeFileSync(draftFile, original, 'utf8');
    const normal = cli('--data-file', changes, '--output', normalFile);
    const summary = cli('--data-file', changes, '--output', summaryFile, '--summary-only');
    expect(normal.status).toBe(0);
    expect(summary.status).toBe(0);
    const normalOutput = JSON.parse(normal.stdout);
    expect(normalOutput).toHaveProperty('outline');
    expect(JSON.parse(summary.stdout)).toEqual({
      ok: true, diffSummary: normalOutput.diffSummary, output: summaryFile,
    });
    expect(readFileSync(summaryFile, 'utf8')).toBe(readFileSync(normalFile, 'utf8'));
    expect(readFileSync(draftFile, 'utf8')).toBe(original);

    const hostResult = spawnSync(process.execPath, [
      bin, 'process', 'draft', '--data-file', changes, '--summary-only',
    ], {
      ...options,
      env: {
        ...options.env,
        OPENYIDA_DESIGNER_DRAFT_FILE: draftFile,
        OPENYIDA_DESIGNER_KIND: 'approval_flow',
        OPENYIDA_DESIGNER_APP_TYPE: 'APP_EXAMPLE',
      },
    });
    expect(hostResult.status).toBe(0);
    expect(JSON.parse(hostResult.stdout)).toEqual({
      ok: true, diffSummary: normalOutput.diffSummary, output: draftFile,
    });
    expect(readFileSync(draftFile, 'utf8')).toBe(readFileSync(normalFile, 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('rejects incompatible draft modes and preserves files after invalid edits', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openyida-flow-draft-invalid-'));
  const bin = path.resolve(__dirname, '../bin/yida.js');
  const draftFile = path.join(directory, 'canvas.json');
  const output = path.join(directory, 'output.json');
  const original = JSON.stringify(canvas(apply));
  const cli = (...args) => spawnSync(process.execPath, [
    bin, 'process', 'draft', '--kind', 'approval_flow', '--draft-file', draftFile, ...args,
  ], {
    cwd: directory,
    env: { PATH: process.env.PATH, OPENYIDA_LANG: 'en' },
    encoding: 'utf8', timeout: 5000,
  });
  try {
    writeFileSync(draftFile, original, 'utf8');
    for (const invalidArgs of [
      ['--index', '--outline'],
      ['--inspect', 'end', '--index'],
      ['--inspect', 'end,,apply'],
      ['--index', '--data-file', '[]'],
      ['--inspect', 'end', '--output', output],
      ['--outline', '--summary-only'],
      ['--data-file', '[]', '--summary-only'],
    ]) {
      const result = cli(...invalidArgs);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 'FLOW_DRAFT_INVALID_ARGUMENTS' });
    }
    const failure = cli('--data-file', '[{"op":"remove","nodeId":"missing"}]', '--output', output, '--summary-only');
    expect(failure.status).toBe(1);
    expect(JSON.parse(failure.stdout)).toMatchObject({ ok: false, code: 'FLOW_DRAFT_NODE_NOT_FOUND' });
    expect(readFileSync(draftFile, 'utf8')).toBe(original);
    expect(readdirSync(directory)).toEqual(['canvas.json']);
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
  const otherNodes = inserted.schema.children;
  const cycle = otherNodes.at(-2);
  const moved = applyFlowDraft({
    kind: 'logic_flow', draft: inserted,
    changes: [{ op: 'move', nodeId: cycle.id, afterId: otherNodes[1].id }],
  }).draft;
  expect(moved.schema.children[2]).toEqual(cycle);
  const removed = applyFlowDraft({
    kind: 'logic_flow', draft: moved, changes: [{ op: 'remove', nodeId: cycle.id }],
  }).draft;
  expect(removed.schema.children.some(node => node.id === cycle.id)).toBe(false);
});
