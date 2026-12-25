'use strict';

const { isDeepStrictEqual } = require('node:util');
const { parse } = require('@babel/parser');
const { t } = require('../../core/i18n');
const { CliError } = require('../../core/cli-error');

function reject(reason, event, name) {
  throw new CliError(t('create_form.form_action_invalid', event || '-', reason), {
    code: 'FORM_ACTION_' + reason,
    details: { event, name, remoteWrites: 0 },
  });
}

function exported(source, single) {
  const functions = new Map();
  let program;
  try {
    program = parse(source, { sourceType: 'module' }).program;
  } catch {
    reject('INVALID_SOURCE');
  }
  for (const node of program.body) {
    const fn = node.declaration;
    if (node.type === 'ExportNamedDeclaration' && fn?.type === 'FunctionDeclaration' && !fn.generator) {
      functions.set(fn.id.name, source.slice(node.start, node.end));
    } else if (single && node.type !== 'EmptyStatement') {
      reject('INVALID_SOURCE');
    }
  }
  if (single && (functions.size !== 1 || program.directives.length)) { reject('INVALID_SOURCE'); }
  return functions;
}

// A field event flow resolves to an array. Submission requires the actual false value.
function chain(name, first, second) {
  return `export function ${name}(event) {
  var scope = this;
  function next(result) {
    return result === false ? false : scope.${second}(event);
  }
  var result = scope.${first}(event);
  return result && typeof result.then === 'function' ? result.then(next) : next(result);
}`;
}

function targets(schema) {
  const roots = schema.pages?.[0]?.componentsTree;
  const forms = [];
  function visit(nodes) {
    for (const node of nodes || []) {
      if (node.componentName === 'FormContainer') { forms.push(node); }
      if (Array.isArray(node.children)) { visit(node.children); }
    }
  }
  visit(roots);
  if (schema.pages?.length !== 1 || roots?.length !== 1 || forms.length !== 1 || !forms[0].props) {
    reject('INVALID_TARGET');
  }
  return { root: roots[0], props: forms[0].props };
}

function applyFormActions(schema, operations, { readOptionalSource, assertNoFormInjectionSource, compileActionSource }) {
  const { root, props } = targets(schema);
  const actions = schema.actions ??= { type: 'FUNCTION', list: [], module: { source: '' } };
  if (!Array.isArray(actions?.list) || typeof actions.module?.source !== 'string' ||
      (!actions.module.source.trim() && actions.module.compiled)) { reject('INVALID_MODULE'); }
  const catalog = actions.list;
  const functions = exported(actions.module.source);
  const events = new Set();
  const id = value => typeof value === 'string' && /^[a-zA-Z_$][\w$]*$/.test(value) &&
    !(value in Object.prototype) && !['$', 'utils', 'state', 'props', 'setState', '__esModule'].includes(value);

  function add(name, code, event) {
    const previous = functions.get(name);
    if (code !== undefined) {
      if (typeof code !== 'string') { reject('INVALID_SOURCE', event, name); }
      assertNoFormInjectionSource(code, name);
      const fn = exported(code, true).get(name);
      if (!fn) { reject('FUNCTION_MISSING', event, name); }
      if (previous && previous !== fn) { reject('NAME_CONFLICT', event, name); }
      if (!previous) {
        if (catalog.some(item => item.id === name || item.name === name)) { reject('NAME_CONFLICT', event, name); }
        actions.module.source += '\n\n' + fn;
        functions.set(name, fn);
      }
    } else if (!previous) { reject('FUNCTION_MISSING', event, name); }
    if (!catalog.some(item => item.id === name || item.name === name)) { catalog.push({ id: name, title: name }); }
  }

  const bindings = operations.map(op => {
    const { event, name, after } = op;
    if (op.action !== 'form-action' || !['didMount', 'beforeSubmit', 'afterSubmit'].includes(event)
        || events.has(event) || !id(name) || (after !== undefined && (!id(after) || name === after))
        || Object.keys(op).some(k => !['action', 'name', 'event', 'source', 'sourceFile', 'after'].includes(k))
        || (op.sourceFile !== undefined && (typeof op.sourceFile !== 'string' || !op.sourceFile || op.source !== undefined))) {
      reject('INVALID_PATCH', event, name);
    }
    events.add(event);
    const mount = event === 'didMount';
    const target = mount ? (root.lifeCycles ||= {}) : props;
    const key = mount ? 'componentDidMount' : event;
    const current = target[key];
    const actionName = after ? 'openyida_' + event + '_' + name : name;
    const ref = { type: 'actionRef', id: actionName, name: actionName, params: {} };
    const already = isDeepStrictEqual(current, ref);
    if (!already && (after
      ? !isDeepStrictEqual(current, { ...ref, name: after, id: after })
      : current !== undefined && current !== null && current !== false)) { reject('EVENT_CONFLICT', event, name); }
    if (after && (!functions.has(after) || after === actionName)) { reject('EVENT_CONFLICT', event, name); }
    add(name, readOptionalSource(op, 'source', 'sourceFile'), event);
    if (after) { add(actionName, chain(actionName, after, name), event); }
    target[key] = ref;
    return { event, name, actionName, after };
  });
  assertNoFormInjectionSource(actions.module.source, 'form-action');
  // Reparse the complete module to reject collisions with private or imported bindings.
  exported(actions.module.source);
  actions.module.compiled = compileActionSource(actions.module.source);
  if (!actions.module.compiled?.trim()) { reject('INVALID_SOURCE'); }
  return bindings;
}

module.exports = { applyFormActions };
