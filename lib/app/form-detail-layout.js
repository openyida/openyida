'use strict';

const { packReportLayout, assertReportLayout } = require('../report/layout');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

function check(ok, reason, details = {}) {
  if (!ok) {
    throw new CliError(t('help.form_detail_error', reason), { code: 'FORM_DETAIL_FAILED', details: { reason, ...details } });
  }
}

function keys(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key)), 'unknown_option', { allowed });
}

const group = processForm => processForm ? 'DetailFlowButtonGroup' : 'DetailFormButtonGroup';

function initial(processForm, separate, formUuid) {
  const records = separate
    ? [...(processForm ? ['DetailFlowSteps'] : []), 'DetailFormComment', 'DetailFormRecord']
    : ['DetailTabs'];
  const names = ['DetailTopBanner', 'DetailLabelCode', 'DetailFormContent', ...records, group(processForm)];
  const children = names.map(componentName => {
    const props = { fieldId: componentName[0].toLowerCase() + componentName.slice(1) + '_detail' };
    if (componentName === 'DetailLabelCode') { props.visibility = ['PC']; }
    if (componentName === 'DetailFormContent' || componentName === group(processForm)) { props.isNoPadding = true; }
    if (componentName === group(processForm)) {
      props.sticky = true;
      if (!processForm) {
        const labels = { edit: '编辑', comment: '评论', delete: '删除', copyData: '复制', print: '打印' };
        props.buttons = Object.entries(labels).map(([code, name]) => ({ code, category: 'system', name }));
      }
    }
    return { componentName, id: componentName, props };
  });
  const root = { componentName: 'RootContent', id: 'RootContent', children, props: { rglSwitch: true } };
  // The renderer resolves the form by page id and initializes the action module even for an empty script.
  const actions = { module: { source: '', compiled: '' }, list: [] };
  return { schemaType: 'superform', schemaVersion: '5.0', actions, pages: [{
    formType: 'detail', id: formUuid, utils: [],
    componentsMap: [...names, 'RootContent', 'Page'].map(componentName => ({
      componentName, package: '@ali/vc-comp-detail', version: '1.0.0',
    })),
    componentsTree: [{ componentName: 'Page', id: 'Page', props: { className: 'page_detail' }, children: [root] }],
  }] };
}

function rootOf(schema) {
  const tree = schema?.pages?.[0]?.componentsTree;
  const roots = tree?.[0]?.children?.filter(node => node.componentName === 'RootContent');
  check(schema?.schemaType === 'superform' && schema.schemaVersion === '5.0' && schema.pages?.length === 1
    && tree?.length === 1 && tree[0].componentName === 'Page' && roots?.length === 1
    && Array.isArray(roots[0].children), 'unsupported_layout');
  return roots[0];
}

function describe(schema) {
  if (!schema) { return []; }
  const root = rootOf(schema);
  return root.children.map(({ id, componentName, props, condition }) => ({
    id, componentName, fieldId: props?.fieldId, visible: condition === undefined ? true : (typeof condition === 'boolean' ? condition : 'dynamic'),
    width: root.props?.layout?.find(item => item.i === props?.fieldId)?.w,
  }));
}

function flowButtons(schema) {
  return rootOf(schema).children.filter(node => node.componentName === group(true)).map(node => node.props?.buttons);
}

function changeOrder(list, item, after, key) {
  check(after !== item[key], 'self_reference');
  const previous = after === null ? null : list.find(entry => entry[key] === after);
  check(previous || after === null, 'unknown_predecessor');
  list.splice(list.indexOf(item), 1);
  list.splice(previous ? list.indexOf(previous) + 1 : 0, 0, item);
}

