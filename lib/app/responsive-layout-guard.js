'use strict';

const Babel = require('../core/babel');
const parser = Babel.packages.parser;
const traverse = Babel.packages.traverse.default || Babel.packages.traverse;
const FIXED_WIDTH_THRESHOLD = 480;

function getLine(source, index) {
  return source.slice(0, index).split('\n').length;
}

function lineHasOptOut(source, index, marker) {
  const lineStart = source.lastIndexOf('\n', index) + 1;
  const lineEnd = source.indexOf('\n', index);
  const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd);
  return line.includes(marker);
}

/**
 * Find high-confidence responsive layout risks shared by Canvas and legacy JSX pages.
 * The checks stay advisory because viewport-owned overlays and fixed-size visualizations
 * can be intentional; authors can add the documented line marker after reviewing one.
 * @param {string} source
 * @returns {Array<{line: number, rule: string, messageKey: string, params?: Array<unknown>}>>}
 */
function findResponsiveLayoutIssues(source) {
  const text = String(source || '');
  const issues = [];

  const observerMatch = /new\s+(?:window\.)?ResizeObserver\s*\(/.exec(text);
  if (observerMatch && !/\.\s*(?:disconnect|unobserve)\s*\(/.test(text)) {
    issues.push({
      line: getLine(text, observerMatch.index),
      rule: 'resize-observer-cleanup',
      messageKey: 'publish.lint_resize_observer_cleanup',
    });
  }

  const viewportMatch = /(?:window\s*\.\s*innerWidth|matchMedia\s*\(\s*['"`]\s*\([^'"`]*(?:min|max)-width)/.exec(text);
  const hasLayoutBranch = /(?:@media|grid-template-columns|gridTemplateColumns|flex-direction|flexDirection|\bmobile\b|\bisMobile\b)/.test(text);
  const hasContainerSignal = /(?:@container|container-type|containerType|ResizeObserver|getBoundingClientRect\s*\(\s*\)\s*\.\s*width|\.\s*clientWidth\b)/.test(text);
  if (
    viewportMatch && hasLayoutBranch && !hasContainerSignal &&
    !text.includes('openyida-responsive-viewport-ok')
  ) {
    issues.push({
      line: getLine(text, viewportMatch.index),
      rule: 'responsive-viewport-only',
      messageKey: 'publish.lint_responsive_viewport_only',
    });
  }

  const fixedWidthPattern = /(?:^|[\s{;,])width\s*:\s*['"]?(\d{3,})px?['"]?(?=\s*[,;}])/gm;
  let fixedWidthMatch;
  while ((fixedWidthMatch = fixedWidthPattern.exec(text)) !== null) {
    const width = Number(fixedWidthMatch[1]);
    if (
      width >= FIXED_WIDTH_THRESHOLD &&
      !lineHasOptOut(text, fixedWidthMatch.index, 'openyida-responsive-fixed-width-ok')
    ) {
      issues.push({
        line: getLine(text, fixedWidthMatch.index),
        rule: 'responsive-fixed-width',
        messageKey: 'publish.lint_responsive_fixed_width',
        params: [width],
      });
    }
  }

  const scaleMatch = /(?:transform\s*:\s*[^;\n}]*\bscale\s*\(|\bzoom\s*:)/.exec(text);
  if (scaleMatch && !text.includes('openyida-responsive-scale-ok')) {
    issues.push({
      line: getLine(text, scaleMatch.index),
      rule: 'responsive-page-scale',
      messageKey: 'publish.lint_responsive_page_scale',
    });
  }

  return issues;
}

function attribute(element, name) {
  return element.get('openingElement.attributes').find(p => p.isJSXAttribute() && p.node.name.name === name);
}

function value(attributePath) {
  const v = attributePath?.get('value');
  return v?.isJSXExpressionContainer() ? v.get('expression') : v;
}

function literal(path) {
  return path?.isStringLiteral() || path?.isNumericLiteral() ? path.node.value : undefined;
}

function objectStyle(path) {
  if (!path?.isObjectExpression() || path.node.properties.some(p => p.type !== 'ObjectProperty' || p.computed)) { return null; }
  return Object.fromEntries(path.get('properties').map(p => [p.node.key.name || p.node.key.value, literal(p.get('value'))]));
}

function bindingValue(path, name) {
  const binding = path.scope.getBinding(name);
  if (!binding?.constant) { return null; }
  return binding.path.isVariableDeclarator() ? binding.path.get('init') : binding.path;
}

// Resolve platform bindings; component names alone are not evidence.
function isAnalysisHost(path, depth = 0) {
  if (!path?.node || depth > 4) { return false; }
  if (path.isIdentifier()) { return isAnalysisHost(bindingValue(path, path.node.name), depth + 1); }
  if (!path.isMemberExpression() && !path.isOptionalMemberExpression()) { return false; }
  const member = path.node;
  const object = member.object;
  return !member.computed && member.property.name === 'YidaAnalysisCard'
    && ['MemberExpression', 'OptionalMemberExpression'].includes(object.type)
    && !object.computed && object.property.name === '__VcDeepYidaUtils__'
    && object.object.type === 'Identifier' && object.object.name === 'window';
}

function returnedElement(fn) {
  if (!fn?.isFunction()) { return null; }
  const body = fn.get('body');
  if (body.isJSXElement()) { return body; }
  if (!body.isBlockStatement()) { return null; }
  const returns = body.get('body').filter(p => p.isReturnStatement());
  return returns.length === 1 && returns[0].get('argument').isJSXElement() ? returns[0].get('argument') : null;
}

function contentRoot(element, depth = 0) {
  if (!element?.isJSXElement() || depth > 4) { return null; }
  const name = element.get('openingElement.name');
  if (!name.isJSXIdentifier()) { return null; }
  if (/^(?:div|section|article)$/.test(name.node.name)) { return element; }
  const component = bindingValue(element, name.node.name);
  return contentRoot(returnedElement(component), depth + 1);
}

function paintedBackground(background) {
  return typeof background === 'string' && background.trim() !== ''
    && !/^(?:transparent|none|inherit|initial|unset)$/i.test(background.trim());
}

function rounded(radius) {
  return typeof radius === 'number' ? radius > 0
    : typeof radius === 'string' && !/^0(?:px|rem|em|%)?$/.test(radius.trim());
}

function rootStyles(root) {
  const styles = [];
  root.traverse({ JSXElement(path) {
    if (path.node.openingElement.name.name !== 'style') { return; }
    path.get('children').forEach(child => {
      const expression = child.isJSXExpressionContainer() ? child.get('expression') : child;
      if (expression.isStringLiteral()) { styles.push(expression.node.value); }
      if (expression.isTemplateLiteral() && expression.node.expressions.length === 0) {
        styles.push(expression.node.quasis[0].value.cooked || '');
      }
    });
  } });
  return styles.join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
}

function hasPanelSkin(root) {
  if (!root || root.node.openingElement.attributes.some(a => a.type === 'JSXSpreadAttribute')) { return false; }
  const inline = attribute(root, 'style');
  if (inline) {
    const style = objectStyle(value(inline));
    return !!style && paintedBackground(style.background ?? style.backgroundColor) && rounded(style.borderRadius);
  }
  const className = literal(value(attribute(root, 'className')));
  if (typeof className !== 'string' || !/^[\w-]+$/.test(className)) { return false; }
  // Cascades and conditional selectors require browser acceptance.
  const rules = [...rootStyles(root).matchAll(new RegExp('(?:^|[}\\s])\\.' + className + '\\s*\\{([^{}]*)\\}', 'g'))];
  if (rules.length !== 1) { return false; }
  const declarations = Object.fromEntries(rules[0][1].split(';').map(d => {
    const colon = d.indexOf(':');
    return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()];
  }));
  return paintedBackground(declarations.background ?? declarations['background-color']) && rounded(declarations['border-radius']);
}

/** Advisory check for statically provable duplicate whole-card surfaces. */
function findAnalysisSurfaceIssues(source) {
  let ast;
  try { ast = parser.parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'] }); }
  catch { return []; }
  const issues = [];
  traverse(ast, { JSXElement(path) {
    const name = path.get('openingElement.name');
    if (!name.isJSXIdentifier() || !isAnalysisHost(bindingValue(path, name.node.name))
      || path.node.openingElement.attributes.some(a => a.type === 'JSXSpreadAttribute')) { return; }
    const appearance = attribute(path, 'appearance');
    // Dynamic appearance is unknown; transparent hosts are valid.
    if (appearance) {
      const style = objectStyle(value(appearance));
      if (!style || !paintedBackground(style.background)) { return; }
    }
    let render = value(attribute(path, 'renderContent'));
    if (render?.isIdentifier()) { render = bindingValue(render, render.node.name); }
    const root = contentRoot(returnedElement(render));
    if (hasPanelSkin(root)) {
      issues.push({ line: path.node.loc.start.line, rule: 'analysis-card-double-surface',
        messageKey: 'publish.lint_analysis_card_double_surface' });
    }
  } });
  return issues;
}

module.exports = {
  FIXED_WIDTH_THRESHOLD,
  findResponsiveLayoutIssues,
  findAnalysisSurfaceIssues,
};
