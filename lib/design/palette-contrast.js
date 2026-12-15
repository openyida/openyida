'use strict';

const { color, composite, contrast } = require('./icon-contrast');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { topLevelRules } = require('../app/theme-scope');

// These are actual text/surface roles, not arbitrary combinations of palette
// swatches. Disabled text, borders, charts and decorative accents are excluded.
const root = ['--pod-app-root-bg-color'];
const page = ['--pod-page-bg-color', ...root];
const card = ['--pod-card-bg-color', ...page];
const nav = ['--pod-shell-theme-bg-color', ...root];
const input = ['--input-bg-color', ...card];
const PAIRS = [
  ['page.body', '--color-text1-4', page],
  ['page.secondary', '--color-text1-3', page],
  ['card.body', '--color-text1-4', card],
  ['card.secondary', '--color-text1-3', card],
  ['table.body', '--color-text1-4', ['--pod-table-cell-color', ...card]],
  ['table.heading', '--color-text1-10', ['--color-fill1-1', ...card]],
  ['form.label', '--pod-form-label-color', ['--yida-form-content-bgcolor', ...page]],
  ['input.value', '--color-text1-4', input],
  ['input.placeholder', '--color-text1-10', input],
  ['input.hover', '--color-text1-4', ['--input-hover-bg-color', ...input]],
  ['input.focus', '--color-text1-4', ['--input-focus-bg-color', ...input]],
  ['detail.value', '--pod-field-preview-text-color', ['--pod-field-preview-bg-color', ...card]],
  ['nav.item', '--pod-nav-item-text-color', nav],
  ['nav.hover', '--pod-nav-item-text-hover-color', ['--pod-nav-menu-bg-hover-color', ...nav]],
  ['nav.selected', '--pod-nav-item-text-selected-color', ['--pod-nav-menu-bg-selected-color', ...nav]],
  ['nav.popup', '--pod-nav-item-text-color', ['--pod-nav-popup-bg-color', ...nav]],
  ['nav.group', '--pod-nav-l-group-label-color', nav],
  ['nav.l-item', '--pod-nav-item-text-color', ['--pod-nav-l-container-bg', ...nav]],
  ['nav.l-group', '--pod-nav-l-group-label-color', ['--pod-nav-l-container-bg', ...nav]],
  ['header.title', '--pod-page-header-text-color', ['--pod-page-header-bg-color', ...nav]],
  ...['', '-hover', '-active'].flatMap(state => [
    [`search${state}.value`, '--pod-nav-search-text-color', [`--pod-nav-search-bg${state}-color`, ...nav]],
    [`search${state}.placeholder`, '--pod-nav-search-placeholder-color', [`--pod-nav-search-bg${state}-color`, ...nav]],
  ]),
];

/** Surface similarity is a design review signal, not a WCAG failure. Tokens
 * cannot prove which wrapper paints a page or whether spacing separates it.
 * Never recolor a theme or accept a declared border as rendered evidence.
 */
