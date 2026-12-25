'use strict';

const { fail } = require('./files');
const { t } = require('../core/i18n');
const { CANVAS_ACTIONS_COMPILED, CANVAS_ACTIONS_SOURCE, CANVAS_YIDA_API_BRIDGE_SOURCE } = require('../app/services/canvas-page-schema-builder');

const MARKER = '/* OpenYida workspace data bridge */';
const METHOD = '__openyidaWorkspaceDidMount';
const installer = `function () {\n${MARKER}\n${CANVAS_YIDA_API_BRIDGE_SOURCE}\nreturn openyidaInstallYidaApiBridge.call(this);\n}`;

/** Find the page root that owns this Canvas without touching another root's lifecycle. */
function ownerRoot(schema, canvas) {
  const contains = node => node === canvas || (node && Array.isArray(node.children) && node.children.some(contains));
  return (schema.pages || []).flatMap(page => page.componentsTree || []).find(contains);
}

/** Recognize our own wrapper and the unchanged CLI page bootstrap on repeated bind/readback. */
function hasBridge(root, actions) {
  const mount = root.lifeCycles?.componentDidMount;
  const own = source => typeof source === 'string' && source.includes(MARKER) && source.includes('openyidaInstallYidaApiBridge.call(this)');
  if (own(mount?.compiled || mount?.source)) { return true; }
  const method = root.methods?.[mount?.name || mount?.id];
  if (own(method?.compiled || method?.source)) { return true; }
  if (mount?.type === 'JSExpression' && mount.value?.includes(METHOD) &&
      Object.entries(root.methods || {}).some(([name, value]) => name.startsWith(METHOD) && value.compiled === installer)) { return true; }
  return mount?.type === 'actionRef' && (mount.name || mount.id) === 'didMount' &&
    (actions?.module?.compiled === CANVAS_ACTIONS_COMPILED ||
      (!actions?.module?.compiled && actions?.module?.source === CANVAS_ACTIONS_SOURCE));
}

/** Reserve a root method without overwriting methods or exported business actions. */
function methodName(root, actions) {
  const source = JSON.stringify(actions || {});
  let name = METHOD;
  for (let index = 2; root.methods?.[name] || source.includes(name); index++) { name = METHOD + index; }
  return name;
}

/** Keep function expressions valid when older serializers retain a trailing semicolon. */
function mountExpression(source) {
  const expression = source.trim().replace(/;+\s*$/, '');
  try { require('@babel/parser').parseExpression(expression); }
  catch (_) { fail(t('publish.canvas_workspace_mount_unsupported')); }
  return expression;
}

/** Add the standard data bridge before the old mount handler, preserving its context and return value. */
function ensureCanvasDataBridge(schema, canvas) {
  const root = ownerRoot(schema, canvas);
  if (!root || hasBridge(root, schema.actions)) { return; }
  const mount = root.lifeCycles?.componentDidMount;
  const wrap = previous => `function () {\n${MARKER}\n(${installer}).call(this);\nreturn (${mountExpression(previous)}).apply(this, arguments);\n}`;
  let next;
  if (!mount) {
    next = { type: 'js', source: installer, compiled: installer };
  } else if (mount.type === 'js' && (mount.source || mount.compiled)) {
    next = { ...mount, source: wrap(mount.source || mount.compiled), compiled: wrap(mount.compiled || mount.source) };
  } else if (mount.type === 'actionRef' && (mount.name || mount.id)) {
    const name = methodName(root, schema.actions);
    const previous = `this[${JSON.stringify(mount.name || mount.id)}]`;
    const code = wrap(previous);
    root.methods = { ...root.methods, [name]: { type: 'js', source: code, compiled: code } };
    next = { ...mount, name, id: name };
  } else if (mount.type === 'JSExpression' && typeof mount.value === 'string' && mount.value.trim()) {
    const name = methodName(root, schema.actions);
    root.methods = { ...root.methods, [name]: { type: 'js', source: installer, compiled: installer } };
    next = { ...mount, value: `(function (previous) { return function () { this[${JSON.stringify(name)}](); return previous.apply(this, arguments); }; }).call(this, (${mountExpression(mount.value)}))` };
  } else {
    fail(t('publish.canvas_workspace_mount_unsupported'));
  }
  root.lifeCycles = { ...root.lifeCycles, componentDidMount: next };
}

module.exports = { ensureCanvasDataBridge };
