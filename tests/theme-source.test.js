'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('../lib/core/sample');
const { renderDesign, prepareArtifacts, materialize } = require('../lib/design-plan/materialize');
const { generateThemeCss } = require('../lib/app/theme-source');
const { build, cssTemplate } = require('../scripts/build-application-styles');
const { DESIGN_SKILL_ROOT, loadThemeIndex } = require('../lib/design-plan/themes');
const { parseDesignDocument, serializeDesignDocument } = require('../lib/design/document');
const fixture = require('./fixtures/design-plan.json');
const { resolveThemeColors } = require('../lib/design-plan/themes');
const { topLevelRules } = require('../lib/app/theme-scope');
const rules = '\n.template-floating-rail { border-radius: 16px; box-shadow: 0 2px 8px #0003; }\n.template-divider::before { display: none; }\n';
const projectRule = '\n.project-help { padding: 17px; }\n';
const withoutFallbacks = css => css.replace(/\/\* openyida-theme-fallbacks:start \*\/[\s\S]*?\/\* openyida-theme-fallbacks:end \*\/\n\n/g, '');

test('missing radius defaults follow the shared scale and retain authored overrides', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const { rootDeclarations } = require('../lib/core/theme-brand-scale');
  const css = applyReportThemeTokens(':root { --corner-1: 6px; --corner-3: 9px; --pod-card-border-radius: 0px; }');
  const tokens = rootDeclarations(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  expect(tokens['--corner-1']).toBe('6px');
  expect(tokens['--corner-3']).toBe('9px');
  for (const step of [2, 4, 5, 6]) {
    expect(tokens[`--corner-${step}`]).toBe(`calc(var(--corner-1) * ${step})`);
  }
  expect(tokens['--pod-card-border-radius']).toBe('0px');
  expect(tokens['--pod-page-border-radius']).toBe('var(--corner-5, 20px)');
  expect(tokens['--pod-drawer-border-radius']).toBe('var(--corner-5, 20px)');
  expect(tokens['--pod-card-mobile-border-radius']).toBe('var(--corner-4, 16px)');
  expect(applyReportThemeTokens(css)).toBe(css);
});
let directory;

function planFor(themeId = 'soft-outline-rhythm') {
  const plan = JSON.parse(JSON.stringify(fixture));
  plan.visualStyle.forUser.selectedTheme = { themeId, templatePath: `templates/design-themes/${themeId}/design.md` };
  return plan;
}

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oyd-theme-source-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

// Inject a template-only rule through the actual paired file read, without editing
// repository templates. Token-only generation would lose both selectors.
function withPairedRules() {
  const read = fs.readFileSync;
  const paired = path.join(DESIGN_SKILL_ROOT, 'templates/design-themes/soft-outline-rhythm/app_theme.css');
  jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
    const content = read(file, ...args);
    return String(file) === paired ? content + rules : content;
  });
}

