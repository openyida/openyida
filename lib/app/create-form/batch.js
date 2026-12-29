'use strict';

const { resolveCliEntry, childIdentityConstraints, assertPreparedAuthProvider } = require('../../auth/auth-provider');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { CliError } = require('../../core/cli-error');
const { t } = require('../../core/i18n');
const { redactSensitive } = require('../../core/redact');
const { writableConfigHash, viewReadbackAction } = require('../form-view');
const { usage, hint } = require('../../core/chalk');
const { assertNoEmojiInText, assertNoEmojiInValue } = require('../../core/no-emoji-guard');
const { normalizeYidaLocale } = require('../../core/yida-i18n');
const {
  CREATE_FORM_LAYOUTS,
  CREATE_FORM_THEMES,
  CREATE_FORM_LABEL_ALIGNS,
} = require('./args');
const { FORM_NAV_ICONS, resolveFormNavIcon } = require('./nav-icon');

const BATCH_USAGE = 'openyida create-form batch <appType> <plan.json> [--concurrency 1..4] [--check] [--json]';
const BATCH_PLAN_EXAMPLE = '{"forms":[{"key":"customer","title":"客户","fieldsFile":"customer-fields.json","layout":"single","theme":"comfortable","labelAlign":"left"},{"key":"order","title":"订单","fieldsFile":"order-fields.json","dependsOn":["customer"]}]}';

function invalid(reason) {
  throw new CliError(t('create_form.batch_invalid'), { code: 'FORM_BATCH_INVALID', details: { reason } });
}

function validateStaticDefinition(form, fields) {
  try {
    assertNoEmojiInText(form.title, { artifact: `forms.${form.key}.title` });
    assertNoEmojiInValue(fields, { artifact: `forms.${form.key}.fields` });
  } catch (error) {
    invalid({
      formKey: form.key,
      errorCode: error?.code || 'OPENYIDA_ARTIFACT_EMOJI_FORBIDDEN',
      errorMsg: error?.message || String(error),
    });
  }
  if (form.icon !== undefined && !resolveFormNavIcon(form.icon, form.title, fields).icon) {
    invalid({
      formKey: form.key,
      errorCode: 'CREATE_FORM_NAV_ICON_INVALID',
      errorMsg: `Unsupported form navigation icon: ${form.icon}`,
      icon: form.icon,
      availableIconCount: FORM_NAV_ICONS.length,
    });
  }
  if (form.locale !== undefined && !normalizeYidaLocale(form.locale)) {
    invalid({
      formKey: form.key,
      errorCode: 'CREATE_FORM_INVALID_ARGUMENTS',
      errorMsg: `Unsupported locale: ${form.locale}`,
      locale: form.locale,
    });
  }
  for (const [key, values] of [
    ['layout', CREATE_FORM_LAYOUTS],
    ['theme', CREATE_FORM_THEMES],
    ['labelAlign', CREATE_FORM_LABEL_ALIGNS],
  ]) {
    if (form[key] !== undefined && !values.has(form[key])) {
      invalid({
        formKey: form.key,
        errorCode: 'CREATE_FORM_INVALID_ARGUMENTS',
        errorMsg: `Unsupported ${key}: ${form[key]}`,
        [key]: form[key],
      });
    }
  }
}

function parseArgs(args) {
  if (args.includes('--help') || args.includes('-h')) { return { help: true }; }
  const options = { concurrency: 3, check: false };
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--concurrency') {
      options.concurrency = Number(args[++i]);
      if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 4) {
        invalid(BATCH_USAGE.replace(/^openyida /, ''));
      }
    } else if (args[i] === '--check') {
      options.check = true;
    } else if (args[i] !== '--json' && args[i] !== '--quiet') {
      if (args[i].startsWith('--')) { invalid(args[i]); }
      positional.push(args[i]);
    }
  }
  if (positional.length !== 2) {
    invalid(BATCH_USAGE.replace(/^openyida /, ''));
  }
  return { ...options, appType: positional[0], file: path.resolve(positional[1]) };
}

