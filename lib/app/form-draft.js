'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { t } = require('../core/i18n');
const { safeParseJson } = require('../core/safe-json');
const { applyChangesToSchema } = require('./create-form');
const { readJsonInput } = require('./create-form/definition-reader');

const USAGE = 'Usage: openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile>';

/**
 * Apply compact create-form update changes to an editor snapshot without IO.
 * Returns a complete draft and the changes actually applied.
 */
function applyFormDraft(draft, changes) {
  if (!draft || draft.schemaType !== 'superform' || draft.schemaVersion !== '5.0' ||
      !Array.isArray(draft.componentsTree) || !draft.componentsTree.length ||
      !Array.isArray(draft.componentsMap) || !Array.isArray(draft.utils) ||
      Object.prototype.hasOwnProperty.call(draft, 'pages')) {
    throw new Error('Expected a native superform 5.0 draft');
  }
  if (!Array.isArray(changes) || !changes.length) {
    throw new Error('Expected a non-empty list of form changes');
  }

  const { componentsTree, componentsMap, utils, ...root } = structuredClone(draft);
  const schema = { ...root, pages: [{ componentsTree, componentsMap, utils }] };
  const applied = applyChangesToSchema(schema, structuredClone(changes), {});
  if (applied.diagnostics.length || applied.length !== changes.length) {
    throw new Error('One or more draft changes could not be applied');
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
      },
    }));
  } catch {
    throw new Error(USAGE);
  }
  const { 'draft-file': draftFiles = [], 'data-file': changeInputs = [] } = values;
  if (draftFiles.length !== 1 || changeInputs.length !== 1 ||
      !draftFiles[0].trim() || !changeInputs[0].trim()) {
    throw new Error(USAGE);
  }

  const draft = JSON.parse(fs.readFileSync(draftFiles[0], 'utf8'));
  const changes = safeParseJson(readJsonInput(changeInputs[0], {
    fs,
    path,
    error: message => { throw new Error(message); },
    missingMessage: t('create_form.changes_file_not_found'),
  }));
  return { draft, changes };
}

/** Apply the supplied draft and changes and write the candidate to stdout. */
function runFormDraft(args = []) {
  const { draft, changes } = readDraftRequest(args);
  const result = applyFormDraft(draft, changes);
  process.stdout.write(JSON.stringify(result) + '\n');
}

module.exports = { applyFormDraft, runFormDraft };
