'use strict';

jest.mock('../lib/core/yida-client', () => ({
  ...jest.requireActual('../lib/core/yida-client'),
  createYidaClient: jest.fn(),
}));

const { createYidaClient } = require('../lib/core/yida-client');
const { preflightReportSourceFields } = require('../lib/report/index');

const auth = { baseUrl: 'https://example.aliwork.com', corpId: 'corp-test', userId: 'user-test' };
const physicalFields = [{ cubeCode: 'FORM_TASKS', children: [
  { fieldCode: 'textField_task' },
  { label: '关联项目', children: [
    { fieldCode: 'associationFormField_project_text' },
    { fieldCode: 'associationFormField_project_all' },
    { fieldCode: 'associationFormField_project_value_all' },
  ] },
  { fieldCode: 'selectField_status' },
  { isDimension: true, children: [{ fieldCode: 'associationFormField_project' }] },
  { cubeCode: 'FORM_OTHER', children: [{ fieldCode: 'numberField_foreign' }] },
] }];

function charts(fieldCode) {
  return [{ type: 'table', cubeCode: 'FORM_TASKS', columnFields: [{ fieldCode }] }];
}

function transport(response) {
  const client = {
    getAuthRef: () => auth,
    get: jest.fn(async (endpoint, parameters) => {
      expect(endpoint).toBe('/alibaba/web/APP_TEST/visual/datasetRpc/getSimpleCubeModelList.json');
      expect(parameters(auth)).toMatchObject({
        cubeCodes: 'FORM_TASKS', cubeTenantId: 'corp-test', combinedMode: false,
      });
      return response;
    }),
  };
  createYidaClient.mockReturnValue(client);
  return client;
}

beforeEach(() => jest.clearAllMocks());

test.each([
  'associationFormField_project_text',
  'associationFormField_project_all',
  'associationFormField_project_value_all',
])('source preflight accepts the physical association field %s without requiring a form component ID', async fieldCode => {
  const client = transport({ success: true, content: physicalFields });
  await expect(preflightReportSourceFields(auth, 'APP_TEST', charts(fieldCode), [])).resolves.toBeUndefined();
  expect(client.get).toHaveBeenCalledTimes(1);
  expect(createYidaClient).toHaveBeenCalledWith({ authRef: auth });
});

test.each(['associationFormField_project', 'numberField_foreign'])('source preflight rejects unavailable fields before writes: %s', async fieldCode => {
  transport({ success: true, content: physicalFields });
  await expect(preflightReportSourceFields(auth, 'APP_TEST', charts(fieldCode), [])).rejects.toMatchObject({
    code: 'CREATE_REPORT_SOURCE_FIELD_NOT_FOUND',
    details: { cubeCode: 'FORM_TASKS', missingFields: [fieldCode], source: 'cube_metadata', remoteWrites: 0 },
  });
});

test.each(['selectField_status', 'selectField_status_value'])('source preflight keeps existing select raw/value runtime repair: %s', async fieldCode => {
  transport(physicalFields);
  await expect(preflightReportSourceFields(auth, 'APP_TEST', charts(fieldCode), [])).resolves.toBeUndefined();
});

test('source preflight also validates filter fields against cube metadata', async () => {
  transport({ success: true, content: physicalFields });
  await expect(preflightReportSourceFields(auth, 'APP_TEST', charts('textField_task'), [{
    cubeCode: 'FORM_TASKS', valueField: { fieldCode: 'associationFormField_project' },
  }])).rejects.toMatchObject({
    code: 'CREATE_REPORT_SOURCE_FIELD_NOT_FOUND',
    details: { missingFields: ['associationFormField_project'], remoteWrites: 0 },
  });
});

test.each([
  { success: false, errorCode: 'FORBIDDEN', errorMsg: 'not allowed' },
  { __needLogin: true },
  { success: true, content: {} },
])('source preflight stops when metadata cannot be verified: %p', async response => {
  transport(response);
  await expect(preflightReportSourceFields(auth, 'APP_TEST', charts('textField_task'), [])).rejects.toMatchObject({
    code: 'CREATE_REPORT_SOURCE_SCHEMA_UNVERIFIED',
    details: { cubeCode: 'FORM_TASKS', source: 'cube_metadata', remoteWrites: 0 },
  });
});
