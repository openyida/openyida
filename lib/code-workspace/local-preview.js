'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { collectFiles, readRecipe, sha256, fail } = require('./files');
const { compileCodeApp, ABI } = require('./code-app');
const { createRequire } = require('module');

const MODES = ['success', 'empty', 'forbidden', 'error'];
function parseArgs(args) {
  const [directory, ...rest] = args;
  if (!directory || directory.startsWith('--')) {fail('A local CodeApp directory and explicit --mock mode are required');}
  const options = { directory, port: 0 };
  const seen = new Set();
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index], value = rest[index + 1];
    if (!['--mock', '--port'].includes(key) || value === undefined || value === '' || seen.has(key)) {fail('Unsupported or repeated local-preview option');}
    seen.add(key);
    if (key === '--mock') {options.mock = value;}
    else if (!Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > 65535) {fail('Invalid local-preview port');}
    else {options.port = Number(value);}
  }
  if (!MODES.includes(options.mock)) {fail('Choose an explicit local --mock success|empty|forbidden|error');}
  return options;
}

function hostSource(fixture) {
  return `import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as jsxRuntime from 'react/jsx-runtime';
const fixture = ${JSON.stringify(fixture)};
window.__YIDA_CODE_APP_RUNTIME__ = { abi: ${JSON.stringify(ABI)}, reactVersion: '19.2.7', React, ReactDOM, jsxRuntime };
const check = () => {
  if (fixture.mode === 'forbidden') throw Object.assign(new Error('本地模拟：当前访问者无权限'), { code: 'HTTP_403' });
  if (fixture.mode === 'error') throw Object.assign(new Error('本地模拟：请求失败，请重试'), { code: 'LOCAL_MOCK_FAILURE' });
};
const list = async p => {
  check(); const size = Number(p.pageSize || 20), page = Number(p.currentPage || 1);
  let rows = fixture.mode === 'empty' ? [] : fixture.rows;
  if (p.searchFieldJson) { const values = Object.values(JSON.parse(p.searchFieldJson)); if (values.length) rows = rows.filter(row => values.includes(row.category)); }
  return { data: rows.slice((page - 1) * size, page * size), totalCount: rows.length };
};
const detail = async p => { check(); const row = fixture.rows.find(row => row.formInstId === (p.formInstId || p.processInstanceId)); if (!row || fixture.mode === 'empty') throw new Error('本地模拟：记录不存在'); return row; };
const runtime = { version: 1, context: { codeAppType: 'APP_LOCALPREVIEW', organization: { id: 'local-org', name: '本地合成组织' }, user: { id: 'local-viewer', name: '本地预览用户' }, locale: 'zh_CN', environment: 'preview', buildId: fixture.buildId },
  platform: { yida: { searchFormDatas: list, getFormDataById: detail, getProcessInstances: list, getProcessInstanceById: detail }, connector: { invoke: async (_binding, inputs) => { check(); return { json: inputs?.body || {} }; } } } };
class PreviewBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? React.createElement('pre', { role: 'alert' }, '本地渲染失败：' + this.state.error.message) : this.props.children; }
}
window.addEventListener('DOMContentLoaded', () => {
  const currentRoute = () => { document.getElementById('preview-route').textContent = location.hash || '#/'; };
  currentRoute(); window.addEventListener('hashchange', currentRoute);
  const Page = window.YidaCodeApp?.default;
  if (!Page) { document.getElementById('root').textContent = '本地构建未导出页面组件'; return; }
  const root = createRoot(document.getElementById('root'));
  root.render(React.createElement(PreviewBoundary, null, React.createElement(Page, { runtime })));
  window.addEventListener('pagehide', () => root.unmount(), { once: true });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
});`;
}

/** Local, explicit synthetic host only. No auth loading, remote proxy, watcher or source upload. */
async function startPreview({ directory, mock, port = 0 }) {
  if (!MODES.includes(mock)) {fail('Choose an explicit local --mock success|empty|forbidden|error');}
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {fail('Invalid local-preview port');}
  const project = path.resolve(directory), files = collectFiles(project), recipe = readRecipe(project, files);
  const projectRequire = createRequire(path.join(project, 'package.json'));
  const output = await compileCodeApp(files, recipe, { workspaceId: 'local-preview', sourceSnapshotId: sha256(JSON.stringify(Object.keys(files).map(name => [name, sha256(files[name])]))).slice(0, 16) }, project);
  const manifest = JSON.parse(output['runtime.manifest.json']);
  const cache = path.join(project, '.cache', 'code-app-preview');
  for (const folder of [path.dirname(cache), cache]) {
    if (fs.existsSync(folder) && fs.lstatSync(folder).isSymbolicLink()) {fail('Local preview cache cannot be a symbolic link');}
  }
  fs.mkdirSync(cache, { recursive: true });
  const fixture = { mode: mock, buildId: manifest.buildId, rows: Array.from({ length: 60 }, (_, index) => ({
    formInstId: 'LOCAL-' + (index + 1), processInstanceId: 'LOCAL-' + (index + 1), title: '合成记录 ' + (index + 1),
    category: index % 2 ? '分类B' : '分类A', formData: { title: '合成记录 ' + (index + 1) }, data: { title: '合成记录 ' + (index + 1) },
  })) };
  fs.writeFileSync(path.join(cache, 'runtime-fixture.json'), JSON.stringify(fixture, null, 2));
  const runtime = await projectRequire('esbuild-wasm').build({ stdin: { contents: hostSource(fixture), resolveDir: project, loader: 'js' },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
  const assets = new Map([['/host.js', ['application/javascript', runtime.outputFiles[0].contents]],
    ['/main.js', ['application/javascript', output['files/main.js']]], ['/main.css', ['text/css', output['files/main.css'] || Buffer.from('')]]]);
  const html = Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CodeApp 本地合成预览</title><link rel="stylesheet" href="/main.css"><style>body{margin:0}#preview-label{box-sizing:border-box;min-height:40px;padding:8px 16px;background:#fff4d6;color:#352700;font:14px system-ui}#preview-label span{margin-left:16px}#root .ca-shell{height:calc(100dvh - 40px)}</style><body><aside id="preview-label">本地合成数据 · ' + mock + ' · 不连接真实接口<span id="preview-route"></span></aside><div id="root"></div><script src="/host.js"></script><script src="/main.js"></script></body></html>');
  assets.set('/', ['text/html;charset=utf-8', html]);
  for (const [name, [, bytes]] of assets) {fs.writeFileSync(path.join(cache, name === '/' ? 'index.html' : name.slice(1)), bytes);}
  const server = http.createServer((req, res) => {
    const address = server.address(), host = req.headers.host;
    if (!address || !['127.0.0.1:' + address.port, 'localhost:' + address.port].includes(host) || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(403); res.end(); return; }
    let requestPath;
    try { requestPath = new URL(req.url, 'http://localhost').pathname; }
    catch { res.writeHead(400); res.end(); return; }
    const asset = assets.get(requestPath);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://g.alicdn.com; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:; frame-src 'none'; base-uri 'none'; object-src 'none'");
    if (!asset) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', asset[0]); res.writeHead(200); res.end(req.method === 'HEAD' ? undefined : asset[1]);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { server, url: 'http://127.0.0.1:' + server.address().port + '/', cache, buildId: manifest.buildId, mode: mock };
}
async function run(args) {
  const preview = await startPreview(parseArgs(args));
  console.log(JSON.stringify({ url: preview.url, mode: preview.mode, cache: preview.cache, buildId: preview.buildId, synthetic: true, remoteRequests: false }));
  return preview;
}
module.exports = { parseArgs, startPreview, hostSource, run };
