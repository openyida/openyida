'use strict';
const { scaffoldRoot } = require('./helpers/code-app');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readCodeAppTemplate } = require('../lib/code-workspace/code-app-template');
const { compileCodeApp } = require('../lib/code-workspace/code-app');
const { readRecipe, collectFiles } = require('../lib/code-workspace/files');
const { run } = require('../lib/core/sample');
const { startPreview, parseArgs } = require('../lib/code-workspace/local-preview');
const { JSDOM, VirtualConsole } = require('jsdom');
const temporary = [];
function project() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'code-app-samples-')); temporary.push(directory);
  for (const [name, bytes] of Object.entries(readCodeAppTemplate().files)) { const file = path.join(directory, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); }
  fs.symlinkSync(path.join(scaffoldRoot, 'node_modules'), path.join(directory, 'node_modules'), 'junction');
  return directory;
}
async function sample(name, file) { const log = jest.spyOn(console, 'log').mockImplementation(() => {}), errors = jest.spyOn(console, 'error').mockImplementation(() => {}); try { await run(['yida-code-app', name, '--output', file]); } finally { log.mockRestore(); errors.mockRestore(); } }
async function businessProject() {
  const directory = project();
  await sample('business', path.join(directory, 'src/App.tsx'));
  await sample('resources', path.join(directory, 'src/resources.ts'));
  fs.appendFileSync(path.join(directory, 'src/resources.ts'), "\nresources.form = { appType: 'APP_LOCALTEST', formUuid: 'FORM-LOCAL', titleField: 'title', filterField: 'category', filterOptions: ['分类A', '分类B'] };\n");
  return directory;
}
function waitDom(dom, predicate) {
  if (predicate()) {return Promise.resolve();}
  return new Promise((resolve, reject) => {
    const observer = new dom.window.MutationObserver(() => { if (predicate()) { clearTimeout(timer); observer.disconnect(); resolve(); } });
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error('Synthetic DOM did not reach expected state: ' + dom.window.document.body.textContent)); }, 5000);
    observer.observe(dom.window.document, { childList: true, subtree: true, characterData: true });
  });
}
afterAll(() => { for (const directory of temporary) {fs.rmSync(directory, { recursive: true, force: true });} });
test('CLI-emitted portal and business samples compile with the exact frozen CodeApp toolchain', async () => {
  const directory = await businessProject();
  let files = collectFiles(directory); await expect(compileCodeApp(files, readRecipe(directory, files), { workspaceId: 'test', sourceSnapshotId: 'snapshot' }, directory)).resolves.toHaveProperty(['files/main.js']);
  await sample('business', path.join(directory, 'src/Business.tsx'));
  await sample('portal', path.join(directory, 'src/App.tsx'));
  files = collectFiles(directory); const output = await compileCodeApp(files, readRecipe(directory, files), { workspaceId: 'test', sourceSnapshotId: 'snapshot' }, directory);
  expect(output['files/main.js'].toString()).not.toContain('createRoot(');
  expect(output['files/main.css'].toString()).toContain('container-type: inline-size');
  // Normal initialization remains the lightweight starter rather than silently installing a portal.
  expect(readCodeAppTemplate().files['src/App.tsx'].toString()).toContain('Hello World');
}, 120000);
test('local preview requires explicit mock, stays on loopback, excludes its cache and executes the real business bundle', async () => {
  expect(() => parseArgs(['workspace'])).toThrow('explicit');
  expect(() => parseArgs(['workspace', '--mock', 'production'])).toThrow('explicit');
  const directory = await businessProject();
  const preview = await startPreview({ directory, mock: 'success' }); let dom;
  try {
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    const response = await fetch(preview.url); expect(response.status).toBe(200); expect(response.headers.get('content-security-policy')).toContain("connect-src 'none'");
    expect(await response.text()).toContain('本地合成数据');
    expect((await fetch(preview.url + 'project.json')).status).toBe(404);
    expect((await fetch(preview.url, { method: 'POST' })).status).toBe(403);
    expect(Object.keys(collectFiles(directory)).some(name => name.startsWith('.cache/'))).toBe(false);
    const virtualConsole = new VirtualConsole();
    dom = await JSDOM.fromURL(preview.url + '#/records?page=2', { resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole,
      beforeParse(win) { win.Request = Request; win.Response = Response; win.Headers = Headers; win.AbortController = AbortController; win.AbortSignal = AbortSignal; win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); } });
    await waitDom(dom, () => dom.window.document.body.textContent.includes('合成记录 51'));
    expect(dom.window.document.body.textContent).toContain('共 60 条');
    expect(dom.window.document.querySelectorAll('.code-app-root')).toHaveLength(1);
    const detail = [...dom.window.document.querySelectorAll('a')].find(link => link.textContent === '查看详情'); detail.click();
    await waitDom(dom, () => dom.window.document.body.textContent.includes('记录详情') && dom.window.document.body.textContent.includes('合成记录 51'));
    expect(dom.window.location.hash).toContain('/records/LOCAL-51?page=2');
    expect(dom.window.document.body.textContent).toContain('合成记录 51');
  } finally { dom?.window.close(); await new Promise(resolve => preview.server.close(resolve)); }
}, 120000);
test('local preview launcher is bound to this installed implementation, with no guessed global module', async () => {
  const directory = project(), file = path.join(directory, '.cache/preview.cjs'); await sample('local-preview', file);
  expect(fs.readFileSync(file, 'utf8')).toContain(JSON.stringify(require.resolve('../lib/code-workspace/local-preview')));
});
