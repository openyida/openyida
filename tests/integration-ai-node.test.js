'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeAutomationCatalog,
  serviceOptions,
  qoderModelOptions,
  compilePromptWithAttachments,
  compileOutputs,
  normalizeAiExecuteType,
  normalizeAiNodeInput,
  resolveAiNodeWithCatalog,
  applyResolvedAiNodes,
  projectAiExecutors,
} = require('../lib/integration/integration-ai-node');
const { run: runAiOptions } = require('../lib/integration/integration-ai-options');
const { buildSpecProcessAndViewJson } = require('../lib/integration/integration-spec-builder');
const { applyFlowDraft, summarizeFlowDraft } = require('../lib/process/flow-draft');
const { applyPatch } = require('../lib/integration/integration-update');
const { verifyLogicflowFinalState } = require('../lib/integration/integration-readback');

const PLATFORM_MODEL_VALUE = JSON.stringify({ source: 'PLATFORM', modelCode: 'qwen-max' });
const BYOK_MODEL_VALUE = JSON.stringify({
  source: 'BYOK',
  modelCode: 'gpt-4o',
  serviceId: 'svc_openai',
  connectionId: 'conn_1',
});

function makeCatalog() {
  return normalizeAutomationCatalog({
    agents: [
      { id: 'official', name: '官方智能体', provider: 'YIDA_CLOUD', supportsMcp: true },
      { id: 'qoder_agent', name: 'Qoder 智能体', provider: 'QODER_CLOUD', supportsMcp: true },
    ],
    models: [
      {
        source: 'PLATFORM',
        displayName: '标准',
        models: [
          { modelCode: 'qwen-max', displayName: 'Qwen Max' },
        ],
      },
      {
        source: 'BYOK',
        serviceId: 'svc_openai',
        serviceName: 'OpenAI',
        modelCode: 'gpt-4o',
        displayName: 'GPT-4o',
        connections: [
          { id: 'conn_1', name: '生产账号', status: 'ENABLED' },
          { id: 'conn_off', name: '停用账号', status: 'DISABLED' },
        ],
      },
    ],
  });
}

function makeLogicDraft(...nodes) {
  return {
    schema: {
      componentName: 'CanvasEngine',
      id: 'canvas',
      props: {},
      children: [
        {
          componentName: 'StartNode',
          id: 'trigger',
          props: { start: { type: 'form', formUuid: 'FORM-TRIGGER', formTitle: '工单表' } },
        },
        ...nodes,
        { componentName: 'EndNode', id: 'end', props: {} },
      ],
    },
    bindingForm: 'FORM-TRIGGER',
    globalSetting: {},
  };
}

