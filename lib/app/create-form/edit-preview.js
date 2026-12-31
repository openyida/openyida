'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { CliError } = require('../../core/cli-error');
const { t } = require('../../core/i18n');
const { SUPPORTED_CONTENT_LOCALES } = require('../../core/yida-i18n');
const { formulaFields, validateSchemaFormulas } = require('../../formula/config');

function blocked(reason, details) {
  throw new CliError(t('create_form.edit_blocked', reason), {
    code: 'CREATE_FORM_EDIT_BLOCKED', details: { reason, ...details, mutationPerformed: false, remoteWrites: 0 },
  });
}

function digest(value, generated) {
  const content = JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { return item; }
    // Only newly built nodes get new IDs on every run. Never ignore existing IDs.
    if (generated?.has(item)) {
      item = { ...item, id: undefined, props: { ...item.props, fieldId: undefined } };
    }
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
  return createHash('sha256').update(content).digest('hex');
}

function identity({ baseUrl, corpId, userId }) {
  if (!baseUrl || !corpId || !userId) { blocked('UNKNOWN_IDENTITY'); }
  return { baseUrl, corpId, userId };
}

function keysOnly(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    !Object.keys(input).length || Object.keys(input).some(key => !keys.includes(key))) {
    blocked('UNSUPPORTED_CHANGE');
  }
}

function select(refs, selector) {
  const { fieldId, field, label, tableLabel } = selector;
  const keys = [fieldId, field, label].filter(value => value !== undefined);
  if (keys.length !== 1 || typeof keys[0] !== 'string' || !keys[0].trim()) { blocked('INVALID_SELECTOR'); }
  const matches = refs.filter(ref =>
    (fieldId ? ref.fieldId === fieldId : label ? ref.label === label : [ref.fieldId, ref.label].includes(field)) &&
    (tableLabel === undefined || ref.tableAncestors.at(-1)?.label === tableLabel));
  if (matches.length !== 1) {
    blocked(matches.length ? 'AMBIGUOUS_FIELD' : 'FIELD_NOT_FOUND', { paths: matches.map(ref => ref.path) });
  }
  const ref = matches[0];
  if (!ref.fieldId || refs.filter(item => item.fieldId === ref.fieldId || item.field.props?.fieldId === ref.fieldId).length !== 1 ||
    (ref.field.props?.fieldId && ref.field.props.fieldId !== ref.fieldId)) { blocked('INVALID_FIELD_ID'); }
  return ref;
}

// Only expose the changed display text and required state. Expressions and
// raw validation rules may contain sensitive values.
function display(key, value) {
  if (value === null || value === undefined) { return null; }
  if (key === 'validation' && Array.isArray(value)) { return { required: value.some(rule => rule.type === 'required') }; }
  if (['label', 'placeholder', 'tips'].includes(key)) { return value; }
  return { digest: digest(value) };
}

function editField(op, refs, tools, patch) {
  keysOnly(op, ['action', 'fieldId', 'label', 'field', 'tableLabel', patch ? 'props' : 'changes']);
  const ref = select(refs, op);
  const changes = patch ? op.props : op.changes;
  keysOnly(changes, patch ? ['label', 'placeholder', 'tips', 'formula'] : ['label', 'placeholder', 'required', 'formula']);
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'required') {
      if (typeof value !== 'boolean') { blocked('INVALID_REQUIRED'); }
    } else if (patch && key !== 'formula' && typeof value === 'object') {
      if (!value || Array.isArray(value) || !SUPPORTED_CONTENT_LOCALES.some(k => Object.hasOwn(value, k)) ||
        Object.values(value).some(item => typeof item !== 'string') ||
        Object.keys(value).some(k => k !== 'type' && !SUPPORTED_CONTENT_LOCALES.includes(k)) ||
        (value.type !== undefined && value.type !== 'i18n')) { blocked('INVALID_TEXT'); }
    } else if (typeof value !== 'string' || (key === 'label' && !value.trim())) { blocked('INVALID_TEXT'); }
  }
  if (!tools.isSupportedBusinessFieldType(ref.componentName) || ref.componentName === 'SerialNumberField') {
    blocked('UNSUPPORTED_FIELD');
  }
  const before = JSON.parse(JSON.stringify(ref.field.props));
  if (patch) {
    const { formula, ...props } = changes;
    tools.deepMerge(ref.field.props, props);
    if (formula !== undefined) { tools.applyFieldChanges(ref.field, { formula }); }
  } else {
    tools.applyFieldChanges(ref.field, changes);
  }
  // Scalar edits target the source-language slot, not existing translations.
  for (const key of ['label', 'placeholder', 'tips']) {
    if (typeof changes[key] === 'string' && before[key] && typeof before[key] === 'object') {
      ref.field.props[key] = { ...before[key], zh_CN: changes[key] };
    }
  }
  const after = ref.field.props;
  const allowed = new Set(Object.keys(changes));
  if (allowed.has('required')) { allowed.add('validation'); }
  if (allowed.has('formula')) { allowed.add('complexValue'); allowed.add('valueType'); }
  const properties = [];
  for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (isDeepStrictEqual(before[key], after[key])) { continue; }
    if (!allowed.has(key)) { blocked('UNEXPECTED_CHANGE', { fieldId: ref.fieldId, key }); }
    properties.push({ key, before: display(key, before[key]), after: display(key, after[key]) });
  }
  return { action: op.action, fieldId: ref.fieldId, path: ref.path, componentName: ref.componentName, properties };
}