test('Fast and Plan retain paired rules regardless of output filename, then preserve incremental edits', async () => {
  withPairedRules();
  const plan = planFor();
  const design = path.join(directory, 'design.md');
  const cssFile = path.join(directory, 'renamed.css');
  fs.writeFileSync(design, renderDesign(plan));
  const apply = () => run(['yida-design', 'app-theme', '--design-file', design, '--output', cssFile]);
  await apply();
  const first = fs.readFileSync(cssFile, 'utf8');
  expect(first).toContain(rules.trim());
  expect(first).not.toMatch(/\{\{|<生成实际色值：/);
  const artifacts = prepareArtifacts(plan, directory, undefined, { renderHtml: false });
  expect(artifacts.files.find(([file]) => file === artifacts.outputs.theme)[1]).toBe(first);
  fs.appendFileSync(cssFile, projectRule);
  plan.visualStyle.forUser.colorStrategy.primaryColor = '#245B57';
  fs.writeFileSync(design, renderDesign(plan));
  await apply();
  const updated = fs.readFileSync(cssFile, 'utf8');
  expect(updated).toContain('--color-brand1-6: #245B57;');
  expect(updated).toContain(rules.trim());
  expect(updated).toContain(projectRule.trim());
  await apply();
  expect(fs.readFileSync(cssFile, 'utf8')).toBe(updated);
});

test('Plan rematerialization retains template rules and local additions', () => {
  withPairedRules();
  const plan = planFor();
  const input = path.join(directory, 'build-plan.json');
  fs.writeFileSync(input, JSON.stringify(plan));
  const result = materialize(input);
  fs.appendFileSync(result.outputs.theme, projectRule);
  plan.visualStyle.forUser.colorStrategy.primaryColor = '#245B57';
  fs.writeFileSync(input, JSON.stringify(plan));
  materialize(input);
  const css = fs.readFileSync(result.outputs.theme, 'utf8');
  expect(css).toContain(rules.trim());
  expect(css).toContain(projectRule.trim());
  expect(css).toContain('--color-brand1-6: #245B57;');
  const previous = fs.readFileSync(input, 'utf8');
  fs.writeFileSync(input, JSON.stringify(planFor('hairline-soft-blocks')));
  expect(() => materialize(input)).toThrow(expect.objectContaining({ code: 'THEME_SOURCE_CONFLICT' }));
  expect(fs.readFileSync(result.outputs.theme, 'utf8')).toBe(css);
  fs.writeFileSync(input, previous);
});

test.each(['app-platinum', 'app-teal', 'app-terminal'])('Plan primary overrides in %s reach mobile and pass upload preflight', themeId => {
  const plan = planFor(themeId);
  plan.visualStyle.forUser.navigationStyle.tone = require('../lib/design-plan/themes').themeNavTheme(
    loadThemeIndex().themes.find(theme => theme.themeId === themeId));
  plan.visualStyle.forUser.colorStrategy.primaryColor = '#9A7B4F';
  plan.visualStyle.tokens = { '--color-brand1-6': '#9A7B4F' };
  const css = generateThemeCss(renderDesign(plan));
  const file = path.join(directory, 'theme.css');
  fs.writeFileSync(file, css);
  expect(css).toContain('--color-brand1-6: #9A7B4F;');
  expect(css).toContain('--color-brand-3: var(--color-brand1-6);');
  expect(require('../lib/app/custom-theme').readThemeCssFile(file).themeColor).toBe('#9A7B4F');
});

test('theme switches fail without modifying CSS or snapshots, including after file rename', async () => {
  withPairedRules();
  const designFile = path.join(directory, 'design.md');
  const cssFile = path.join(directory, 'theme.css');
  fs.writeFileSync(designFile, renderDesign(planFor()));
  const apply = output => run(['yida-design', 'app-theme', '--design-file', designFile, '--output', output]);
  await apply(cssFile);
  const before = [cssFile, `${cssFile}.tokens.md`].map(file => fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(designFile, renderDesign(planFor('hairline-soft-blocks')));
  await expect(apply(cssFile)).rejects.toMatchObject({ code: 'THEME_SOURCE_CONFLICT' });
  expect([cssFile, `${cssFile}.tokens.md`].map(file => fs.readFileSync(file, 'utf8'))).toEqual(before);
  const moved = path.join(directory, 'moved.css');
  fs.renameSync(cssFile, moved);
  await expect(apply(moved)).rejects.toMatchObject({ code: 'THEME_SOURCE_CONFLICT' });
  await apply(cssFile);
  expect(fs.readFileSync(cssFile, 'utf8')).not.toContain('.template-floating-rail');
});

test('unknown sources fail closed; historical files remain compatible without claiming template provenance', () => {
  const document = parseDesignDocument(renderDesign(planFor()));
  document.metadata.themeProfile.sourceThemeId = 'not-a-theme';
  expect(() => generateThemeCss(serializeDesignDocument(document))).toThrow(expect.objectContaining({ code: 'APPLICATION_STYLE_UNKNOWN' }));
  delete document.metadata.themeProfile.sourceThemeId;
  const legacy = serializeDesignDocument(document);
  const css = generateThemeCss(legacy) + projectRule;
  expect(generateThemeCss(legacy, css, legacy)).toContain(projectRule.trim());
  expect(() => generateThemeCss(renderDesign(planFor()), css, legacy)).toThrow(expect.objectContaining({ code: 'THEME_SOURCE_CONFLICT' }));
});

test('creative starts from the shared skeleton even if its paired file has extra rules', () => {
  const document = parseDesignDocument(renderDesign(planFor()));
  document.metadata.themeProfile.sourceThemeId = 'free-creative';
  const read = fs.readFileSync;
  const spy = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
    if (String(file).endsWith('/free-creative/app_theme.css')) {throw new Error('Must use shared skeleton');}
    return read(file, ...args);
  });
  expect(generateThemeCss(serializeDesignDocument(document))).toContain('openyida-theme-source: free-creative');
  spy.mockRestore();
});

test('template-specific source rules survive rebuild and are exported in paired CSS', () => {
  const theme = loadThemeIndex().themes.find(item => item.themeId === 'soft-outline-rhythm');
  const designFile = path.join(directory, theme.templatePath);
  const cssFile = path.join(directory, theme.cssTemplatePath);
  fs.mkdirSync(path.dirname(designFile), { recursive: true });
  fs.copyFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), designFile);
  fs.writeFileSync(path.join(path.dirname(designFile), 'theme-rules.css'), rules);
  build({ root: directory, themes: [theme] });
  expect(fs.readFileSync(cssFile, 'utf8')).toContain(rules.trim());
  expect(build({ root: directory, themes: [theme], check: true })).toEqual([]);
  fs.writeFileSync(designFile, fs.readFileSync(designFile, 'utf8').replace(/("--pod-nav-menu-item-height": )"[^"]+"/, '$1"36px"'));
  build({ root: directory, themes: [theme] });
  expect(fs.readFileSync(cssFile, 'utf8')).toContain(rules.trim());
  // Editing design alone must not rewrite the independently authored CSS.
  expect(fs.readFileSync(cssFile, 'utf8')).not.toContain('--pod-nav-menu-item-height: 36px;');
});