describe('integration-ai-node core helpers', () => {
  test('normalizes automation catalog, serviceOptions, and qoderModelOptions', () => {
    const catalog = makeCatalog();
    expect(catalog.agents).toEqual([
      { id: 'official', name: '官方智能体', provider: 'YIDA_CLOUD', supportsMcp: true },
      { id: 'qoder_agent', name: 'Qoder 智能体', provider: 'QODER_CLOUD', supportsMcp: true },
    ]);
    const options = serviceOptions(catalog.models);
    expect(options.map((item) => item.value)).toEqual([PLATFORM_MODEL_VALUE, BYOK_MODEL_VALUE]);
    expect(options[0].label).toBe('宜搭官方模型服务 · Qwen Max');
    expect(options[1].connectionId).toBe('conn_1');

    const qoder = qoderModelOptions([{ id: 'qwen3-coder', name: 'Qwen3 Coder' }]);
    expect(qoder).toEqual([
      expect.objectContaining({
        label: 'Qwen3 Coder',
        value: 'qwen3-coder',
        source: 'QODER',
      }),
    ]);
  });

  test('compiles prompts with regular variables, system variables, and attachments', () => {
    const compiled = compilePromptWithAttachments(
      '分析工单 ${__masterdata_form_inst_id} 的客户 ${textField_customer} 及附件 ${attachmentField_file}',
      [{ path: 'attachmentField_file', label: '合同附件', componentName: 'AttachmentField' }]
    );
    expect(compiled.instructions).toBe('分析工单 [输入字段 input1] 的客户 [输入字段 input2] 及附件 [附件: 合同附件]');
    expect(compiled.inputs).toEqual({
      input1: { mode: 'variable', value: '__masterdata_form_inst_id' },
      input2: { mode: 'variable', value: 'textField_customer' },
    });
    expect(compiled.resourceMappings).toEqual([
      { mode: 'variable', value: 'attachmentField_file', label: '合同附件' },
    ]);

    expect(() => compilePromptWithAttachments('包含 #{ai_bad} 字段')).toThrow('unresolved placeholder');
  });

  test('maps only explicitly declared event file inputs to resources', () => {
    const compiled = compilePromptWithAttachments(
      '核对 ${hook_input_orderNo} 的 ${hook_input_contract} 和 ${hook_input_photo}',
      [
        { path: 'hook_input_contract', label: '合同', componentName: 'AttachmentField' },
        { path: 'hook_input_photo', componentName: 'ImageField' },
      ]
    );
    expect(compiled.inputs).toEqual({ input1: { mode: 'variable', value: 'hook_input_orderNo' } });
    expect(compiled.resourceMappings).toEqual([
      { mode: 'variable', value: 'hook_input_contract', label: '合同' },
      { mode: 'variable', value: 'hook_input_photo' },
    ]);
    expect(compiled.instructions).toBe('核对 [输入字段 input1] 的 [附件: 合同] 和 [附件: hook_input_photo]');
    expect(compilePromptWithAttachments('${hook_files} ${hook_input_contract}').resourceMappings).toEqual([]);
  });

  test('compiles outputs schema including DateField timestamp description', () => {
    const schema = compileOutputs([
      { fieldId: 'risk_level', name: 'risk_level', label: '风险等级', componentName: 'TextField', description: '高/中/低' },
      { fieldId: 'due_at', name: 'due_at', label: '截止时间', componentName: 'DateField' },
    ]);
    expect(schema.required).toEqual(['risk_level', 'due_at']);
    expect(schema.properties.risk_level).toEqual({
      type: 'string',
      title: '风险等级',
      description: '风险等级，高/中/低',
    });
    expect(schema.properties.due_at).toEqual({
      type: 'integer',
      title: '截止时间',
      description: '截止时间，Unix 时间戳，毫秒整数',
    });
  });

  test.each(['AI_LLM', 'AI_AGENT'])('keeps %s consistent across spec and designer nodes', type => {
    expect(normalizeAiExecuteType({ type })).toBe(type);
    expect(normalizeAiExecuteType({ componentName: 'AIPlusExecutor', aiExecuteType: type })).toBe(type);
    expect(normalizeAiExecuteType({ type: type.toLowerCase() })).toBeNull();
  });

  test('rejects agent-only options on AI_LLM', () => {
    expect(() => normalizeAiNodeInput({
      type: 'AI_LLM',
      model: PLATFORM_MODEL_VALUE,
      prompt: '总结 ${textField_a}',
      outputs: [{ fieldId: 'summary', label: '摘要', componentName: 'TextField' }],
      builtinTools: [{ formUuid: 'FORM-ORDER' }],
    })).toThrow('builtinTools');

    expect(() => normalizeAiNodeInput({
      type: 'AI_LLM',
      agentRef: 'official',
      model: PLATFORM_MODEL_VALUE,
      prompt: '总结 ${textField_a}',
      outputs: [{ fieldId: 'summary', label: '摘要', componentName: 'TextField' }],
    })).toThrow('agentRef');
  });

  test.each(['AI_LLM', 'AI_AGENT'])('%s defaults to terminate and rejects retry on input and resolve', async (type) => {
    const node = {
      type,
      model: PLATFORM_MODEL_VALUE,
      prompt: '总结工单',
      outputs: [{ fieldId: 'summary', label: '摘要', componentName: 'TextField' }],
    };
    expect(() => normalizeAiNodeInput({ ...node, errorStrategy: 'retry' })).toThrow(/errorStrategy/);

    const viewProps = normalizeAiNodeInput(node);
    expect(viewProps.aiPlusConfig.errorStrategy).toBe('terminate');
    viewProps.aiPlusConfig.errorStrategy = 'retry';
    const resolveNode = jest.fn();
    await expect(resolveAiNodeWithCatalog(viewProps, { catalog: makeCatalog(), resolveNode }))
      .rejects.toThrow(/errorStrategy/);
    expect(resolveNode).not.toHaveBeenCalled();
  });

  test('resolves AI_AGENT node with builtinTools and executionMode TASK (no executor)', async () => {
    const catalog = makeCatalog();
    const viewProps = normalizeAiNodeInput({
      type: 'AI_AGENT',
      agentRef: 'official',
      model: { source: 'PLATFORM', modelCode: 'qwen-max' },
      prompt: '核查客户 ${textField_customer}',
      outputs: [{ fieldId: 'result', label: '核查结论', componentName: 'TextField' }],
      builtinTools: [
        {
          toolId: 'bt_orders',
          toolType: 'yida_query_data',
          name: '查询订单',
          config: { formUuid: 'FORM-ORDER', formName: '订单表', formType: 'FORM', maxRowsLimit: 100 },
        },
      ],
      maxSteps: 8,
      timeoutSeconds: 90,
      errorStrategy: 'ignore',
    });

    let capturedDefinition = null;
    const resolved = await resolveAiNodeWithCatalog(viewProps, {
      catalog,
      fetchQoderModels: async () => ({ items: [] }),
      resolveNode: async (definition) => {
        capturedDefinition = definition;
        return {
          taskType: 'agent',
          timeoutSeconds: 90,
          config: { keyId: 'key_1', snapshot: 'signed_snapshot_abc' },
        };
      },
    });

    expect(capturedDefinition).toMatchObject({
      taskType: 'agent',
      agentRef: 'official',
      model: { source: 'PLATFORM', modelCode: 'qwen-max' },
      timeoutSeconds: 90,
      agentConfig: {
        maxSteps: 8,
        builtinTools: [
          {
            toolId: 'bt_orders',
            toolType: 'yida_query_data',
            name: '查询订单',
            config: {
              formUuid: 'FORM-ORDER',
              formName: '订单表',
              formType: 'FORM',
              maxRowsLimit: 100,
              filterMode: 'AI_AUTO',
              fieldMode: 'AI_AUTO',
            },
          },
        ],
      },
    });
    expect(resolved.aiPlusConfig).toEqual({
      taskType: 'agent',
      config: { keyId: 'key_1', snapshot: 'signed_snapshot_abc' },
      timeoutSeconds: 90,
      executionMode: 'TASK',
      inputs: { input1: { mode: 'variable', value: 'textField_customer' } },
      errorStrategy: 'ignore',
    });
    expect(resolved.aiPlusConfig.executor).toBeUndefined();
  });

  test('resolves Qoder Cloud AI_AGENT with providerModel', async () => {
    const catalog = makeCatalog();
    const viewProps = normalizeAiNodeInput({
      type: 'AI_AGENT',
      agentRef: 'qoder_agent',
      model: 'qwen3-coder',
      prompt: '根据工单 ${textField_title} 查询历史记录',
      outputs: [{ fieldId: 'answer', label: '结果', componentName: 'TextField' }],
      builtinTools: [{ formUuid: 'FORM-HISTORY' }],
    });

    let capturedDefinition = null;
    const resolved = await resolveAiNodeWithCatalog(viewProps, {
      catalog,
      fetchQoderModels: async () => ({ items: [{ id: 'qwen3-coder', name: 'Qwen3 Coder' }] }),
      resolveNode: async (definition) => {
        capturedDefinition = definition;
        return {
          taskType: 'agent',
          timeoutSeconds: 120,
          config: { keyId: 'key_q', snapshot: 'snap_q' },
        };
      },
    });

    expect(capturedDefinition.providerModel).toBe('qwen3-coder');
    expect(capturedDefinition.model).toBeUndefined();
    expect(resolved.aiPlusConfig.executionMode).toBe('TASK');
  });
});

