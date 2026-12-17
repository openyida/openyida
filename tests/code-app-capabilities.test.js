'use strict';
const { projectRequire } = require('./helpers/code-app');

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = projectRequire('typescript');
const { readCodeAppTemplate } = require('../lib/code-workspace/code-app-template');
const source = path.join(__dirname, '../lib/code-workspace/scaffold/src/code-app');

function loadModules() {
  let sequence = 0;
  const toast = Object.assign(jest.fn(() => ++sequence), { dismiss: jest.fn() });
  for (const type of ['loading', 'error', 'warning', 'success']) {toast[type] = jest.fn(() => ++sequence);}
  const cache = new Map();
  function load(name) {
    name = path.isAbsolute(name) ? name : path.join(source, name);
    const filename = ['.ts', '.tsx', '/index.ts', '/index.tsx'].map(extension => name + extension).find(candidate => fs.existsSync(candidate));
    if (!filename) {throw new Error('Missing source: ' + name);}
    if (cache.has(name)) {return cache.get(name).exports;}
    const module = { exports: {} };
    cache.set(name, module);
    const contents = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020,
    } }).outputText;
    vm.runInNewContext(contents, { module, exports: module.exports, DOMException, console,
      require(request) {
        if (request.endsWith('.css')) {return {};}
        if (request.startsWith('./') || request.startsWith('../')) {return load(path.resolve(path.dirname(filename), request));}
        if (request.startsWith('@/')) {return load(path.join(source, '..', request.slice(2)));}
        if (request === 'sonner') {return { toast };}
        return projectRequire(request);
      },
    }, { filename });
    return module.exports;
  }
  return { load, toast };
}

function fixture(overrides = {}) {
  const modules = loadModules();
  const lifetime = modules.load('lifecycle').createLifetime();
  const feedback = modules.load('feedback').createFeedback('first', lifetime, () => null);
  const yida = Object.fromEntries(['searchFormDatas', 'getFormDataById', 'getProcessInstances', 'getProcessInstanceById']
    .map(name => [name, jest.fn().mockResolvedValue({ data: [], totalCount: 0 })]));
  const invoke = jest.fn().mockResolvedValue({ value: 'ok' });
  const runtime = { version: 1, context: { codeAppType: 'APP_CODE', user: { id: 'viewer', name: 'Current viewer' },
    organization: { id: 'org', name: 'Organization' }, locale: 'zh_CN', environment: 'test', buildId: 'build' },
  platform: { yida, connector: { invoke } }, ...overrides };
  const codeApp = modules.load('utils').createCodeApp(runtime, feedback.api, lifetime);
  return { ...modules, runtime, codeApp, yida, invoke, feedback, lifetime };
}

test('all four data methods preserve explicit source app, query objects, pagination and native results', async () => {
  const f = fixture();
  for (const name of Object.keys(f.yida)) {
    const params = { appType: 'APP_SOURCE', formUuid: 'FORM-REAL', formInstId: 'FINST-real', processInstanceId: 'process-real',
      currentPage: 3, pageSize: 20, searchFieldJson: '{"field":"value"}', dynamicOrder: '{"field":"+"}' };
    const result = { data: [{ formInstId: 'real' }], totalCount: 85, currentPage: 3 };
    f.yida[name].mockResolvedValueOnce(result);
    await expect(f.codeApp.utils.yida[name](params)).resolves.toBe(result);
    expect(f.yida[name]).toHaveBeenCalledWith(params);
    expect(f.yida[name].mock.calls[0][0]).toBe(params);
  }
  expect(f.codeApp.utils.getLoginUserId()).toBe('viewer');
  expect(f.codeApp.utils.getLoginUserName()).toBe('Current viewer');
  expect(f.codeApp.utils.getLocale()).toBe('zh_CN');
  expect(Object.isFrozen(f.codeApp.context.user)).toBe(true);
});

test.each([401, 403, 'BUSINESS_REJECTED'])('preserves the original %p host error and never returns an empty success', async code => {
  const f = fixture();
  const error = Object.assign(new Error('denied'), { code, status: typeof code === 'number' ? code : 0 });
  f.yida.searchFormDatas.mockRejectedValueOnce(error);
  await expect(f.codeApp.utils.yida.searchFormDatas({ appType: 'APP_SOURCE' })).rejects.toBe(error);
  f.invoke.mockRejectedValueOnce(error);
  await expect(f.codeApp.connector.invoke({ connectorName: 'Http_real', operationId: 'read' })).rejects.toBe(error);
});

test('missing capabilities and missing source app are distinct errors; no ambient window fallback', async () => {
  const f = fixture({ platform: {} });
  await expect(f.codeApp.utils.yida.searchFormDatas({ appType: 'APP_SOURCE' })).rejects.toMatchObject({ code: 'CODE_APP_CAPABILITY_UNAVAILABLE' });
  await expect(f.codeApp.connector.invoke({ connectorName: 'Http_real', operationId: 'read' })).rejects.toMatchObject({ code: 'CODE_APP_CAPABILITY_UNAVAILABLE' });
  await expect(f.codeApp.utils.yida.searchFormDatas({})).rejects.toMatchObject({ code: 'CODE_APP_SOURCE_APP_REQUIRED' });
});