function patch(schema, processForm, config, formUuid) {
  keys(config, ['separateRecords', 'edits']);
  const { edits = [], separateRecords } = config;
  check(Array.isArray(edits) && (separateRecords === undefined || typeof separateRecords === 'boolean'), 'layout_config');
  const result = schema ? structuredClone(schema) : initial(processForm, separateRecords, formUuid);
  const root = rootOf(result);
  check(result.pages[0].id === formUuid, 'wrong_page');
  const blocks = root.children;
  const split = blocks.some(node => node.componentName === 'DetailFormComment');
  check(separateRecords === undefined || separateRecords === split, 'record_structure_changed');
  const layout = root.props?.layout;
  if (layout !== undefined) { assertReportLayout(layout); }
  const positions = new Map();
  for (const node of blocks) {
    const i = node.props?.fieldId;
    check(i && node.id && !positions.has(i) && blocks.filter(other => other.id === node.id).length === 1, 'ambiguous_block');
    // Older renderers create a fresh effect dependency on every render when buttons is absent.
    if (processForm && node.componentName === 'DetailFlowButtonGroup' && node.props.buttons === undefined) {
      node.props.buttons = [];
    }
    const position = layout?.find(entry => entry.i === i);
    check(!layout || position, 'incomplete_layout');
    positions.set(i, position || { i, w: 6, h: 10, isHeightAuto: true });
  }
  const seen = new Set();
  let reflow = !schema;
  for (const edit of edits) {
    keys(edit, ['id', 'width', 'visible', 'after']);
    const node = blocks.find(item => item.id === edit.id);
    check(node && !node.isLocked && !seen.has(edit.id) && Object.keys(edit).length > 1, 'invalid_block', { id: edit.id });
    seen.add(edit.id);
    if (edit.visible !== undefined) {
      check(typeof edit.visible === 'boolean' && (node.condition === undefined || typeof node.condition === 'boolean'), 'dynamic_condition');
      if ((node.condition ?? true) !== edit.visible) { node.condition = edit.visible; }
    }
    if (edit.width !== undefined) {
      const item = positions.get(node.props.fieldId);
      reflow ||= item.w !== edit.width || !layout;
      item.w = edit.width;
    }
    if (edit.after !== undefined) {
      const index = blocks.indexOf(node);
      changeOrder(blocks, node, edit.after, 'id');
      reflow ||= index !== blocks.indexOf(node);
    }
  }
  const essentials = ['DetailFormContent', group(processForm)];
  if (processForm) { essentials.push(split ? 'DetailFlowSteps' : 'DetailTabs'); }
  for (const name of essentials) {
    const matches = blocks.filter(node => node.componentName === name);
    check(matches.length === 1 && matches[0].condition !== false, 'required_block', { name });
  }
  check(!blocks.some(node => node.componentName === group(!processForm)), 'wrong_button_type');
  if (reflow) {
    check(root.props?.rglSwitch !== false && (!layout || layout.length === blocks.length)
      && blocks.every(node => !node.isLocked && !positions.get(node.props.fieldId).static), 'unsafe_reflow');
    root.props = { ...root.props, rglSwitch: true, layout: packReportLayout(blocks.map(node => positions.get(node.props.fieldId))) };
  }
  return result;
}

function mergeRelations(rows, config) {
  keys(config, ['changes']);
  check(Array.isArray(config.changes) && config.changes.length && rows.length, 'empty_relations');
  const result = structuredClone(rows);
  const seen = new Set();
  for (const change of config.changes) {
    keys(change, ['formUuid', 'visible', 'after']);
    const item = result.find(entry => entry.formUuid === change.formUuid);
    check(item && !seen.has(item) && Object.keys(change).length > 1, 'unknown_relation', { formUuid: change.formUuid });
    seen.add(item);
    if (change.visible !== undefined) {
      check(typeof change.visible === 'boolean', 'invalid_visibility');
      item.showTerm = change.visible ? 'y' : 'n';
    }
    if (change.after !== undefined) { changeOrder(result, item, change.after, 'formUuid'); }
  }
  return result;
}

module.exports = { check, keys, patch, describe, flowButtons, mergeRelations };