test.each(loadThemeIndex().themes.filter(theme => theme.mode === 'template'))('$themeId preserves every authored selector on first and repeated generation', theme => {
  const source = fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), 'utf8');
  const design = resolveThemeColors(source.replaceAll('{{PRIMARY_COLOR}}', '#245B57'));
  const paired = fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.cssTemplatePath), 'utf8');
  const css = generateThemeCss(design);
  const compiled = cssTemplate(source, '', paired);
  expect(compiled).toBe(paired);
  expect(cssTemplate(source, '', compiled)).toBe(compiled);
  const tokens = require('../lib/app/theme-from-design').readDesignTokens(design);
  const instantiated = paired.replace(/^([ \t]*)(--[\w-]+)(\s*:\s*)([^;\n]+);/gm,
    (line, indent, name, separator, value) => /\{\{|<生成实际色值：/.test(value)
      ? `${indent}${name}${separator}${tokens[name]};` : line);
  // All authored declarations (including radii and mobile brand colors) remain
  // byte-for-byte intact; adapters may only insert missing consumer tokens.
  expect(withoutFallbacks(css).startsWith(`/* openyida-theme-source: ${theme.themeId} */\n${instantiated.trimEnd()}`)).toBe(true);
  expect(css).toContain('--pod-chart-axis-line-color:');
  expect(css).toMatch(/\.report-theme-card\s*\{[^}]*--table-th-bg: var\(--color-fill1-2, #f6f7f9\);/);
  const rules = topLevelRules(css);
  const compiledRules = topLevelRules(compiled);
  const canonical = value => value.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
  for (const rule of topLevelRules(paired).filter(rule => !rule.selector.split(',').map(x => x.trim()).includes(':root'))) {
    for (const output of [rules, compiledRules]) {
      expect(output.some(actual => canonical(actual.selector) === canonical(rule.selector) && canonical(actual.body) === canonical(rule.body))).toBe(true);
    }
  }
  expect(generateThemeCss(design, css + projectRule, design)).toContain(projectRule.trim());
  expect(generateThemeCss(design, css, design)).toBe(css);
});

test('the main picture rail survives legacy navigation markers and repeated compilation', () => {
  const theme = loadThemeIndex().themes.find(item => item.themeId === 'soft-inset-surfaces');
  const markdown = fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), 'utf8');
  const paired = fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.cssTemplatePath), 'utf8');
  const design = resolveThemeColors(markdown.replaceAll('{{PRIMARY_COLOR}}', '#245B57'));
  const css = generateThemeCss(design);
  expect(css).toContain('/* openyida-navigation-shape:start */');
  expect(css.split('/* openyida-navigation-shape:start */')).toHaveLength(2);
  expect(cssTemplate(markdown, '', paired)).toBe(paired);
  expect(css).toContain('O1CN01YOwO9y84p7E1IZQm_');
  expect(css).toContain('border-radius: 16px;');
  expect(css).toContain('box-shadow: var(--shadow-3);');
  expect(css).toContain('background-color: #181c1f;');
});