test('connector preserves the verified binding and object inputs without JSON stringification or mutation', async () => {
  const f = fixture();
  const binding = Object.freeze({ connectorName: 'Http_verified', operationId: 'read', connectionId: 'connection' });
  const inputs = Object.freeze({ path: { id: 'abc' }, query: { page: 2 }, header: {}, body: { nested: { value: 1 } } });
  await expect(f.codeApp.connector.invoke(binding, inputs)).resolves.toEqual({ value: 'ok' });
  expect(f.invoke).toHaveBeenCalledWith(binding, inputs);
  await expect(f.codeApp.connector.invoke(binding, { body: 'json' })).rejects.toMatchObject({ code: 'CODE_APP_CONNECTOR_INPUT_INVALID' });
  expect(f.invoke).toHaveBeenCalledTimes(1);
});

test('an old instance request is discarded after unmount, including StrictMode cleanup/reactivation', async () => {
  const f = fixture();
  let resolve;
  f.yida.searchFormDatas.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = f.codeApp.utils.yida.searchFormDatas({ appType: 'APP_SOURCE' });
  f.lifetime.deactivate();
  f.lifetime.activate();
  resolve({ data: ['old viewer'] });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await expect(f.codeApp.utils.yida.searchFormDatas({ appType: 'APP_SOURCE' })).resolves.toEqual({ data: [], totalCount: 0 });
});

test('toast uses legacy duration defaults, closes idempotently and cleans only its instance', () => {
  const f = fixture();
  const callback = jest.fn();
  const close = f.codeApp.utils.toast('Saved', callback);
  expect(f.toast).toHaveBeenCalledWith('Saved', expect.objectContaining({ duration: 1500, toasterId: 'first-1' }));
  close(); close();
  expect(callback).toHaveBeenCalledTimes(1);
  const loadingClose = f.codeApp.utils.toast({ title: 'Loading', type: 'loading' });
  expect(f.toast.loading).toHaveBeenCalledWith('Loading', expect.objectContaining({ duration: Infinity }));
  f.codeApp.utils.toast({ title: 'Failed', type: 'error' });
  expect(f.toast.error).toHaveBeenCalledWith('Failed', expect.objectContaining({ duration: 3000 }));
  const second = f.load('feedback').createFeedback('second', f.lifetime, () => null);
  const secondCallback = jest.fn();
  second.api.toast({ title: 'Other', duration: 0 }, secondCallback);
  const secondId = f.toast.mock.results.at(-1).value;
  f.feedback.dispose(); loadingClose();
  expect(f.toast.dismiss.mock.calls.every(([id]) => id !== undefined && id !== secondId)).toBe(true);
  expect(secondCallback).not.toHaveBeenCalled();
});

test('dialog keeps its close handle, callbacks run once, and disposal does not report a user decision', () => {
  const f = fixture();
  const callback = jest.fn(); const afterClose = jest.fn(); const onClose = jest.fn();
  const handle = f.codeApp.utils.dialog({ type: 'confirm', callback, onClose }, afterClose);
  expect(f.feedback.snapshot()).toHaveLength(1);
  handle.hide(); handle.destroy();
  expect(f.feedback.snapshot()).toHaveLength(0);
  expect(callback).toHaveBeenCalledTimes(1); expect(callback).toHaveBeenCalledWith(false);
  expect(afterClose).toHaveBeenCalledTimes(1); expect(onClose).toHaveBeenCalledTimes(1);
  f.codeApp.utils.dialog({ callback });
  f.feedback.dispose();
  expect(callback).toHaveBeenCalledTimes(1);
});

test('the embedded template contains the exact editable ability source, with one business entry', () => {
  const { files } = readCodeAppTemplate();
  function compare(relative = '') {
    for (const entry of fs.readdirSync(path.join(source, relative), { withFileTypes: true })) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {compare(name);}
      else {expect(files['src/code-app/' + name].toString()).toBe(fs.readFileSync(path.join(source, name), 'utf8'));}
    }
  }
  compare();
  expect(files['src/main.tsx'].toString()).toContain('CodeAppProvider');
  expect(files['src/App.tsx'].toString()).toContain('useCodeApp');
});

test('the embedded source inventory has no deleted scaffold files', () => {
  const { files } = readCodeAppTemplate();
  const scaffold = path.resolve(source, '..');
  const expected = [];
  function visit(relative = '') {
    for (const entry of fs.readdirSync(path.join(scaffold, relative), { withFileTypes: true })) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {visit(name);}
      else {
        expected.push('src/' + name);
        expect(files['src/' + name].toString()).toBe(fs.readFileSync(path.join(scaffold, name), 'utf8'));
      }
    }
  }
  visit();
  expect(Object.keys(files).filter(name => name.startsWith('src/')).sort()).toEqual(expected.sort());
});

test('dialog afterClose waits for a rendered dialog to leave the DOM, without firing on StrictMode cleanup', () => {
  const f = fixture();
  const afterClose = jest.fn();
  const handle = f.codeApp.utils.dialog({ afterClose });
  const entry = f.feedback.snapshot()[0];
  const initialCleanup = f.feedback.mounted(entry);
  initialCleanup();
  expect(afterClose).not.toHaveBeenCalled();
  const cleanup = f.feedback.mounted(entry);
  handle.destroy();
  expect(afterClose).not.toHaveBeenCalled();
  cleanup(); cleanup();
  expect(afterClose).toHaveBeenCalledTimes(1);
});
