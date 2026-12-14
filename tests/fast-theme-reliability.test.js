'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { prepareFastTheme } = require('../lib/app/fast-theme');
const { loadThemeIndex } = require('../lib/design-plan/themes');
const { run } = require('../lib/core/sample');
const { readThemeCssFile } = require('../lib/app/custom-theme');
const { rootDeclarations } = require('../lib/core/theme-brand-scale');

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-reliability-')); jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

test.each(loadThemeIndex().themes.filter(theme => theme.mode !== 'creative').map(theme => theme.themeId))('named theme %s generates representative brand colors that pass upload preflight', themeId => {
  for (const primaryColor of ['#9A7B4F', '#2E6E8E', '#7C3AED', '#1677FF', '#C84257', '#138A68']) {
    const result = prepareFastTheme({ styleId: themeId, primaryColor,
      popArtContext: 'explicit-request', output: path.join(dir, `${primaryColor.slice(1)}.css`) });
    expect(result.theme.themeColor).toBe(primaryColor);
    expect(result.paletteContrast.status).toMatch(/pass|partial/);
    expect(result.paletteContrast.surfaceHierarchy.status).toMatch(/review-required|runtime-check-required/);
    expect(result.paletteContrast.surfaceHierarchy.checks.length).toBeGreaterThan(0);
    expect(readThemeCssFile(result.outputs.theme).themeColor).toBe(primaryColor);
  }
});

test.each([['app-platinum', '#897253'], ['app-teal', '#24665F'], ['app-terminal', '#22C55E'],
  ['app-qwenwork-office', '#176D43'], ['app-qwenwork-ambassador', '#17643D'],
  ['app-qwenwork-octopus', '#246B42'], ['app-qwenwork-presentation', '#24613F']])('%s keeps its original primary by default and links mobile changes explicitly', (styleId, original) => {
  const output = path.join(dir, 'original.css');
  const result = prepareFastTheme({ styleId, output });
  expect(result.theme.themeColor).toBe(original);
  expect(readThemeCssFile(output).themeColor).toBe(original);
  const changed = prepareFastTheme({ styleId, primaryColor: '#9A7B4F', output: path.join(dir, 'changed.css') });
  const tokens = rootDeclarations(fs.readFileSync(changed.outputs.theme, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
  expect(tokens['--color-brand1-6']).toBe('#9A7B4F');
  expect(tokens['--color-brand-3']).toBe('var(--color-brand1-6)');
  expect(readThemeCssFile(changed.outputs.theme).themeColor).toBe('#9A7B4F');
});

test.each(['soft-inset-surfaces', 'free-creative'])('%s requires a project primary when the template has no fixed color', styleId => {
  expect(() => prepareFastTheme({ styleId, output: path.join(dir, 'theme.css') }))
    .toThrow(expect.objectContaining({ code: 'FAST_THEME_INVALID', details: expect.objectContaining({
      issues: [expect.objectContaining({ path: '--primary-color' })], mutationPerformed: false,
    }) }));
  expect(fs.readdirSync(dir)).toEqual([]);
});

test('an explicit mobile primary override survives generation and upload preflight', () => {
  const input = path.join(dir, 'tokens.json');
  fs.writeFileSync(input, JSON.stringify({ tokens: { '--color-brand-3': '#24665F' } }));
  const result = prepareFastTheme({ styleId: 'app-platinum', primaryColor: '#9A7B4F', tokensFile: input,
    output: path.join(dir, 'theme.css') });
  expect(fs.readFileSync(result.outputs.theme, 'utf8')).toContain('--color-brand-3: #24665F;');
  expect(readThemeCssFile(result.outputs.theme).themeColor).toBe('#9A7B4F');
});

test('independent malformed token and creative-direction inputs are reported together without writing CSS', () => {
  const input = path.join(dir, 'tokens.json');
  fs.writeFileSync(input, JSON.stringify({ tokens: { 'pod-page-bg-color': '#fff', '--custom-token': 1 }, creativeDirection: 'dopamine' }));
  let error;
  try { prepareFastTheme({ styleId: 'free-creative', primaryColor: '#7C3AED', navTheme: 'light', tokensFile: input,
    output: path.join(dir, 'theme.css') }); } catch (caught) {error = caught;}
  expect(error.code).toBe('FAST_THEME_INVALID');
  expect(error.details.issues.map(issue => issue.path)).toEqual(expect.arrayContaining([
    'tokens.pod-page-bg-color', 'tokens.--custom-token', 'creativeDirection',
  ]));
  expect(error.details).toMatchObject({ mutationPerformed: false, stage: 'preflight' });
  expect(fs.readdirSync(dir)).toEqual(['tokens.json']);
});

test('the public sample exports an explicit unfinished creative input with the same schema as help', async () => {
  const output = path.join(dir, 'theme-input.json');
  const result = await run(['yida-app', 'fast-theme-input', '--output', output, '--json']);
  const input = JSON.parse(fs.readFileSync(output, 'utf8'));
  expect(result.requiresAuthoring).toBe(true);
  expect(Object.keys(input.creativeDirection)).toEqual(result.inputSchema.properties.creativeDirection.required);
  expect(Object.keys(input.tokens)).toEqual(result.inputSchema.properties.tokens.required);
  expect(Object.values(input.creativeDirection).every(value => value === '')).toBe(true);
  await run(['yida-app', 'fast-theme-input', '--help', '--json']);
  const help = JSON.parse(console.log.mock.calls.at(-1)[0]);
  expect(help.requiresAuthoring).toBe(true);
  expect(help.inputSchema).toEqual(result.inputSchema);
});

test('explicit unreadable selected text is still rejected rather than silently recolored', () => {
  const input = path.join(dir, 'tokens.json');
  fs.writeFileSync(input, JSON.stringify({ tokens: { '--pod-nav-item-text-selected-color': '#FFFF00' } }));
  expect(() => prepareFastTheme({ styleId: 'soft-inset-surfaces', primaryColor: '#FFFF00', tokensFile: input,
    output: path.join(dir, 'theme.css') })).toThrow(expect.objectContaining({ code: 'DESIGN_THEME_CONTRAST_LOW' }));
  expect(fs.existsSync(path.join(dir, 'theme.css'))).toBe(false);
});
