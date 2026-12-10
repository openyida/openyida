'use strict';

jest.mock('../lib/core/utils', () => ({
  loadAuthData: jest.fn(), resolveBaseUrl: jest.fn(() => 'https://www.aliwork.com'),
  httpGet: jest.fn(), httpPost: jest.fn(), triggerLogin: jest.fn(),
  requestWithAutoLogin: jest.fn((fn, session) => fn(session)),
}));
jest.mock('../lib/app/form-navigation', () => ({ fetchFormPageList: jest.fn() }));
jest.mock('../lib/app/services/form-mode-service', () => ({ readFormMode: jest.fn() }));

const { run } = require('../lib/core/query-data');
const utils = require('../lib/core/utils');
const navigation = require('../lib/app/form-navigation');
const formMode = require('../lib/app/services/form-mode-service');
const args = ['update', 'form', 'APP_TEST', '--inst-id', 'FINST-TEST', '--form-uuid', 'FORM-TEST',
  '--expect-form-name', 'TEST', '--expect-form-type', 'receipt',
  '--data-json', '{"dateField_added":0}', '--use-latest-version', 'y', '--verify-write'];
let record, publishedVersion, log;

function schema(latest) {
  const nodes = [{ componentName: 'TextField', props: { fieldId: 'textField_old' } }];
  if (latest) { nodes.push({ componentName: 'DateField', props: { fieldId: 'dateField_added' } }); }
  return { success: true, content: {
    formUuid: 'FORM-TEST', version: latest ? 2 : 1,
    pages: [{ id: 'FORM-TEST', componentsTree: nodes }],
    instanceData: [{ id: 'FORM-TEST', formInstId: 'FINST-TEST', flowData: { behaviors: nodes.map(node => ({
      fieldId: node.props.fieldId, componentName: node.componentName, fieldBehavior: 'NORMAL',
    })) } }],
  } };
}

beforeEach(() => {
  jest.clearAllMocks();
  publishedVersion = 1;
  record = { formInstId: 'FINST-TEST', modelUuid: 'FORM-TEST', version: 1, gmtModified: 100,
    formData: { textField_old: 'retained' },
    instValue: JSON.stringify([{ fieldId: 'textField_old', componentName: 'TextField', fieldData: { value: 'retained' } }]) };
  utils.loadAuthData.mockReturnValue({ auth_mode: 'token', corp_id: 'CORP-TEST', user_id: 'USER-TEST' });
  navigation.fetchFormPageList.mockResolvedValue([{ formUuid: 'FORM-TEST', formName: 'TEST', formType: 'receipt' }]);
  formMode.readFormMode.mockResolvedValue({ mode: 'receipt' });
  utils.httpGet.mockImplementation(async (_base, endpoint) => {
    if (endpoint.endsWith('getFormDataById.json')) { return { success: true, content: record }; }
    if (endpoint.endsWith('getFormSchema.json')) { return schema(true); }
    if (endpoint.endsWith('getFormSchemaInfo.json')) { return { success: true, content: { version: publishedVersion } }; }
    if (endpoint.endsWith('queryOperatePermission.json')) { return { success: true, content: { OPERATE_EDIT: 'y' } }; }
    if (endpoint.endsWith('getFormEditSchema.json')) { return schema(publishedVersion === 2); }
    throw new Error('Unexpected read: ' + endpoint);
  });
  utils.httpPost.mockImplementation(async (_base, _endpoint, body) => {
    const params = new URLSearchParams(body);
    record = { ...record, version: Number(params.get('version')),
      formData: { ...record.formData, ...JSON.parse(params.get('dataMap')) } };
    return { success: true };
  });
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

test('a field present only in the design draft is rejected without a write', async () => {
  await expect(run(args)).rejects.toMatchObject({ code: 'DATA_FORM_FIELDS_NOT_EDITABLE',
    details: { mutationPerformed: false, fields: [expect.objectContaining({ reason: 'unknown_or_misplaced_field' })] } });
  expect(utils.httpPost).not.toHaveBeenCalled();
  expect(record.version).toBe(1);
});

test('the same patch upgrades the old record after the new field is published', async () => {
  publishedVersion = 2;
  await run(args);
  expect(utils.httpPost).toHaveBeenCalledTimes(1);
  expect(utils.httpPost.mock.calls[0][1]).toBe('/dingtalk/web/APP_TEST/query/formdata/editFormDataByDataMap.json');
  const params = new URLSearchParams(utils.httpPost.mock.calls[0][2]);
  expect(params.get('gmtModified')).toBe('100');
  expect(JSON.parse(params.get('dataMap'))).toEqual({ dateField_added: 0 });
  expect(record.formData.textField_old).toBe('retained');
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ readbackVerified: true,
    verification: { instanceVersion: 2, expectedVersion: '2' } });
});