function showHelp() {
  usage(BATCH_USAGE);
  hint('plan.json: ' + BATCH_PLAN_EXAMPLE);
  hint('fieldsFile is resolved relative to plan.json; use dependsOn and {"$form":"key","field":"label"} for dependencies.');
  hint('Run one authoritative batch. If it continues in background, do not stop it, delete its state, or fall back to create/update/resume.');
  return { success: true, help: true, usage: BATCH_USAGE };
}

// References occupy a complete JSON value; ordinary text is preserved.
function mapReferences(value, resolve) {
  if (Array.isArray(value)) { return value.map(item => mapReferences(item, resolve)); }
  if (!value || typeof value !== 'object') { return value; }
  if ('$form' in value) {
    if (typeof value.$form !== 'string' || Object.keys(value).some(key => !['$form', 'field'].includes(key)) ||
      ('field' in value && (typeof value.field !== 'string' || !value.field.trim()))) { invalid('reference'); }
    return resolve(value.$form, value.field);
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapReferences(item, resolve)]));
}

function normalizeAssociationReferences(value, appType) {
  if (Array.isArray(value)) {
    return value.map(item => normalizeAssociationReferences(item, appType));
  }
  if (!value || typeof value !== 'object') { return value; }
  const normalized = Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    normalizeAssociationReferences(item, appType),
  ]));
  const association = value.associationForm;
  if (
    value.type === 'AssociationFormField' &&
    association &&
    typeof association === 'object' &&
    !Array.isArray(association) &&
    typeof association.$form === 'string'
  ) {
    const reference = { $form: association.$form };
    const metadata = { ...normalized.associationForm };
    delete metadata.$form;
    delete metadata.field;
    normalized.associationForm = {
      ...(appType ? { appType } : {}),
      ...metadata,
      formUuid: reference,
      ...(typeof association.field === 'string' && association.field.trim() ? {
        mainFieldId: { ...reference, field: association.field },
        mainFieldLabel: association.field,
        mainComponentName: 'TextField',
      } : {}),
    };
  }
  return normalized;
}

function loadPlan(file, options = {}) {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(input.forms) || !input.forms.length) { invalid('forms'); }
  const forms = input.forms.map(form => {
    if (!form || !/^[a-zA-Z][\w-]*$/.test(form.key || '') || typeof form.title !== 'string' || !form.title.trim() ||
      (form.fields === undefined) === (form.fieldsFile === undefined) ||
      (form.dependsOn !== undefined && (!Array.isArray(form.dependsOn) || form.dependsOn.some(key => typeof key !== 'string')))) { invalid('form'); }
    if (Object.keys(form).some(key => !['key', 'title', 'fields', 'fieldsFile', 'dependsOn', 'formUuid', 'layout', 'theme', 'labelAlign', 'icon', 'locale'].includes(key))) { invalid(form.key); }
    if (form.formUuid !== undefined && (typeof form.formUuid !== 'string' || !form.formUuid.startsWith('FORM'))) { invalid(form.key); }
    for (const key of ['layout', 'theme', 'labelAlign', 'icon', 'locale']) { if (form[key] !== undefined && typeof form[key] !== 'string') { invalid(key); } }
    const rawFields = form.fieldsFile === undefined ? form.fields : JSON.parse(fs.readFileSync(path.resolve(path.dirname(file), form.fieldsFile), 'utf8'));
    const fields = normalizeAssociationReferences(rawFields, options.appType);
    validateStaticDefinition(form, fields);
    const dependencies = new Set(form.dependsOn || []);
    mapReferences(fields, key => { dependencies.add(key); return 'FORM-PRECHECK'; });
    return { ...form, fields, dependsOn: [...dependencies] };
  });
  const remaining = new Set(forms.map(form => form.key));
  if (remaining.size !== forms.length) { invalid('duplicate key'); }
  for (const form of forms) {
    if (form.dependsOn.some(key => !remaining.has(key))) { invalid(`unknown dependency: ${form.key}`); }
  }
  const groups = [];
  while (remaining.size) {
    const group = forms.filter(form => remaining.has(form.key) && form.dependsOn.every(key => !remaining.has(key))).map(form => form.key);
    if (!group.length) { invalid('cyclic dependency'); }
    groups.push(group);
    group.forEach(key => remaining.delete(key));
  }
  return { forms, groups };
}

