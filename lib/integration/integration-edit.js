'use strict';

const { isDeepStrictEqual: equal } = require('node:util');
const { projectDataDeletes } = require('./integration-data-delete');
const { fail, hash, identity } = require('./integration-baseline');
const { getFormSchema } = require('./integration-api');
const { buildSpecProcessAndViewJson } = require('./integration-spec-builder');
const { mapTriggerOperator } = require('./integration-process-builder');
const { compileLogicflow } = require('../process/services/process-native-compiler');
const { searchUsers } = require('../corp-manager/api');

function ensure(ok, reason) {
  if (!ok) { fail(reason); }
}
function keys(value, allowed) {
  ensure(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(k => allowed.includes(k)), 'unsupported patch keys');
}
function text(value) { return typeof value === 'string' && !!value.trim(); }

function index(nodes, map = new Map()) {
  ensure(Array.isArray(nodes), 'node list required');
  for (const node of nodes) {
    ensure(text(node.id) && !map.has(node.id) && node.props, 'invalid or duplicate node');
    map.set(node.id, { node, nodes });
    if (node.children) { index(node.children, map); }
  }
  return map;
}

function group(node) {
  const { start, conditions } = node.props;
  if (node.componentName === 'StartNode' && start?.triggerType === 'FormEvent' && start.dataFilterType !== 'all') {
    return start.conditions;
  }
  if (node.componentName === 'ConditionNode' && !node.props.isDefault
    && !conditions?.isDefault && conditions?.calculate === 'condition') {
    return conditions.conditions;
  }
}

function describe({ node }) {
  const { name, addDataRules, sendMessageRules } = node.props;
  return { id: node.id, type: node.componentName, name: name?.zh_CN || name,
    rules: group(node)?.rules?.map(r => ({ ruleId: r.ruleId, field: r.id, op: r.opCode, value: r.value })),
    columns: addDataRules?.rules?.rules?.map(r => r.name),
    recipients: sendMessageRules?.toUsers?.map(u => u.userId),
    children: node.children?.map(n => n.id) };
}

function one(items, key, id) {
  const found = items?.filter(item => item[key] === id);
  ensure(text(id) && found?.length === 1, 'unknown or ambiguous field/rule');
  return found[0];
}

function component(fields, id) {
  return one(fields.map(f => ({ fieldId: f.props?.fieldId || f.fieldId, componentName: f.componentName })),
    'fieldId', id).componentName;
}

function validateValue(fields, id, value, type) {
  const kind = component(fields, id);
  ensure((!type || type === kind) &&
    (kind === 'NumberField' ? Number.isFinite(value) :
      kind === 'TextField' && text(value) && !value.includes('${')), 'field type/value mismatch');
}

