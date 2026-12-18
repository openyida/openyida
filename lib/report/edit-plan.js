'use strict';

const { isDeepStrictEqual } = require('util');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { reportComponents } = require('./components');
const { resolveChartLayout } = require('./capability-registry');
const { assertReportLayout } = require('./layout');

function check(condition, reason, cid, details = {}) {
  if (!condition) {
    throw new CliError(t('report_runtime.edit_invalid', reason), {
      code: 'REPORT_EDIT_INVALID', details: { reason, cid, sideEffectState: 'none', ...details },
    });
  }
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value, allowed) {
  return object(value) && Object.keys(value).length && Object.keys(value).every(key => allowed.includes(key));
}

function snapshot(node, slot) {
  const { x, y, w, h } = slot;
  return { title: node.props.componentTitle, showComponentTitle: node.props.showComponentTitle, layout: { x, y, w, h } };
}

function modify({ node, capability, cid }, slot, change) {
  const props = node.props;
  const { title, showComponentTitle, layout } = change;
  check(onlyKeys(change, ['cid', 'title', 'showComponentTitle', 'layout']) && Object.keys(change).length > 1, 'properties', cid);
  if (title !== undefined) {
    const current = props.componentTitle;
    check(current?.type === 'i18n' && !current.key && !current.i18nKey && !node.data?.key
      && object(title) && Object.keys(title).length, 'title_binding', cid);
    for (const [key, value] of Object.entries(title)) {
      check(Object.hasOwn(current, key) && /^[a-z]{2}_[A-Z]{2}$/.test(key) && typeof current[key] === 'string'
        && typeof value === 'string' && value.trim(), 'title_locale', cid);
      props.componentTitle = { ...props.componentTitle, [key]: value };
    }
  }
  if (showComponentTitle !== undefined) {
    check(typeof showComponentTitle === 'boolean', 'showComponentTitle', cid);
    props.showComponentTitle = showComponentTitle;
  }
  if (layout !== undefined) {
    check(slot.static !== true && onlyKeys(layout, ['x', 'y', 'w', 'h']) && Object.values(layout).every(Number.isSafeInteger), 'layout', cid);
    const container = props.settings?.container;
    if (capability.adaptiveHeight && layout.h !== undefined && container
      && container.height === resolveChartLayout(capability, slot).containerHeight) {
      container.height = resolveChartLayout(capability, { ...slot, ...layout }).containerHeight;
    }
    Object.assign(slot, layout);
  }
}

// Check references on the surviving document after all removals, including
// embedded expressions. A shared filter's paramId survives on another chart.
function checkReferences(schema, removed, remaining) {
  if (!removed.length) {return;}
  const refs = new Map();
  const params = new Set();
  function visit(value, callback) {
    if (!value || typeof value !== 'object') {return;}
    for (const [key, child] of Object.entries(value)) {
      callback(key, child);
      visit(child, callback);
    }
  }
  for (const { cid, node, fieldId } of removed) {
    for (const id of [cid, node.id, fieldId]) {if (id) {refs.set(id, cid);}}
    visit(node.props.dataSetModelMap, (key, value) => {
      if (key === 'paramId' && value) {params.add(value);}
      if (key === 'filterKey' && value) {refs.set(value, cid);}
    });
  }
  for (const { node, capability } of remaining) {
    if (!capability) {continue;}
    visit(node.props?.dataSetModelMap, (key, value) => {
      if (key === 'paramId') {params.delete(value);}
    });
  }
  check(!params.size, 'orphan_filter', undefined, { paramIds: [...params] });
  visit(schema, (key, value) => {
    for (const [id, cid] of refs) {
      const referenced = key === id || (typeof value === 'string' && value.includes(id));
      check(!referenced, 'referenced', cid, { reference: id });
    }
  });
}

