'use strict';
const { scaffoldRoot, projectRequire } = require('./helpers/code-app');

const vm = require('vm');
const { readCodeAppTemplate } = require('../lib/code-workspace/code-app-template');
const { readRecipe, sha256 } = require('../lib/code-workspace/files');
const { compileCodeApp, ABI } = require('../lib/code-workspace/code-app');
const state = { workspaceId: '1'.repeat(32), sourceSnapshotId: 'a'.repeat(16) };

function project(source) {
  const { files } = readCodeAppTemplate();
  if (source) { files['src/main.tsx'] = Buffer.from(source); }
  return { files, recipe: readRecipe('', files) };
}

test('modern JSX, UI dependencies and ReactDOM all use the host React 19 instance', async () => {
  const { files, recipe } = project(`
    import { useState } from 'react';
    import { jsx } from 'react/jsx-runtime';
    import { createPortal } from 'react-dom';
    import { clsx } from 'clsx';
    import { Slot } from '@radix-ui/react-slot';
    import { HashRouter } from 'react-router-dom';
    import { toast } from 'sonner';
    import { Check } from 'lucide-react';
    import './styles/app.css';
    const App = () => <Slot><button className={clsx('bg-primary', 'p-4')}>Test</button></Slot>;
    Object.assign(App, { useState, jsx, createPortal, HashRouter, toast, Check });
    export default App;
  `);
  const first = await compileCodeApp(files, recipe, state, scaffoldRoot);
  const second = await compileCodeApp(files, recipe, state, scaffoldRoot);
  for (const name of Object.keys(first)) { expect(first[name].equals(second[name])).toBe(true); }
  const React = projectRequire('react');
  const ReactDOM = projectRequire('react-dom');
  const jsxRuntime = projectRequire('react/jsx-runtime');
  const scope = { window: { __YIDA_CODE_APP_RUNTIME__: { abi: ABI, reactVersion: '19.2.7', React, ReactDOM, jsxRuntime } },
    setTimeout, clearTimeout, console };
  vm.runInNewContext(first['files/main.js'].toString(), scope);
  const App = scope.YidaCodeApp.default;
  expect(App.useState).toBe(React.useState);
  expect(App.jsx).toBe(jsxRuntime.jsx);
  expect(App.createPortal).toBe(ReactDOM.createPortal);
  expect(App().$$typeof).toBe(React.createElement('div').$$typeof);
  expect(first['files/main.css'].toString()).toContain('.bg-primary');
  expect(first['files/main.css'].toString()).toContain('hsl(var(--primary))');
  expect(first['files/main.js'].toString()).not.toContain('window.React;');
  const manifest = JSON.parse(first['runtime.manifest.json']);
  expect(manifest.runtimeAbi).toBe(ABI);
  for (const file of manifest.files) { expect(sha256(first['files/' + file.path])).toBe(file.sha256); }
}, 120000);

test('typechecks all components, including currently unmounted files', async () => {
  const { files, recipe } = project();
  files['src/components/unused.tsx'] = Buffer.from('export const value: number = "wrong";');
  await expect(compileCodeApp(files, recipe, state, scaffoldRoot)).rejects.toMatchObject({ code: 'CODE_APP_TYPECHECK_FAILED' });
}, 60000);

test('a selected UI icon uses the frozen ESM entry without bundling the whole icon catalog', async () => {
  const { files, recipe } = project(`import { LoaderCircle } from 'lucide-react';
    export default function Icon() { return <LoaderCircle />; }`);
  const output = await compileCodeApp(files, recipe, state, scaffoldRoot);
  expect(output['files/main.js'].length).toBeLessThan(40000);
  expect(output['files/main.js'].toString()).not.toContain('createRoot(');
}, 60000);

test('rejects a changed runtime version even when the author rehashes their lock', async () => {
  const { files } = project();
  const lock = JSON.parse(files['workspace.lock.json']);
  lock.runtime.react = '18.3.1';
  files['workspace.lock.json'] = Buffer.from(JSON.stringify(lock, null, 2) + '\n');
  const recipe = JSON.parse(files['project.json']);
  recipe.lockfileHash = sha256(files['workspace.lock.json']);
  files['project.json'] = Buffer.from(JSON.stringify(recipe));
  await expect(compileCodeApp(files, readRecipe('', files), state, scaffoldRoot)).rejects.toMatchObject({ code: 'CODE_APP_TOOLCHAIN_MISMATCH' });
});

test('rejects unsupported package declarations and business-created roots', async () => {
  const { files, recipe } = project();
  files['package.json'] = Buffer.from(JSON.stringify({ dependencies: { react: '18.3.1' } }));
  await expect(compileCodeApp(files, recipe, state, scaffoldRoot)).rejects.toMatchObject({ code: 'CODE_APP_TOOLCHAIN_MISMATCH' });
  const other = project('import { createRoot } from "react-dom/client"; export default () => { createRoot(document.body); return null; };');
  await expect(compileCodeApp(other.files, other.recipe, state, scaffoldRoot)).rejects.toThrow('provided by the host');
}, 60000);

test('does not execute author-provided Tailwind configuration', async () => {
  const { files, recipe } = project();
  files['tailwind.config.cjs'] = Buffer.from('throw new Error("must not execute author config");');
  const result = await compileCodeApp(files, recipe, state, scaffoldRoot);
  expect(result['files/main.css'].toString()).toContain('.text-2xl');
}, 60000);
