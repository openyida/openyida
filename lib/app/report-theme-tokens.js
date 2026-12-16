'use strict';

const { mobileBrandAliases, defaultColorGroup } = require('./mobile-brand-tokens');
const { rootDeclarations } = require('../core/theme-brand-scale');
const { customPropertyNames, topLevelRules } = require('./theme-scope');

// Match the native report token contract in yc-common. Keep table overrides local to report cards.
const reportDefaults = {
  '--pod-card-padding': '20px',
  '--pod-element-card-gap': '12px',
  '--pod-chart-colors': 'var(--color-group)',
  '--pod-chart-sequential-colors': 'var(--color-fill1-2, #f1f2f3), var(--color-brand1-3, #66b8ff), var(--color-brand1-6, #0089ff), var(--color-brand1-9, #006dcc)',
  '--pod-chart-font-size': 'var(--font-size-caption, 12px)',
  '--pod-chart-label-color': 'var(--pod-common-level1-base-color, #181c1f)',
  '--pod-chart-axis-label-color': 'var(--pod-common-level3-base-color, rgba(24, 28, 31, 0.4))',
  '--pod-chart-axis-line-color': 'var(--color-line1-2, #c4c6cf)',
  '--pod-chart-grid-line-color': 'var(--color-line1-1, rgba(126, 134, 142, 0.16))',
  '--pod-chart-line-width': 'var(--line-2, 2px)',
  '--pod-chart-point-size': 'var(--s-1, 4px)',
  '--pod-chart-bar-width': 'auto',
  '--pod-chart-bar-max-width': 'var(--s-12, 48px)',
  '--pod-chart-bar-min-width': 'var(--s-0, 0px)',
  '--pod-chart-bar-border-radius': 'var(--corner-1, 4px)',
  '--pod-chart-bar-background-color': 'transparent',
  '--pod-chart-pie-radius': '75%',
  '--pod-chart-pie-inner-radius': '65%',
  '--pod-chart-calendar-cell-size': '10px',
  '--pod-chart-gauge-width': 'var(--s-4, 16px)',
  '--pod-chart-gauge-radius': '95%',
  '--pod-chart-gauge-inner-radius': '90%',
  '--pod-chart-gauge-track-color': 'var(--color-fill1-3, #cbcbcb)',
  '--pod-chart-gauge-single-color': 'var(--color-brand1-6, #0089ff)',
  '--pod-indicator-side-bar-color': 'var(--color-brand1-6, #0089ff)',
  '--pod-indicator-fill-color': 'var(--color-brand1-1, #f1f2f3)',
  '--pod-indicator-value-font-size': 'var(--font-size-title, 20px)',
  '--pod-indicator-value-font-weight': 'var(--yida-md-font-weight, 500)',
  '--pod-chart-wordcloud-min-font-size': 'var(--pod-chart-font-size, 12px)',
  '--pod-chart-wordcloud-max-font-size': '60px',
};

// Defaults consumed by the native portal's theme-bound page and card settings.
const portalDefaults = {
  '--corner-1': '4px',
  ...Object.fromEntries([2, 3, 4, 5, 6].map(step => [`--corner-${step}`, `calc(var(--corner-1) * ${step})`])),
  '--pod-page-bg-image': 'none',
  '--pod-page-bg-color': 'var(--color-fill1-1, #f7f8fa)',
  '--pod-page-content-max-width': '1180px',
  '--pod-page-padding': '20px',
  '--pod-page-mobile-margin': '16px',
  '--pod-card-spacing': '12px',
  '--pod-card-mobile-padding': '16px',
  '--pod-card-mobile-border-radius': 'var(--corner-4, 16px)',
  '--pod-card-mobile-spacing': '10px',
  '--pod-form-mobile-row-gap': '16px',
  '--pod-page-footer-mobile-border': 'none',
  '--pod-page-footer-bg-opacity': '90%',
  '--pod-page-footer-backdrop-filter': 'blur(16px)',
  '--pod-drawer-border-radius': 'var(--corner-5, 20px)',
  '--pod-card-bg-color': 'var(--color-white, #fff)',
  '--pod-card-border-radius': 'var(--corner-5, 20px)',
  '--pod-page-border-radius': 'var(--corner-5, 20px)',
  '--pod-page-inner-group-spacing': '12px',
  '--pod-lg-gap-pad-margin': '16px',
};

