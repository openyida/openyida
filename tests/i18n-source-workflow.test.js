'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');
const sourceWorkflow = require('../lib/i18n-management/source-workflow');
let dir, file, config, api;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'source-i18n-'));
  file = path.join(dir, 'page.canvas.jsx');
  fs.writeFileSync(file, 'const record = { title: "业务数据", value: "原始值" };\nexport default function YidaComp({name}) {return <main title="客户工作台"><h1>欢迎客户</h1><p>{`你好，${name}`}</p><a href="https://example.test/客户">详情</a></main>;}');
  config = { defaultLanguage: 'zh_CN', languageList: [{ languageTag: 'zh_CN', enabled: true }, { languageTag: 'en_US', enabled: true }] };
  api = { getAuthRef: () => ({ baseUrl: 'https://example.test', corpId: 'corp' }),
    getOverview: async () => ({ config }), getLanguageConfig: async () => config };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function plan() {
  const out = path.join(dir, 'plan.json');
  return sourceWorkflow.run('source-scan', 'APP', { source: file, out }, api);
}

test('AST extraction distinguishes display copy from URLs and business data', async () => {
  const result = await plan();
  expect(result.plan.entries.map(item => Object.values(item.i18nText)[0])).toEqual(['客户工作台', '欢迎客户', '你好，{expr0}', '详情']);
  expect(fs.readFileSync(file, 'utf8')).toContain('title: "业务数据"');
  expect(result.plan.manualSources.some(item => item.text === '业务数据')).toBe(true);
});

test('expression attributes retain URLs, identifiers and business values while extracting display attributes', async () => {
  fs.writeFileSync(file, 'export default () => <a href={"https://example.test/客户"} data-id={"客户编码"} value={`客户-${id}`} title={"客户详情"}>{"查看"}</a>;');
  const result = await plan();
  expect(result.plan.entries.map(item => item.i18nText.zh_CN)).toEqual(['客户详情', '查看']);
});

test('source apply preserves JSX, variable evaluation and business values and renders the selected language', async () => {
  const result = await plan();
  ['Customer workspace', 'Welcome', 'Hello, {expr0}', 'Details'].forEach((text, index) => { result.plan.entries[index].i18nText.en_US = text; });
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  const applied = await sourceWorkflow.run('source-apply', 'APP', { file: result.file, confirm: true }, api);
  expect(fs.existsSync(applied.backupPath)).toBe(true);
  const output = fs.readFileSync(file, 'utf8');
  expect(output).toContain('title: "业务数据", value: "原始值"');
  expect(output).toContain('href="https://example.test/客户"');
  const compiled = babel.transformSync(output, { presets: ['@babel/preset-react'], plugins: ['@babel/plugin-transform-modules-commonjs'], configFile: false, babelrc: false }).code;
  const context = { exports: {}, window: { pageConfig: { locale: 'en_US' } }, React: { createElement: (tag, props, ...children) => ({ tag, props, children }) } };
  vm.runInNewContext(compiled, context);
  const rendered = context.exports.default({ name: 'Alice' });
  expect(rendered.props.title).toBe('Customer workspace');
  expect(rendered.children[1].children).toEqual(['Hello, Alice']);
  context.window.pageConfig.locale = 'ja_JP';
  expect(context.exports.default({ name: 'Alice' }).children[0].children).toEqual(['欢迎客户']);
});

test.each(['source', 'plan', 'config', 'placeholder'])('changed %s stops local writes', async change => {
  const result = await plan();
  if (change === 'source') { fs.appendFileSync(file, '\n// edited'); }
  if (change === 'plan') { result.plan.entries[0].start++; }
  if (change === 'config') { config.defaultLanguage = 'en_US'; }
  if (change === 'placeholder') { result.plan.entries[2].i18nText.en_US = 'Hello'; }
  fs.writeFileSync(result.file, JSON.stringify(result.plan));
  const before = fs.readFileSync(file, 'utf8');
  await expect(sourceWorkflow.run('source-apply', 'APP', { file: result.file, confirm: true }, api)).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

test('an explicit output keeps the original file and does not overwrite another output', async () => {
  const result = await plan();
  const out = path.join(dir, 'translated.canvas.jsx');
  await sourceWorkflow.run('source-apply', 'APP', { file: result.file, out, confirm: true }, api);
  expect(fs.readFileSync(file, 'utf8')).not.toContain('__openyidaText_');
  await expect(sourceWorkflow.run('source-apply', 'APP', { file: result.file, out, confirm: true }, api)).rejects.toMatchObject({ code: 'EEXIST' });
});