// Upstream may intentionally rely on platform tokens or authored local scopes.
test('paired generation retains external variables, transparent surfaces and original gradients', () => {
  for (const id of ['inset-frame-pixel-rhythm', 'ink-glow-soft-panels', 'soft-inset-surfaces', 'soft-outline-rhythm']) {
    const theme = loadThemeIndex().themes.find(item => item.themeId === id);
    const design = resolveThemeColors(fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), 'utf8').replaceAll('{{PRIMARY_COLOR}}', '#245B57'));
    const css = generateThemeCss(design);
    if (id === 'inset-frame-pixel-rhythm') {
      expect(css).toContain('--pod-page-bg-color: radial-gradient(circle at 12% 0%, var(--oy-brand-soft), transparent 26%), var(--pod-page-bg-color);');
      expect(css).not.toContain('--oyd-page-bg-image:');
      expect(css).toContain('--pod-nav-menu-item-selected-shadow: var(--shadow-1);');
    }
    if (id === 'ink-glow-soft-panels') {expect(css).toContain('--oyd-page-bg: rgba(255, 255, 255, 0);');}
    if (['soft-inset-surfaces', 'soft-outline-rhythm'].includes(id)) {expect(css).toContain('--color-group: var(--color-brand-3), #3471ea, #a55bf5, #da66c3, #fc7d29, #ffbc20;');}
  }
});

test('report and portal theme defaults preserve authored values and stay idempotent', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const existing = ':root { --pod-card-padding: 0px; --pod-chart-font-size: 17px; --pod-page-bg-image: linear-gradient(#eef8f2, #fff); --pod-page-bg-color: #fff; }\n.custom { --table-th-bg: #fff; }';
  const css = applyReportThemeTokens(existing);
  expect(withoutFallbacks(css)).toBe(existing);
  expect(css.match(/--pod-card-padding:/g)).toHaveLength(1);
  expect(css.match(/--pod-chart-font-size:/g)).toHaveLength(1);
  expect(css.match(/--table-th-bg:/g)).toHaveLength(2); // A local override does not supply other cards.
  expect(css).toContain('--pod-chart-grid-line-color:');
  expect(css.match(/--pod-page-bg-image:/g)).toHaveLength(1);
  expect(css.match(/--pod-page-bg-color:/g)).toHaveLength(1);
  expect(css).toContain('--pod-card-mobile-padding: 16px;');
  expect(css).toContain('--pod-card-mobile-border-radius: var(--corner-4, 16px);');
  expect(css).toContain('--pod-page-mobile-margin: 16px;');
  expect(css).toContain('--pod-card-mobile-spacing: 10px;');
  expect(css).toContain('--pod-form-mobile-row-gap: 16px;');
  expect(css).toContain('--pod-card-border-radius: var(--corner-5, 20px);');
  expect(css).toMatch(/\.report-theme-card\s*\{[^}]*--pod-table-border-radius: 6px;/);
  expect(css).toMatch(/\.report-theme-card\s*\{[^}]*--table-row-hover-bg:/);
  expect(applyReportThemeTokens(css)).toBe(css);
  const overrides = ':root { --pod-page-mobile-margin: 24px; --pod-card-mobile-padding: 0px; --pod-card-mobile-spacing: 6px; --pod-form-mobile-row-gap: 0px; --pod-table-border-radius: 0px; }';
  const custom = applyReportThemeTokens(overrides);
  expect(withoutFallbacks(custom)).toBe(overrides);
  expect(custom.match(/--pod-page-mobile-margin:/g)).toHaveLength(1);
  expect(custom.match(/--pod-table-border-radius:/g)).toHaveLength(1);
  for (const name of ['--pod-card-mobile-padding', '--pod-card-mobile-spacing', '--pod-form-mobile-row-gap']) {
    expect(custom.match(new RegExp(name + ':', 'g'))).toHaveLength(1);
  }
  expect(applyReportThemeTokens(custom)).toBe(custom);
});

