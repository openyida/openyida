'use strict';

const { compileApprovalDraftNodes, updateApprovalDraftNode } = require('../lib/process/approval-flow-draft');

describe('native approval draft nodes', () => {
  test('compiles the requested fragment with native actor and button defaults', () => {
    const declaration = [
      { type: 'approval', name: '负责人审批', approver: 'originator' },
      { type: 'operator', name: '第二步办理', executor: { type: 'user', users: [{ id: 'user-example', name: '办理人' }] } },
      { type: 'multiApproval', name: '多人审批', approver: { type: 'role', roles: ['role-example'] }, mode: 'or' },
      { type: 'carbon', name: '抄送', receiver: { type: 'deptLeader', source: 'originator', level: 2 } },
    ];
    const nodes = compileApprovalDraftNodes(declaration, { endId: 'existing-end' });

    expect(nodes.map(node => node.componentName)).toEqual(['ApprovalNode', 'OperatorNode', 'MultiApprovalNode', 'CarbonNode']);
    expect(new Set(nodes.map(node => node.id)).size).toBe(nodes.length);
    expect(nodes[0].props).toMatchObject({
      name: { type: 'i18n', zh_CN: '负责人审批' },
      approverRules: { type: 'ext_target_approval_originator' },
      actions: { normalActions: expect.arrayContaining([expect.objectContaining({ action: 'agree' })]) },
    });
    expect(nodes[1].props.approverRules.approvals[0].id).toBe('user-example');
    expect(nodes[2].props.multiApproverRules).toMatchObject({ approvalType_multi: 'or', multiRules: [{ type: 'ext_target_approval_role' }] });
    expect(nodes[3].props.approverRules).toMatchObject({ type: 'ext_target_dept_leader', supervisorLevel: '2' });
    expect(declaration[0]).not.toHaveProperty('_nodeId');
  });

  test('compiles native route and parallel children with the original compiler', () => {
    const [route, parallel] = compileApprovalDraftNodes([
      {
        type: 'route', name: '金额分支', conditions: [{
          name: '大额', rules: [{ fieldId: 'amount', componentType: 'NumberField', op: 'GreaterThan', value: 1000 }],
          childNodes: [{ type: 'approval', name: '大额审批', approver: 'originator' }],
        }],
      },
      { type: 'parallel', name: '并行处理', branches: [{ name: '第一分支' }, { name: '第二分支' }] },
    ]);

    expect(route.componentName).toBe('ConditionContainer');
    expect(route.children[0].componentName).toBe('ConditionNode');
    expect(route.children[0].props.conditions.conditions.rules[0]).toMatchObject({ id: 'amount', opCode: 'Bigger', value: 1000 });
    expect(route.children[0].children[0].componentName).toBe('ApprovalNode');
    expect(route.children[1].props.isDefault).toBe(true);
    expect(parallel.type).toBe('parallel');
    expect(parallel.children.map(node => node.componentName)).toEqual(['ParallelNode', 'ParallelNode']);
  });

  test('changing an actor keeps the current node ID and unrelated native settings', () => {
    const [node] = compileApprovalDraftNodes([{ type: 'approval', approver: 'originator' }]);
    node.props.extraProperty = { preserve: true };
    const existing = structuredClone(node);

    const updated = updateApprovalDraftNode(node, { approver: { type: 'user', users: ['user-verified'] } });

    expect(updated).toEqual({ ...existing, props: { ...existing.props, approverRules: updated.props.approverRules } });
    expect(updated.props.approverRules).toMatchObject({ type: 'ext_target_approval', approvals: [{ id: 'user-verified' }] });
    expect(node).toEqual(existing);
  });

  test('changes a multi-approval mode without replacing its participants', () => {
    const [node] = compileApprovalDraftNodes([{ type: 'multiApproval', approver: 'originator' }]);
    const originalRules = node.props.multiApproverRules;
    const updated = updateApprovalDraftNode(node, { mode: 'or' });

    expect(updated.props.multiApproverRules).toEqual({ ...originalRules, approvalType_multi: 'or' });
    expect(originalRules.approvalType_multi).toBe('all');
  });

  test('supports formConfig, actions, dynamic formField actor and condition updates', () => {
    const [approval, route] = compileApprovalDraftNodes([
      {
        type: 'approval',
        name: '动态审批',
        approver: { type: 'formField', fieldId: 'employeeField_owner' },
        formConfig: { behaviorList: [{ fieldId: 'textField_1', fieldBehavior: 'READONLY' }] },
        actions: { normalActions: [{ action: 'forward', hidden: false }] },
      },
      {
        type: 'route',
        conditions: [{
          name: '大额',
          rules: [{ fieldId: 'numberField_amount', componentType: 'NumberField', op: 'GreaterThan', value: 1000 }],
        }],
      },
    ]);
    expect(approval.props.formConfig.behaviorList).toHaveLength(1);
    expect(approval.props.approverRules).toBeDefined();
    expect(approval.props.actions.normalActions.find(a => a.action === 'forward').hidden).toBe(false);

    const updatedApproval = updateApprovalDraftNode(approval, {
      formConfig: { behaviorList: [{ fieldId: 'textField_1', fieldBehavior: 'NORMAL' }] },
      actions: { normalActions: [{ action: 'return', hidden: false }] },
    });
    expect(updatedApproval.props.formConfig.behaviorList[0].fieldBehavior).toBe('NORMAL');
    expect(updatedApproval.props.actions.normalActions.find(a => a.action === 'return').hidden).toBe(false);

    const condNode = route.children[0];
    const updatedCond = updateApprovalDraftNode(condNode, {
      logic: 'OR',
      rules: [{ fieldId: 'numberField_amount', componentType: 'NumberField', op: 'GreaterThanOrEqual', value: 5000 }],
    });
    expect(updatedCond.props.conditions.conditions.condition).toBe('OR');
    expect(updatedCond.props.conditions.conditions.rules[0]).toMatchObject({ id: 'numberField_amount', opCode: 'BiggerOrEqual', value: 5000 });

    const routedApproval = updateApprovalDraftNode(
      approval,
      { routeRules: [{ when: 'disagree', jumpTo: '发起人' }] },
      { nodeNameToIdMap: { 发起人: 'sid_instStart' } }
    );
    expect(routedApproval.props.routeRule.rules).toHaveLength(1);
    expect(routedApproval.props.routeRule.rules[0].nextId).toEqual(['sid_instStart']);

    const [officialMsg] = compileApprovalDraftNodes([{
      type: 'sendMessage',
      name: '审批通知',
      sendMessageRules: { messageInfo: { title: '通知', content: '已完成' } },
    }]);
    expect(officialMsg.componentName).toBe('SendMessageNode');
  });

  test.each([
    { type: 'approval' },
    { type: 'approval', approver: 'guess-the-approver' },
    { type: 'approval', approver: { type: 'user', users: [{ name: '姓名没有 ID' }] } },
    { type: 'approval', approver: { type: 'originator', approverRules: { type: 'untrusted-native' } } },
    { type: 'approval', approver: 'originator', props: { formConfig: {} } },
    { type: 'multiApproval', approver: 'originator', mode: 'arbitrary' },
    { type: 'route', conditions: [{ name: '分支', rules: [{ fieldId: 'amount', componentType: 'NumberField', op: 'Equal', value: { props: 1 } }] }] },
    { type: 'parallel', branches: [{ name: '第一分支' }, { name: '第二分支', childNodes: [{ type: 'approval', approver: 'originator', viewProps: {} }] }] },
  ])('rejects malformed or raw declarations %#', (node) => {
    expect(() => compileApprovalDraftNodes([node])).toThrow(expect.objectContaining({ code: 'PROCESS_DRAFT_INVALID' }));
  });
});