describe('integration ai-options command', () => {
  test('returns normalized agents, models, and qoderModels in json mode', async () => {
    const logs = [];
    const spy = jest.spyOn(console, 'log').mockImplementation((line) => logs.push(line));
    try {
      const result = await runAiOptions(['APP_TEST', '--json'], {
        authRef: { baseUrl: 'https://www.aliwork.com' },
        getAutomationAgentOptions: async (_authRef, { scope }) => (
          scope === 'agents'
            ? { agents: [{ id: 'official', name: '官方', provider: 'YIDA_CLOUD' }, { id: 'q1', name: 'Qoder', provider: 'QODER_CLOUD' }] }
            : { models: [{ source: 'PLATFORM', modelCode: 'qwen-max', displayName: 'Qwen Max' }] }
        ),
        getAutomationAgentModels: async () => ({ items: [{ id: 'qwen3-coder', name: 'Qwen3 Coder' }] }),
      });

      expect(result.success).toBe(true);
      expect(result.agents).toHaveLength(2);
      expect(result.models[0].value).toBe(PLATFORM_MODEL_VALUE);
      expect(result.qoderModels.q1[0].value).toBe('qwen3-coder');
      expect(JSON.parse(logs[0]).appType).toBe('APP_TEST');
    } finally {
      spy.mockRestore();
    }
  });

  test('integration-api rejects HTTP 200 responses with errorCode 404 or missing scope array', async () => {
    jest.resetModules();
    jest.doMock('../lib/core/yida-client', () => ({
      createYidaClient: () => ({
        get: async () => ({
          success: true,
          errorCode: 404,
          content: {},
          errorMsg: 'No handler found for GET /query/automationAgent/options.json',
        }),
        postForm: async () => ({
          success: true,
          errorCode: 404,
          content: {},
          errorMsg: 'No handler found for POST /query/automationAgent/resolve.json',
        }),
      }),
    }));
    try {
      const {
        getAutomationAgentOptions,
        resolveAutomationAgentNode,
      } = require('../lib/integration/integration-api');
      await expect(
        getAutomationAgentOptions({ baseUrl: 'https://ding.aliwork.com' }, { appType: 'APP_TEST', scope: 'models' })
      ).rejects.toThrow('No handler found');
      await expect(
        resolveAutomationAgentNode({ baseUrl: 'https://ding.aliwork.com' }, { appType: 'APP_TEST', definition: { taskType: 'model_once' } })
      ).rejects.toThrow('No handler found');
    } finally {
      jest.resetModules();
    }
  });
});