function fieldLabels(field) {
  const value = field.props?.label || field.props?.title;
  if (typeof value === 'string') { return { zh_CN: value.trim() }; }
  const labels = {};
  for (const locale of SUPPORTED_CONTENT_LOCALES) {
    const text = value?.[locale] || (locale === 'en_US' && value?.pureEn_US);
    if (typeof text === 'string') { labels[locale] = text.trim(); }
  }
  return labels;
}

// Compare the final labels so swaps are legal. Existing duplicates may stay, but not gain a new member.
function checkFieldLabels(original, after) {
  const seen = new Map();
  for (const ref of after) {
    const tablePath = ref.tableAncestors.map(table => table.fieldId);
    for (const [locale, label] of Object.entries(fieldLabels(ref.field))) {
      if (!label) { continue; }
      const key = JSON.stringify([...tablePath, locale, label]);
      const other = seen.get(key);
      if (other && (original.get(other.field)?.[locale] !== label || original.get(ref.field)?.[locale] !== label)) {
        blocked('DUPLICATE_LABEL', { locale, label, tablePath, fieldIds: [other.fieldId, ref.fieldId] });
      }
      seen.set(key, ref);
    }
  }
}

function planEdit(before, operations, mode, tools) {
  const schema = JSON.parse(JSON.stringify(before));
  const tree = schema.pages[0].componentsTree;
  if (schema.pages.length !== 1 || tree?.length !== 1 || !tree[0]) { blocked('INVALID_SCHEMA'); }
  const ids = new Set();
  const forms = [];
  function visit(node) {
    if (node.componentName === 'FormContainer') { forms.push(node); }
    ids.add(node.id);
    ids.add(node.fieldId);
    ids.add(node.props?.fieldId);
    if (Array.isArray(node.children)) { node.children.forEach(visit); }
  }
  visit(tree[0]);
  if (forms.length !== 1) { blocked('INVALID_SCHEMA'); }
  const fields = forms[0].children;
  if (!Array.isArray(fields) || !operations?.length) { blocked('INVALID_INPUT'); }
  const refs = tools.collectFieldReferences(fields, { includePresentation: true });
  const originalLabels = new Map(refs.map(ref => [ref.field, fieldLabels(ref.field)]));
  const added = new Map();
  const changed = new Set();
  const diff = [];
  for (const op of operations) {
    tools.assertNoFormInjectionValue(op, 'operation');
    if (mode === 'update' && op?.action === 'add') {
      keysOnly(op, ['action', 'field', 'after', 'before']);
      keysOnly(op.field, ['type', 'label', 'required', 'placeholder', 'options', 'formula']);
      const { type, label, required } = op.field;
      if (required !== undefined && typeof required !== 'boolean') { blocked('INVALID_REQUIRED'); }
      if (typeof label !== 'string' || !label.trim() || !tools.isSupportedBusinessFieldType(type) ||
        ['SerialNumberField', 'TableField', 'AssociationFormField'].includes(type) ||
        (op.before !== undefined && op.after !== undefined)) { blocked('UNSUPPORTED_ADD'); }
      const anchor = op.after !== undefined || op.before !== undefined
        ? select(refs, { field: op.after !== undefined ? op.after : op.before }) : null;
      if (anchor?.tableAncestors.length) { blocked('INVALID_ADD_TARGET'); }
      const node = tools.buildFormNodeComponent(op.field);
      if (!node.id || !node.fieldId || node.fieldId !== node.props.fieldId ||
        ids.has(node.fieldId) || ids.has(node.id)) { blocked('ID_COLLISION'); }
      ids.add(node.id);
      ids.add(node.fieldId);
      // The V5 service keeps props.fieldId and strips these editor defaults
      // from new nodes. Send that exact shape; compare all saved nodes strictly.
      delete node.fieldId;
      delete node.hidden;
      delete node.title;
      delete node.isLocked;
      delete node.conditionGroup;
      const list = anchor?.fields || fields;
      const index = anchor ? list.indexOf(anchor.field) + Number(op.after !== undefined) : list.length;
      list.splice(index, 0, node);
      tools.ensureComponentsMapForComponent(schema, node);
      const entry = { action: 'add', componentName: type, label, anchorFieldId: anchor?.fieldId,
        required: Boolean(op.field.required), properties: Object.keys(op.field).sort() };
      added.set(node, { entry, list });
      diff.push(entry);
      continue;
    }
    if (op?.action !== (mode === 'patch' ? 'field-props' : 'update')) { blocked('UNSUPPORTED_ACTION'); }
    const entry = editField(op, refs, tools, mode === 'patch');
    if (changed.has(entry.fieldId)) { blocked('DUPLICATE_TARGET'); }
    changed.add(entry.fieldId);
    if (entry.properties.length) { diff.push(entry); }
  }
  checkFieldLabels(originalLabels, tools.collectFieldReferences(fields, { includePresentation: true }));
  validateSchemaFormulas(schema, formulaFields(before));
  for (const [node, { entry, list }] of added) { entry.index = list.indexOf(node); }
  const addedFields = [...added.keys()].map(node => ({ fieldId: node.props.fieldId, label: tools.extractLabelText(node) }));
  return { schema, diff, semantic: digest(schema, added), addedFields };
}

module.exports = { planEdit, blocked, digest, identity };
