'use strict';

const vm = require('vm');
const { bindPage } = require('../lib/code-workspace/page-binding');
const { buildCanvasPageSchemaObject } = require('../lib/app/services/canvas-page-schema-builder');

const options = { 'form-uuid': 'FORM-A', entry: 'home', 'canvas-node-id': 'canvas' };
const canvas = () => ({ id: 'canvas', componentName: 'YidaCodeCanvas', props: { code: 'export default()=>null;' } });
const schema = mount => ({ actions: { module: { source: 'export function business() {}', compiled: 'exports.business = function() {};' }, list: [{ id: 'business' }] },
  pages: [{ id: 'FORM-A', componentsTree: [{ id: 'root', componentName: 'Page', dataSource: { list: ['keep'] },
    lifeCycles: { constructor: { type: 'js', source: 'function(){}' }, componentDidMount: mount, componentWillUnmount: 'keep' },
    children: [canvas(), { componentName: 'Text', id: 'other', props: { text: 'keep' } }] }] }] });

/** Execute schema methods and the mount callback with the same page receiver and arguments. */
function mountPage(root, window, context, args = [], field = 'compiled', globals = {}) {
  const evaluate = source => vm.runInNewContext(`(${source})`, { ...globals, window });
  for (const [name, method] of Object.entries(root.methods || {})) { context[name] = evaluate(method[field]); }
  const mount = root.lifeCycles.componentDidMount;
  const handler = mount.type === 'actionRef' ? context[mount.name || mount.id]
    : mount.type === 'JSExpression' ? evaluate(`function(){return ${mount.value};}`).call(context) : evaluate(mount[field]);
  return handler.apply(context, args);
}

test.each(['source', 'compiled'])('missing bridge is installed before an actionRef business mount (%s)', async field => {
  const old = schema({ type: 'actionRef', name: 'business', id: 'business-id', params: { selected: { type: 'JSExpression', value: 'this.state.selected' } } });
  old.pages[0].componentsTree[0].methods = { __openyidaWorkspaceDidMount: { type: 'js', source: 'function(){return 1;}', compiled: 'function(){return 1;}' } };
  const before = JSON.parse(JSON.stringify(old));
  const result = bindPage(old, options, 'W1').schema;
  const root = result.pages[0].componentsTree[0];
  const window = {};
  const rows = [{ id: 'real-query-result' }];
  const search = jest.fn(async () => rows);
  const returned = Promise.resolve('business-result');
  const context = { utils: { yida: { searchFormDatas: search } }, business: jest.fn(function (...args) {
    expect(this).toBe(context);
    expect(window.__OPENYIDA_YIDA_API__.ready).toBe(true);
    expect(args).toEqual([0, false]);
    return returned;
  }) };
  expect(mountPage(root, window, context, [0, false], field)).toBe(returned);
  expect(context.business).toHaveBeenCalledTimes(1);
  expect(await window.__OPENYIDA_YIDA_API__.searchFormDatas({ formUuid: 'FORM-A', searchFieldJson: '{}' })).toBe(rows);
  expect(search).toHaveBeenCalledTimes(1);
  expect(window.__OPENYIDA_UTILS__.ready).toBe(true);
  expect(root.lifeCycles.componentDidMount.params).toEqual(before.pages[0].componentsTree[0].lifeCycles.componentDidMount.params);
  expect(root.lifeCycles.constructor).toEqual(before.pages[0].componentsTree[0].lifeCycles.constructor);
  expect(root.lifeCycles.componentWillUnmount).toBe('keep');
  expect(root.dataSource).toEqual(before.pages[0].componentsTree[0].dataSource);
  expect(result.actions).toEqual(before.actions);
  expect(root.methods.__openyidaWorkspaceDidMount).toEqual(before.pages[0].componentsTree[0].methods.__openyidaWorkspaceDidMount);
  expect(root.children[1]).toEqual(before.pages[0].componentsTree[0].children[1]);
  expect(old).toEqual(before);
  expect(bindPage(result, options, 'W1').schema).toEqual(result);
});

