'use strict';

const catalog = require('./authoring-contract.json');

/** Conservative source diagnostics; warnings never rewrite CSS or claim runtime verification. */
function diagnoseWorkspace(files) {
  const diagnostics = [];
  const declared = new Set(Object.keys(catalog.tokens));
  for (const bytes of Object.values(files)) {
    for (const match of bytes.toString().matchAll(/(--[\w-]+)\s*:/g)) { declared.add(match[1]); }
  }
  for (const [path, bytes] of Object.entries(files)) {
    const source = bytes.toString().replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
    const add = (code, message, index) => diagnostics.push({ path, line: source.slice(0, index).split('\n').length,
      severity: 'warning', code, message });
    if (path.endsWith('.css') && !/(^|\/)app_theme\.css$/.test(path)) {
      for (const match of source.matchAll(/:root\s*\{/g)) { add('GLOBAL_THEME_OVERRIDE', 'Keep page CSS scoped; application theme belongs to app_theme.css.', match.index); }
    }
    if (/\.(css|jsx?|tsx?)$/.test(path)) {
      for (const match of source.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
        if (!declared.has(match[1])) { add('UNKNOWN_THEME_TOKEN', 'Unknown token without a fallback: ' + match[1], match.index); }
      }
    }
    if (/\.(jsx?|tsx?)$/.test(path) && /\becharts\b/.test(source)) {
      for (const match of source.matchAll(/(?:color|backgroundColor)\s*:\s*['"]var\(/g)) {
        add('CANVAS_CSS_VARIABLE', 'Resolve CSS variables with getComputedStyle before passing colors to ECharts.', match.index);
      }
    }
  }
  return diagnostics;
}
module.exports = { catalog, diagnoseWorkspace };
