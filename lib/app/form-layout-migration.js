'use strict';

const crypto = require('crypto');
const { DEFAULT_DIVIDER_TYPE, DIVIDER_TYPES } = require('./form-field-validator');
const GROUPS = new Set(['PageSection', 'SectionContainer', 'CardContainer']);
const clone = value => JSON.parse(JSON.stringify(value));
function canonical(value) {
  if (Array.isArray(value)) { return value.map(canonical); }
  if (!value || typeof value !== 'object') { return value; }
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
const digest = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

/** Generate a reviewable candidate. Unknown control semantics block applying the whole plan. */
function planMigration(snapshot, dividerType = DEFAULT_DIVIDER_TYPE) {
  if (!DIVIDER_TYPES.includes(dividerType)) { throw new Error('Invalid dividerType'); }
  const schema = clone(snapshot.schema);
  const groups = [];
  const blockers = [];
  function block(code, details) { blockers.push({ code, ...details }); }
  function descendants(node) {
    return (node.children || []).flatMap(child => [child, ...descendants(child)]);
  }
  function transform(nodes) {
    return nodes.flatMap(node => {
      if (!GROUPS.has(node.componentName)) {
        if (Array.isArray(node.children)) { node.children = transform(node.children); }
        return [node];
      }
      const props = node.props || {};
      const fieldId = props.fieldId;
      const original = clone(node);
      if (!fieldId) { block('GROUP_FIELD_ID_REQUIRED', { nodeId: node.id }); }
      if (!Array.isArray(node.children)) { block('GROUP_CHILDREN_REQUIRED', { fieldId }); }
      // JS expressions, conditional groups and custom event APIs need an explicit business rewrite.
      if ((node.condition !== undefined && typeof node.condition !== 'boolean') || node.conditionGroup ||
          (props.behavior !== undefined && !['NORMAL', 'HIDDEN'].includes(props.behavior)) ||
          Object.entries(props).some(([key, value]) => /^on[A-Z]/.test(key) ||
            value && typeof value === 'object' && ['JSExpression', 'JSFunction'].includes(value.type))) {
        block('DYNAMIC_GROUP_CONTROL', { fieldId });
      }
      const children = transform(Array.isArray(node.children) ? node.children : []);
      const allChildren = children.flatMap(child => [child, ...descendants(child)]);
      const hidden = node.hidden === true || node.condition === false || props.behavior === 'HIDDEN';
      const visibility = props.visibility;
      if (visibility !== undefined && (!Array.isArray(visibility) || visibility.some(v => !['PC', 'MOBILE'].includes(v)))) {
        block('GROUP_VISIBILITY_UNSUPPORTED', { fieldId });
      }
      for (const child of allChildren) {
        child.props = child.props || {};
        if (hidden) { child.props.behavior = 'HIDDEN'; }
        if (Array.isArray(visibility)) {
          if (child.props.visibility !== undefined && !Array.isArray(child.props.visibility)) {
            block('CHILD_VISIBILITY_UNSUPPORTED', { fieldId: child.props.fieldId });
          } else { child.props.visibility = (child.props.visibility || ['PC', 'MOBILE']).filter(v => visibility.includes(v)); }
        }
      }
      const divider = { ...node, componentName: 'Divider', props: {
        fieldId, title: props.title || node.title || '', showTitle: props.showHeader ?? props.showTitle ?? true,
        description: props.description || '', tips: props.tooltip || props.tips || '',
        type: dividerType, colorType: 'theme', behavior: hidden ? 'HIDDEN' : 'NORMAL',
        visibility: Array.isArray(visibility) ? visibility : ['PC', 'MOBILE'],
        ...(props.newIcon !== undefined ? { newIcon: props.newIcon } : {}),
      } };
      delete divider.children;
      groups.push({ fieldId, nodeId: node.id, title: props.title || '', original,
        descendantIds: allChildren.map(child => child.props?.fieldId).filter(Boolean) });
      return [divider, ...children];
    });
  }
  for (const page of schema.pages || []) {
    const beforeCount = groups.length;
    if (Array.isArray(page.componentsTree)) { page.componentsTree = transform(page.componentsTree); }
    if (groups.length > beforeCount) {
      page.componentsMap = page.componentsMap || [];
      if (!page.componentsMap.some(item => item.componentName === 'Divider')) {
        page.componentsMap.push({ package: '@ali/vc-deep-yida', componentName: 'Divider' });
      }
    }
  }
  const byId = new Map();
  function index(value) {
    if (!value || typeof value !== 'object') { return; }
    if (value.componentName && value.props?.fieldId) {
      if (byId.has(value.props.fieldId)) { block('DUPLICATE_FIELD_ID', { fieldId: value.props.fieldId }); }
      byId.set(value.props.fieldId, value);
    }
    Object.values(value).forEach(index);
  }
  index(schema.pages);
  // References outside the replaced subtree are not safe to guess or search-and-replace.
  const needles = groups.flatMap(g => [g.fieldId, g.nodeId]).filter(Boolean);
  function collectAliases(value) {
    if (!value || typeof value !== 'object') { return; }
    if (needles.includes(value.fieldId) && typeof value.alias === 'string') { needles.push(value.alias); }
    Object.values(value).forEach(collectAliases);
  }
  collectAliases(schema);
  const referencePatterns = needles.map(id => new RegExp('(^|[^A-Za-z0-9_-])' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^A-Za-z0-9_-])'));
  function references(value, at = '', identityProps = false) {
    if (typeof value === 'string') {
      if (referencePatterns.some(pattern => pattern.test(value))) { block('GROUP_REFERENCE_REQUIRES_REVIEW', { pointer: at }); }
    } else if (Array.isArray(value)) { value.forEach((v, i) => references(v, `${at}/${i}`)); }
    else if (value && typeof value === 'object') {
      const isNode = Boolean(value.componentName && (value.props || value.children || value.id));
      for (const [key, child] of Object.entries(value)) {
        if (['componentAlias', 'componentAliasItems'].includes(key) ||
            (key === 'id' && isNode) || (key === 'fieldId' && (isNode || identityProps))) { continue; }
        if (['title', 'label', 'description', 'tips', 'tooltip', 'fieldName'].includes(key) &&
            (typeof child === 'string' || child?.type === 'i18n')) { continue; }
        if (needles.includes(key)) { block('GROUP_REFERENCE_REQUIRES_REVIEW', { pointer: `${at}/${key}` }); }
        references(child, `${at}/${key}`, key === 'props' && isNode);
      }
    }
  }
  references(schema);
  // Keep alias identities, update the component type wherever the alias catalog stores it.
  function aliases(value) {
    if (!value || typeof value !== 'object') { return; }
    if (GROUPS.has(value.componentName) && needles.includes(value.fieldId || value.id)) { value.componentName = 'Divider'; }
    Object.values(value).forEach(aliases);
  }
  aliases(schema.componentAliasItems);
  const packages = clone(snapshot.packages || []);
  for (const pkg of packages) {
    let permit;
    try { permit = decode(pkg.fieldPermit); } catch (_) { block('INVALID_FIELD_PERMIT', { packageUuid: pkg.packageUuid }); continue; }
    if (!permit || !['FORM', 'CUSTOM'].includes(permit.fieldRange)) {
      block('UNKNOWN_FIELD_PERMIT', { packageUuid: pkg.packageUuid }); continue;
    }
    if (permit.fieldRange === 'FORM') { continue; }
    if (!Array.isArray(permit.fieldStatus)) { block('INVALID_FIELD_STATUS', { packageUuid: pkg.packageUuid }); continue; }
    const rules = new Map();
    for (const item of permit.fieldStatus) {
      if (!item || !item.label || rules.has(item.label)) { block('INVALID_FIELD_STATUS', { packageUuid: pkg.packageUuid }); continue; }
      rules.set(item.label, item);
    }
    // Outer restrictions win over every descendant, including a nested group header.
    for (const group of [...groups].reverse()) {
      const rule = rules.get(group.fieldId);
      if (!rule) { continue; }
      rule.componentName = 'Divider';
      if (!['FORM_FIELD_VIEW', 'FORM_FILED_EDIT', 'FORM_FIELD_HIDDEN'].includes(rule.value)) {
        block('GROUP_PERMISSION_UNSUPPORTED', { fieldId: group.fieldId, packageUuid: pkg.packageUuid }); continue;
      }
      if (rule.value !== 'FORM_FIELD_HIDDEN') { continue; }
      for (const id of group.descendantIds) {
        const child = byId.get(id);
        const current = rules.get(id);
        if (current) { current.value = 'FORM_FIELD_HIDDEN'; }
        else {
          const added = { label: id, fieldName: child?.props.label || child?.props.title || id,
            componentName: child.componentName, value: 'FORM_FIELD_HIDDEN' };
          // fieldName is display text; label is the stable field ID.
          if (typeof added.fieldName === 'object') { added.fieldName = added.fieldName.zh_CN || added.fieldName.en_US || id; }
          permit.fieldStatus.push(added);
          rules.set(id, added);
        }
      }
    }
    pkg.fieldPermit = typeof pkg.fieldPermit === 'string' ? JSON.stringify(permit) : permit;
  }
  if (groups.length && snapshot.formMode !== 'form') { block('PROCESS_PERMISSIONS_REQUIRE_REVIEW', {}); }
  return { schema, packages, groups, blockers, canApply: blockers.length === 0, dividerType };
}

module.exports = { GROUPS, digest, planMigration };