const tableDefaults = {
  '--pod-table-border-radius': '6px',
  '--table-th-bg': 'var(--color-fill1-2, #f6f7f9)',
  '--table-th-color': 'var(--color-text1-4, #171a1d)',
  '--table-th-font-weight': '600',
  '--table-th-font-size': 'var(--font-size-body-2, 14px)',
  '--table-body-font-size': 'var(--font-size-body-2, 14px)',
  '--table-row-bg': 'var(--table-cell-bg, var(--color-white, #fff))',
  '--table-row-color': 'var(--color-text1-4, #171a1d)',
  '--table-row-hover-bg': 'var(--color-fill1-2, #f6f7f9)',
  '--table-row-selected-bg': 'var(--color-brand1-2, #eef7ff)',
  '--table-cell-border': 'var(--color-line1-1, #e5e6e8)',
  '--table-cell-padding-top': 'var(--s-3, 12px)',
  '--table-cell-padding-left': 'var(--s-4, 16px)',
  '--table-size-s-cell-padding-top': 'var(--s-2, 8px)',
  '--table-size-s-cell-padding-left': 'var(--s-2, 8px)',
};

function applyReportThemeTokens(css) {
  const root = customPropertyNames(css, [':root']);
  const inherited = customPropertyNames(css, [':root'], true);
  // A root-level conditional table setting must remain inherited. Giving the
  // card its own declaration would shadow that setting even when placed first.
  const inheritedTableDefaults = Object.fromEntries(Object.entries(tableDefaults)
    .filter(([name]) => inherited.has(name) && !root.has(name)));
  const mobileDefaults = Object.fromEntries(Object.entries(mobileBrandAliases)
    .map(([alias, source]) => [alias, `var(${source})`]));
  const scopes = [
    [':root', { ...mobileDefaults, '--color-group': defaultColorGroup, ...reportDefaults, ...portalDefaults, ...inheritedTableDefaults }],
    ['.report-theme-card', tableDefaults],
  ];
  const blocks = scopes.flatMap(([selector, defaults]) => {
    const authored = selector === ':root' ? root
      : new Set([...inherited, ...customPropertyNames(css, [selector])]);
    const declarations = Object.entries(defaults).filter(([name]) => !authored.has(name))
      .map(([name, value]) => `  ${name}: ${value};`);
    return declarations.length ? [`${selector} {\n${declarations.join('\n')}\n}`] : [];
  });
  if (!blocks.length) {return css;}
  // Place fallbacks before authored rules so a conditional override keeps its
  // cascade priority. Keep leading @charset/@import statements valid as well.
  const position = topLevelRules(css)[0]?.start ?? css.length;
  const fallback = `/* openyida-theme-fallbacks:start */\n${blocks.join('\n\n')}\n/* openyida-theme-fallbacks:end */\n\n`;
  return css.slice(0, position) + fallback + css.slice(position);
}

const START = '/* openyida-mobile-card-surface:start */';
const END = '/* openyida-mobile-card-surface:end */';
const MANAGED = /\/\* openyida-mobile-card-surface:start \*\/[\s\S]*?\/\* openyida-mobile-card-surface:end \*\//g;

/** Refresh managed mobile borders while preserving authored borders and desktop styles. */
function applyMobileCardSurface(css) {
  const source = css.replace(MANAGED, '').trimEnd();
  const tokens = rootDeclarations(source.replace(/\/\*[\s\S]*?\*\//g, ''));
  if (Object.hasOwn(tokens, '--pod-card-mobile-border')) {return source + '\n';}
  const explicit = tokens['--pod-card-border'];
  const border = explicit && !/^(?:none|0(?:px)?)$/.test(explicit)
    ? 'var(--pod-card-border)'
    : 'none';
  const block = `${START}\n:root {\n  --pod-card-mobile-border: ${border};\n}\n${END}`;
  return css.includes(START) ? css.replace(MANAGED, block) : `${source}\n\n${block}\n`;
}


module.exports = { applyReportThemeTokens, applyMobileCardSurface };
