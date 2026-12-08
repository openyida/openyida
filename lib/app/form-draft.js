'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { t } = require('../core/i18n');
const { CliError } = require('../core/cli-error');
const { safeParseJson } = require('../core/safe-json');
const {
  applyChangesToSchema,
  applyFormRules,
  applySchemaPatchOperations,
  applySmartValidations,
  extractLabelText,
  findFormContainer,
  getFieldIdFromComponent,
} = require('./create-form');
const { readJsonInput } = require('./create-form/definition-reader');
const { splitJsonPointer } = require('./create-form/schema-patch');
const { readDesignerDraftContext, writeDraftFile } = require('../core/designer-draft');
const { normalizeLabel } = require('./schema-field-resolution');

const USAGE = [
  'Usage: openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch] [--output <file>]',
  '       openyida create-form draft [--draft-file <canvas.json>] --index',
  '       openyida create-form draft [--draft-file <canvas.json>] --inspect <fieldIds>',
].join('\n');
const MODES = new Set(['update', 'rule', 'validation', 'patch']);
const PAGE_KEYS = new Set(['componentsTree', 'componentsMap', 'utils']);
const DRAFT_NODE_CONFIG_KEYS = [
  'behavior', 'required', 'disabled', 'readOnly', 'mode', 'valueType', 'validationType',
  'format', 'precision', 'min', 'max', 'step', 'minLength', 'maxLength', 'rows',
  'layout', 'columnGap', 'rowGap', 'mobileRowGap', 'display', 'showTitle', 'colorType',
  'type', 'dataSourceType', 'showSearch', 'filterLocal',
];
const VALIDATION_CONFIG_KEYS = ['type', 'minLength', 'maxLength', 'minValue', 'maxValue'];

function isFormDraft(draft) {
  return draft?.schemaType === 'superform' && draft.schemaVersion === '5.0' &&
    Array.isArray(draft.componentsTree) && draft.componentsTree.length > 0 &&
    Array.isArray(draft.componentsMap) && Array.isArray(draft.utils) && !Object.hasOwn(draft, 'pages');
}

function draftChildren(node) {
  return Array.isArray(node?.children)
    ? node.children.filter(child => typeof child?.componentName === 'string')
    : [];
}

function describeDraftNode(node) {
  const fieldId = getFieldIdFromComponent(node);
  const label = extractLabelText(node) || normalizeLabel(node.props?.label || node.props?.title || node.title);
  return {
    ...(typeof node.id === 'string' && node.id ? { id: node.id } : {}),
    ...(typeof fieldId === 'string' && fieldId ? { fieldId } : {}),
    componentName: node.componentName,
    ...(typeof label === 'string' && label ? { label } : {}),
  };
}

function indexDraftNode(node) {
  const children = draftChildren(node).map(indexDraftNode);
  return { ...describeDraftNode(node), ...(children.length ? { children } : {}) };
}

function isScalar(value) {
  return ['string', 'number', 'boolean'].includes(typeof value);
}

function scalarProps(source, keys) {
  return Object.fromEntries(keys.filter(key => isScalar(source?.[key])).map(key => [key, source[key]]));
}

function draftOption(option) {
  const value = isScalar(option) ? option : option?.value;
  const label = normalizeLabel(option?.text || option?.label, value);
  return {
    ...(isScalar(value) ? { value } : {}),
    ...(label ? { label } : {}),
    ...scalarProps(option, ['disable', 'defaultChecked']),
  };
}

function draftValidation(rule) {
  if (typeof rule === 'string') {
    return { type: rule };
  }
  const message = normalizeLabel(rule?.message);
  // Custom and remote validators can embed scripts or request configuration.
  return {
    ...scalarProps(rule, VALIDATION_CONFIG_KEYS),
    ...(message ? { message } : {}),
  };
}

