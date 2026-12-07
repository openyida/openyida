'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { t } = require('../core/i18n');
const { safeParseJson } = require('../core/safe-json');
const {
  applyChangesToSchema,
  applyFormRules,
  applySchemaPatchOperations,
  applySmartValidations,
} = require('./create-form');
const { readJsonInput } = require('./create-form/definition-reader');

const USAGE = 'Usage: openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch]';
const MODES = new Set(['update', 'rule', 'validation', 'patch']);

/**
 * Apply compact create-form changes (update/rule/validation/patch) to an editor
 * snapshot without IO, reusing the online create-form transformers directly.
 */
function applyFormDraft(draft, data, { mode = 'update' } = {}) {
  if (!draft || draft.schemaType !== 'superform' || draft.schemaVersion !== '5.0' ||
      !Array.isArray(draft.componentsTree) || !draft.componentsTree.length ||
      !Array.isArray(draft.componentsMap) || !Array.isArray(draft.utils) ||
      Object.prototype.hasOwnProperty.call(draft, 'pages')) {
    throw new Error('Expected a native superform 5.0 draft');
  }
  if (!MODES.has(mode)) {
    throw new Error(`Unsupported draft mode "${mode}"`);
  }
  if (!Array.isArray(data) || !data.length) {
    throw new Error('Expected a non-empty list of form changes');
  }

  const { componentsTree, componentsMap, utils, ...root } = structuredClone(draft);
  const schema = { ...root, pages: [{ componentsTree, componentsMap, utils }] };
  const payload = structuredClone(data);
  let applied;

  if (mode === 'update') {
    applied = applyChangesToSchema(schema, payload, {});
    if (applied.diagnostics.length || applied.length !== data.length) {
      throw new Error('One or more draft changes could not be applied');
    }
  } else if (mode === 'rule') {
    applyFormRules(schema, payload);
    applied = payload;
  } else if (mode === 'validation') {
    applySmartValidations(schema, payload);
    applied = payload;
  } else {
    if (payload.some(operation => operation && (Object.hasOwn(operation, 'sourceFile') || Object.hasOwn(operation, 'compiledFile')))) {
      throw new Error('Draft patches require inline source or compiled values.');
    }
    applySchemaPatchOperations(schema, payload);
    applied = payload;
  }

  const { pages: [page], ...updatedRoot } = schema;
  return { draft: { ...updatedRoot, ...page }, changes: applied };
}

function readDraftRequest(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        'draft-file': { type: 'string', multiple: true },
        'data-file': { type: 'string', multiple: true },
        mode: { type: 'string', multiple: true },
      },
    }));
  } catch {
    throw new Error(USAGE);
  }
  const { 'draft-file': draftFiles = [], 'data-file': changeInputs = [], mode: modes = [] } = values;
  if (draftFiles.length !== 1 || changeInputs.length !== 1 || modes.length > 1 ||
      !draftFiles[0].trim() || !changeInputs[0].trim()) {
    throw new Error(USAGE);
  }
  const mode = modes[0] ? modes[0].trim() : 'update';
  if (!MODES.has(mode)) {
    throw new Error(USAGE);
  }

  const draft = JSON.parse(fs.readFileSync(draftFiles[0], 'utf8'));
  const changes = safeParseJson(readJsonInput(changeInputs[0], {
    fs,
    path,
    error: message => { throw new Error(message); },
    missingMessage: t('create_form.changes_file_not_found'),
  }));
  return { draft, changes, mode };
}

/** Apply the supplied draft and changes and write the candidate to stdout. */
function runFormDraft(args = []) {
  const { draft, changes, mode } = readDraftRequest(args);
  const result = applyFormDraft(draft, changes, { mode });
  process.stdout.write(JSON.stringify(result) + '\n');
}

module.exports = { applyFormDraft, runFormDraft };