async function applyEdit(ctx, edit) {
  const { view, target, fields, auth } = ctx;
  const { node, nodes } = index(view.schema.children).get(edit?.id) || {};
  ensure(node, 'unknown node');
  const { props, componentName } = node;
  if (edit.ruleId) {
    keys(edit, ['id', 'ruleId', 'value', 'operator']);
    const r = one(group(node)?.rules, 'ruleId', edit.ruleId);
    ensure(r.valueType === 'literal' && r.extValue === 'value' && r.ruleType === 'rule_text'
      && text(r.componentType), 'literal conditions only');
    validateValue(await fields(target.formUuid), r.id, edit.value, r.componentType);
    const op = edit.operator ?? r.opCode;
    ensure((r.componentType === 'NumberField' ? ['Bigger', 'Lesser', 'BiggerOrEqual', 'LesserOrEqual']
      : ['Contain', 'NotContain']).includes(op) || op === 'Equal' || op === 'NotEqual', 'unsupported operator');
    const from = { operator: r.opCode, value: r.value };
    Object.assign(r, { value: edit.value, ruleValue: edit.value, op: mapTriggerOperator(op), opCode: op });
    return { from, ...edit };
  }
  if (edit.column) {
    keys(edit, ['id', 'column', 'value', 'fromField']);
    const data = props.addDataRules;
    ensure(componentName === 'AddDataNode' && data?.appType === target.appType && data.insertType === 'form'
      && data.type === 'single' && !data.sourceId && !data.subFormUuid, 'single form creation required');
    const rule = one(data.rules?.rules, 'name', edit.column);
    const targetFields = await fields(data.formUuid);
    const kind = component(targetFields, rule.name);
    ensure(['literal', 'processVar'].includes(rule.valueType) && !rule.rules?.length && !rule.__source
      && !rule.__display && kind === rule.componentName, 'simple assignment required');
    const from = { valueType: rule.valueType, value: rule.value };
    const next = { valueType: 'literal', value: edit.value };
    if (Object.hasOwn(edit, 'fromField')) {
      ensure(!Object.hasOwn(edit, 'value') && ['TextField', 'NumberField'].includes(kind)
        && view.schema.children[0]?.props?.start?.triggerType === 'FormEvent'
        && component(await fields(target.formUuid), edit.fromField) === kind, 'trigger field mismatch');
      next.valueType = 'processVar';
      next.value = edit.fromField;
    } else { validateValue(targetFields, rule.name, edit.value); }
    if (data.assignments?.length) {
      const other = one(data.assignments, 'name', edit.column);
      ensure(other.valueType === from.valueType && other.value === from.value, 'inconsistent assignment');
      Object.assign(other, next);
    }
    Object.assign(rule, next);
    return { from, ...edit };
  }
  if (edit.toUsers) {
    keys(edit, ['id', 'toUsers']);
    const send = props.sendMessageRules;
    ensure(componentName === 'SendMessageNode' && Array.isArray(send?.toUsers)
      && !send.toRoles?.length && !send.userFields?.length && Array.isArray(edit.toUsers)
      && edit.toUsers.length && edit.toUsers.every(text) && new Set(edit.toUsers).size === edit.toUsers.length,
    'fixed recipients required');
    const from = send.toUsers.map(u => u.userId);
    send.toUsers = [];
    for (const userId of edit.toUsers) {
      const result = await searchUsers({ keyword: userId, size: 50 }, auth);
      const user = one(result.users, 'userId', userId);
      ensure(text(user.userName), 'member unverified');
      send.toUsers.push({ userId, userName: user.userName });
    }
    return { from, ...edit };
  }
  if (edit.insertAfter) {
    keys(edit, ['id', 'insertAfter']);
    const spec = edit.insertAfter;
    keys(spec, ['name', 'formUuid', 'assignments']);
    ensure(['StartNode', 'SendMessageNode', 'AddDataNode', 'UpdateDataNode', 'ConditionContainer'].includes(componentName)
      && spec.formUuid !== target.formUuid && text(spec.name) && Array.isArray(spec.assignments) && spec.assignments.length
      && new Set(spec.assignments.map(a => a.column)).size === spec.assignments.length, 'invalid insertion');
    const schema = await fields(spec.formUuid);
    for (const item of spec.assignments) {
      keys(item, ['column', 'value']);
      validateValue(schema, item.column, item.value);
    }
    const built = buildSpecProcessAndViewJson({
      ...target,
      spec: { nodes: [{ ...spec, nodeId: 'node_' + ctx.seed.slice(0, 11), type: 'dataCreate' }] },
      formSchemasByUuid: new Map([[spec.formUuid, schema]]),
    });
    const added = built.viewJson.schema.children[1];
    // The builder shares each assignment between its two designer projections.
    const data = added.props.addDataRules;
    data.rules.ruleId = 'rule-' + ctx.seed.slice(11, 31).toUpperCase();
    data.assignments.forEach((item, i) => { item.ruleId = 'rule-' + hash([ctx.seed, i]).slice(0, 20).toUpperCase(); });
    nodes.splice(nodes.indexOf(node) + 1, 0, added);
    return { ...edit, added: added.id };
  }
  ensure(['AddDataNode', 'SendMessageNode'].includes(componentName) && !node.children?.length, 'leaf action required');
  const from = nodes.indexOf(node);
  nodes.splice(from, 1);
  ensure(!JSON.stringify(view).includes(node.id), 'node still referenced');
  if (edit.remove === true) {
    keys(edit, ['id', 'remove']);
    ensure(nodes.length && (nodes !== view.schema.children || nodes.length > 2), 'empty flow/branch');
  } else {
    keys(edit, ['id', 'moveAfter']);
    const anchor = one(nodes, 'id', edit.moveAfter);
    ensure(!['EndNode', 'ParallelNode', 'ConditionNode'].includes(anchor.componentName), 'invalid position');
    const to = nodes.indexOf(anchor) + 1;
    const content = JSON.stringify(node.props);
    const downstream = index(nodes.slice(to));
    ensure(!Array.from(downstream.keys()).some(id => content.includes(id)), 'forward reference');
    nodes.splice(to, 0, node);
  }
  return { ...edit, name: describe({ node }).name, from };
}