function draftNodeConfig(node) {
  const props = node.props || {};
  const config = scalarProps(props, DRAFT_NODE_CONFIG_KEYS);
  for (const key of ['condition', 'hidden', 'isLocked']) {
    if (typeof node[key] === 'boolean') {
      config[key] = node[key];
    }
  }
  for (const key of ['placeholder', 'description', 'tips']) {
    const label = normalizeLabel(props[key]);
    if (label) {
      config[key] = label;
    }
  }
  if (Array.isArray(props.visibility)) {
    config.visibility = props.visibility.filter(value => typeof value === 'string');
  }
  if (Array.isArray(props.validation)) {
    config.validation = props.validation.filter(Boolean).map(draftValidation);
  }
  const hasRemoteDataSource = Boolean(props.dataSourceType === 'remote' || props.remoteDataSource || props.searchConfig?.url ||
    props.dataSource?.url || props.dataSource?.searchConfig?.url ||
    props.defaultDataSource?.url || props.defaultDataSource?.searchConfig?.url);
  if (hasRemoteDataSource) {
    config.hasRemoteDataSource = true;
  } else if (Array.isArray(props.dataSource) && (!props.dataSourceType || props.dataSourceType === 'custom')) {
    config.options = props.dataSource.map(draftOption);
  }
  const eventBindings = {};
  for (const [event, value] of Object.entries(props)) {
    if (!/^on[A-Z]/.test(event)) {
      continue;
    }
    const refs = value?.type === 'actionRef' ? [value] : value?.events;
    if (Array.isArray(refs)) {
      const actions = refs.filter(ref => ref?.type === 'actionRef').map(ref => ref.id || ref.name)
        .filter(id => typeof id === 'string' && id);
      if (actions.length) {
        eventBindings[event] = actions;
      }
    }
  }
  if (Object.keys(eventBindings).length) {
    config.eventBindings = eventBindings;
  }
  return config;
}

function inspectDraftNodes(nodes, requestedIds) {
  const matches = new Map();
  const requested = new Set(requestedIds);

  function visit(node, parentId) {
    const identity = describeDraftNode(node);
    const { id, fieldId } = identity;
    for (const key of new Set([id, fieldId])) {
      if (requested.has(key)) {
        matches.set(key, matches.has(key) ? null : { node, identity, parentId });
      }
    }
    for (const child of draftChildren(node)) {
      visit(child, id || fieldId);
    }
  }

  nodes.forEach(node => visit(node));
  const inspection = { kind: 'form', fields: [], missingIds: [], ambiguousIds: [] };
  const reported = new Set();
  for (const id of requested) {
    const match = matches.get(id);
    if (match === undefined) {
      inspection.missingIds.push(id);
    } else if (match === null) {
      inspection.ambiguousIds.push(id);
    } else if (!reported.has(match.node)) {
      const { node, identity, parentId } = match;
      reported.add(node);
      const childIds = draftChildren(node).map(child => child.id || getFieldIdFromComponent(child))
        .filter(id => typeof id === 'string' && id);
      inspection.fields.push({
        ...identity,
        ...(parentId ? { parentId } : {}),
        ...(childIds.length ? { childIds } : {}),
        config: draftNodeConfig(node),
      });
    }
  }
  return inspection;
}

function applyDraftPatch(schema, operations) {
  const mapped = operations.map(operation => {
    if (Object.hasOwn(operation, 'sourceFile') || Object.hasOwn(operation, 'compiledFile')) {
      throw new Error('Draft patches require inline source or compiled values.');
    }
    if (operation.action && operation.op && operation.action !== operation.op) {
      throw new Error('Draft patch action and op must match.');
    }
    if (!operation.path) {
      return operation;
    }
    const [root, page, pageKey] = splitJsonPointer(operation.path);
    if (root === 'pages' && (page !== '0' || !PAGE_KEYS.has(pageKey))) {
      throw new Error('Draft patch must target a canvas property: ' + operation.path);
    }
    return PAGE_KEYS.has(root) ? { ...operation, path: '/pages/0' + operation.path } : operation;
  });
  return applySchemaPatchOperations(schema, mapped).map((change, index) =>
    change.path === undefined ? change : { ...change, path: operations[index].path });
}

/**
 * Apply compact create-form changes (update/rule/validation/patch) to an editor
 * snapshot without IO, reusing the online create-form transformers directly.
 */
function applyFormDraft(draft, data, { mode = 'update' } = {}) {
  if (!isFormDraft(draft)) {
    throw new Error('Expected a native superform 5.0 draft');
  }
  if (!MODES.has(mode)) {
    throw new Error(`Unsupported draft mode "${mode}"`);
  }
  if (!Array.isArray(data) || !data.length) {
    throw new Error('Expected a non-empty list of form changes');
  }
  if (data.some(change => !change || typeof change !== 'object' || Array.isArray(change))) {
    throw new Error('Each form change must be an object');
  }

  const { componentsTree, componentsMap, utils, ...root } = structuredClone(draft);
  const schema = { ...root, pages: [{ componentsTree, componentsMap, utils }] };
  const payload = structuredClone(data);
  let changes;
  let skippedChanges;

  if (mode === 'update') {
    changes = applyChangesToSchema(schema, payload);
    if (changes.diagnostics.length) {
      throw new CliError(t('create_form.field_resolution_failed'), {
        code: 'CREATE_FORM_FIELD_RESOLUTION_FAILED',
        details: { stage: 'preflight', retrySafe: true, sideEffectState: 'not_started',
          mutationPerformed: false, diagnostics: changes.diagnostics },
      });
    }
    if (changes.length !== data.length) {
      throw new Error('One or more draft changes could not be applied');
    }
    changes = changes.slice();
  } else if (mode === 'rule') {
    ({ rules: changes } = applyFormRules(schema, payload));
  } else if (mode === 'validation') {
    ({ appliedRules: changes, skippedRules: skippedChanges } = applySmartValidations(schema, payload));
  } else {
    changes = applyDraftPatch(schema, payload);
  }

  const { pages: [page], ...updatedRoot } = schema;
  const candidate = { ...updatedRoot, ...page };
  if (!isFormDraft(candidate)) {
    throw new Error('Patch result is not a native superform 5.0 draft');
  }
  return {
    draft: candidate,
    changes,
    ...(skippedChanges?.length ? { skippedChanges } : {}),
  };
}