test('paired themes preserve designer mobile margins and allow explicit project overrides', () => {
  for (const theme of loadThemeIndex().themes.filter(item => item.mode === 'template')) {
    const markdown = resolveThemeColors(fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), 'utf8')
      .replaceAll('{{PRIMARY_COLOR}}', '#245B57'));
    const css = generateThemeCss(markdown);
    for (const [name, value] of Object.entries({
      '--pod-page-mobile-margin': '12px', '--pod-card-mobile-padding': '16px',
      '--pod-card-mobile-spacing': '10px', '--pod-form-mobile-row-gap': '16px',
      '--pod-card-mobile-border-radius': '16px',
    })) {
      expect(css).toContain(`${name}: ${value};`);
    }
    const { metadata, body } = parseDesignDocument(markdown);
    metadata.tokens.mobileSpacing = {
      '--pod-page-mobile-margin': '24px', '--pod-card-mobile-padding': '0px',
      '--pod-card-mobile-spacing': '6px', '--pod-form-mobile-row-gap': '0px',
      '--pod-card-mobile-border-radius': '0px',
    };
    const updated = generateThemeCss(serializeDesignDocument(metadata, body), css, markdown);
    for (const [name, value] of Object.entries(metadata.tokens.mobileSpacing)) {
      expect(updated).toContain(`${name}: ${value};`);
    }
  }
});

test('generated themes fill mobile aliases and keep authored categorical palettes', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const input = ':root { --color-brand1-6: #147d73; --color-group: #147d73, #ffbc20; }';
  const css = applyReportThemeTokens(input);
  for (const [index, slot] of [10, 1, 6, 9].entries()) {
    expect(css).toContain(`--color-brand-${index + 1}: var(--color-brand1-${slot});`);
  }
  expect(css.match(/--color-group:/g)).toHaveLength(1);
  expect(css).toContain('--color-group: #147d73, #ffbc20;');
  expect(applyReportThemeTokens(css)).toBe(css);
});

