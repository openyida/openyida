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
} = require('./create-form');
const { readJsonInput } = require('./create-form/definition-reader');
const { splitJsonPointer } = require('./create-form/schema-patch');

const USAGE = 'Usage: openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch]';
const MODES = new Set(['update', 'rule', 'validation', 'patch']);
const PAGE_KEYS = new Set(['componentsTree', 'componentsMap', 'utils']);

function isFormDraft(draft) {
  return draft?.schemaType === 'superform' && draft.schemaVersion === '5.0' &&
    Array.isArray(draft.componentsTree) && draft.componentsTree.length > 0 &&
    Array.isArray(draft.componentsMap) && Array.isArray(draft.utils) && !Object.hasOwn(draft, 'pages');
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
  return applySchemaPatchOperations(schema, mapped, { strict: true }).map((change, index) =>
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
    changes = applyChangesToSchema(schema, payload, { strictPlacement: true });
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
    ({ changes } = applyFormRules(schema, payload, { incremental: true }));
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