function parseOutput(stdout) {
  const text = String(stdout || '').trim();
  try { return JSON.parse(text); } catch (_) { /* Some commands emit progress before JSON. */ }
  let output = null;
  for (const line of text.split('\n').reverse()) {
    try {
      const item = JSON.parse(line);
      if (!output) { output = item; }
      const formUuid = item.formUuid || item.details?.formUuid;
      if (output && typeof output === 'object' && formUuid && !output.formUuid) { output.formUuid = formUuid; }
    } catch (_) { /* Read the last result and preserve any earlier created ID. */ }
  }
  return output;
}

function mergeCommandOutput(stdout, stderr, failed) {
  const stdoutOutput = parseOutput(stdout);
  const stderrOutput = parseOutput(stderr);
  if (!failed) { return stdoutOutput || stderrOutput; }
  if (!stdoutOutput) { return stderrOutput; }
  if (!stderrOutput) { return stdoutOutput; }
  return { ...stdoutOutput, ...stderrOutput };
}

function expectedReadbackFields(fields) {
  const expected = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (Array.isArray(field)) {
      expected.push(...expectedReadbackFields(field));
      continue;
    }
    if (!field || typeof field !== 'object') { continue; }
    if (field.type === 'ColumnContainer') {
      expected.push(...expectedReadbackFields(field.children));
      continue;
    }
    if (['Divider', 'RichText'].includes(field.type)) { continue; }
    if (typeof field.label === 'string' && field.label.trim()) {
      expected.push({ label: field.label.trim(), componentName: field.type });
    }
  }
  return expected;
}

function readbackMatchesExpectedFields(schema, fields) {
  if (!schema || typeof schema.formUuid !== 'string' || !Array.isArray(schema.fields)) { return false; }
  const actual = schema.fields.filter(field => field && typeof field === 'object');
  return expectedReadbackFields(fields).every(expected => actual.some(field =>
    field.label === expected.label && (!expected.componentName || field.componentName === expected.componentName)
  ));
}

function readbackMismatch(formUuid, form, schema) {
  const expected = expectedReadbackFields(form.fields);
  const actual = Array.isArray(schema?.fields) ? schema.fields.map(field => ({
    label: field?.label,
    componentName: field?.componentName,
  })) : [];
  return Object.assign(new Error(`Form batch readback mismatch: ${form.key}`), {
    output: {
      success: false,
      errorCode: 'FORM_BATCH_READBACK_MISMATCH',
      errorMsg: `Created form ${form.key} did not contain all expected fields`,
      formUuid,
      details: { formKey: form.key, formUuid, expected, actual },
    },
  });
}

// Older state files kept the last error code without a pending marker.
function needsSchemaReadback(result) {
  return result.schemaReadbackPending === true || result.stage === 'saveFormSchema' || [
    'CREATE_FORM_SAVE_SCHEMA_FAILED', 'CREATE_FORM_CREATE_READBACK_MISMATCH', 'CREATE_FORM_INITIAL_VALUE_UNVERIFIED',
    'CREATE_FORM_RESUME_SCHEMA_INVALID', 'CREATE_FORM_RESUME_READBACK_MISMATCH', 'FORM_BATCH_READBACK_MISMATCH',
  ].includes(result.errorCode);
}

function schemaReadbackAction(appType, formUuid) {
  return { commandId: 'get-schema', args: { appType, formUuid },
    argv: ['get-schema', appType, formUuid, '--field-map-json'] };
}

function buildPartialFailureRecovery(results, appType) {
  const items = Object.values(results || {});
  const hasUnknownWrite = items.some(item =>
    item && (item.status === 'running' || (item.status === 'failed' && !item.formUuid))
  );
  const schemas = items.filter(item => item.schemaReadbackPending && item.formUuid);
  const views = items.filter(item => item.defaultView?.readbackVerified === false);
  if (!hasUnknownWrite && (schemas.length || views.length)) {
    return {
      recoveryAction: schemas.length ? 'verify_pending_schemas' : 'verify_pending_default_views',
      nextAction: [
        ...schemas.map(item => schemaReadbackAction(appType, item.formUuid)),
        ...views.map(item => viewReadbackAction({ appType, formUuid: item.formUuid, viewUuid: item.defaultView.viewUuid })),
      ],
    };
  }
  const recoveryAction = hasUnknownWrite
    ? 'inspect_unknown_write_then_reconcile'
    : 'rerun_unchanged_plan';
  return { recoveryAction, nextAction: recoveryAction };
}