test('defaults respect unconditional scope and preserve root table overrides', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const { customPropertyNames } = require('../lib/app/theme-scope');
  const input = `@charset "UTF-8";
@import url("base.css");
/* --pod-chart-font-size: 99px; */
@media (max-width: 600px) { :root { --pod-card-padding: 0; --table-row-hover-bg: red; } }
.local { --pod-chart-colors: red; --table-th-bg: green; }
:root /* authored design */, .application {
  --pod-card-border-radius: 0 !important;
  --table-row-color: var(--my-ink, rgb(1, 2, 3)) !important;
  --quoted: "value;{--pod-chart-font-size:99px;}";
  @media (width > 100px) { --pod-chart-font-size: 99px; }
}
.report-theme-card, .table { --table-th-color: orange !important; }
.report-theme-card:hover { --table-row-bg: pink; }`;
  const css = applyReportThemeTokens(input);
  expect(withoutFallbacks(css)).toBe(input);
  expect(css.indexOf('@import')).toBeLessThan(css.indexOf('openyida-theme-fallbacks:start'));
  expect(css.indexOf('openyida-theme-fallbacks:end')).toBeLessThan(css.indexOf('@media'));
  const root = customPropertyNames(css, [':root']);
  expect(root.has('--table-row-hover-bg')).toBe(true);
  expect(customPropertyNames(css, ['.report-theme-card']).has('--table-row-hover-bg')).toBe(false);
  for (const name of ['--pod-card-padding', '--pod-chart-font-size', '--pod-chart-colors', '--pod-chart-gauge-single-color']) {
    expect(root.has(name)).toBe(true);
  }
  const appended = css.match(/\/\* openyida-theme-fallbacks:start \*\/[\s\S]*?\/\* openyida-theme-fallbacks:end \*\//)[0];
  expect(appended).toContain('--pod-card-padding: 20px;');
  expect(appended).toContain('--table-th-bg:');
  expect(appended).toContain('--table-row-bg:');
  expect(appended).not.toMatch(/--(?:pod-card-border-radius|table-row-color|table-th-color)\s*:/);
  expect(applyReportThemeTokens(css)).toBe(css);
});

test('token adapters preserve every declaration in all 33 designer CSS sources', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const { rootDeclarations } = require('../lib/core/theme-brand-scale');
  const root = path.join(DESIGN_SKILL_ROOT, 'templates/design-themes');
  const files = fs.readdirSync(root, { recursive: true }).filter(file => file.endsWith('app_theme.css'));
  expect(files).toHaveLength(33);
  for (const file of files) {
    const original = fs.readFileSync(path.join(root, file), 'utf8');
    const css = applyReportThemeTokens(original);
    expect(withoutFallbacks(css)).toBe(original);
    const tokens = rootDeclarations(css.replace(/\/\*[\s\S]*?\*\//g, ''));
    expect(tokens['--pod-page-mobile-margin']).toBe('12px');
    expect(tokens['--pod-card-border-radius']).toBe('var(--pod-xl-border-radius, 20px)');
    expect(tokens['--pod-drawer-border-radius']).toBe('var(--pod-xl-border-radius, 20px)');
    expect(applyReportThemeTokens(css)).toBe(css);
  }
});

test('supplementation preserves designer primary, mobile and local colors', () => {
  const { applyReportThemeTokens } = require('../lib/app/report-theme-tokens');
  const input = ':root { --color-brand1-6: #897253; --color-brand-3: #2563EB; }\n'
    + '.component { --color-brand-3: #FF0000; }';
  const css = applyReportThemeTokens(input);
  expect(withoutFallbacks(css)).toBe(input);
  expect(css).toContain('.component { --color-brand-3: #FF0000; }');
  expect(applyReportThemeTokens(css)).toBe(css);
  const updated = applyReportThemeTokens(css.replace('#897253', '#245B57'));
  expect(updated).toContain('--color-brand1-6: #245B57; --color-brand-3: #2563EB;');
});

test('an explicit project primary override preserves independently authored mobile colors', () => {
  const theme = loadThemeIndex().themes.find(item => item.themeId === 'app-platinum');
  const original = fs.readFileSync(path.join(DESIGN_SKILL_ROOT, theme.templatePath), 'utf8');
  const design = original.replace('"--color-brand1-6": "#897253"', '"--color-brand1-6": "#2563EB"');
  const read = fs.readFileSync;
  jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
    const content = read(file, ...args);
    return String(file) === path.join(DESIGN_SKILL_ROOT, theme.cssTemplatePath)
      ? content.replace('--color-brand-3: var(--color-brand1-6);', '--color-brand-3: #897253;') : content;
  });
  const css = generateThemeCss(design);
  const { rootDeclarations } = require('../lib/core/theme-brand-scale');
  const tokens = rootDeclarations(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  expect(tokens['--color-brand1-6']).toBe('#2563EB');
  expect(tokens['--color-brand-3']).toBe('#897253');
  expect(generateThemeCss(design, css, design)).toBe(css);
});