test.each(['source', 'compiled'])('inline async mount retains its receiver, arguments and result (%s)', async field => {
  const old = schema({ type: 'js', source: 'async function(value){this.called.push(value);return value;};',
    compiled: 'async function(value){this.called.push(value);return value;};' });
  const result = bindPage(old, options, 'W1').schema;
  const context = { called: [], utils: { yida: {} } };
  const window = {};
  expect(await mountPage(result.pages[0].componentsTree[0], window, context, [false], field)).toBe(false);
  expect(context.called).toEqual([false]);
  expect(window.__OPENYIDA_YIDA_API__).toBeDefined();
  expect(bindPage(result, options, 'W1').schema).toEqual(result);
});

test('designer expression mounts retain their event metadata and run after bridge installation', () => {
  const old = schema({ type: 'JSExpression', value: 'this.business.bind(this)', events: [{ type: 'actionRef', name: 'business', params: { n: 0 } }] });
  const result = bindPage(old, options, 'W1').schema;
  const root = result.pages[0].componentsTree[0];
  const window = {};
  const context = { utils: { yida: {} }, business: jest.fn(function (value) { expect(window.__OPENYIDA_UTILS__).toBeDefined(); return value; }) };
  expect(mountPage(root, window, context, [7])).toBe(7);
  expect(context.business).toHaveBeenCalledTimes(1);
  expect(root.lifeCycles.componentDidMount.events).toEqual(old.pages[0].componentsTree[0].lifeCycles.componentDidMount.events);
  expect(bindPage(result, options, 'W1').schema).toEqual(result);
});

test('bridge helper names do not shadow dependencies of the original business mount', () => {
  const code = 'function(){return createPageNavigation;}';
  const result = bindPage(schema({ type: 'js', source: code, compiled: code }), options, 'W1').schema;
  const businessNavigation = () => 'business';
  expect(mountPage(result.pages[0].componentsTree[0], {}, { utils: { yida: {} } }, [], 'compiled',
    { createPageNavigation: businessNavigation })).toBe(businessNavigation);
});

test('binding another Canvas under the same root installs the bridge once and leaves other roots intact', () => {
  const old = schema(null);
  old.pages[0].componentsTree[0].children.push({ ...canvas(), id: 'second' });
  old.pages[0].componentsTree.push({ id: 'unrelated', lifeCycles: { componentDidMount: 'unchanged' } });
  const first = bindPage(old, options, 'W1').schema;
  const second = bindPage(first, { ...options, 'canvas-node-id': 'second', entry: 'other' }, 'W1').schema;
  expect(second.pages[0].componentsTree[0].lifeCycles).toEqual(first.pages[0].componentsTree[0].lifeCycles);
  expect(second.pages[0].componentsTree[1]).toEqual(old.pages[0].componentsTree[1]);
  const window = {};
  mountPage(second.pages[0].componentsTree[0], window, { utils: { yida: {} } });
  expect(window.__OPENYIDA_YIDA_API__).toBeDefined();
});

test('an existing standard CLI bridge is preserved without adding another bootstrap', () => {
  const old = buildCanvasPageSchemaObject('', '', '[]', 'FORM-A');
  const root = old.pages[0].componentsTree[0];
  const result = bindPage(old, { ...options, 'canvas-node-id': root.children[0].id }, 'W1').schema;
  expect(result.pages[0].componentsTree[0].lifeCycles).toEqual(root.lifeCycles);
  expect(result.pages[0].componentsTree[0].methods).toEqual(root.methods);
  expect(result.actions).toEqual(old.actions);
});

test.each(['unsupported', { type: 'js', source: 'function () {' }])('unsafe lifecycle stops binding and leaves the original schema untouched', mount => {
  const old = schema(mount), before = JSON.parse(JSON.stringify(old));
  expect(() => bindPage(old, options, 'W1')).toThrow(expect.objectContaining({ code: 'CODE_WORKSPACE_INVALID_INPUT' }));
  expect(old).toEqual(before);
});