function buildDeliveryUrls(baseUrl, appType, formUuid) {
  const normalizedBaseUrl = String(baseUrl || '').replace(/\/+$/, '');
  if (!normalizedBaseUrl || !appType || !formUuid) { return {}; }
  const appUrl = `${normalizedBaseUrl}/${appType}/workbench`;
  const formUrl = `${appUrl}/${formUuid}`;
  return { url: formUrl, formUrl, appUrl };
}

function execute(args, { execFile: execFileImpl = execFile } = {}) {
  return new Promise((resolve, reject) => {
    const flags = ['--json', '--quiet'].filter(flag => !args.includes(flag));
    execFileImpl(process.execPath, [resolveCliEntry(
      path.resolve(__dirname, '../../../bin/yida.js')), ...args, ...flags], {
      env: { ...process.env, ...childIdentityConstraints(), YIDA_QUIET: '1' }, timeout: 180000, maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      const output = mergeCommandOutput(stdout, stderr, Boolean(error));
      if (error || !output || typeof output !== 'object' || output.success === false) {
        const failure = parseOutput(stderr);
        const source = failure?.success === false ? failure : output;
        // Child errors are written to stderr. Keep only bounded, redacted
        // diagnostics and a known created ID, never Node's argv-bearing error.
        const diagnostics = Array.isArray(source?.diagnostics) ? source.diagnostics.slice(0, 20).map(item => {
          const safe = {};
          for (const key of ['code', 'path', 'message', 'suggestion']) {
            if (typeof item?.[key] === 'string') {
              let value = redactSensitive(item[key]).split(process.env.OPENYIDA_AGENT_TASK_GRANT || '\0').join('***');
              for (const match of value.matchAll(/["']([^"'\r\n]{1,128})["']\s*:/g)) {
                let diagnosticKey;
                try { diagnosticKey = JSON.parse(`"${match[1]}"`); } catch { diagnosticKey = match[1].replace(/\\/g, ''); }
                if (redactSensitive({ [diagnosticKey]: 'sensitive-value' })[diagnosticKey] !== 'sensitive-value') {
                  value = `${value.slice(0, match.index)}[REDACTED]`; break;
                }
              }
              safe[key] = value.slice(0, 512);
            }
          }
          return safe;
        }) : [];
        let message = String(source?.errorMsg || source?.error || source?.message ||
          (diagnostics.length ? diagnostics.map(item => `${item.code || ''} ${item.path || ''}: ${item.message || ''}`).join('; ') : '') || stderr || 'Missing command result');
        const grant = process.env.OPENYIDA_AGENT_TASK_GRANT;
        if (grant) { message = message.split(grant).join('***'); }
        // Diagnostics may contain embedded or incomplete JSON, not a plain
        // object. Reuse the shared sensitive-key rules, then discard the tail
        // rather than attempting to recover a possibly nested secret value.
        for (const match of message.matchAll(/["']([^"'\r\n]{1,128})["']\s*:/g)) {
          let key;
          try { key = JSON.parse(`"${match[1]}"`); } catch { key = match[1].replace(/\\/g, ''); }
          if (redactSensitive({ [key]: 'sensitive-value' })[key] !== 'sensitive-value') {
            message = `${message.slice(0, match.index)}[REDACTED]`;
            break;
          }
        }
        message = redactSensitive(message).slice(0, 2048);
        const errorCode = /^[A-Z][A-Z0-9_]{0,127}$/.test(source?.errorCode || error?.code || '')
          ? source?.errorCode || error.code : (/^[A-Z][A-Z0-9_]{0,127}$/.test(diagnostics[0]?.code || '') ? diagnostics[0].code : undefined);
        const formUuid = [source?.formUuid, source?.details?.formUuid, output?.formUuid, output?.details?.formUuid]
          .find(value => typeof value === 'string' && /^FORM[a-zA-Z0-9_-]{1,128}$/.test(value));
        const safeOutput = { success: false, errorMsg: message,
          ...(errorCode ? { errorCode } : {}), ...(formUuid ? { formUuid } : {}),
          ...(diagnostics.length ? { diagnostics } : {}) };
        if (formUuid && output?.schemaReadbackPending === true) {safeOutput.schemaReadbackPending = true;}
        if (formUuid && errorCode?.startsWith('CREATE_FORM_DEFAULT_VIEW_')) {
          // The post-create receipt may be on stdout while stderr only contains
          // the CLI error summary. Preserve its bounded recovery proof for the
          // same created resource, without copying arbitrary child details.
          const receipt = [source, parseOutput(stdout)].find(item => item?.errorCode === errorCode
            && (item.formUuid || item.details?.formUuid) === formUuid && item.details);
          if (receipt) {
            const details = receipt.details;
            const recovery = {};
            if (typeof details.mutationAccepted === 'boolean') { recovery.mutationAccepted = details.mutationAccepted; }
            if (typeof details.expectedHash === 'string' && /^[a-f0-9]{64}$/.test(details.expectedHash)) {
              recovery.expectedHash = details.expectedHash;
            }
            if (typeof details.target?.viewUuid === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(details.target.viewUuid)) {
              recovery.target = { viewUuid: details.target.viewUuid };
            }
            for (const key of ['backupPath', 'sideEffectState', 'causeCode']) {
              if (typeof details[key] === 'string') {
                recovery[key] = redactSensitive(details[key]).split(grant || '\0').join('***').slice(0, 512);
              }
            }
            safeOutput.details = recovery;
          }
        }
        reject(Object.assign(new Error(message), { output: safeOutput }));
      } else { resolve(output); }
    });
  });
}