function reorder(container, moved) {
  // Preserve all other children's relative order. The narrow viewer stacks
  // children in DOM order, while the desktop grid reads coordinates.
  const slots = new Map(container.props.layout.map(item => [item.i, item]));
  const slot = node => slots.get(node.props?.fieldId || node.fieldId);
  const compare = (a, b) => slot(a).y - slot(b).y || slot(a).x - slot(b).x;
  const children = container.children.filter(child => !moved.has(child));
  for (const node of container.children.filter(child => moved.has(child)).sort(compare)) {
    const index = children.findIndex(child => slot(child) && compare(node, child) < 0);
    children.splice(index < 0 ? children.length : index, 0, node);
  }
  const visible = children.filter(slot);
  check(visible.every((item, i) => !i || compare(visible[i - 1], item) <= 0), 'narrow_order');
  container.children = children;
}

function planEdit(current, target, input) {
  check(onlyKeys(input, ['appType', 'reportId', 'expectedRevision', 'changes']) && input.appType === target.appType
    && input.reportId === target.reportId && (!current.id || current.id === target.reportId)
    && Array.isArray(input.changes) && input.changes.length, 'target');
  const revision = requireSchemaServerRevision(current);
  check(input.expectedRevision === revision, 'revision', undefined, { revision });
  const schema = JSON.parse(JSON.stringify(current));
  const entries = reportComponents(schema);
  const containers = new Set();
  const moved = new Set();
  const removed = [];
  const seen = new Set();
  const diff = [];
  for (const change of input.changes) {
    const cid = change?.cid;
    check(typeof cid === 'string' && cid.trim() && !seen.has(cid), 'cid', cid);
    seen.add(cid);
    const matches = entries.filter(entry => entry.cid === cid);
    check(matches.length === 1 && matches[0].capability, 'chart_identity', cid);
    const entry = matches[0];
    const { parent, node, fieldId, capability, page } = entry;
    check(!node.children?.length && parent?.componentName === 'RootContent' && Array.isArray(parent.props?.layout)
      && node.props?.dataSetModelMap?.[capability.dataSetKey] && typeof fieldId === 'string' && fieldId
      && entries.filter(other => other.parent === parent && other.fieldId === fieldId).length === 1, 'chart_binding', cid);
    check(schema.pages.length === 1 || page.prdId || page.props?.prdId, 'page_binding', cid);
    const slots = parent.props.layout.filter(item => item?.i === fieldId);
    check(slots.length === 1, 'layout_binding', cid);
    const slot = slots[0];
    const before = snapshot(node, slot);
    containers.add(parent);
    if (change.remove === true) {
      check(onlyKeys(change, ['cid', 'remove']), 'remove', cid);
      parent.children = parent.children.filter(child => child !== node);
      parent.props.layout = parent.props.layout.filter(item => item !== slot);
      removed.push(entry);
    } else {
      modify(entry, slot, change);
      if (before.layout.x !== slot.x || before.layout.y !== slot.y) {moved.add(node);}
    }
    const after = change.remove ? null : snapshot(node, slot);
    if (!isDeepStrictEqual(before, after)) {diff.push({ cid, fieldId, before, after });}
  }
  for (const container of containers) {
    try {
      assertReportLayout(container.props.layout);
    } catch (error) {
      check(false, error.code, undefined, { layout: error.details });
    }
    if (container.children.some(child => moved.has(child))) {reorder(container, moved);}
  }
  const remaining = reportComponents(schema);
  checkReferences(schema, removed, remaining);
  const affected = remaining.filter(entry => entry.capability && (seen.has(entry.cid)
    || removed.some(old => entry.parent === old.parent)));
  check(affected.length && removed.every(old => affected.some(item => item.parent === old.parent)), 'last_chart');
  const probeIds = affected.map(entry => entry.cid);
  check(probeIds.every(cid => cid && remaining.filter(entry => entry.cid === cid).length === 1), 'probe_identity');
  return { schema, revision, diff, probeIds, removed: removed.map(entry => entry.cid) };
}

module.exports = { planEdit, check };
