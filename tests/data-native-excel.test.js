'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const excel = require('../lib/core/data-native-excel');

const target = { appType: 'APP_EXAMPLE', formUuid: 'FORM-TEST', formType: 'receipt' };
const session = { baseUrl: 'https://yida.example.com' };
const skuField = 'textField_sku';
const toForm = { [skuField]: { componentName: 'TextField' } };
const accepted = content => ({ success: true, content });
const content = Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]);

let temporary;
beforeEach(() => { temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-excel-')); });
afterEach(() => fs.rmSync(temporary, { recursive: true, force: true }));

function importInput(headers = ['SKU']) {
  const file = path.join(temporary, 'inventory.xlsx');
  const mapping = path.join(temporary, 'mapping.json');
  fs.writeFileSync(file, content);
  fs.writeFileSync(mapping, JSON.stringify({ SKU: skuField }));
  const client = {
    getOnce: jest.fn()
      .mockResolvedValueOnce(accepted([{ componentId: skuField, componentName: 'TextField' }]))
      .mockResolvedValueOnce(accepted({ sheetList: [{ sheetNum: 0, name: 'Inventory', totalCount: 3 }],
        dataList: [{ titleList: headers.map(name => ({ name })) }] })),
    postFormOnce: jest.fn().mockResolvedValue(accepted({ sequence: 'IMPORT-NEW' })),
  };
  const upload = jest.fn().mockResolvedValue(accepted({ formUuid: target.formUuid,
    url: `/fileHandle?appType=${target.appType}&fileName=file.xlsx` }));
  return { options: { file, mapping_file: mapping }, dependencies: { client, upload } };
}

test('previews and validates the native workbook and never submits a task in check mode', async () => {
  const { options, dependencies } = importInput();
  await expect(excel.importForm(target, { ...options, check: true }, session, toForm, dependencies)).resolves.toMatchObject({
    checked: true, submitted: false, sheet: 'Inventory', rows: 3, mapping: { SKU: skuField },
  });
  expect(dependencies.upload).toHaveBeenCalledWith(session.baseUrl, '/query/attach/upload.json', expect.objectContaining({ appType: target.appType, formUuid: target.formUuid }),
    { uploadInput: expect.objectContaining({ content, fileName: 'inventory.xlsx' }) }, expect.any(Object));
  expect(dependencies.client.postFormOnce).not.toHaveBeenCalled();
});

test('refuses ambiguous sheet headers before any import task is submitted', async () => {
  const { options, dependencies } = importInput(['SKU', 'SKU']);
  await expect(excel.importForm(target, options, session, toForm, dependencies)).rejects.toMatchObject({ code: 'DATA_EXCEL_INVALID_ARGUMENTS' });
  expect(dependencies.client.postFormOnce).not.toHaveBeenCalled();
});

test('submits one native insert task with an index-to-field mapping and explicit form validation switch', async () => {
  const { options, dependencies } = importInput();
  await expect(excel.importForm(target, { ...options, execute_expressions: true, remark: 'trial one' }, session, toForm, dependencies)).resolves.toMatchObject({
    success: true, submitted: true, sequence: 'IMPORT-NEW', remark: 'trial one',
  });
  const [[route, body]] = dependencies.client.postFormOnce.mock.calls;
  expect(route).toBe('/alibaba/web/APP_EXAMPLE/query/import/importFormData.json');
  expect(body(session)).toMatchObject({ formUuid: target.formUuid, currentSheet: 0, importModel: 'insert',
    cellVariableMapping: JSON.stringify({ 0: { fieldId: skuField, parentId: '' } }), isExecuteExp: 'y', isExecutePageExp: 'n' });
});

test('an unknown submit result returns reconciliation data and does not automatically resubmit', async () => {
  const { options, dependencies } = importInput();
  dependencies.client.postFormOnce.mockRejectedValueOnce(new Error('connection closed'));
  await expect(excel.importForm(target, { ...options, remark: 'recover this' }, session, toForm, dependencies)).rejects.toMatchObject({
    code: 'DATA_EXCEL_SUBMISSION_UNVERIFIED', details: { target, remark: 'recover this', retrySafe: false, nextStep: 'query_original_task' },
  });
  expect(dependencies.client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('filtered export passes the verified native selected IDs in order and skips zero matches', async () => {
  const client = { postFormOnce: jest.fn().mockResolvedValue(accepted({ sequence: 'BE-ONE' })) };
  await expect(excel.exportForm(target, {}, session, ['numberField_count', skuField], ['FINST-ONE'], { client })).resolves.toMatchObject({ sequence: 'BE-ONE', selectedCount: 1 });
  const [[route, body]] = client.postFormOnce.mock.calls;
  expect(route).toBe('/alibaba/web/APP_EXAMPLE/query/formInstanceExport/export.json');
  expect(body(session)).toMatchObject({ formInstIds: '["FINST-ONE"]', fieldFilterVal: '["numberField_count","textField_sku"]' });
  await expect(excel.exportForm(target, {}, session, [skuField], [], { client })).resolves.toMatchObject({ submitted: false, matchedCount: 0 });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('checks the import task owner before reading its failure details', async () => {
  const client = {
    getOnce: jest.fn().mockResolvedValue(accepted({ formUuid: 'FORM-DIFFERENT', sequence: 'IMPORT-ONE' })),
    postFormOnce: jest.fn(),
  };
  await expect(excel.queryImportTask(target, { sequence: 'IMPORT-ONE' }, session, { client })).rejects.toMatchObject({ code: 'DATA_EXCEL_TASK_UNVERIFIED' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('returns native row values and failure reasons without guessing worksheet row numbers', async () => {
  const client = {
    getOnce: jest.fn().mockResolvedValue(accepted({ formUuid: target.formUuid, sequence: 'IMPORT-ONE', status: 'PART_FAIL_CHECK' })),
    postFormOnce: jest.fn().mockResolvedValue(accepted({ data: [{ status: 'FAIL_CHECK', errorMsg: 'Invalid stock', componentValues: ['0003', '-1'] }],
      titles: ['SKU', 'Count'], successCount: 2, failCount: 1 })),
  };
  await expect(excel.queryImportTask(target, { sequence: 'IMPORT-ONE' }, session, { client })).resolves.toMatchObject({ successCount: 2, failCount: 1,
    failures: [{ status: 'FAIL_CHECK', reason: 'Invalid stock', values: ['0003', '-1'] }] });
});

function exportDownload(url = `/fileHandle?appType=${target.appType}`) {
  const client = { getOnce: jest.fn().mockResolvedValue(accepted({ data: [{ sequence: 'BE-ONE', status: 'finish', resourceName: 'stock.xlsx', resourceUrl: url }] })) };
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://stock.oss-cn-shanghai.aliyuncs.com/file.xlsx' } }))
    .mockResolvedValueOnce(new Response(content, { status: 200, headers: { 'Content-Type': 'application/x-xls' } }));
  const authHeaders = jest.fn().mockResolvedValue({ headers: { Authorization: 'Bearer test-credential' } });
  return { client, fetchImpl, authHeaders };
}

test('downloads only the native task workbook and keeps Authorization on the Yida origin', async () => {
  const dependencies = exportDownload();
  const output = path.join(temporary, 'output.xlsx');
  await expect(excel.downloadExportTask(target, { sequence: 'BE-ONE', output }, session, dependencies)).resolves.toMatchObject({ output, bytes: content.length });
  expect(dependencies.fetchImpl.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer test-credential' });
  expect(dependencies.fetchImpl.mock.calls[1][1].headers).toBeUndefined();
  expect(fs.readFileSync(output)).toEqual(content);
});

test('preserves an existing output and rejects a file reference from a different app', async () => {
  const output = path.join(temporary, 'output.xlsx');
  fs.writeFileSync(output, 'existing file');
  await expect(excel.downloadExportTask(target, { sequence: 'BE-ONE', output }, session, exportDownload())).rejects.toMatchObject({ code: 'DATA_EXCEL_DOWNLOAD_FAILED' });
  expect(fs.readdirSync(temporary)).toEqual(['output.xlsx']);
  expect(fs.readFileSync(output, 'utf8')).toBe('existing file');
  const dependencies = exportDownload('/fileHandle?appType=APP_OTHER');
  await expect(excel.downloadExportTask(target, { sequence: 'BE-ONE', output }, session, dependencies)).rejects.toMatchObject({ code: 'DATA_EXCEL_FILE_URL_UNVERIFIED' });
  expect(dependencies.fetchImpl).not.toHaveBeenCalled();
});