function readDraftRequest(args, env = process.env) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        'draft-file': { type: 'string', multiple: true },
        'data-file': { type: 'string', multiple: true },
        mode: { type: 'string', multiple: true },
        output: { type: 'string', multiple: true },
        index: { type: 'boolean', multiple: true },
        inspect: { type: 'string', multiple: true },
      },
    }));
  } catch {
    throw new Error(USAGE);
  }
  const {
    'draft-file': draftFiles = [],
    'data-file': changeInputs = [],
    mode: modes = [],
    output: outputs = [],
    index: indexes = [],
    inspect: inspections = [],
  } = values;
  // 设计器草稿模式下，宿主声明的草稿文件同时作为默认输入和输出，多次调用持续完善同一个候选。
  const designer = readDesignerDraftContext(env);
  if (designer && designer.kind !== 'form') {
    throw new Error(`Designer draft mode is editing a ${designer.kind}; use "openyida process draft" instead.`);
  }
  const draftFile = draftFiles.length ? draftFiles : (designer ? [designer.draftFile] : []);
  if (draftFile.length !== 1 || !draftFile[0].trim()) {
    throw new Error(USAGE);
  }
  const readModes = indexes.length + inspections.length;
  if (readModes) {
    const inspectIds = inspections.length ? inspections[0].split(',').map(id => id.trim()) : [];
    if (readModes !== 1 || changeInputs.length || modes.length || outputs.length || inspectIds.includes('')) {
      throw new Error(USAGE);
    }
    return {
      draft: JSON.parse(fs.readFileSync(draftFile[0], 'utf8')),
      operation: indexes.length ? 'index' : 'inspect',
      inspectIds,
    };
  }
  const outputFile = outputs.length ? outputs : (designer ? [designer.draftFile] : []);
  if (changeInputs.length !== 1 || modes.length > 1 || outputFile.length > 1 ||
      !changeInputs[0].trim() || (outputFile.length && !outputFile[0].trim())) {
    throw new Error(USAGE);
  }
  const mode = modes[0] ? modes[0].trim() : 'update';
  if (!MODES.has(mode)) {
    throw new Error(USAGE);
  }

  const draft = JSON.parse(fs.readFileSync(draftFile[0], 'utf8'));
  const changes = safeParseJson(readJsonInput(changeInputs[0], {
    fs,
    path,
    error: message => { throw new Error(message); },
    missingMessage: t('create_form.changes_file_not_found'),
  }));
  return { draft, changes, mode, output: outputFile[0] || null };
}

/**
 * Apply the supplied draft and changes. Without --output the full candidate is
 * written to stdout; with --output it is saved to that file and stdout carries
 * only the change summary, keeping large Schemas out of agent context.
 */
function runFormDraft(args = [], { env = process.env } = {}) {
  const { draft, changes, mode, output, operation, inspectIds } = readDraftRequest(args, env);
  if (operation) {
    const root = draft?.componentsTree?.[0];
    const container = isFormDraft(draft) && root ? findFormContainer(root) : null;
    if (!container) {
      throw new Error('Expected a native superform 5.0 draft');
    }
    const fields = draftChildren(container);
    const result = operation === 'index'
      ? { ok: true, index: { kind: 'form', fields: fields.map(indexDraftNode) } }
      : { ok: true, inspection: inspectDraftNodes(fields, inspectIds) };
    process.stdout.write(JSON.stringify(result) + '\n');
    return;
  }
  const result = applyFormDraft(draft, changes, { mode });
  if (!output) {
    process.stdout.write(JSON.stringify(result) + '\n');
    return;
  }
  const { draft: candidate, ...summary } = result;
  const written = writeDraftFile(output, candidate);
  process.stdout.write(JSON.stringify({ ...summary, output: written }) + '\n');
}

module.exports = { applyFormDraft, runFormDraft };
