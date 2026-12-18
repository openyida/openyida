'use strict';

// One durable journal per frozen plan, independent of the input file's location.
// An interrupted dispatch is never eligible for another write.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');
const { acquireSeedReceiptLock } = require('./seed-receipt-lock');
const { planBatch, recheck, verify, write, validateArguments, fail, hash } = require('./data-batch-form');

function save(file, value) {
  const tmp = file + '.' + crypto.randomBytes(12).toString('hex');
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

function load(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.nlink === 1) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  } catch { /* Missing or damaged state is never an empty receipt. */ }
  fail('STATE_UNVERIFIED');
}

function paths(id) {
  const dir = path.join(os.homedir(), '.openyida', 'data-batches');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid())) {
    fail('PRIVATE_DIRECTORY_REQUIRED');
  }
  return { planFile: path.join(dir, id + '.plan.json'), receiptFile: path.join(dir, id + '.receipt.json') };
}

function summarize(plan, receipt, files, mode, sentNow = 0) {
  const counts = { ready: 0, unchanged: 0, absent: 0, pending: 0, verified: 0, reconciled: 0 };
  for (const row of receipt.rows) { counts[row.state]++; }
  return { mode, action: plan.scope.action, plan: receipt.plan, ...files, total: plan.rows.length, counts,
    sentNow, dispatched: receipt.rows.filter(row => row.sent === true).length,
    unknown: counts.pending, verified: counts.verified + counts.reconciled,
    mutationPerformed: sentNow > 0, complete: counts.pending + counts.ready === 0 };
}

function openReceipt(plan, id, files, initialize) {
  if (initialize && !fs.existsSync(files.planFile) && !fs.existsSync(files.receiptFile)) {
    save(files.planFile, plan);
    const rows = plan.rows.map(({ index, formInstId, state }) => ({ index, formInstId, state, sent: false,
      readbackVerified: false, nextStep: state === 'ready' ? 'confirm_plan' : 'none' }));
    const receipt = { plan: id, rows };
    save(files.receiptFile, { ...receipt, checksum: hash(receipt) });
    return receipt;
  }
  if (hash(load(files.planFile)) !== id) { fail('PLAN_CHANGED'); }
  const stored = load(files.receiptFile);
  if (!stored || stored.plan !== id || !Array.isArray(stored.rows) || stored.rows.length !== plan.rows.length
    || stored.checksum !== hash({ plan: id, rows: stored.rows })) { fail('STATE_UNVERIFIED'); }
  return { plan: id, rows: stored.rows };
}

async function execute(ctx, plan, receipt, files) {
  const persist = () => save(files.receiptFile, { ...receipt, checksum: hash(receipt) });
  if (!ctx.options.resume && receipt.rows.some(row => row.state === 'pending' || row.sent)
    && receipt.rows.some(row => row.state === 'pending' || row.state === 'ready')) { fail('RESUME_REQUIRED', files); }
  let sentNow = 0;
  let item;
  try {
    // Recheck the entire outstanding set before dispatching the first request.
    // During recovery reconcile ambiguous requests first, then check remaining rows.
    for (const row of receipt.rows.filter(row => row.state === 'pending')) {
      item = row;
      await verify(ctx, plan.rows[row.index], row);
      if (row.errorCode) { row.previousErrorCode = row.errorCode; delete row.errorCode; }
      Object.assign(row, { state: row.accepted ? 'verified' : 'reconciled', readbackVerified: true, nextStep: 'none' });
      persist();
    }
    const remaining = receipt.rows.filter(row => row.state === 'ready');
    // All new records share one operation grant and one runtime field map.
    const check = remaining.length && ctx.action !== 'batch-create' ? receipt.rows.filter(row => !row.readbackVerified) : [];
    for (const row of check) {
      item = row;
      await recheck(ctx, plan.rows[row.index]);
    }
    for (const row of remaining) {
      item = row;
      const expected = plan.rows[row.index];
      await recheck(ctx, expected);
      // null means a crash may have occurred on either side of dispatch.
      Object.assign(row, { state: 'pending', sent: null, nextStep: 'read_back_only' });
      delete row.errorCode;
      try { persist(); } catch (error) {
        // We know dispatch was not reached. Never report this as a sent write.
        Object.assign(row, { state: 'ready', sent: false });
        throw error;
      }
      row.sent = true;
      sentNow++;
      await write(ctx, expected, row);
      if (ctx.action === 'batch-create' && receipt.rows.some(other => other !== row && other.formInstId === row.formInstId)) {
        row.candidateIds = [row.formInstId];
        delete row.formInstId;
        fail('ID_UNVERIFIED');
      }
      persist(); // durable ID before the first readback
      await verify(ctx, expected, row);
      Object.assign(row, { state: 'verified', readbackVerified: true, nextStep: 'none' });
      persist();
    }
  } catch (error) {
    const code = error.code || 'DATA_BATCH_IO_ERROR';
    item.errorCode = code;
    item.nextStep = item.state !== 'pending' ? 'recheck_unattempted' : item.formInstId ? 'read_back_only' : 'manual_check';
    try { persist(); } catch { /* Preserve the last durable pending marker. */ }
    const summary = summarize(plan, receipt, files, 'stopped', sentNow);
    throw new CliError(t('data_batch.stopped', code), { code: 'DATA_BATCH_STOPPED', details: {
      ...summary, recordIndex: item.index, causeCode: code, nextStep: item.nextStep, retrySafe: false,
      sideEffectState: summary.unknown ? 'unknown' : summary.verified ? 'committed' : 'none',
    } });
  }
  return summarize(plan, receipt, files, ctx.options.resume ? 'resume' : 'execute', sentNow);
}

async function run(ctx) {
  const { action, appType, formUuid, identity, options } = ctx;
  if (Object.values(identity).some(value => !value)) { fail('IDENTITY_REQUIRED'); }
  let input;
  try { input = JSON.parse(fs.readFileSync(options.batch_file, 'utf8')); } catch { fail('INVALID_INPUT'); }
  const scope = { version: 1, action, appType, formUuid, formName: options.expect_form_name, identity,
    input: hash(input), resolveAliases: !!options.resolve_aliases };
  const preview = !options.plan;
  let plan;
  if (preview) {
    await ctx.prepare();
    plan = await planBatch(ctx, input, scope);
    if (!plan.rows.length) {
      return { success: true, mode: 'preview', action, total: 0, sentNow: 0, mutationPerformed: false,
        complete: true, selection: plan.selection };
    }
  }
  const id = options.plan || hash(plan);
  const files = paths(id);
  const release = acquireSeedReceiptLock(files.receiptFile + '.lock');
  try {
    if (!preview) {
      plan = load(files.planFile);
      if (!plan?.scope || hash(plan) !== id || hash(plan.scope) !== hash(scope)) { fail('PLAN_CHANGED'); }
    }
    const receipt = openReceipt(plan, id, files, preview);
    if (preview || options.status) {
      return { success: true, ...summarize(plan, receipt, files, preview ? 'preview' : 'status'),
        selection: plan.selection, sample: receipt.rows.slice(0, 3).map(({ index, formInstId, state }) =>
          ({ index, formInstId, fields: Object.keys(plan.rows[index].data || {}), state })) };
    }
    if (options.confirm_count !== String(plan.rows.length)) { fail('COUNT_MISMATCH'); }
    await ctx.prepare();
    if (ctx.contract.schemaHash !== plan.schemaHash || ctx.version !== plan.version) { fail('SCHEMA_CHANGED'); }
    return { success: true, ...await execute(ctx, plan, receipt, files) };
  } finally { release(); }
}

module.exports = { run, validateArguments };
