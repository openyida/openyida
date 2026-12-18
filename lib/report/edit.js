'use strict';

const fs = require('fs');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createAuthRef, isAuthRefReady } = require('../core/yida-client');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { getReportSchema, saveReportSchema } = require('./http');
const { normalizeReportSchemaContent, prepareReportSchemaForSave, assertReportSchemaReadback } = require('./contract');
const { probeReportSchema } = require('./runtime-probe');
const { buildReportWorkbenchUrl } = require('./url');
const { planEdit, check } = require('./edit-plan');

function parseArgs(args) {
  const [appType, reportId, ...flags] = args;
  check([appType, reportId].every(value => value && !value.startsWith('-') && encodeURIComponent(value) === value
    && value !== '.' && value !== '..'), 'target');
  const options = new Map();
  for (let index = 0; index < flags.length; index++) {
    const flag = flags[index];
    check(!options.has(flag), 'duplicate_option');
    if (flag === '--json' || flag === '--dry-run') {
      options.set(flag, true);
    } else {
      const value = flags[++index];
      check(['--file', '--confirm-remove'].includes(flag) && value && !value.startsWith('-'), 'option');
      options.set(flag, value);
    }
  }
  let input;
  try {
    input = JSON.parse(fs.readFileSync(options.get('--file'), 'utf8'));
  } catch {
    check(false, 'file');
  }
  const confirmed = options.get('--confirm-remove')?.split(',') || [];
  return { target: { appType, reportId }, input, dryRun: options.has('--dry-run'), confirmed };
}

async function read(authRef, target) {
  const response = await getReportSchema(authRef, target.appType, target.reportId);
  if (!response || response.success === false || response.__needLogin || response.__csrfExpired) {
    throw new CliError(t('report_runtime.inspect_read_failed'), { code: 'REPORT_EDIT_READ_FAILED' });
  }
  return normalizeReportSchemaContent(response);
}

async function edit({ target, input, dryRun, confirmed }) {
  const { appType, reportId } = target;
  check(!confirmed.length || !require('../agent/managed-context').readManagedContext(), 'managed_remove');
  const authRef = createAuthRef();
  if (!isAuthRefReady(authRef)) {
    throw new CliError(t('report_runtime.inspect_login_required'), { code: 'NEED_LOGIN' });
  }
  const current = await read(authRef, target);
  const { schema, revision, diff, probeIds, removed } = planEdit(current, target, input);
  check((dryRun && !confirmed.length) || (confirmed.length === removed.length && removed.every(id => confirmed.includes(id))),
    'confirm_remove', undefined, { removed });
  const result = {
    success: true, operation: 'report.edit', ...target, dryRun, revision, diff, removed, probeIds,
    changed: !!diff.length, mutationPerformed: false, readbackVerified: false,
    url: buildReportWorkbenchUrl(authRef.baseUrl, appType, reportId),
  };
  if (dryRun || !diff.length) {return result;}

  const expected = prepareReportSchemaForSave(schema, { serverRevision: revision });
  let stage = 'save';
  const details = { target, revision, retrySafe: false, sideEffectState: 'unknown',
    nextStep: 'openyida report inspect ' + appType + ' ' + reportId + ' --json' };
  try {
    const saved = await saveReportSchema(authRef, appType, reportId, expected, revision,
      phase => { details.writePhase = phase; });
    if (!saved || saved.success !== true || saved.__needLogin || saved.__csrfExpired) {throw new Error('save');}
    stage = 'readback';
    details.mutationPerformed = true;
    details.sideEffectState = 'partial';
    const verified = await read(authRef, target);
    if (verified.id && verified.id !== reportId) {throw new Error('target');}
    assertReportSchemaReadback(expected, verified);
    details.savedRevision = requireSchemaServerRevision(verified);
    details.readbackVerified = true;
    stage = 'query';
    const runtime = await probeReportSchema(authRef, appType, reportId, verified, { probeIds });
    if (!runtime.runtimeQueryVerified || runtime.probes.length !== probeIds.length
      || !probeIds.every(id => runtime.probes.some(probe => probe.cid === id && probe.success))) {
      throw new Error('query');
    }
    return { ...result, mutationPerformed: true, revision: details.savedRevision,
      readbackVerified: true, runtimeQueryVerified: true };
  } catch {
    throw new CliError(t('report_runtime.edit_failed', stage), {
      code: 'REPORT_EDIT_' + stage.toUpperCase() + '_FAILED', details: { ...details, stage },
    });
  }
}

async function run(args = []) {
  const result = await edit(parseArgs(args));
  console.log(JSON.stringify(result));
  return result;
}

module.exports = { run, edit, parseArgs };
