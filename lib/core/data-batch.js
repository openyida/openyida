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
const native = require('./data-batch-native');
const { permission, select, planBatch, recheck, verify, write, validateArguments, fail, hash } = require('./data-batch-form');

// A read can refresh the current session. Never continue a frozen plan under another principal.
function checkIdentity(ctx) {
  const { baseUrl, corpId, userId } = ctx.session;
  if (baseUrl !== ctx.identity.baseUrl || corpId !== ctx.identity.corpId || userId !== ctx.identity.userId) {
    fail('IDENTITY_CHANGED');
  }
}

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
  const counts = { failed: 0, ready: 0, unchanged: 0, absent: 0, pending: 0, verified: 0, reconciled: 0 };
  for (const row of receipt.rows) { counts[row.state]++; }
  const step = plan.matchBy && receipt.groups.some(group => !group.matches) ? 'upload' : plan.scope.action.slice(6);
  const confirmation = plan.scope.version === 2 && counts.ready && !counts.pending && !counts.failed && !counts.reconciled
    ? { step, count: counts.ready, message: t('data_batch.confirm_' + step, counts.ready) } : undefined;
  return { mode, confirmation, action: plan.scope.action, plan: receipt.plan, ...files, total: plan.rows.length, counts,
    execution: plan.scope.execution || 'per-record',
    target: { baseUrl: plan.scope.identity.baseUrl, appType: plan.scope.appType, formUuid: plan.scope.formUuid, formName: plan.scope.formName },
    matchBy: plan.matchBy, executeExpressions: plan.matchBy ? false : undefined,
    groups: receipt.groups?.map(({ indices, fields, state, matches, accepted, recordUuid, taskStatus }) =>
      ({ indices, fields, state, matches, accepted, recordUuid, taskStatus })),
    sentNow, dispatched: receipt.rows.filter(row => row.sent === true).length,
    unknown: counts.pending, verified: counts.verified,
    mutationPerformed: sentNow > 0, complete: counts.pending + counts.ready + counts.failed + counts.reconciled === 0 };
}

function openReceipt(plan, id, files, initialize) {
  if (initialize && !fs.existsSync(files.planFile) && !fs.existsSync(files.receiptFile)) {
    save(files.planFile, plan);
    const rows = plan.rows.map(({ index, formInstId, state }) => ({ index, formInstId, state, sent: false,
      readbackVerified: false, nextStep: state === 'ready' ? 'confirm_plan' : 'none' }));
    const receipt = { plan: id, rows, groups: plan.groups?.map(group => ({ ...group, state: 'ready' })) };
    save(files.receiptFile, { ...receipt, checksum: hash(receipt) });
    return receipt;
  }
  if (hash(load(files.planFile)) !== id) { fail('PLAN_CHANGED'); }
  const stored = load(files.receiptFile);
  if (!stored || stored.plan !== id || !Array.isArray(stored.rows) || stored.rows.length !== plan.rows.length
    || !!plan.groups !== !!stored.groups) { fail('STATE_UNVERIFIED'); }
  const checksum = stored.checksum;
  delete stored.checksum;
  if (checksum !== hash(stored) || plan.groups && (!Array.isArray(stored.groups)
    || hash(stored.groups.map(({ fields, indices }) => ({ fields, indices }))) !== hash(plan.groups))) {
    fail('STATE_UNVERIFIED');
  }
  return stored;
}