async function schedule(forms, concurrency, results, worker, save) {
  const pending = new Set(forms.filter(form => {
    const result = results[form.key];
    return !result || result.status === 'blocked' || (result.status === 'failed' && result.formUuid);
  }).map(form => form.key));
  const active = new Map();
  const recoveryAttempted = new Set(forms.filter(form =>
    form.formUuid || (results[form.key]?.status === 'failed' && results[form.key]?.formUuid)
  ).map(form => form.key));
  try {
    while (pending.size || active.size) {
      const pendingBefore = pending.size;
      for (const form of forms) {
        if (!pending.has(form.key)) { continue; }
        const deps = form.dependsOn.map(key => results[key]?.status);
        if (form.dependsOn.some(key => !pending.has(key) && !active.has(key) && ['failed', 'running', 'blocked'].includes(results[key]?.status))) {
          results[form.key] = { status: 'blocked' }; pending.delete(form.key); save(); continue;
        }
        if (active.size >= concurrency || deps.some(status => status !== 'success')) { continue; }
        pending.delete(form.key);
        const hadKnownFormUuid = Boolean(form.formUuid || results[form.key]?.formUuid);
        if (hadKnownFormUuid) { recoveryAttempted.add(form.key); }
        results[form.key] = { ...results[form.key], status: 'running' };
        save(); // Record intent before the request; an interrupted create is never retried automatically.
        const task = Promise.resolve().then(() => worker(form)).then(output => {
          results[form.key] = { ...output, status: 'success' };
        }, error => {
          const details = error.output?.details || {};
          const knownId = results[form.key].formUuid || error.output?.formUuid || details.formUuid;
          results[form.key] = { ...results[form.key], status: 'failed', error: error.message,
            ...(error.output?.diagnostics ? { diagnostics: error.output.diagnostics } : {}),
            ...(error.output?.errorCode ? { errorCode: error.output.errorCode } : {}),
            ...(knownId ? { formUuid: knownId } : {}) };
          if (error.output?.errorCode?.startsWith('CREATE_FORM_DEFAULT_VIEW_')) {
            delete results[form.key].schemaReadbackPending;
            results[form.key].defaultView = { readbackVerified: false, mutationAccepted: details.mutationAccepted === true,
              viewUuid: details.target?.viewUuid, expectedHash: details.expectedHash, backupPath: details.backupPath,
              sideEffectState: details.sideEffectState, causeCode: details.causeCode };
          }
          if (knownId && !form.formUuid && !results[form.key].defaultView && needsSchemaReadback(results[form.key])) {
            results[form.key].schemaReadbackPending = true;
          }
          // A create may persist the form before a later schema/readback stage fails.
          // Retry that known UUID once inside the same authoritative batch so its
          // dependents remain pending and can run after conservative resume.
          if (!hadKnownFormUuid && !results[form.key].schemaReadbackPending && results[form.key].formUuid && !recoveryAttempted.has(form.key)
            && !error.output?.errorCode?.startsWith('CREATE_FORM_DEFAULT_VIEW_') && !results[form.key].defaultView?.mutationAccepted) {
            recoveryAttempted.add(form.key);
            pending.add(form.key);
          }
        }).then(() => { save(); }).finally(() => active.delete(form.key));
        active.set(form.key, task);
      }
      if (active.size) {
        await Promise.race(active.values());
      } else if (pending.size === pendingBefore && pending.size) { invalid('unresolved dependency'); }
    }
  } catch (error) {
    await Promise.allSettled(active.values());
    throw error;
  }
  return results;
}

