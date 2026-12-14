'use strict';

const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const types = require('@babel/types');
const { hash, normalizeTexts, problem } = require('./contract');

const DISPLAY_KEYS = new Set(['title', 'label', 'placeholder', 'alt', 'aria-label', 'aria-description', 'description', 'emptyText', 'tooltip', 'confirmText', 'cancelText', 'okText']);
const signature = plan => hash({ ...plan, scopeHash: undefined,
  entries: plan.entries.map(({ i18nText: _text, ...entry }) => entry) });
const parse = source => parser.parse(source, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'], ranges: true });

function extract(source, filename, locale) {
  const ast = parse(source);
  const entries = [];
  const manualSources = [];
  const displayExpression = p => types.isJSXExpressionContainer(p.parent)
    && (!types.isJSXAttribute(p.parentPath.parent) || DISPLAY_KEYS.has(p.parentPath.parent.name.name));
  const add = (node, text, jsx) => {
    if (!text?.trim() || /^https?:\/\/\S+$/i.test(text)) { return; }
    entries.push({ start: node.start, end: node.end, original: source.slice(node.start, node.end),
      i18nKey: 'canvas_' + hash([filename, node.start, text]).slice(0, 20), i18nText: { [locale]: text }, jsx });
  };
  traverse(ast, {
    JSXText(p) {
      const child = types.react.buildChildren({ children: [p.node] })[0];
      if (types.isStringLiteral(child)) { add(p.node, child.value, true); }
    },
    StringLiteral(p) {
      const parent = p.parent;
      if (types.isJSXAttribute(parent) && DISPLAY_KEYS.has(parent.name.name)) { add(p.node, p.node.value, true); }
      else if (displayExpression(p)) { add(p.node, p.node.value, false); }
      else if (types.isObjectProperty(parent) && parent.value === p.node
        && DISPLAY_KEYS.has(parent.key.name || parent.key.value)
        && p.findParent(ancestor => types.isVariableDeclarator(ancestor.node)
          && /^(columns|items|options|menu|tabs|cards|buttons)$/i.test(ancestor.node.id.name))) { add(p.node, p.node.value, false); }
      else if (types.isCallExpression(parent) && types.isMemberExpression(parent.callee)
        && ['message', 'notification', 'toast'].includes(parent.callee.object.name)
        && ['success', 'error', 'warning', 'info'].includes(parent.callee.property.name)) { add(p.node, p.node.value, false); }
    },
    TemplateLiteral(p) {
      if (displayExpression(p)) {
        const expressions = p.node.expressions.map(node => source.slice(node.start, node.end));
        const text = p.node.quasis.map((part, index) => (part.value.cooked ?? part.value.raw)
          + (index < expressions.length ? `{expr${index}}` : '')).join('');
        add(p.node, text, false);
        if (entries.at(-1)?.start === p.node.start) { entries.at(-1).expressions = expressions; }
      }
    },
  });
  traverse(ast, { StringLiteral(p) {
    if (/[\u3400-\u9fff]/.test(p.node.value) && !entries.some(item => p.node.start >= item.start && p.node.end <= item.end)) {
      manualSources.push({ line: p.node.loc.start.line, start: p.node.start, end: p.node.end,
        text: p.node.value, reason: 'REVIEW_CONTEXT_BEFORE_TRANSLATING' });
    }
  } });
  return { entries: entries.sort((a, b) => a.start - b.start), manualSources };
}

function runtime(messages, config, name) {
  return `\nfunction ${name}(key, values = {}) {\n`
    + `  const config = ${JSON.stringify(config)};\n`
    + `  const messages = ${JSON.stringify(messages)};\n`
    + '  const page = window.pageConfig || {};\n'
    + '  const requested = page.extLocale || page.locale || window.locale;\n'
    + '  const enabled = config.languageList.filter(item => item.enabled === true).map(item => item.languageTag);\n'
    + '  const locale = enabled.includes(requested) ? requested : config.defaultLanguage;\n'
    + '  const item = messages[key] || {};\n'
    + '  const text = item[locale] || item[config.defaultLanguage] || item.zh_CN || item.en_US || key;\n'
    + '  return String(text).replace(/\\{([a-zA-Z0-9_]+)\\}/g, (match, name) => Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match);\n'
    + '}\n';
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
}

async function run(action, appType, options, api) {
  const auth = api.getAuthRef();
  if (action === 'source-scan') {
    if (!options.source || !options.out) { throw problem('I18N_SOURCE_INPUT_REQUIRED'); }
    const filename = fs.realpathSync(options.source);
    if (!/\.(?:jsx|tsx)$/.test(filename)) { throw problem('I18N_SOURCE_TYPE_INVALID'); }
    const source = fs.readFileSync(filename, 'utf8');
    const { config } = await api.getOverview(appType, auth);
    const plan = { version: 1, kind: 'source', appType, baseUrl: auth.baseUrl, corpId: auth.corpId || '',
      filename, sourceHash: hash(source), config, ...extract(source, filename, config.defaultLanguage) };
    plan.scopeHash = signature(plan);
    write(path.resolve(options.out), JSON.stringify(plan, null, 2) + '\n');
    return { success: true, file: path.resolve(options.out), plan, remoteWrites: 0 };
  }
  if (!options.file || options.confirm !== true) { throw problem('I18N_PLAN_CONFIRM_REQUIRED'); }
  const plan = JSON.parse(fs.readFileSync(options.file, 'utf8'));
  if (plan.kind !== 'source' || plan.version !== 1 || plan.appType !== appType || plan.baseUrl !== auth.baseUrl
    || plan.corpId !== (auth.corpId || '') || plan.scopeHash !== signature(plan)
    || !Array.isArray(plan.entries) || !plan.entries.length) { throw problem('I18N_PLAN_INVALID'); }
  const source = fs.readFileSync(plan.filename, 'utf8');
  if (hash(source) !== plan.sourceHash || fs.realpathSync(plan.filename) !== plan.filename) { throw problem('I18N_SOURCE_CHANGED'); }
  const current = await api.getLanguageConfig(appType, auth);
  if (hash(current) !== hash(plan.config)) { throw problem('I18N_CONFIG_CHANGED'); }
  let output = source;
  const name = '__openyidaText_' + plan.sourceHash.slice(0, 10);
  if (source.includes(name)) { throw problem('I18N_SOURCE_NAME_CONFLICT'); }
  for (const item of [...plan.entries].reverse()) {
    if (source.slice(item.start, item.end) !== item.original) { throw problem('I18N_PLAN_INVALID'); }
    normalizeTexts(item.i18nText);
    const slots = (item.expressions || []).map((value, index) => `expr${index}: (${value})`);
    for (const text of Object.values(item.i18nText)) {
      if (text && (item.expressions || []).some((_value, index) => !text.includes(`{expr${index}}`))) { throw problem('I18N_SOURCE_PLACEHOLDER_MISSING'); }
    }
    const call = `${name}(${JSON.stringify(item.i18nKey)}${slots.length ? `, { ${slots.join(', ')} }` : ''})`;
    output = output.slice(0, item.start) + (item.jsx ? `{${call}}` : call) + output.slice(item.end);
  }
  output += runtime(Object.fromEntries(plan.entries.map(item => [item.i18nKey, item.i18nText])), current, name);
  parse(output);
  const destination = path.resolve(options.out || plan.filename);
  let backupPath;
  if (destination === plan.filename) {
    backupPath = path.resolve('.cache/openyida/i18n/source', `${Date.now()}-${plan.sourceHash}.jsx`);
    write(backupPath, source);
    // Recheck after backup before replacing the original. No remote publishing occurs here.
    if (hash(fs.readFileSync(plan.filename, 'utf8')) !== plan.sourceHash) { throw problem('I18N_SOURCE_CHANGED'); }
    fs.writeFileSync(destination, output);
  } else { write(destination, output); }
  return { success: true, file: destination, backupPath, entries: plan.entries.length,
    manualSources: plan.manualSources, outputHash: hash(output), remoteWrites: 0, published: false };
}

module.exports = { extract, run, signature };
