'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { CliError, isCliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { loadThemeIndex, themeSelectionDetails, themeTemplatePath, themeNavTheme, resolveThemeColors } = require('../design-plan/themes');
const { parseDesignDocument, serializeDesignDocument, extractDesignTokens } = require('../design/document');
const { normalizeCssColorToHex, validateThemeCssContent } = require('./custom-theme');
const { rootDeclarations } = require('../core/theme-brand-scale');
const { generateThemeCss } = require('./theme-source');
const { validatePalette } = require('../design/palette-contrast');
const { themeInputIssues, themeInputSchema } = require('./application-style');

function preflight(error) {
  if (isCliError(error)) {
    if (/^DESIGN_/.test(error.code)) {error.message = t('cli_argument.invalid', `app_theme.css (${error.code})`);}
    error.details = { ...error.details, stage: 'preflight', retrySafe: true,
      sideEffectState: 'not_started', mutationPerformed: false };
  }
  return error;
}

function invalid(field, expected, actual, details = {}) {
  throw preflight(new CliError(t('cli_argument.invalid', field), { code: 'FAST_THEME_INVALID',
    details: { ...details, issues: [{ path: field, expected, ...(actual !== undefined ? { actual } : {}), ...details.issues?.[0] }] } }));
}

// Theme-only generation: no business plan, page specification or Plan renderer.
function prepareFastTheme(options) {
  let theme, color, css, palette, navTheme;
  let rawInput = '';
  try {
    const themes = loadThemeIndex().themes;
    theme = themes.find(item => item.themeId === options.styleId);
    if (!theme) {
      const details = themeSelectionDetails(options.styleId, '--style-id', themes);
      invalid('--style-id', 'themeId from design-plan catalog --compact', options.styleId, details);
    }
    if (theme.themeId === 'app-pop' && !['explicit-request', 'showcase'].includes(options.popArtContext)) {
      invalid('--pop-art-context', 'explicit-request | showcase');
    }
    let custom = {};
    if (options.tokensFile) {
      try {rawInput = fs.readFileSync(path.resolve(options.tokensFile), 'utf8'); custom = JSON.parse(rawInput);}
      catch (error) {invalid('--tokens-file', 'readable theme-only JSON', error.code || 'INVALID_JSON');}
    }
    const templateFile = themeTemplatePath(theme);
    const overrides = custom?.tokens && typeof custom.tokens === 'object' && !Array.isArray(custom.tokens) ? custom.tokens : {};
    // 固定配色模板可直接沿用其主色；含占位种子或自由创意的主题仍需项目输入。
    // 显式主色只覆盖主色 token，其他角色按模板引用关系或项目覆盖联动。
    const defaults = theme.mode === 'creative' ? {} : rootDeclarations(fs.readFileSync(
      path.join(path.dirname(templateFile), 'app_theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
    color = normalizeCssColorToHex(options.primaryColor ?? overrides['--color-brand1-6'] ?? defaults['--color-brand1-6']);
    if (!color) {invalid('--primary-color', 'project color for a parameterized/creative theme, or a fixed template color', options.primaryColor);}
    const parsed = parseDesignDocument(resolveThemeColors(fs.readFileSync(templateFile, 'utf8')
      .replace(/\{\{PRIMARY_COLOR\}\}/g, color)));
    const tokens = { ...extractDesignTokens(parsed.metadata, { strict: false }), ...overrides,
      '--color-brand1-6': color };
    const issues = themeInputIssues(custom, theme.mode === 'creative', tokens);
    if (issues.length) {
      throw new CliError(t('cli_argument.invalid', '--tokens-file'), { code: 'FAST_THEME_INVALID',
        details: { issues, inputSchema: themeInputSchema(theme.mode === 'creative') } });
    }
    navTheme = theme.mode === 'creative' ? options.navTheme : themeNavTheme(theme);
    if (theme.mode !== 'creative' && options.navTheme !== undefined && options.navTheme !== navTheme) {
      invalid('--nav-theme', `derived from ${theme.themeId}: ${navTheme}`, options.navTheme);
    }
    if (!['light', 'dark'].includes(navTheme)) {invalid('--nav-theme', 'light | dark for free-creative');}
    if (theme.mode === 'creative') {require('./application-style').validateCreativeDirection(custom.creativeDirection, tokens);}
    const markdown = serializeDesignDocument({ metadata: { tokens,
      themeProfile: { sourceThemeId: theme.themeId, navTheme },
      ...(parsed.metadata.applicationStyle ? { applicationStyle: parsed.metadata.applicationStyle } : {}),
      ...(theme.mode === 'creative' ? { creativeDirection: custom.creativeDirection } : {}),
    }, body: '' });
    css = generateThemeCss(markdown);
    validateThemeCssContent(css);
    const root = /^:root\s*\{([\s\S]*?)^\}/m.exec(css);
    const actual = Object.fromEntries([...root[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    palette = validatePalette({ ...tokens, ...actual }, { css });
  } catch (error) {
    const failure = preflight(error);
    if (isCliError(failure)) {
      const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
      failure.details.repair = { inputHash: hash({ styleId: options.styleId, primaryColor: options.primaryColor,
        navTheme: options.navTheme, tokensFile: options.tokensFile, rawInput }),
      errorHash: hash({ code: failure.code, issues: (failure.details.issues || []).map(({ path, role }) => ({ path, role })) }) };
    }
    throw failure;
  }
  const output = path.resolve(options.output || '.cache/openyida/app_theme.css');
  if (fs.existsSync(output) && fs.readFileSync(output, 'utf8') !== css) {
    invalid('--output', 'new output path or identical existing stylesheet', output);
  }
  if (!options.check && !fs.existsSync(output)) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, css, { flag: 'wx' });
  }
  return { success: true, checkedOnly: options.check === true, themeId: theme.themeId,
    outputs: { theme: output }, theme: { themeColor: color, navTheme }, paletteContrast: { status: palette.unresolved.length ? 'partial' : 'pass', checkedPairs: palette.checks.length, unresolved: palette.unresolved, surfaceHierarchy: palette.surfaceHierarchy },
    applicationTheme: { required: true, source: 'fast-theme', themeFile: output, themeColor: color, navTheme } };
}

module.exports = { prepareFastTheme, preflight };
