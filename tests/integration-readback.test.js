'use strict';

jest.mock('../lib/integration/integration-check', () => ({
  listAllLogicflows: jest.fn(),
}));
jest.mock('../lib/integration/integration-api', () => ({
  getLogicflowDetail: jest.fn(),
}));

const { listAllLogicflows } = require('../lib/integration/integration-check');
const { getLogicflowDetail } = require('../lib/integration/integration-api');
const {
  projectAddDataAssignments,
  projectConnectorAssignments,
  projectSystemTokenBindings,
  verifyLogicflowFinalState,
} = require('../lib/integration/integration-readback');
const { setLanguage } = require('../lib/core/i18n');
const { buildSpecProcessAndViewJson } = require('../lib/integration/integration-spec-builder');
const { projectBatchData } = require('../lib/integration/integration-batch-data');
const { batchFixture } = require('./helpers/integration-batch-fixture');
const { deleteFixture, deleteSchemas } = require('./helpers/integration-delete-fixture');
const { projectDataDeletes } = require('../lib/integration/integration-data-delete');

describe('integration control-plane readback', () => {
  function deleteReadback() {
    const view = buildSpecProcessAndViewJson({
      spec: deleteFixture(), appType: 'APP-TEST', formUuid: 'FORM-TRIGGER', processCode: 'LPROC-DELETE',
      formSchemasByUuid: deleteSchemas,
    }).viewJson;
    const detail = JSON.parse(JSON.stringify(view));
    const dependencies = {
      listAllLogicflows: async () => [{ formUuid: 'FORM-TRIGGER', processCode: 'LPROC-DELETE', status: 'y' }],
      getLogicflowDetail: async () => ({ success: true, content: view }),
      queryProcessVersions: jest.fn(async () => ({ success: true, content: { data: [{ id: 51, version: 2, status: 'PUBLISHED' }] } })),
      getProcessById: jest.fn(async () => ({ success: true, content: detail })),
    };
    return { detail, dependencies, input: { appType: 'APP-TEST', formUuid: 'FORM-TRIGGER', processCode: 'LPROC-DELETE',
      expectedStatus: 'y', expectedDataDeletes: projectDataDeletes(view) } };
  }

  test('verifies the delete selector on the exact published version', async () => {
    const { dependencies, input } = deleteReadback();
    await expect(verifyLogicflowFinalState({}, input, dependencies)).resolves.toMatchObject({
      dataDeleteProjection: 'EXACT', dataDeleteVersion: { processId: '51', processVersion: 2 },
    });
    expect(dependencies.queryProcessVersions).toHaveBeenCalledWith({}, 'APP-TEST', 'LPROC-DELETE', 'PUBLISHED', { pageSize: 2 });
    expect(dependencies.getProcessById).toHaveBeenCalledWith({}, expect.objectContaining({ processId: '51', processVersion: 2 }));
  });

  test.each([
    ['missing deletion', (nodes) => { nodes.splice(nodes.findIndex(node => node.componentName === 'DeleteDataNode'), 1); }],
    ['changed reference', (nodes) => { nodes.find(node => node.componentName === 'DeleteDataNode').props.deleteData.sourceId = 'different'; }],
    ['changed target', (nodes) => { nodes.find(node => node.componentName === 'GetBatchDataNode').props.getData.sourceId = 'FORM-OTHER'; }],
    ['changed condition', (nodes) => { nodes.find(node => node.componentName === 'GetBatchDataNode').props.getData.condition.rules[0].ruleValue = 'batch-B'; }],
    ['changed limit', (nodes) => { nodes.find(node => node.componentName === 'GetBatchDataNode').props.getData.quantity = 42; }],
  ])('rejects a published delete readback with %s', async (_name, mutate) => {
    const { detail, dependencies, input } = deleteReadback();
    mutate(detail.schema.children);
    await expect(verifyLogicflowFinalState({}, input, dependencies)).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_DATA_DELETE_MISMATCH',
    });
  });
  test('checks the exact published manual trigger identity, accepting the native eventType field', async () => {
    const input = { appType: 'APP-TEST', formUuid: 'FORM-TRIGGER', processCode: 'LPROC-MANUAL',
      expectedStatus: 'y', expectedCustomButton: 'manual-start' };
    const start = { triggerType: 'FormActionEvent', formUuid: input.formUuid };
    const detail = { schema: { componentName: 'CanvasEngine', children: [
      { componentName: 'StartNode', id: 'manual-start', props: { start } },
    ] } };
    const flow = { formUuid: input.formUuid, processCode: input.processCode, status: 'y', eventType: 6 };
    const version = { code: input.processCode, status: 'PUBLISHED', id: 51, version: '2' };
    const dependencies = {
      listAllLogicflows: jest.fn(async () => [flow]),
      getLogicflowDetail: async () => ({ success: true, content: detail }),
      queryProcessVersions: jest.fn(async () => ({ success: true, content: { data: [version] } })),
      getProcessById: jest.fn(async () => ({ success: true, content: detail })),
    };
    await expect(verifyLogicflowFinalState({}, input, dependencies)).resolves.toMatchObject({
      customButtonVersion: { processId: '51', processVersion: 2 },
    });
    expect(dependencies.getProcessById).toHaveBeenCalledWith({}, expect.objectContaining({ processId: '51', processVersion: 2 }));
    start.formEventType = ['insert'];
    await expect(verifyLogicflowFinalState({}, input, dependencies)).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_CUSTOM_BUTTON_VERSION_UNVERIFIED',
    });
    delete start.formEventType;
    version.code = 'LPROC-OTHER';
    await expect(verifyLogicflowFinalState({}, input, dependencies)).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_CUSTOM_BUTTON_VERSION_UNVERIFIED',
    });
    flow.eventType = 1;
    await expect(verifyLogicflowFinalState({}, input, dependencies)).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_CUSTOM_BUTTON_TYPE_MISMATCH',
    });
  });

  test('verifies persisted batch controls and rejects a silent batch-to-single downgrade', async () => {
    const built = buildSpecProcessAndViewJson({ ...batchFixture(), appType: 'APP-TEST', formUuid: 'FORM-QUOTE' });
    const detail = JSON.parse(JSON.stringify(built.viewJson));
    const input = { appType: 'APP-TEST', formUuid: 'FORM-QUOTE', processCode: 'LPROC-BATCH', expectedBatchData: projectBatchData(built.viewJson) };
    const dependencies = { listAllLogicflows: async () => [{ formUuid: 'FORM-QUOTE', processCode: 'LPROC-BATCH', status: 'y' }],
      getLogicflowDetail: async () => ({ success: true, content: detail }) };
    expect(await verifyLogicflowFinalState({}, input, dependencies)).toMatchObject({ batchDataProjection: 'EXACT' });
    detail.schema.children.find(node => node.componentName === 'GetBatchDataNode').props.type = 'single';
    await expect(verifyLogicflowFinalState({}, input, dependencies)).rejects.toMatchObject({ code: 'INTEGRATION_READBACK_BATCH_MISMATCH' });
  });

  beforeEach(() => {
    setLanguage('zh');
    jest.clearAllMocks();
    listAllLogicflows.mockResolvedValue([
      { formUuid: 'FORM-A', processCode: 'LPROC-TARGET', status: 'y', name: 'target' },
      { formUuid: 'FORM-A', processCode: 'LPROC-OTHER', status: 'n', name: 'other' },
    ]);
    getLogicflowDetail.mockResolvedValue({
      success: true,
      content: { schema: { componentName: 'CanvasEngine', children: [] }, globalSetting: {} },
    });
  });

  test('projects systemToken binding presence without exposing its value', () => {
    const projected = projectSystemTokenBindings({ schema: { children: [{
      id: 'connector-1',
      componentName: 'ConnectorNode',
      props: {
        connectorRules: {
          connectorId: 'Http_yida',
          actionId: 'query',
          rules: [{
            name: 'Body',
            childList: [{
              name: 'systemToken',
              rules: [{ valueType: 'literal', value: 'secret-system-token' }],
            }],
          }],
        },
      },
    }] } });

    expect(projected).toEqual([{
      nodeId: 'connector-1',
      connectorId: 'Http_yida',
      actionId: 'query',
      bindings: [{ target: 'body.systemToken', bound: true }],
    }]);
    expect(JSON.stringify(projected)).not.toContain('secret-system-token');
  });

  test('projects nested connector assignments by full path without exposing systemToken', () => {
    const projected = projectConnectorAssignments({ schema: { children: [{
      id: 'connector-1',
      componentName: 'ConnectorNode',
      props: { connectorRules: {
        connectorId: 'Http_owned',
        actionId: 'queryUser',
        rules: [{
          name: 'Body',
          rules: [],
          childList: [
            { name: 'userid', rules: [{ valueType: 'processVar', value: 'textField_owner' }] },
            { name: 'systemToken', rules: [{ valueType: 'literal', value: 'secret-system-token' }] },
          ],
        }],
      } },
    }] } });

    expect(projected).toEqual([{
      nodeId: 'connector-1',
      connectorId: 'Http_owned',
      actionId: 'queryUser',
      connectionId: '',
      assignments: [
        { path: 'Body.systemToken', valueType: 'literal', bound: true },
        { path: 'Body.userid', valueType: 'processVar', value: 'textField_owner' },
      ],
    }]);
    expect(JSON.stringify(projected)).not.toContain('secret-system-token');
  });

  test('normalizes connector identity values for stable platform readback comparison', () => {
    const projected = projectConnectorAssignments({ schema: { children: [{
      id: 1001,
      componentName: 'ConnectorNode',
      props: {
        connectorRules: {
          connectorId: 917319,
          actionId: 42,
          connectionId: 7,
          rules: [],
        },
      },
    }] } });

    expect(projected).toEqual([{
      nodeId: '1001',
      connectorId: '917319',
      actionId: '42',
      connectionId: '7',
      assignments: [],
    }]);
  });

  test('native rule tree is authoritative over stale childList metadata', () => {
    const detail = { schema: { children: [{ id: 'connector-1', componentName: 'ConnectorNode', props: { connectorRules: {
      connectorId: 'Http_owned', actionId: 'owned', rules: [{ name: 'Body', valueType: 'Object',
        childList: [{ name: 'systemToken', rules: [{ valueType: 'literal', value: 'stale-secret' }] }],
        rules: [
          null,
          { name: 'systemToken', valueType: 'literal', value: '' },
          { name: 'options', valueType: 'Object', rules: [{ name: 'count', valueType: 'literal', value: 7 }] },
        ],
      }],
    } } }] } };
    expect(projectConnectorAssignments(detail)[0].assignments).toEqual([
      { path: 'Body.options.count', valueType: 'literal', value: 7 },
      { path: 'Body.systemToken', valueType: 'literal', bound: false },
    ]);
    expect(projectSystemTokenBindings(detail)[0].bindings).toEqual([{ target: 'body.systemToken', bound: false }]);
    expect(JSON.stringify(projectConnectorAssignments(detail))).not.toContain('stale-secret');
  });

  test('requires exact connector assignment readback when requested', async () => {
    const expected = [{
      nodeId: 'connector-1', connectorId: 'Http_owned', actionId: 'queryUser',
      connectionId: '',
      assignments: [{ path: 'Body.userid', valueType: 'processVar', value: 'textField_owner' }],
    }];
    getLogicflowDetail.mockResolvedValue({
      success: true,
      content: { schema: { children: [{
        id: 'connector-1', componentName: 'ConnectorNode',
        props: { connectorRules: {
          connectorId: 'Http_owned', actionId: 'queryUser',
          rules: [{ name: 'Body', childList: [{ name: 'userid', rules: [] }] }],
        } },
      }] } },
    });

    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET',
      expectedStatus: 'y', expectedConnectorAssignments: expected,
    })).rejects.toMatchObject({ code: 'INTEGRATION_READBACK_CONNECTOR_ASSIGNMENTS_MISMATCH' });
  });

  test('requires the systemToken server-side binding in published detail readback', async () => {
    const expected = [{
      nodeId: 'connector-1', connectorId: 'Http_yida', actionId: 'query',
      bindings: [{ target: 'body.systemToken', bound: true }],
    }];
    getLogicflowDetail.mockResolvedValue({
      success: true,
      content: { schema: { children: [{
        id: 'connector-1', componentName: 'ConnectorNode',
        props: { connectorRules: {
          connectorId: 'Http_yida', actionId: 'query',
          rules: [{ name: 'Body', childList: [{ name: 'systemToken', rules: [] }] }],
        } },
      }] } },
    });
    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET',
      expectedStatus: 'y', expectedSystemTokenBindings: expected,
    })).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_SYSTEM_TOKEN_BINDING_MISMATCH',
      details: expect.not.objectContaining({ value: expect.anything() }),
    });
  });

  test('requires an exact processCode/formUuid list match and a non-empty detail readback', async () => {
    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A',
      formUuid: 'FORM-A',
      processCode: 'LPROC-TARGET',
      expectedStatus: 'y',
    })).resolves.toEqual(expect.objectContaining({
      verificationLevel: 'PLATFORM_LIST_EXACT_DETAIL_PRESENT',
      processCode: 'LPROC-TARGET',
      status: 'y',
      exactMatchCount: 1,
      detailReadback: true,
      detailProvenance: 'SUCCESS_CONTENT_WRAPPER',
    }));

    expect(listAllLogicflows).toHaveBeenCalledWith({}, 'APP-A', expect.objectContaining({
      formUuid: 'FORM-A',
    }));
    expect(getLogicflowDetail).toHaveBeenCalledWith({}, {
      appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET',
    });
  });

  test.each([
    ['missing exact list row', [], 'INTEGRATION_READBACK_EXACT_MATCH_FAILED'],
    ['duplicate exact list rows', [
      { formUuid: 'FORM-A', processCode: 'LPROC-TARGET', status: 'y' },
      { formUuid: 'FORM-A', processCode: 'LPROC-TARGET', status: 'y' },
    ], 'INTEGRATION_READBACK_EXACT_MATCH_FAILED'],
    ['wrong final status', [
      { formUuid: 'FORM-A', processCode: 'LPROC-TARGET', status: 'n' },
    ], 'INTEGRATION_READBACK_STATUS_MISMATCH'],
  ])('fails closed for %s', async (_label, rows, code) => {
    listAllLogicflows.mockResolvedValue(rows);
    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET', expectedStatus: 'y',
    })).rejects.toMatchObject({ code });
  });

  test.each([null, '', {}, { success: true }, { success: false, content: { schema: {} } }, { success: true, content: null }])(
    'fails closed when detail cannot prove the target exists: %p',
    async (detail) => {
      getLogicflowDetail.mockResolvedValue(detail);
      await expect(verifyLogicflowFinalState({}, {
        appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET', expectedStatus: 'y',
      })).rejects.toMatchObject({ code: 'INTEGRATION_READBACK_DETAIL_UNVERIFIED' });
    }
  );

  test.each([
    [{ processCode: 'LPROC-OTHER', formUuid: 'FORM-A', schema: {} }, 'processCode'],
    [{ processCode: 'LPROC-TARGET', formUuid: 'FORM-OTHER', schema: {} }, 'formUuid'],
  ])('rejects non-empty detail whose projected %s conflicts with the exact list target', async (content, field) => {
    setLanguage('ja');
    getLogicflowDetail.mockResolvedValue({ success: true, content });
    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A', formUuid: 'FORM-A', processCode: 'LPROC-TARGET', expectedStatus: 'y',
    })).rejects.toMatchObject({
      code: 'INTEGRATION_READBACK_DETAIL_IDENTITY_MISMATCH',
      message: `ロジックフロー詳細の識別情報が対象と一致しません：${field}`,
      details: expect.objectContaining({ field }),
    });
  });

  test('requires exact AddData assignment readback when the caller supplies an expected projection', async () => {
    const expected = [{
      nodeId: 'add-1',
      assignments: [{ column: 'textField_name', valueType: 'literal', value: 'Ada' }],
    }];
    getLogicflowDetail.mockResolvedValue({
      success: true,
      content: {
        schema: {
          componentName: 'CanvasEngine',
          children: [{
            componentName: 'AddDataNode',
            id: 'add-1',
            props: { addDataRules: { assignments: [] } },
          }],
        },
      },
    });

    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A',
      formUuid: 'FORM-A',
      processCode: 'LPROC-TARGET',
      expectedStatus: 'y',
      expectedAddDataAssignments: expected,
    })).rejects.toMatchObject({ code: 'INTEGRATION_READBACK_ASSIGNMENTS_MISMATCH' });

    getLogicflowDetail.mockResolvedValue({
      success: true,
      content: {
        schema: {
          componentName: 'CanvasEngine',
          children: [{
            componentName: 'AddDataNode',
            id: 'add-1',
            props: { addDataRules: { assignments: expected[0].assignments } },
          }],
        },
      },
    });
    await expect(verifyLogicflowFinalState({}, {
      appType: 'APP-A',
      formUuid: 'FORM-A',
      processCode: 'LPROC-TARGET',
      expectedStatus: 'y',
      expectedAddDataAssignments: expected,
    })).resolves.toMatchObject({ addDataAssignmentProjection: 'EXACT' });
  });

  test('projects nested route AddData nodes by stable node id', () => {
    expect(projectAddDataAssignments({ schema: { children: [{
      componentName: 'ConditionContainer',
      children: [{
        componentName: 'AddDataNode',
        id: 'add-2',
        props: { addDataRules: { assignments: [{ name: 'textField_code', valueType: 'literal', value: '0012' }] } },
      }],
    }] } })).toEqual([{ nodeId: 'add-2', assignments: [{
      column: 'textField_code', valueType: 'literal', value: '0012',
    }] }]);
  });
});