async function execute(ctx, plan, receipt, files) {
  const persist = () => save(files.receiptFile, { ...receipt, checksum: hash(receipt) });
  if (!ctx.options.resume && receipt.rows.some(row => row.state === 'pending' || row.sent)
    && receipt.rows.some(row => row.state === 'pending' || row.state === 'ready')) { fail('RESUME_REQUIRED', files); }
  let sentNow = 0;
  let item = {};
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
    if (remaining.length && ctx.action !== 'batch-create') { await recheckSelection(ctx, plan, receipt); }
    const check = remaining.length && ctx.action !== 'batch-create' ? receipt.rows.filter(row => !row.readbackVerified) : [];
    for (const row of check) {
      item = row;
      await recheck(ctx, plan.rows[row.index]);
    }
    for (const row of remaining) {
      item = row;
      const expected = plan.rows[row.index];
      await recheck(ctx, expected);
      checkIdentity(ctx);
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

async function recheckSelection(ctx, plan, receipt) {
  await permission(ctx);
  if (!plan.selection?.conditions) { return; }
  const input = { ...ctx.input };
  delete input.matchBy;
  const { records } = await select(ctx, input);
  // Earlier groups may no longer match after our own update or delete.
  const completed = new Set(receipt.rows.filter(row => row.readbackVerified).map(row => row.formInstId));
  const expected = plan.rows.map(row => row.formInstId).filter(id => !completed.has(id)).sort();
  const actual = records.map(row => row.formInstId).filter(id => !completed.has(id)).sort();
  if (hash(actual) !== hash(expected)) { fail('SELECTION_CHANGED'); }
}

async function executeNative(ctx, plan, receipt, files) {
  const { options } = ctx;
  const persist = () => save(files.receiptFile, { ...receipt, checksum: hash(receipt) });
  let sentNow = 0;
  const status = options.status;
  const upload = options.confirm_upload;
  const pending = receipt.groups.find(group => group.state === 'pending');
  if (!status && !options.resume && (pending || receipt.groups.some(group => group.state === 'verified')
    && receipt.rows.some(row => row.state === 'ready'))) { fail('RESUME_REQUIRED', files); }
  let current;
  try {
    if (pending) {
      current = pending;
      await native.reconcile(ctx, plan, receipt, pending);
      persist();
    }
    const ready = receipt.groups.filter(group => group.state === 'ready');
    if (!status && ready.length) {
      await recheckSelection(ctx, plan, receipt);
      for (const row of receipt.rows.filter(row => !row.readbackVerified)) {
        await recheck(ctx, plan.rows[row.index]);
      }
      if (upload) {
        for (const group of ready) { await native.verifyMatches(ctx, plan, group); }
        await native.checkLimits(ctx, ready);
        checkIdentity(ctx);
        for (const group of ready) {
          if (!group.file) {
            group.file = await native.prepareUpload(ctx, plan, group);
            persist();
          }
          group.matches = await native.checkWorkbook(ctx, plan, group, group.file);
          persist();
        }
        return summarize(plan, receipt, files, 'upload', 0);
      }
      if (plan.matchBy && ready.some(group => !group.matches)) { fail('UPLOAD_REQUIRED'); }
      if (plan.matchBy) { await native.checkLimits(ctx, ready); }
      for (const group of ready) {
        current = group;
        if (sentNow) {
          await recheckSelection(ctx, plan, receipt);
          for (const i of group.indices) { await recheck(ctx, plan.rows[i]); }
        }
        await native.preflight(ctx, plan, group);
        checkIdentity(ctx);
        group.state = 'pending';
        group.sentAt = Date.now();
        for (const i of group.indices) {
          Object.assign(receipt.rows[i], { state: 'pending', sent: null, nextStep: 'read_back_only' });
        }
        try { persist(); } catch (error) {
          group.state = 'ready';
          delete group.sentAt;
          for (const i of group.indices) {
            Object.assign(receipt.rows[i], { state: 'ready', sent: false, nextStep: 'confirm_plan' });
          }
          throw error;
        }
        sentNow++;
        for (const i of group.indices) { receipt.rows[i].sent = true; }
        await native.submit(ctx, plan, group);
        persist();
        await native.reconcile(ctx, plan, receipt, group);
        persist();
      }
    }
  } catch (error) {
    const causeCode = error.code || 'DATA_BATCH_IO_ERROR';
    if (current?.state === 'pending') {
      current.errorCode = causeCode;
      persist();
    }
    const waiting = current?.accepted && plan.matchBy &&
      ['DATA_BATCH_TASK_PENDING', 'DATA_BATCH_TASK_NOT_VISIBLE', 'DATA_BATCH_TASK_DETAILS_INCOMPLETE'].includes(causeCode);
    const summary = summarize(plan, receipt, files, status ? 'status' : waiting ? 'pending' : 'stopped', sentNow);
    if (waiting) {
      throw new CliError(t('data_batch.pending'), { code: 'DATA_BATCH_PENDING', details: {
        ...summary, causeCode, retrySafe: false, nextStep: 'read_back_only', sideEffectState: 'unknown',
      } });
    }
    const pendingResult = current?.state === 'pending' && !summary.counts.failed && !summary.counts.reconciled;
    throw new CliError(t('data_batch.stopped', causeCode), { code: 'DATA_BATCH_STOPPED', details: {
      ...summary, causeCode, retrySafe: false,
      nextStep: pendingResult ? 'read_back_only' : summary.counts.reconciled ? 'manual_check' : 'new_preview',
      sideEffectState: summary.unknown || summary.counts.reconciled ? 'unknown' : summary.verified ? 'committed' : 'none',
    } });
  }
  return summarize(plan, receipt, files, status ? 'status' : options.resume ? 'resume' : 'execute', sentNow);
}

function confirm(ctx, plan, receipt) {
  const { options, action } = ctx;
  const upload = options.confirm_upload;
  if (!upload && options.confirm_count !== String(plan.rows.length)) { fail('COUNT_MISMATCH'); }
  if (action === 'batch-create') { return; }
  const remaining = receipt.rows.filter(row => row.state === 'ready').length;
  const count = upload || (action === 'batch-delete' ? options.confirm_delete_count : options.confirm_batch_update);
  if (count !== String(remaining)) { fail('ACTION_COUNT_MISMATCH', { remaining }); }
}

async function run(ctx) {
  const { action, appType, formUuid, identity, options } = ctx;
  if (Object.values(identity).some(value => !value)) { fail('IDENTITY_REQUIRED'); }
  let input;
  try { input = JSON.parse(fs.readFileSync(options.batch_file, 'utf8')); } catch { fail('INVALID_INPUT'); }
  ctx.input = input;
  const scope = { version: 1, action, appType, formUuid, formName: options.expect_form_name, identity,
    input: hash(input), resolveAliases: !!options.resolve_aliases };
  const preview = !options.plan;
  const legacy = { ...scope };
  if (action !== 'batch-create') { Object.assign(scope, { version: 2, execution: options.execution || 'native' }); }
  let plan;
  if (preview) {
    await ctx.prepare();
    plan = await planBatch(ctx, input, scope);
    checkIdentity(ctx);
    if (!plan.rows.length) {
      return { success: true, mode: 'preview', action, total: 0, sentNow: 0, mutationPerformed: false,
        complete: true, selection: plan.selection };
    }
    if (scope.execution === 'native') {
      plan.groups = native.groupPlan(ctx, plan);
      if (plan.matchBy) {
        for (const group of plan.groups) { await native.verifyMatches(ctx, plan, group); }
      }
    }
  }
  const id = options.plan || hash(plan);
  const files = paths(id);
  const release = acquireSeedReceiptLock(files.receiptFile + '.lock');
  try {
    if (!preview) {
      plan = load(files.planFile);
      const expected = options.status && plan?.scope?.version === 1 ? legacy : scope;
      if (!plan?.scope || hash(plan) !== id || hash(plan.scope) !== hash(expected)) { fail('PLAN_CHANGED'); }
    }
    const receipt = openReceipt(plan, id, files, preview);
    if (preview || options.status && !plan.groups?.length) {
      return { success: true, ...summarize(plan, receipt, files, preview ? 'preview' : 'status'),
        selection: plan.selection, sample: receipt.rows.slice(0, 3).map(({ index, formInstId, state }) =>
          ({ index, formInstId, fields: Object.keys(plan.rows[index].data || {}), state })) };
    }
    if (!options.status) { confirm(ctx, plan, receipt); }
    await ctx.prepare();
    if (ctx.contract.schemaHash !== plan.schemaHash || ctx.version !== plan.version) { fail('SCHEMA_CHANGED'); }
    checkIdentity(ctx);
    ctx.matchBy = plan.matchBy;
    const dispatch = plan.groups ? executeNative : execute;
    return { success: true, ...await dispatch(ctx, plan, receipt, files) };
  } finally { release(); }
}

module.exports = { run, validateArguments };
