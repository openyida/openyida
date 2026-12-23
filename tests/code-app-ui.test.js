'use strict';
const { projectRequire } = require('./helpers/code-app');

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { compileCss } = require('../lib/code-workspace/code-app-css');
const root = path.resolve(__dirname, '../lib/code-workspace/scaffold/src');

let ui;
beforeAll(async () => {
  const result = await projectRequire('esbuild-wasm').build({
    stdin: { contents: `export * from './lib/theme'; export { cn } from './lib/utils';
      export { UiProvider } from './components/providers/ui-provider';
      export { DataTable } from './components/ui/data-table';`, resolveDir: root, loader: 'tsx' },
    alias: { '@': root }, bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' },
  });
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: projectRequire, console });
  ui = module.exports;
}, 20000);

test('design HEX/HSL values become real CSS channels; unsupported or malformed colors fail explicitly', () => {
  expect(ui.toHslChannels('#fff')).toBe('0 0% 100%');
  expect(ui.toHslChannels('#2563eb')).toBe('221.21 83.19% 53.33%'.replace('221.21', '221'));
  expect(ui.toHslChannels('hsl(221, 83%, 53%)')).toBe('221 83% 53%');
  for (const value of ['oklch(0.7 0.1 200)', '#12', '#gg0000', '20 200% 20%', '20 20%']) {
    expect(() => ui.toHslChannels(value)).toThrow();
  }
  const mapped = ui.fromDesignPalette({ primary: '#2563eb', background: '#fff', surface: '#fff', text: '#000', muted: '#666', border: '#ddd' });
  expect(mapped.primary).toBe(mapped.ring);
  expect(mapped.background).toBe('0 0% 100%');
  expect(ui.cn('p-4', false, 'p-2')).toBe('p-2');
});

test('remote page 3 is rendered as supplied, with server total and accessible controlled pagination', () => {
  const React = projectRequire('react');
  const { renderToStaticMarkup } = projectRequire('react-dom/server');
  const rows = [{ id: '31', name: 'Source row 31' }, { id: '32', name: 'Source row 32' }];
  const html = renderToStaticMarkup(React.createElement(ui.UiProvider, { theme: 'dark', density: 'compact' },
    React.createElement(ui.DataTable, { data: rows, columns: [{ accessorKey: 'name', header: 'Name' }],
      getRowId: row => row.id, currentPage: 3, pageSize: 2, totalCount: 10, onPageChange() {} })));
  expect(html).toContain('Source row 31');
  expect(html).toContain('Source row 32');
  expect(html).toContain('第 3 / 5 页');
  expect(html).toContain('aria-label="下一页"');
  expect(html).toContain('data-code-app-theme="dark"');
  expect(html).not.toContain('href="#"');
});

test('maps the actual selected yida-design app-platinum color contract without loading its platform CSS', () => {
  const file = path.resolve(__dirname, '../yida-skills/skills/yida-design/templates/design-themes/app-platinum/app_theme.css');
  const variables = {};
  projectRequire('postcss').parse(fs.readFileSync(file, 'utf8')).walkDecls(declaration => {
    if (!Object.hasOwn(variables, declaration.prop)) {variables[declaration.prop] = declaration.value;}
  });
  const tokens = ui.fromYidaThemeVariables(variables);
  expect(tokens.primary).toBe(ui.toHslChannels('#897253'));
  expect(tokens.foreground).toBe(ui.toHslChannels('#312D28'));
  expect(tokens['primary-foreground']).toBe('0 0% 100%');
  expect(() => ui.fromYidaThemeVariables({})).toThrow('选定主题缺少颜色');
  expect(Object.keys(tokens).some(name => name.startsWith('--pod-'))).toBe(false);
});

test('failed queries stay errors and do not expose stale rows as a successful empty state', () => {
  const React = projectRequire('react');
  const { renderToStaticMarkup } = projectRequire('react-dom/server');
  const html = renderToStaticMarkup(React.createElement(ui.UiProvider, {},
    React.createElement(ui.DataTable, { data: [{ id: 'old', name: 'stale row' }],
      columns: [{ accessorKey: 'name' }], getRowId: row => row.id,
      currentPage: 1, pageSize: 20, totalCount: 0, onPageChange() {}, error: 'Access denied', onRetry() {} })));
  expect(html).toContain('role="alert"');
  expect(html).toContain('Access denied');
  expect(html).not.toContain('stale row');
  expect(html).not.toContain('共 0 条');
});

test('a pending server page does not claim a zero total or a contradictory page count', () => {
  const React = projectRequire('react');
  const { renderToStaticMarkup } = projectRequire('react-dom/server');
  const html = renderToStaticMarkup(React.createElement(ui.UiProvider, {},
    React.createElement(ui.DataTable, { data: [], columns: [{ accessorKey: 'name' }], getRowId: row => row.id,
      currentPage: 2, pageSize: 50, totalCount: 0, onPageChange() {}, loading: true })));
  expect(html).toContain('正在读取记录');
  expect(html).not.toContain('共 0 条');
  expect(html).not.toContain('第 2 / 1 页');
});

test('fixed CSS preset produces semantic opacity colors and animation classes without a global control reset', async () => {
  const css = await compileCss('@tailwind base; @tailwind utilities;', {
    'src/App.tsx': Buffer.from('<div className="bg-card text-success bg-primary/10 animate-in fade-in-0 animate-spin rounded-ui" />'),
  }, projectRequire);
  const text = css.toString();
  expect(text).toContain('hsl(var(--card)');
  expect(text).toContain('hsl(var(--primary) / 0.1)');
  expect(text).toContain('@keyframes enter');
  expect(text).toContain('.animate-spin');
  expect(text).not.toContain('button,\ninput,');
});