describe('AI prompt output bindings', () => {
  function ai(id, fieldId, prompt, type = 'AI_LLM') {
    return { id, type, name: id, model: PLATFORM_MODEL_VALUE, prompt,
      ...(type === 'AI_AGENT' ? { agentRef: 'official' } : {}),
      outputs: [{ fieldId, label: fieldId, componentName: 'TextField' }] };
  }
  const nodes = () => [
    ai('ticket_class', 'category', '${textField_customer}'),
    ai('risk_check', 'risk_summary', '${ticket_class_category}', 'AI_AGENT'),
    ai('reply', 'text', '${ticket_class_category} ${risk_check_risk_summary} ${ticket_class_category}'),
  ];
  const apply = (draft, ...changes) => applyFlowDraft({
    kind: 'logic_flow', appType: 'APP_TEST', draft, changes,
  }).draft;
  const build = list => buildSpecProcessAndViewJson({
    spec: { events: ['insert'], nodes: list }, formUuid: 'FORM-TRIGGER', appType: 'APP_TEST', deferAiResolve: true,
  });
  const prompt = node => node.props.aiPlusConfig.promptConfig.userPrompt;
  const ref = (node, field) => '${' + node.id + '_' + field + '}';

  test('binds declared fields by complete alias and ID, preserving repeated variables and existing draft sources', () => {
    const draft = apply(makeLogicDraft(), { op: 'insert', nodes: nodes() });
    const [, classify, risk, reply] = draft.schema.children;
    const category = ref(classify, 'category');
    const summary = ref(risk, 'risk_summary');
    expect(prompt(risk)).toBe(category);
    expect(prompt(reply)).toBe([category, summary, category].join(' '));
    const edited = apply(draft, { op: 'update', nodeId: reply.id, changes: { prompt: '${risk_check_risk_summary}' } });
    expect(prompt(edited.schema.children[3])).toBe(summary);
    const appended = apply(edited, { op: 'insert', afterId: reply.id, nodes: [ai('final', 'text', category + summary)] });
    expect(prompt(appended.schema.children[4])).toBe(category + summary);
    for (const change of [
      { op: 'remove', nodeId: risk.id },
      { op: 'move', nodeId: risk.id, afterId: reply.id },
      { op: 'update', nodeId: risk.id, changes: { outputs: [{ fieldId: 'other', label: '其他' }] } },
    ]) {
      expect(() => apply(edited, change)).toThrow(/requires an upstream|AI output/);
    }
  });

  test('compiles the same flat inputs for create and update and protects downstream references', () => {
    const record = build(nodes());
    const [, classify, risk, reply] = record.viewJson.schema.children;
    expect(compilePromptWithAttachments(prompt(reply)).inputs).toEqual({
      input1: { mode: 'variable', value: classify.id + '_category' },
      input2: { mode: 'variable', value: risk.id + '_risk_summary' },
    });
    const patch = (id, changes) => applyPatch(record, { nodes: [{ id, ai: changes }] });
    const edited = patch('reply', { prompt: '${risk_check_risk_summary}' });
    expect(prompt(edited.viewJson.schema.children[3])).toBe(ref(risk, 'risk_summary'));
    expect(() => patch('risk_check', { outputs: [{ fieldId: 'gone', label: '其他' }] })).toThrow();
    expect(() => patch('reply', { prompt: '${risk_check.risk_summary}' })).toThrow();
    const renamed = applyPatch(record, { nodes: [
      { id: 'reply', ai: { prompt: '${risk_check_new_summary}' } },
      { id: 'risk_check', ai: { outputs: [{ fieldId: 'new_summary', label: '新结论' }] } },
    ] });
    expect(prompt(renamed.viewJson.schema.children[3])).toBe(ref(risk, 'new_summary'));
  });

  test.each(['${ticket_class.category}', '${ticket_class}.category', '${ticket_class_missing}'])(
    'rejects invalid AI paths instead of emitting or repairing %s', invalid => {
      const list = [nodes()[0], ai('reply', 'text', invalid)];
      expect(() => apply(makeLogicDraft(), { op: 'insert', nodes: list })).toThrow(/AI output/);
      expect(() => build(list)).toThrow(/AI output/);
    });

  test('rejects future sources and ambiguous aliases containing underscores', () => {
    const [first, second] = nodes();
    expect(() => build([second, first])).toThrow(/upstream/);
    expect(() => build([first, ai('ticket', 'class_category', '分类'), second])).toThrow(/ambiguous/i);
  });

  test('only allows visible AI outputs, keeping form variables and query paths distinct', () => {
    const [first, second] = nodes();
    const parallel = [{ type: 'parallel', branches: [
      { all: true, nodes: [first] }, { all: true, nodes: [second] },
    ] }];
    expect(() => build(parallel)).toThrow(/upstream/);
    expect(() => apply(makeLogicDraft(), { op: 'insert', nodes: parallel })).toThrow(/upstream/);
    const inputs = [first, { type: 'getSelf', id: 'lookup' },
      ai('last', 'out', '${textField_customer} ${lookup.category} ${ticket_class_category}')];
    const result = build(inputs);
    const [, producer, query, consumer] = result.viewJson.schema.children;
    expect(prompt(consumer)).toBe('${textField_customer} ${' + query.id + '.category} ' + ref(producer, 'category'));
    expect(build(inputs).nodeIdMap).toEqual(result.nodeIdMap);
    expect(prompt(build(inputs).viewJson.schema.children[3])).toBe(prompt(consumer));
  });
});