async function prepare(auth, target, state, patch, flags) {
  const view = JSON.parse(JSON.stringify(state.viewJson));
  const map = index(view.schema.children);
  const info = { version: state.version.version, order: view.schema.children.map(n => n.id),
    nodes: Array.from(map.values(), describe), flowStatus: state.binding.status };
  if (patch === undefined && flags['dry-run']) {
    info.impact = require('./integration-impact').inspectImpact(target, state, map, group);
    return { info };
  }
  const start = view.schema.children[0];
  ensure(start.componentName === 'StartNode' && view.schema.children.at(-1)?.componentName === 'EndNode'
    && (!start.props.start?.formUuid || start.props.start.formUuid === target.formUuid), 'binding/start mismatch');
  ensure(!projectDataDeletes(view).length, 'remote edit requires a flow without delete actions');
  keys(patch, ['edits']);
  ensure(Array.isArray(patch.edits) && patch.edits.length, 'edits required');
  const forms = new Map();
  const fields = async formUuid => {
    ensure(text(formUuid) && /^FORM[-_][\w-]+$/.test(formUuid), 'invalid form');
    if (!forms.has(formUuid)) { forms.set(formUuid, await getFormSchema(auth, { ...target, formUuid })); }
    return forms.get(formUuid);
  };
  const changes = [];
  const touched = new Set();
  for (const edit of patch.edits) {
    const seed = hash([state.fingerprint, edit, changes.length]);
    const change = await applyEdit({ auth, target, view, fields, seed }, edit);
    const key = JSON.stringify([change.id, change.ruleId, change.column, !!change.added, !!change.toUsers]);
    ensure(!touched.has(key) && !(change.remove && changes.some(c => c.id === change.id)), 'conflicting edits');
    touched.add(key);
    changes.push(change);
  }
  const preview = hash([identity(auth, target), auth.userId, state.fingerprint, state.binding.status,
    patch, view, !!flags.publish, Array.from(forms.entries())]);
  if (!flags['dry-run']) {
    ensure(state.binding.status === 'n' && flags.confirm && text(flags.expect), 'disable and confirm a fresh preview');
  }
  const { before, after } = await compileLogicflow(auth, target, view.schema);
  ensure(equal(before.view, state.viewJson) && equal(after.view, view), 'designer view mismatch');
  verifyRuntime(before.runtime, after.runtime, view, changes);
  const digest = hash([preview, before.runtime, after.runtime]);
  if (!flags['dry-run']) { ensure(flags.expect === digest, 'preview changed'); }
  return { info: { ...info, preview: digest, changes, publishRequested: !!flags.publish },
    record: { viewJson: state.viewJson, processJson: before.runtime, nodeIdMap: {} },
    next: { viewJson: view, processJson: after.runtime, nodeIdMap: {} } };
}

function verifyRuntime(before, after, view, changes) {
  const old = new Map();
  function collect(nodes) {
    for (const node of nodes) {
      ensure(text(node.nodeId) && !old.has(node.nodeId), 'invalid runtime IDs');
      old.set(node.nodeId, node);
      collect(node.childNodes || []);
    }
  }
  collect(before.nodes);
  const ids = index(view.schema.children);
  const removed = new Set(changes.filter(c => c.remove).map(c => c.id));
  const inserted = new Set(changes.filter(c => c.added).map(c => c.added));
  ensure(equal(before.props, after.props) && [...old.keys()].every(id => ids.has(id) !== removed.has(id)),
    'unexpected runtime change');
  function compare(nodes, expected, exit = []) {
    ensure(equal(nodes.map(n => n.nodeId), expected.map(n => n.id)), 'runtime order mismatch');
    nodes.forEach((n, i) => {
      const v = expected[i];
      const previous = old.get(n.nodeId);
      const props = n.props;
      if (previous) {
        ensure(equal({ ...n, nextId: previous.nextId, childNodes: previous.childNodes, props: previous.props },
          previous), 'runtime identity mismatch');
        const expectedProps = JSON.parse(JSON.stringify(previous.props));
        for (const change of changes.filter(c => c.id === n.nodeId)) {
          if (change.ruleId) {
            const target = n.type === 'trigger' ? expectedProps.inputs : expectedProps;
            target.conditions = group(v);
          } else if (change.column) {
            const { value, valueType } = one(v.props.addDataRules.rules.rules, 'name', change.column);
            Object.assign(one(expectedProps.assignments, 'column', change.column), { value, valueType });
          } else if (change.toUsers) { expectedProps.toUsers = v.props.sendMessageRules.toUsers; }
        }
        ensure(equal(props, expectedProps), 'runtime properties mismatch');
      } else {
        const data = v.props.addDataRules;
        const assignments = data?.assignments.map(a =>
          ({ column: a.name, value: a.value, valueType: 'literal', assignments: [] }));
        ensure(inserted.has(n.nodeId) && n.type === 'dataCreate' && props.formUuid === data.formUuid
          && props.appType === data.appType && props.type === 'single' && props.insertType === 'form'
          && !props.sourceId && !props.subFormUuid && equal(props.assignments, assignments), 'runtime insertion mismatch');
      }
      ensure(Array.isArray(n.nextId) && n.nextId.every(id => ids.has(id)), 'broken runtime link');
      const next = expected[i + 1] ? [expected[i + 1].id] : exit;
      const children = v.children || [];
      if (v.componentName === 'ConditionContainer') {
        ensure(equal(n.nextId, children.map(c => c.id)), 'invalid route');
        compare(n.childNodes || [], children, next);
      } else if (v.componentName === 'ConditionNode') {
        ensure(equal(n.nextId, children.length ? [children[0].id] : exit), 'invalid branch');
        compare(n.childNodes || [], children, exit);
      } else {
        if (!children.length) { ensure(equal(n.nextId, next), 'invalid next node'); }
        compare(n.childNodes || [], children, next);
      }
    });
  }
  compare(after.nodes, view.schema.children);
}

module.exports = { prepare };
