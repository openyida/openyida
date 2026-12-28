'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { randomBytes } = require('crypto');
const { contract, buildWorkspace } = require('./build');
const { catalog, diagnoseWorkspace } = require('./authoring');
const { collectFiles, sha256, fail } = require('./files');

/** Create an explicit, pinned project without authentication, installation or remote writes. */
function initWorkspace({ appType, directory }) {
  if (fs.existsSync(directory)) { fail('init requires a new directory'); }
  const lock = Buffer.from(JSON.stringify({ formatVersion: 1, compiler: { name: 'esbuild', version: contract.compilerVersion },
    modules: contract.modules }, null, 2) + '\n');
  const recipe = { toolchainRef: `openyida/esbuild@${contract.compilerVersion}/iife-v1`, lockfilePath: 'runtime.lock.json',
    lockfileHash: sha256(lock), runtimeAbi: contract.runtimeAbi, entries: { home: 'src/pages/home.jsx' } };
  const source = "import React from 'react';\nimport './home.css';\nexport default function Home(){return <main className=\"workspace-home\"><h1>应用首页</h1></main>;}\n";
  const files = { 'project.json': JSON.stringify(recipe, null, 2) + '\n', 'runtime.lock.json': lock,
    'src/pages/home.jsx': source, 'src/pages/home.css': '.workspace-home { color: var(--pod-common-level1-base-color, #181c1f); padding: var(--s-4, 16px); }\n',
    'src/workspace-host.d.ts': catalog.types };
  fs.mkdirSync(directory, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.join(directory, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { flag: 'wx' });
  }
  return { appType, directory, recipe, fileCount: Object.keys(files).length, remoteWritten: false,
    serverToolchainVerified: false, next: 'build locally; use doctor before saving to an environment' };
}

/** Serve only compiled resources on loopback; platform APIs and native card hosts are not simulated. */
async function previewWorkspace(options) {
  const built = await buildWorkspace(options);
  const entryId = options.entry || Object.keys(built.entries)[0];
  const entry = built.entries[entryId];
  if (!entry) { fail('Preview entry is not declared'); }
  const modules = entry.importedModules;
  const resources = modules.map(name => contract.modules[name]);
  const nonce = randomBytes(24).toString('base64');
  const origins = [...new Set(resources.map(item => new URL(item.script).origin))];
  const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>OpenYida preview</title>
${entry.cssFiles.map(name => `<link rel="stylesheet" href="/files/${name}">`).join('')}</head><body>
<p>Local preview · platform data APIs and native card hosts require the real application environment.</p><div id="root"></div><pre id="error" role="alert"></pre>
<script nonce="${nonce}">window.addEventListener('error',e=>document.getElementById('error').textContent=e.message);</script>
${resources.map(item => `<script src="${escape(item.script)}"></script>`).join('')}
${entry.runtimeFiles.map(name => `<script src="/files/${name}"></script>`).join('')}
<script nonce="${nonce}">try{const Comp=YidaComp.default||YidaComp.YidaComp||YidaComp;ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Comp));}catch(e){document.getElementById('error').textContent=e.message;}</script></body></html>`;
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self' 'nonce-${nonce}' ${origins.join(' ')}; style-src 'self' 'unsafe-inline'; img-src data:; connect-src 'none'; frame-ancestors 'none'`);
    const host = request.headers.host;
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host || '') || request.method !== 'GET') { response.writeHead(403); response.end(); return; }
    if (request.url === '/') { response.setHeader('Content-Type', 'text/html;charset=utf-8'); response.end(html); return; }
    const name = request.url?.startsWith('/files/') ? request.url.slice(7) : '';
    if (!Object.hasOwn(built.artifacts, name)) { response.writeHead(404); response.end(); return; }
    response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript'); response.end(built.artifacts[name]);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(options.port || 0), '127.0.0.1', resolve); });
  return { server, result: { appType: options.appType, entryId, url: `http://127.0.0.1:${server.address().port}/`,
    buildDirectory: built.buildDirectory, compilationVerified: true, runtimeVerified: false, remoteWritten: false } };
}

/** Local authoring operations never initialize authentication. */
async function localAction(options) {
  if (options.action === 'init') { return initWorkspace(options); }
  if (options.action === 'guide') { return { ...catalog, runtime: contract }; }
  if (options.action === 'lint') { return { diagnostics: diagnoseWorkspace(collectFiles(options.directory)), runtimeVerified: false }; }
  if (options.action === 'preview') { return (await previewWorkspace(options)).result; }
  const built = await buildWorkspace(options);
  const result = { ...built };
  delete result.artifacts;
  return { ...result, diagnostics: diagnoseWorkspace(collectFiles(options.directory)) };
}
module.exports = { localAction, initWorkspace, previewWorkspace };