describe('logic_flow designer draft mode with AIPlusExecutor', () => {
  test('inserts, outlines, updates, and protects upstream graph references for AI nodes', () => {
    const draft = makeLogicDraft();
    const inserted = applyFlowDraft({
      kind: 'logic_flow',
      appType: 'APP_TEST',
      draft,
      changes: [
        {
          op: 'insert',
          nodes: [
            {
              type: 'getSelf',
              id: 'self_rec',
              name: '获取当前工单',
              formType: 'receipt',
            },
            {
              type: 'AI_AGENT',
              id: 'ai_agent',
              name: '智能分析',
              agentRef: 'official',
              model: PLATFORM_MODEL_VALUE,
              prompt: '分析当前客户 ${self_rec.textField_customer} 并查订单',
              outputs: [
                { fieldId: 'risk', label: '风险等级', componentName: 'TextField' },
              ],
              builtinTools: [
                { toolId: 'bt_1', formUuid: 'FORM-ORDER', formName: '订单表', formType: 'FORM' },
              ],
            },
          ],
        },
      ],
    });

    const queryNode = inserted.draft.schema.children[1];
    const aiNode = inserted.draft.schema.children[2];
    expect(aiNode.componentName).toBe('AIPlusExecutor');
    expect(aiNode.props.aiExecuteType).toBe('AI_AGENT');
    expect(aiNode.props.aiPlusConfig.promptConfig.userPrompt).toBe(
      `分析当前客户 \${${queryNode.id}.textField_customer} 并查订单`
    );
    expect(aiNode.props.aiPlusConfig.builtinTools[0].config.formUuid).toBe('FORM-ORDER');

    const outline = summarizeFlowDraft(inserted.draft, { kind: 'logic_flow' });
    const aiOutline = outline.nodes.find((item) => item.id === aiNode.id);
    expect(aiOutline).toMatchObject({
      componentName: 'AIPlusExecutor',
      aiExecuteType: 'AI_AGENT',
      agentRef: 'official',
      outputs: [{ fieldId: 'risk', label: '风险等级', componentName: 'TextField' }],
      builtinTools: [{ toolId: 'bt_1', toolType: 'yida_query_data', name: '查询数据 · 订单表', formUuid: 'FORM-ORDER' }],
    });

    const updated = applyFlowDraft({
      kind: 'logic_flow',
      appType: 'APP_TEST',
      draft: inserted.draft,
      changes: [
        {
          op: 'update',
          nodeId: aiNode.id,
          changes: {
            name: '智能风控分析',
            prompt: `重新核查 \${${queryNode.id}.textField_customer}`,
            errorStrategy: 'ignore',
          },
        },
      ],
    });
    const updatedAi = updated.draft.schema.children[2];
    expect(updatedAi.props.name).toBe('智能风控分析');
    expect(updatedAi.props.aiPlusConfig.errorStrategy).toBe('ignore');
    expect(updatedAi.props.aiPlusConfig.promptConfig.userPrompt).toBe(`重新核查 \${${queryNode.id}.textField_customer}`);

    // Removing the upstream query node referenced by AIPlusExecutor must be blocked by graph validation.
    expect(() => applyFlowDraft({
      kind: 'logic_flow',
      appType: 'APP_TEST',
      draft: updated.draft,
      changes: [{ op: 'remove', nodeId: queryNode.id }],
    })).toThrow(/requires an upstream node/);
  });

  test('keeps legacy AINode / AIExecutor with workFlowRules opaque and rejects raw aiPlusConfig in draft', () => {
    const draft = makeLogicDraft({
      componentName: 'AIExecutor',
      id: 'legacy_ai',
      props: { name: '旧 AI 节点', workFlowRules: { flowId: 'G-FLOW-1' } },
    });
    expect(() => applyFlowDraft({
      kind: 'logic_flow',
      appType: 'APP_TEST',
      draft,
      changes: [{ op: 'update', nodeId: 'legacy_ai', changes: { name: '新名字' } }],
    })).toThrow(/does not support draft edits/);

    expect(() => applyFlowDraft({
      kind: 'logic_flow',
      appType: 'APP_TEST',
      draft: makeLogicDraft(),
      changes: [{
        op: 'insert',
        nodes: [{
          type: 'AI_LLM',
          prompt: 'hi',
          outputs: [{ fieldId: 'out', label: '输出' }],
          aiPlusConfig: {},
        }],
      }],
    })).toThrow(/Unsupported raw native field "aiPlusConfig"/);
  });
});