function auditSurfaceHierarchy(tokens) {
  const checks = [], findings = [], unresolved = [];
  const paint = (names) => {
    const front = color(tokens[names[0]], tokens);
    if (!front) {return null;}
    if (front[3] === 1) {return front;}
    const back = names.length > 1 ? paint(names.slice(1)) : null;
    return back ? composite(front, back) : null;
  };
  const workspace = ['--pod-page-bg-color', ...root];
  const comparisons = [
    ['navigation.workspace', nav, workspace],
    ['navigation.l-workspace', ['--pod-nav-l-container-bg', ...nav], workspace],
    ['form.workspace', ['--yida-form-content-bgcolor', ...workspace], workspace],
    ['page.surface', ['--pod-page-surface-bg-color', ...workspace], workspace],
    ['shell.content', ['--pod-shell-content-container-bg-color', ...workspace], workspace],
  ];
  for (const [role, front, back] of comparisons) {
    const a = paint(front), b = paint(back);
    const entry = { role, foreground: front[0], background: back[0] };
    if (!a || !b) {unresolved.push({ ...entry, reason: 'SURFACE_UNRESOLVED' }); continue;}
    const ratio = contrast(a, b);
    checks.push({ ...entry, ratio: Math.round(ratio * 100) / 100 });
    // 1.1 is only a near-equality heuristic, not an accessibility threshold.
    if (ratio <= 1.1) {findings.push({ ...entry, code: 'SURFACE_SEPARATION_REVIEW',
      reason: 'SIMILAR_SURFACES_VERIFY_BOUNDARY_SPACING_AND_CONTENT_PLANE' });}
  }
  return { status: findings.length ? 'review-required' : 'runtime-check-required',
    similarityHeuristic: 1.1, checks, findings, unresolved,
    reference: 'yida-skills/skills/yida-design/references/application-theme-consistency.md#导航工作区与内容面的层次',
    verification: 'Inspect rendered navigation, workspace and actual form/table surface, including active, hover, focus, drawers and narrow widths. Declared tokens do not prove rendered separation. Preserve intentional monochrome designs when boundaries, spacing and typography establish hierarchy.' };
}

/** Check resolved text roles, compositing translucent fills on their owning surface.
 * Unknown colors are reported separately; this is not a browser/gradient audit.
 */
function auditPalette(tokens, options = {}) {
  const checks = [], issues = [], unresolved = [];
  // A picture painted on the sidebar sits above the shell's flat background.
  // Do not report a definite ratio against that hidden flat surface. Opaque
  // selected fills and independent popups can still be checked normally.
  const imageSurfaces = topLevelRules(options.css || '').filter(rule =>
    /\.next-shell-aside/.test(rule.selector) && /\.next-shell-navigation/.test(rule.selector)
    && /background(?:-image)?\s*:[^;]*(?:url|gradient)\s*\(/.test(rule.body));
  const paint = names => {
    if (!names.length) {return null;}
    const front = color(tokens[names[0]], tokens);
    if (!front) {return null;}
    if (front[3] === 1) {return front;}
    const back = paint(names.slice(1));
    return back ? composite(front, back) : null;
  };
  for (const [role, foreground, backgrounds] of PAIRS) {
    const entry = { role, foreground, background: backgrounds[0], minimum: 4.5 };
    const onNavigationImage = imageSurfaces.length && (role.startsWith('search') || /^nav\.(?:item|hover|selected|group|l-item|l-group)$/.test(role));
    const stateFill = /^(?:nav\.(?:hover|selected)|search)/.test(role) ? color(tokens[backgrounds[0]], tokens) : null;
    if (onNavigationImage && (!stateFill || stateFill[3] < 1)) {
      unresolved.push({ ...entry, reason: 'NAVIGATION_IMAGE_REQUIRES_RUNTIME_CHECK', selectors: imageSurfaces.map(rule => rule.selector) });
      continue;
    }
    const fg = color(tokens[foreground], tokens), bg = paint(backgrounds);
    if (!fg || !bg) {unresolved.push({ ...entry, reason: 'COLOR_OR_SURFACE_UNRESOLVED' }); continue;}
    const ratio = contrast(composite(fg, bg), bg);
    const result = { ...entry, ratio: Math.round(ratio * 100) / 100 };
    checks.push(result);
    if (ratio < entry.minimum) {issues.push(result);}
  }
  return { checks, issues, unresolved, surfaceHierarchy: auditSurfaceHierarchy(tokens) };
}

/** Reject known unreadable pairs without silently changing a project's palette. */
function validatePalette(tokens, options) {
  const result = auditPalette(tokens, options);
  if (result.issues.length) {
    throw new CliError(t('design_document.invalid', 'tokens', 'TEXT_CONTRAST_LOW'), {
      code: 'DESIGN_THEME_CONTRAST_LOW', details: { issue: 'TEXT_CONTRAST_LOW', issues: result.issues, unresolved: result.unresolved },
    });
  }
  return result;
}

module.exports = { auditPalette, validatePalette, auditSurfaceHierarchy };
