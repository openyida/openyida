/* eslint-env browser */
'use strict';
const { projectRequire } = require('./helpers/code-app');
const path = require('path');
const React = projectRequire('react');
const { act } = React;
const { createRoot } = projectRequire('react-dom/client');
const { JSDOM } = require('jsdom');
let lib, dom, root, router, options, dirty, onSave, scrollNode;
beforeAll(async () => {
  const directory = path.resolve(__dirname, '../lib/code-workspace/scaffold/src');
  const result = await projectRequire('esbuild-wasm').build({ stdin: { resolveDir: directory, loader: 'tsx', contents: 'export * from \'./navigation\'; export { createMemoryRouter, RouterProvider } from \'react-router-dom\';' },
    alias: { '@': directory }, bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'], plugins: [{ name: 'explicit-hook-fixture', setup(build) {
      build.onResolve({ filter: /^@\/code-app$/ }, () => ({ path: 'code-app', namespace: 'fixture' }));
      build.onResolve({ filter: /^@\/components\/providers\/ui-provider$/ }, () => ({ path: 'ui', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'ui' ? 'export const useUi = () => global.__NAV_UI__;' : 'export const useCodeApp = () => global.__NAV_CODE_APP__;' }));
    } }] });
  const module = { exports: {} }; new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, projectRequire); lib = module.exports;
});
beforeEach(() => {
  dom = new JSDOM('<div id="test"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  global.window = dom.window; global.document = dom.window.document; global.IS_REACT_ACT_ENVIRONMENT = true;
  options = null; dirty = true; onSave = undefined;
  global.__NAV_UI__ = { container: document.body };
  global.__NAV_CODE_APP__ = { context: { organization: { id: 'org' }, user: { id: 'viewer' }, codeAppType: 'APP_CODE' }, utils: {} };
  root = createRoot(document.getElementById('test'));
});
afterEach(async () => { await act(async () => root.unmount()); router?.dispose(); dom.window.close(); delete global.window; delete global.document; delete global.IS_REACT_ACT_ENVIRONMENT; delete global.__NAV_UI__; delete global.__NAV_CODE_APP__; });
function Layout() {
  const [dialog, setDialog] = React.useState(null);
  global.__NAV_CODE_APP__.utils.dialog = value => { options = value; setDialog(value); return { destroy() { setDialog(null); value.onClose?.(); }, hide() { setDialog(null); } }; };
  const { onExternalLinkClick } = lib.useUnsavedChanges({ dirty, onSave });
  return React.createElement('main', null, React.createElement('a', { href: 'https://verified.example/app', onClick: onExternalLinkClick }, 'Source app'), dialog?.footer);
}
async function mount() {
  router = lib.createMemoryRouter([{ path: '*', element: React.createElement(Layout) }], { initialEntries: ['/records?page=2', '/draft'], initialIndex: 1 });
  await act(async () => root.render(React.createElement(lib.RouterProvider, { router })));
}
async function click(label) { const button = [...document.querySelectorAll('button')].find(element => element.textContent === label); expect(button).toBeTruthy(); await act(async () => button.click()); }
test('POP back is blocked; cancel retains the route and discard proceeds to the original entry', async () => {
  await mount(); await act(async () => router.navigate(-1));
  expect(router.state.location.pathname).toBe('/draft'); expect(options).toBeTruthy();
  await click('继续编辑'); expect(router.state.location.pathname).toBe('/draft');
  await act(async () => router.navigate(-1)); await click('放弃并离开');
  expect(router.state.location.pathname + router.state.location.search).toBe('/records?page=2');
  const unload = new dom.window.Event('beforeunload', { cancelable: true }); dom.window.dispatchEvent(unload); expect(unload.defaultPrevented).toBe(true);
});
test('save failure retains the blocked route; only a successful save permits leaving', async () => {
  onSave = jest.fn().mockRejectedValueOnce(new Error('source rejected')).mockResolvedValueOnce();
  await mount(); await act(async () => router.navigate('/records?page=3'));
  await click('保存并离开'); expect(document.querySelector('[role="alert"]').textContent).toBe('source rejected'); expect(router.state.location.pathname).toBe('/draft');
  await click('保存并离开'); expect(onSave).toHaveBeenCalledTimes(2); expect(router.state.location.search).toBe('?page=3');
});
test('standard anchors retain href; dirty same-tab clicks share the cancel flow and unload is guarded', async () => {
  await mount(); const anchor = document.querySelector('a');
  const event = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => anchor.dispatchEvent(event)); expect(event.defaultPrevented).toBe(true); expect(anchor.href).toBe('https://verified.example/app');
  await click('继续编辑'); expect(router.state.location.pathname).toBe('/draft');
  const unload = new dom.window.Event('beforeunload', { cancelable: true }); dom.window.dispatchEvent(unload); expect(unload.defaultPrevented).toBe(true);
});
test('scroll restoration waits for ready and is isolated by organization, user, app and route', async () => {
  const identity = global.__NAV_CODE_APP__.context, key = lib.viewStateKey(identity, '/records?page=2');
  expect(lib.viewStateKey({ ...identity, user: { id: 'other' } }, '/records?page=2')).not.toBe(key);
  expect(lib.viewStateKey(identity, '/records?page=3')).not.toBe(key);
  dom.window.sessionStorage.setItem(key, '320'); let setReady;
  function View() { const [ready, updateReady] = React.useState(false); setReady = updateReady; const ref = React.useRef(null); lib.useViewRestore({ ready, scrollRef: ref }); return React.createElement('main', { ref: node => { ref.current = node; scrollNode = node; } }); }
  router = lib.createMemoryRouter([{ path: '*', element: React.createElement(View) }], { initialEntries: ['/records?page=2'] });
  await act(async () => root.render(React.createElement(lib.RouterProvider, { router }))); expect(scrollNode.scrollTop).toBe(0);
  await act(async () => setReady(true));
  await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
  expect(scrollNode.scrollTop).toBe(320);
  scrollNode.scrollTop = 120; scrollNode.dispatchEvent(new dom.window.Event('scroll')); expect(dom.window.sessionStorage.getItem(key)).toBe('120');
});
