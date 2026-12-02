'use strict';

const fs = require('fs');
const path = require('path');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { buildApiPath } = require('./create-form/api-path');
const { readFormMode } = require('./services/form-mode-service');
const { fetchAllPermitPackages } = require('../permission/permit-package-service');
const { savePermitPackage } = require('../permission/save-permission');
const { digest, planMigration } = require('./form-layout-migration');

function fail(code, details) {
  throw new CliError(t('form_layout_upgrade.failed', code), { code, details });
}

function parseArgs(args) {
  const result = { action: args[0], appType: args[1], formUuid: args[2] };
  if (args.includes('--help') || args.includes('-h')) { return { help: true }; }
  if (!['prepare', 'apply'].includes(result.action) ||
      ![result.appType, result.formUuid].every(v => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v))) {
    fail('FORM_LAYOUT_USAGE');
  }
  const options = { '--output-dir': 'outputDir', '--plan': 'planFile', '--plan-hash': 'planHash', '--divider-type': 'dividerType' };
  for (let i = 3; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--confirm' || arg === '--json') { result[arg.slice(2)] = true; }
    else if (options[arg] && args[i + 1] && !args[i + 1].startsWith('-') && !result[options[arg]]) {
      result[options[arg]] = args[++i];
    } else { fail('FORM_LAYOUT_USAGE'); }
  }
  if (!result.outputDir || (result.action === 'prepare' && (result.confirm || result.planFile || result.planHash)) ||
      (result.action === 'apply' && (!result.confirm || !result.planFile || !result.planHash || result.dividerType))) {
    fail('FORM_LAYOUT_CONFIRMATION_REQUIRED');
  }
  return result;
}

const json = value => typeof value === 'string' ? JSON.parse(value) : value;
function stableSchema(schema) {
  const copy = { ...schema };
  for (const key of ['gmtModified', 'serverRevision', 'version']) { delete copy[key]; }
  return copy;
}
const stablePackage = pkg => Object.fromEntries(['packageUuid', 'packageType', 'packageName', 'description',
  'roleData', 'dataPermit', 'operatePermit', 'customButtonPermit', 'fieldPermit', 'viewData'].map(key => {
  const value = pkg[key];
  return [key, typeof value === 'string' && /^[{[]/.test(value) ? json(value) : value ?? null];
}));

async function readSnapshot(authRef, appType, formUuid) {
  const client = createYidaClient({ authRef });
  const response = await client.get(buildApiPath(appType, 'getFormSchema', { prefix: '_view', namespace: 'alibaba' }),
    { formUuid, schemaVersion: 'V5' });
  if (response?.success !== true) { fail('FORM_LAYOUT_SCHEMA_READ_FAILED'); }
  const schema = json(response.content);
  if (!Array.isArray(schema?.pages) || !schema.pages.some(page => page.id === formUuid) ||
      (response.formUuid && response.formUuid !== formUuid) || (response.appType && response.appType !== appType)) {
    fail('FORM_LAYOUT_TARGET_UNVERIFIED');
  }
  const revision = response.gmtModified ?? response.serverRevision ?? schema.gmtModified ?? schema.serverRevision ?? schema.version ?? response.version;
  if (revision === undefined || revision === null || String(revision).trim() === '') { fail('FORM_LAYOUT_REVISION_REQUIRED'); }
  const mode = await readFormMode(authRef, { appType, formUuid });
  const packages = [];
  for (const packageType of ['view', 'start']) {
    const listed = await fetchAllPermitPackages(appType, formUuid, authRef, { packageType, requireCompleteShape: true });
    if (listed.complete !== true) { fail('FORM_LAYOUT_PERMISSIONS_INCOMPLETE'); }
    packages.push(...listed.packages);
  }
  packages.sort((a, b) => `${a.packageType}:${a.packageUuid}`.localeCompare(`${b.packageType}:${b.packageUuid}`));
  if (packages.some(pkg => !pkg.packageUuid) || new Set(packages.map(pkg => pkg.packageUuid)).size !== packages.length) {
    fail('FORM_LAYOUT_PERMISSION_ID_INVALID');
  }
  return { appType, formUuid, baseUrl: authRef.baseUrl, corpId: authRef.corpId, userId: authRef.userId,
    revision, formMode: mode.mode === 'receipt' ? 'form' : mode.mode, binding: mode, schema, packages };
}

function snapshotHash(snapshot) {
  return digest({ ...snapshot, schema: stableSchema(snapshot.schema), packages: snapshot.packages.map(stablePackage) });
}

function makePlan(snapshot, dividerType) {
  const candidate = planMigration(snapshot, dividerType);
  candidate.packages.forEach((pkg, index) => {
    if (digest(stablePackage(pkg)) === digest(stablePackage(snapshot.packages[index]))) { return; }
    // The existing save API rewrites these dimensions. Refuse incomplete/defaulted inputs.
    if (pkg.roleDataComplete === false || ['roleData', 'dataPermit', 'operatePermit', 'customButtonPermit', 'viewData', 'description', 'packageName']
      .some(key => pkg[key] === undefined || pkg[key] === null)) {
      candidate.blockers.push({ code: 'PERMISSION_PACKAGE_INCOMPLETE', packageUuid: pkg.packageUuid });
    }
  });
  candidate.canApply = candidate.blockers.length === 0;
  const plan = { format: 'openyida.form-layout-upgrade@1', snapshot, candidate, snapshotHash: snapshotHash(snapshot) };
  return { ...plan, planHash: digest(plan) };
}

function newDirectory(outputDir) {
  const dir = path.resolve(outputDir);
  fs.mkdirSync(dir, { recursive: false, mode: 0o700 });
  return dir;
}
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });

async function execute(params, authRef = createAuthRef()) {
  if (params.action === 'prepare') {
    const snapshot = await readSnapshot(authRef, params.appType, params.formUuid);
    const plan = makePlan(snapshot, params.dividerType);
    const dir = newDirectory(params.outputDir);
    const planFile = path.join(dir, 'plan.json');
    write(planFile, plan);
    return { success: true, stage: 'prepared', canApply: plan.candidate.canApply, remoteWrites: 0,
      planFile, planHash: plan.planHash, groups: plan.candidate.groups.map(({ original: _original, ...group }) => group),
      blockers: plan.candidate.blockers, permissionChanges: plan.candidate.packages.filter((pkg, i) =>
        digest(stablePackage(pkg)) !== digest(stablePackage(snapshot.packages[i]))).map(pkg => ({ packageUuid: pkg.packageUuid, packageType: pkg.packageType })),
      runtimeVerified: false };
  }
  if (!params.confirm || !params.planHash) { fail('FORM_LAYOUT_CONFIRMATION_REQUIRED'); }
  const plan = json(fs.readFileSync(path.resolve(params.planFile), 'utf8'));
  if (plan.format !== 'openyida.form-layout-upgrade@1' || !plan.snapshot) { fail('FORM_LAYOUT_PLAN_INVALID'); }
  const rebuilt = makePlan(plan.snapshot, plan.candidate?.dividerType);
  if (rebuilt.planHash !== params.planHash || digest(plan) !== digest(rebuilt)) { fail('FORM_LAYOUT_PLAN_CHANGED'); }
  if (plan.snapshot.appType !== params.appType || plan.snapshot.formUuid !== params.formUuid ||
      plan.snapshot.corpId !== authRef.corpId || !authRef.corpId || plan.snapshot.baseUrl !== authRef.baseUrl ||
      plan.snapshot.userId !== authRef.userId || !authRef.userId) { fail('FORM_LAYOUT_TARGET_UNVERIFIED'); }
  if (!rebuilt.candidate.canApply) { fail('FORM_LAYOUT_BLOCKED', { blockers: rebuilt.candidate.blockers }); }
  const current = await readSnapshot(authRef, params.appType, params.formUuid);
  if (snapshotHash(current) !== plan.snapshotHash) { fail('FORM_LAYOUT_REMOTE_CHANGED'); }
  const dir = newDirectory(params.outputDir);
  const journalFile = path.join(dir, 'journal.json');
  const journal = { appType: params.appType, formUuid: params.formUuid, planHash: plan.planHash,
    status: 'prepared', attempted: null, verified: [], runtimeVerified: false };
  // Atomic local replacement preserves the previous journal if writing fails.
  const persist = () => {
    const temp = path.join(dir, 'journal.tmp');
    fs.writeFileSync(temp, JSON.stringify(journal, null, 2), { mode: 0o600 });
    fs.renameSync(temp, journalFile);
  };
  write(path.join(dir, 'before.json'), current);
  persist();
  const expected = json(JSON.stringify(current));
  try {
    // Tighten descendant permissions before removing their protecting container.
    for (const [index, pkg] of rebuilt.candidate.packages.entries()) {
      if (digest(stablePackage(pkg)) === digest(stablePackage(expected.packages[index]))) { continue; }
      if (snapshotHash(await readSnapshot(authRef, params.appType, params.formUuid)) !== snapshotHash(expected)) {
        fail('FORM_LAYOUT_REMOTE_CHANGED');
      }
      journal.attempted = { kind: 'permission', packageUuid: pkg.packageUuid }; persist();
      const result = await savePermitPackage(params.appType, params.formUuid, pkg, null, authRef, { oneShot: true });
      if (result?.success !== true) { fail('FORM_LAYOUT_PERMISSION_SAVE_UNVERIFIED'); }
      const after = await readSnapshot(authRef, params.appType, params.formUuid);
      expected.packages[index] = pkg;
      if (snapshotHash(after) !== snapshotHash(expected)) { fail('FORM_LAYOUT_PERMISSION_READBACK_MISMATCH'); }
      journal.verified.push(journal.attempted); journal.attempted = null; persist();
    }
    if (rebuilt.candidate.groups.length) {
      const beforeSave = await readSnapshot(authRef, params.appType, params.formUuid);
      if (snapshotHash(beforeSave) !== snapshotHash(expected)) { fail('FORM_LAYOUT_REMOTE_CHANGED'); }
      journal.attempted = { kind: 'schema' }; persist();
      const result = await createYidaClient({ authRef }).postFormOnce(buildApiPath(params.appType, 'saveFormSchema', { prefix: '_view' }),
        auth => ({ _csrf_token: auth.csrfToken, appType: params.appType, formUuid: params.formUuid,
          content: JSON.stringify(rebuilt.candidate.schema), schemaVersion: 'V5', prefix: '_view', gmtModified: beforeSave.revision }),
        { referer: `${authRef.baseUrl}/alibaba/web/${params.appType}/design/pageDesigner?formUuid=${params.formUuid}` });
      if (result?.success !== true) { fail('FORM_LAYOUT_SCHEMA_SAVE_UNVERIFIED'); }
      expected.schema = rebuilt.candidate.schema;
      const after = await readSnapshot(authRef, params.appType, params.formUuid);
      // Schema revisions move on successful save; all other state must match exactly.
      expected.revision = after.revision;
      if (snapshotHash(after) !== snapshotHash(expected)) { fail('FORM_LAYOUT_SCHEMA_READBACK_MISMATCH'); }
      write(path.join(dir, 'after.json'), after);
      journal.verified.push(journal.attempted); journal.attempted = null;
    }
    journal.status = 'configuration-verified'; persist();
  } catch (error) {
    journal.status = 'incomplete'; journal.errorCode = error.code || 'FORM_LAYOUT_FAILED'; persist();
    fail(journal.errorCode, { journalFile, attempted: journal.attempted, verified: journal.verified,
      partial: journal.verified.length > 0, retrySafe: false, recommendedRecovery: 'Inspect current schema and permissions before preparing a new plan.' });
  }
  return { success: true, changed: journal.verified.length > 0, stage: journal.status, journalFile,
    readbackVerified: true, runtimeVerified: false, groupsReplaced: rebuilt.candidate.groups.length };
}

async function run(args) {
  const params = parseArgs(args);
  if (params.help) { console.log(t('form_layout_upgrade.usage')); return; }
  const result = await execute(params);
  console.log(JSON.stringify(result));
  return result;
}

module.exports = { run, parseArgs, execute, readSnapshot, makePlan, snapshotHash, stablePackage };