async function run(args, dependencies = {}) {
  const options = parseArgs(args);
  if (options.help) { return showHelp(); }
  if (!options.check) { assertPreparedAuthProvider(); }
  const { forms, groups } = loadPlan(options.file, { appType: options.appType });
  const call = dependencies.execute || execute;
  // Preflight all definitions before the first remote mutation.
  await schedule(forms.map(form => ({ ...form, dependsOn: [] })), options.concurrency, {}, async form => {
    const fields = mapReferences(form.fields, (_, field) => field ? 'textField_precheck' : 'FORM-PRECHECK');
    return call(['create-form', 'validate-fields', JSON.stringify(fields), '--json']);
  }, () => {}).then(results => {
    if (Object.values(results).some(item => item.status !== 'success')) { invalid(results); }
  });
  if (options.check) {
    const output = { success: true, checked: true, groups, concurrency: options.concurrency };
    console.log(JSON.stringify(output)); return output;
  }
  const stateFile = `${options.file}.state.json`;
  const lock = `${stateFile}.lock`;
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ appType: options.appType, forms })).digest('hex');
  const fd = fs.openSync(lock, 'wx');
  const save = state => {
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  };
  try {
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { fingerprint, appType: options.appType, results: {} };
    // Invocation-local receipts: reading a completed state file must not
    // announce old writes again. Resource IDs distinguish concurrent children.
    const mutations = new Map();
    const invocationId = crypto.randomUUID();
    const recordMutation = (form, formUuid, operation) => {
      const { buildMutationReceipt } = require('../../agent/mutation-receipt');
      if (mutations.get(formUuid)?.operation === 'create_form') {return;}
      const receipt = buildMutationReceipt({ operation, appType: options.appType,
        formUuid, formName: form.title,
        eventId: `${invocationId}-${crypto.createHash('sha256').update(formUuid).digest('hex').slice(0, 16)}` });
      if (receipt) {mutations.set(formUuid, receipt);}
    };
    if (state.fingerprint !== fingerprint) { invalid('state belongs to a different plan; reconcile existing resources before preparing a new batch'); }
    const loginStatus = await call(['login', '--check-only', '--json']);
    const baseUrl = loginStatus?.base_url || loginStatus?.baseUrl || '';
    const verifyPendingViews = async () => {
      for (const item of Object.values(state.results)) {
        const view = item.defaultView;
        if (!item.formUuid || view?.readbackVerified !== false || !view.expectedHash || !view.viewUuid) {continue;}
        try {
          const inspected = await call(['form-view', 'inspect', options.appType, item.formUuid, view.viewUuid, '--json']);
          if (writableConfigHash(inspected.config) === view.expectedHash) {
            item.defaultView = { ...view, readbackVerified: true, readbackStatus: 'verified' };
            item.defaultViewVerified = true;
          }
        } catch (_) { /* Keep the accepted write pending; never replay it. */ }
      }
      save(state);
    };
    await verifyPendingViews();
    // Read back completed resources before their IDs can be used by dependent forms.
    for (const form of forms.filter(item => state.results[item.key]?.status === 'success')) {
      const item = state.results[form.key];
      const schema = await call(['get-schema', options.appType, item.formUuid, '--field-map-json']);
      if (schema.formUuid !== item.formUuid || !Array.isArray(schema.fields)) { invalid(`schema: ${form.key}`); }
      item.fields = schema.fields;
      Object.assign(item, buildDeliveryUrls(baseUrl, options.appType, item.formUuid));
    }
    const resolve = (key, field) => {
      const item = state.results[key];
      if (item?.status !== 'success') { invalid(`dependency: ${key}`); }
      if (!field) { return item.formUuid; }
      const matches = item.fields.filter(value => value.fieldId === field || value.label === field);
      if (matches.length !== 1) { invalid(`field: ${key}.${field}`); }
      return matches[0].fieldId;
    };
    await schedule(forms, options.concurrency, state.results, async form => {
      const item = state.results[form.key];
      let formUuid = form.formUuid || item.formUuid;
      if (!form.formUuid && formUuid && !item.defaultView && needsSchemaReadback(item)) {
        item.schemaReadbackPending = true;
      }
      let createdThisInvocation = false;
      let shouldResume = Boolean(!form.formUuid && formUuid && !item.defaultView);
      let delivery = { ...buildDeliveryUrls(baseUrl, options.appType, formUuid),
        ...(item.defaultView ? { defaultView: item.defaultView } : {}) };
      const resolvedFields = mapReferences(form.fields, resolve);
      if (!formUuid) {
        const argv = ['create-form', 'create', options.appType, form.title, JSON.stringify(resolvedFields), '--no-open'];
        for (const [key, option] of Object.entries({
          layout: '--layout',
          theme: '--theme',
          labelAlign: '--label-align',
          icon: '--icon',
          locale: '--locale',
        })) {
          if (form[key]) { argv.push(option, form[key]); }
        }
        try {
          const created = await call(argv);
          if (typeof created.formUuid !== 'string' || !created.formUuid.startsWith('FORM')) { invalid(`create result: ${form.key}`); }
          formUuid = created.formUuid;
          createdThisInvocation = true;
          // The child already saved the schema. A stale field map must not
          // authorize another save, including on a later batch invocation.
          if (!created.defaultView?.mutationAccepted) {item.schemaReadbackPending = true;}
          if (created.success === true && created.mutationPerformed !== false) {
            recordMutation(form, formUuid, 'create_form');
          }
          delivery = {
            ...buildDeliveryUrls(baseUrl, options.appType, formUuid),
            ...(created.url ? { url: created.url } : {}),
            ...(created.formUrl ? { formUrl: created.formUrl } : {}),
            ...(created.appUrl ? { appUrl: created.appUrl } : {}),
            ...(created.defaultView ? { defaultView: created.defaultView } : {}),
          };
        } catch (error) {
          const createdFormUuid = error.output?.formUuid || error.output?.details?.formUuid;
          if (typeof createdFormUuid !== 'string' || !createdFormUuid.startsWith('FORM')) {
            throw error;
          }
          formUuid = createdFormUuid;
          createdThisInvocation = true;
          if (error.output?.errorCode?.startsWith('CREATE_FORM_DEFAULT_VIEW_')) {
            const details = error.output.details || {};
            if (!details.mutationAccepted || !details.expectedHash || !details.target?.viewUuid) {throw error;}
            // The form exists and the view write was acknowledged. Verify fields
            // below, let dependent forms progress, and only reread this view.
            delivery = { ...buildDeliveryUrls(baseUrl, options.appType, formUuid), defaultView: {
              viewUuid: details.target.viewUuid, readbackVerified: false, mutationAccepted: true,
              expectedHash: details.expectedHash, backupPath: details.backupPath,
              causeCode: details.causeCode, readbackStatus: details.readbackStatus,
            } };
          } else {
            shouldResume = true;
            const code = error.output?.errorCode;
            if (needsSchemaReadback(error.output)) {
              item.originalErrorCode = code || 'CREATE_FORM_POST_CREATE_FAILED';
              if (error.output.errorMsg) {item.originalError = error.output.errorMsg;}
              item.schemaReadbackPending = true;
            }
          }
        }
      }
      item.formUuid = formUuid;
      if (delivery.defaultView?.mutationAccepted) {item.defaultView = delivery.defaultView;}
      save(state);
      const resume = async () => {
        const resumeOutput = await call(['create-form', 'resume', options.appType, formUuid, JSON.stringify(resolvedFields),
          ...(item.schemaReadbackPending ? ['--require-saved-schema'] : []), '--json']);
        delivery = {
          ...buildDeliveryUrls(baseUrl, options.appType, formUuid),
          ...(resumeOutput.url ? { url: resumeOutput.url } : {}),
          ...(resumeOutput.formUrl ? { formUrl: resumeOutput.formUrl } : {}),
          ...(resumeOutput.appUrl ? { appUrl: resumeOutput.appUrl } : {}),
          ...(resumeOutput.defaultView ? { defaultView: resumeOutput.defaultView } : {}),
        };
        if (resumeOutput.addedFieldCount > 0 || resumeOutput.recoveredBlankShell === true
          || resumeOutput.defaultView?.mutationAccepted === true || resumeOutput.defaultView?.changed === true) {
          recordMutation(form, formUuid, 'update_form');
        }
      };
      if (shouldResume) {await resume();}
      let schema = await call(['get-schema', options.appType, formUuid, '--field-map-json']);
      if (!readbackMatchesExpectedFields(schema, resolvedFields) && !shouldResume && !form.formUuid
        && !delivery.defaultView && !item.defaultView) {
        await resume();
        schema = await call(['get-schema', options.appType, formUuid, '--field-map-json']);
      }
      if (schema.formUuid !== formUuid || !readbackMatchesExpectedFields(schema, resolvedFields)) {
        throw readbackMismatch(formUuid, { ...form, fields: resolvedFields }, schema);
      }
      // A created form remains a new resource when only its default-view
      // readback was delayed. Schema verification confirms this receipt;
      // later read-only recovery of an old state must not announce it again.
      if (createdThisInvocation) {recordMutation(form, formUuid, 'create_form');}
      return { formUuid, fields: schema.fields, ...delivery, schemaVerified: true,
        ...(item.originalErrorCode ? { originalErrorCode: item.originalErrorCode } : {}),
        ...(delivery.defaultView ? { defaultViewConfigured: delivery.defaultView.mutationAccepted === true || delivery.defaultView.readbackVerified === true,
          defaultViewVerified: delivery.defaultView.readbackVerified === true } : {}) };
    }, () => save(state));
    await verifyPendingViews();
    const success = Object.values(state.results).every(item => item.status === 'success' && item.defaultView?.readbackVerified !== false);
    const output = {
      success,
      groups,
      stateFile,
      results: state.results,
      mutations: [...mutations.values()],
      ...((baseUrl && options.appType) ? { appUrl: `${String(baseUrl).replace(/\/+$/, '')}/${options.appType}/workbench` } : {}),
    };
    if (!success) {
      output.errorCode = 'FORM_BATCH_PARTIAL_FAILURE';
      Object.assign(output, buildPartialFailureRecovery(state.results, options.appType));
    }
    console.log(JSON.stringify(output));
    if (!output.success) { process.exitCode = 1; }
    return output;
  } finally {
    fs.closeSync(fd); fs.unlinkSync(lock);
  }
}

module.exports = {
  run,
  parseArgs,
  loadPlan,
  mapReferences,
  normalizeAssociationReferences,
  schedule,
  parseOutput,
  mergeCommandOutput,
  execute,
  expectedReadbackFields,
  readbackMatchesExpectedFields,
  buildPartialFailureRecovery,
  schemaReadbackAction,
  buildDeliveryUrls,
  validateStaticDefinition,
};