describe('integration spec builder, update patch, and readback for AIPlusExecutor', () => {
  test('builds viewJson (editable) and processJson (sealed snapshot) and verifies readback', async () => {
    const spec = {
      events: ['insert'],
      nodes: [
        {
          type: 'AI_LLM',
          id: 'ai_classify',
          name: '工单分类',
          model: PLATFORM_MODEL_VALUE,
          prompt: '请分类：${textField_title}',
          outputs: [{ fieldId: 'category', label: '分类', componentName: 'TextField' }],
        },
      ],
    };

    const built = buildSpecProcessAndViewJson({
      spec,
      processCode: 'LPROC-TEST',
      formUuid: 'FORM-TRIGGER',
      appType: 'APP_TEST',
      flowName: '工单分类流',
      deferAiResolve: true,
    });

    const aiNodeId = built.nodeIdMap.ai_classify;
    const viewAi = built.viewJson.schema.children.find((node) => node.id === aiNodeId);
    expect(viewAi.componentName).toBe('AIPlusExecutor');
    expect(viewAi.props.aiPlusConfig.config).toBeUndefined();

    const resolvedMap = new Map([
      [aiNodeId, {
        aiExecuteType: 'AI_LLM',
        aiPlusConfig: {
          taskType: 'model_once',
          config: { keyId: 'k1', snapshot: 'snap_1' },
          timeoutSeconds: 120,
          executionMode: 'TASK',
          inputs: { input1: { mode: 'variable', value: 'textField_title' } },
          errorStrategy: 'terminate',
        },
        outputs: [{ fieldId: 'category', name: 'category', label: '分类', componentName: 'TextField' }],
      }],
    ]);
    applyResolvedAiNodes(built.processJson, resolvedMap);

    const processAi = built.processJson.nodes.find((node) => node.nodeId === aiNodeId);
    expect(processAi.type).toBe('AIPlusExecutor');
    expect(processAi.props.aiPlusConfig.executionMode).toBe('TASK');
    expect(processAi.props.aiPlusConfig.config).toEqual({ keyId: 'k1', snapshot: 'snap_1' });

    const expectedAiExecutors = projectAiExecutors(built.viewJson);
    expect(expectedAiExecutors).toEqual([
      {
        nodeId: aiNodeId,
        aiExecuteType: 'AI_LLM',
        agentRef: '',
        outputIds: ['category'],
        builtinToolFormUuids: [],
        mcpToolCount: 0,
      },
    ]);

    const verified = await verifyLogicflowFinalState(
      { baseUrl: 'https://www.aliwork.com' },
      {
        appType: 'APP_TEST',
        formUuid: 'FORM-TRIGGER',
        processCode: 'LPROC-TEST',
        expectedStatus: 'y',
        expectedAiExecutors,
      },
      {
        listAllLogicflows: async () => [{ processCode: 'LPROC-TEST', formUuid: 'FORM-TRIGGER', status: 'y' }],
        getLogicflowDetail: async () => ({ success: true, content: built.viewJson }),
      }
    );
    expect(verified.aiExecutorProjection).toBe('EXACT');

    // Patching AI node marks it dirty for re-resolve
    const patched = applyPatch(
      { processJson: built.processJson, viewJson: built.viewJson, nodeIdMap: built.nodeIdMap },
      { nodes: [{ id: 'ai_classify', ai: { prompt: '重新分类：${textField_title}', errorStrategy: 'ignore' } }] }
    );
    expect(patched._dirtyAiNodeIds).toEqual([aiNodeId]);
    const patchedViewAi = patched.viewJson.schema.children.find((node) => node.id === aiNodeId);
    expect(patchedViewAi.props.aiPlusConfig.errorStrategy).toBe('ignore');
    expect(patchedViewAi.props.aiPlusConfig.promptConfig.userPrompt).toBe('重新分类：${textField_title}');
  });

  test.each(['AI_LLM', 'AI_AGENT'])('updates a designer %s node and replaces only its signed snapshot', (aiExecuteType) => {
    const outputs = [{ fieldId: 'summary', label: '结果', componentName: 'TextField' }];
    const legacy = { nodeId: 'legacy', type: 'AIExecutor', props: { action: { flowId: 'old' } } };
    const record = {
      nodeIdMap: {},
      processJson: { nodes: [
        { nodeId: 'ai1', type: 'AIPlusExecutor', props: {
          aiExecuteType, outputs, aiPlusConfig: { config: { keyId: 'key', snapshot: 'before' } },
        } },
        legacy,
      ] },
      viewJson: { schema: { children: [
        { id: 'ai1', componentName: 'AIPlusExecutor', props: {
          aiExecuteType, outputs, aiPlusConfig: {
            model: PLATFORM_MODEL_VALUE,
            ...(aiExecuteType === 'AI_AGENT' ? { agentRef: 'official' } : {}),
            promptConfig: { userPrompt: '原提示词' },
          },
        } },
        { id: 'legacy', componentName: 'AINode', props: { workFlowRules: { flowId: 'old' } } },
      ] } },
    };
    const patch = { nodes: [{ id: 'ai1', ai: { prompt: '新提示词' } }] };
    const patched = applyPatch(record, patch);
    expect(patched._dirtyAiNodeIds).toEqual(['ai1']);
    const edited = patched.viewJson.schema.children[0].props;
    expect(edited.aiPlusConfig.promptConfig.userPrompt).toBe('新提示词');
    expect(edited.outputs.map(o => o.fieldId)).toEqual(['summary']);
    const resolved = { aiExecuteType, outputs, aiPlusConfig: { config: { keyId: 'key', snapshot: 'after' } } };
    applyResolvedAiNodes(patched.processJson, new Map([['ai1', resolved], ['legacy', resolved]]));
    expect(patched.processJson.nodes[0].props).toEqual(resolved);
    expect(patched.processJson.nodes[1]).toEqual(legacy);

    record.processJson.nodes[0].type = 'AIExecutor';
    expect(() => applyPatch(record, patch)).toThrow(/ai patch/);
  });

  test('integration create resolves AI nodes in preflight before any remote write', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-ai-create-'));
    const specFile = path.join(tmpDir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify({
      events: ['insert'],
      nodes: [
        {
          type: 'AI_AGENT',
          id: 'agent_1',
          name: '订单智能核查',
          agentRef: 'official',
          model: PLATFORM_MODEL_VALUE,
          prompt: '请核查客户 ${textField_customer}',
          outputs: [{ fieldId: 'risk', label: '风险等级', componentName: 'TextField' }],
          builtinTools: [{ formUuid: 'FORM-ORDER', maxRowsLimit: 50 }],
        },
      ],
    }));

    const callOrder = [];
    jest.resetModules();
    jest.doMock('../lib/core/utils', () => ({
      loadAuthData: () => ({ cookies: [{ name: 'tianshu_csrf_token', value: 'csrf' }], corp_id: 'corp1', user_id: 'u1' }),
      triggerLogin: jest.fn(),
      resolveBaseUrl: () => 'https://www.aliwork.com',
    }));
    jest.doMock('../lib/app/form-navigation', () => ({
      fetchFormPageList: async () => [
        { formUuid: 'FORM-TRIGGER', formName: '工单表', formType: 'receipt' },
        { formUuid: 'FORM-ORDER', formName: '历史订单表', formType: 'receipt' },
      ],
      resolveLocalizedText: (value, fallback) => value || fallback,
    }));
    jest.doMock('../lib/process/services/process-service', () => ({
      assertAutomationCycle: async () => {},
    }));
    jest.doMock('../lib/integration/integration-baseline', () => ({
      recordBaseline: async () => ({ available: true }),
    }));
    const saveProcessMock = jest.fn(async () => {
      callOrder.push('saveProcess');
      return { success: true };
    });
    const createLogicflowMock = jest.fn(async () => {
      callOrder.push('createLogicflow');
      return 'LPROC-AI-001';
    });
    jest.doMock('../lib/integration/integration-api', () => ({
      getFormSchema: async () => [],
      createLogicflow: createLogicflowMock,
      saveProcess: saveProcessMock,
      getAutomationAgentOptions: async (_authRef, { scope }) => {
        callOrder.push(`options:${scope}`);
        return scope === 'agents'
          ? { agents: [{ id: 'official', name: '官方', provider: 'YIDA_CLOUD', supportsMcp: true }] }
          : { models: [{ source: 'PLATFORM', modelCode: 'qwen-max', displayName: 'Qwen Max' }] };
      },
      getAutomationAgentModels: async () => ({ items: [] }),
      resolveAutomationAgentNode: async (_authRef, { definition }) => {
        callOrder.push('resolve');
        expect(definition.agentConfig.builtinTools[0].config).toMatchObject({
          formUuid: 'FORM-ORDER',
          formName: '历史订单表',
          formType: 'FORM',
          maxRowsLimit: 50,
          filterMode: 'AI_AUTO',
          fieldMode: 'AI_AUTO',
        });
        return {
          taskType: 'agent',
          timeoutSeconds: 120,
          config: { keyId: 'key_prod', snapshot: 'snap_prod' },
        };
      },
    }));

    const logs = [];
    const logSpy = jest.spyOn(console, 'log').mockImplementation((line) => logs.push(line));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { run } = require('../lib/integration/integration-create');
      await run(['APP_TEST', 'FORM-TRIGGER', 'AI订单核查', '--spec', specFile]);

      expect(callOrder).toEqual(['options:agents', 'options:models', 'resolve', 'createLogicflow', 'saveProcess']);
      const savedArgs = saveProcessMock.mock.calls[0][1];
      const savedProcessAi = savedArgs.processJson.nodes.find((node) => node.type === 'AIPlusExecutor');
      const savedViewAi = savedArgs.viewJson.schema.children.find((node) => node.componentName === 'AIPlusExecutor');
      expect(savedProcessAi.props.aiPlusConfig.executionMode).toBe('TASK');
      expect(savedProcessAi.props.aiPlusConfig.config).toEqual({ keyId: 'key_prod', snapshot: 'snap_prod' });
      expect(savedViewAi.props.aiPlusConfig.builtinTools[0].config.formName).toBe('历史订单表');
      expect(JSON.parse(logs[logs.length - 1])).toMatchObject({
        success: true,
        processCode: 'LPROC-AI-001',
      });
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      jest.resetModules();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
