'use strict';

const fs = require('node:fs');
const { fork } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readManagedContext } = require('../agent/managed-context');
const store = require('../auth/token-store');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

const windowMs = 30 * 60 * 1000;
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const id = value => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value) &&
  !['.', '..', '__proto__', 'constructor', 'prototype'].includes(value);
const alias = value => id(value) && /^[a-z][\w-]{0,31}$/i.test(value);
const access = value => ['allow', 'deny'].includes(value);

function check(ok, code = 'INVALID_PLAN') {
  if (!ok) { throw new CliError(t('permission_verify.failed', code), { code: 'PERMISSION_VERIFY_' + code }); }
}

function keys(obj, allowed, required = allowed) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(key => allowed.includes(key)) && required.every(key => Object.hasOwn(obj, key)));
}

function items(list, uniqueKeys) {
  check(Array.isArray(list) && list.length > 0 && list.every(item => alias(item?.name)));
  for (const key of ['name', ...uniqueKeys]) {
    check(list.every(item => id(item[key])) && new Set(list.map(item => item[key])).size === list.length);
  }
}

// 'hidden' describes native visibility. Transport policies are opt-in.
// Preserve the existing cross-channel assertions for 'plain' and 'masked'.
const dataChannels = ['pageResponse', 'listResponse', 'apiField', 'apiListField'];
function fieldExpectations(rule) {
  const simple = typeof rule === 'string';
  const display = simple ? rule : rule.display;
  const expected = { display, listDisplay: simple ? display : rule.listDisplay ?? display };
  for (const channel of dataChannels) {
    expected[channel] = simple ? (display === 'hidden' ? 'observe' : display) : rule[channel] ?? 'observe';
  }
  return expected;
}

function validateRecord(rule, markers, control, single) {
  keys(rule, ['access', 'fields', 'edit', 'operations'], ['access']);
  check(access(rule.access));
  if (rule.access === 'deny') { check(!control && Object.keys(rule).length === 1); return; }
  keys(rule.fields, Object.keys(markers));
  for (const [field, value] of Object.entries(rule.fields)) {
    if (typeof value !== 'string') {
      keys(value, ['display', 'listDisplay', ...dataChannels], ['display']);
      check(Object.values(value).every(item => typeof item === 'string'));
    }
    for (const [channel, wanted] of Object.entries(fieldExpectations(value))) {
      if (control && !single) { check(wanted === 'plain'); }
      if (dataChannels.includes(channel) && wanted === 'observe') { continue; }
      check(wanted === 'plain' || (markers[field].length >= 4 && ['hidden', 'masked'].includes(wanted)));
    }
  }
  if (Object.hasOwn(rule, 'operations')) {
    check(rule.operations && Object.keys(rule.operations).length > 0 &&
      Object.entries(rule.operations).every(([key, value]) => /^OPERATE_[A-Z_]+$/.test(key) && access(value)));
  }
  if (Object.hasOwn(rule, 'edit')) {
    keys(rule.edit, Object.keys(markers), []);
    check(rule.operations?.OPERATE_EDIT === 'allow' && Object.keys(rule.edit).length > 0 &&
      Object.values(rule.edit).every(value => ['editable', 'readonly', 'hidden'].includes(value)));
  }
}

function validate(plan, appType) {
  keys(plan, ['baseUrl', 'corpId', 'appType', 'subjects', 'control', 'forms']);
  check(id(appType) && appType.startsWith('APP_') && plan.appType === appType && id(plan.corpId));
  let url;
  try { url = new URL(plan.baseUrl); } catch { check(false); }
  check(url.protocol === 'https:' && url.origin === plan.baseUrl);
  items(plan.subjects, ['profile', 'userId']);
  const names = plan.subjects.map(subject => subject.name);
  check(names.includes(plan.control));
  for (const subject of plan.subjects) { keys(subject, ['name', 'profile', 'userId']); }
  items(plan.forms, ['formUuid']);
  for (const form of plan.forms) {
    keys(form, ['name', 'formUuid', 'records', 'expect']);
    check(form.formUuid.startsWith('FORM-'));
    items(form.records, ['formInstId']);
    keys(form.expect, names);
    const markerSet = new Set();
    for (const record of form.records) {
      keys(record, ['name', 'formInstId', 'markers']);
      check(record.formInstId.startsWith('FINST-') && record.markers && Object.keys(record.markers).length);
      for (const [key, marker] of Object.entries(record.markers)) {
        check(id(key) && !/^\d+$/.test(key) && typeof marker === 'string' && marker.trim().length >= 1 && marker.trim() === marker &&
          marker.length <= 100 && !markerSet.has(marker));
        markerSet.add(marker);
      }
    }
    for (const name of names) {
      const expectation = form.expect[name];
      keys(expectation, ['page', 'records']);
      check(access(expectation.page) && (name !== plan.control || expectation.page === 'allow'));
      keys(expectation.records, form.records.map(record => record.name));
      for (const record of form.records) {
        const rule = expectation.records[record.name];
        validateRecord(rule, record.markers, name === plan.control, names.length === 1);
        check(expectation.page === 'allow' || rule.access === 'deny');
      }
    }
  }
  return plan;
}

// A separate process pins the profile used by the HTTP header resolver. Never switch the global profile.
function collect(plan, subject) {
  return new Promise(resolve => {
    const child = fork(require.resolve('./permission-probe'), [], {
      execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, OPENYIDA_AUTH_PROFILE: subject.profile,
        OPENYIDA_AUTH_USER_ID: subject.userId, OPENYIDA_AUTH_CORP_ID: plan.corpId },
    });
    const unavailable = () => resolve({ subject: subject.name, error: 'probe_unavailable' });
    child.once('error', unavailable);
    child.once('exit', unavailable);
    child.once('message', resolve);
    child.send({ plan, subject });
  });
}

function summarize(plan, samples, { external = false, single = false, stable = true } = {}) {
  const checks = samples.flatMap(sample => sample.checks || []);
  const controls = samples.find(sample => sample.subject === plan.control);
  const versions = new Map(controls?.versions || []);
  const drift = samples.some(sample => (sample.versions || []).some(([key, value]) => versions.get(key) !== value));
  const conflict = !stable || (!single && drift);
  const missing = samples.some(sample => sample.error || !sample.checks?.length) ||
    checks.some(cell => cell.result === 'unknown');
  const failed = checks.some(cell => cell.result === 'failed');
  const opposite = channel => ['allow', 'deny'].every(value =>
    checks.some(cell => cell.channel === channel && cell.actual === value && cell.result === 'passed'));
  const covered = samples.length === plan.subjects.length && samples.length >= 2 &&
    opposite('page') && opposite('direct');
  let status = 'incomplete';
  if (failed) { status = 'failed'; }
  else if (conflict) { status = 'changed'; }
  else if (!missing && single) { status = 'sampled'; }
  else if (!missing && external) { status = 'manual_review'; }
  else if (!missing && covered) { status = 'passed'; }
  return { status, runtimeVerified: status === 'passed', remoteWrites: 0, planDigest: digest(plan),
    source: external ? 'external' : 'local', conflict, samples };
}

async function verify(plan, selected, probe = collect) {
  const control = plan.subjects.find(s => s.name === plan.control);
  const subjects = selected ? plan.subjects.filter(s => s.name === selected)
    : [control, ...plan.subjects.filter(s => s !== control)];
  check(subjects.length > 0, 'UNKNOWN_SUBJECT');
  const samples = [];
  const started = Date.now();
  for (const subject of subjects) {
    const sample = await probe(plan, subject);
    samples.push(sample);
    if (sample.error || (!selected && subject === control && sample.checks.some(c => c.result !== 'passed'))) { break; }
  }
  const single = subjects.length === 1;
  let stable = true;
  if (!single && samples.length === subjects.length && !samples.some(sample => sample.error)) {
    const after = await probe(plan, control);
    const signature = sample => digest([sample.versions, sample.checks?.map(c => [c.channel, c.actual])]);
    stable = !after.error && signature(samples[0]) === signature(after);
  }
  return summarize(plan, samples, { single, stable: stable && Date.now() - started <= windowMs });
}

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { check(false, 'INVALID_FILE'); }
}

function validCell(plan, subject, cell) {
  if (!cell) { return false; }
  if (cell.result !== 'observed') { return ['passed', 'failed', 'unknown'].includes(cell.result); }
  if (cell.expected !== 'observe' || !dataChannels.includes(cell.channel)) { return false; }
  const form = plan.forms.find(item => item.name === cell.form);
  const fields = form?.expect[subject].records[cell.record]?.fields;
  return Boolean(fields && Object.hasOwn(fields, cell.field) &&
    fieldExpectations(fields[cell.field])[cell.channel] === 'observe');
}

function compare(plan, receipts, now = Date.now()) {
  const seen = new Set();
  const samples = receipts.map(receipt => {
    check(receipt?.source === 'local' && receipt.planDigest === digest(plan) &&
      receipt.samples?.length === 1, 'INVALID_RECEIPT');
    const sample = receipt.samples[0];
    check(sample && !seen.has(sample.subject) && plan.subjects.some(s => s.name === sample.subject) &&
      Number.isSafeInteger(sample.time) && sample.time <= now && now - sample.time <= windowMs &&
      Array.isArray(sample.versions) && sample.versions.every(v => Array.isArray(v) && v.length === 2 &&
        typeof v[0] === 'string' && typeof v[1] === 'string') && Array.isArray(sample.checks) &&
      sample.checks.every(c => validCell(plan, sample.subject, c)), 'INVALID_RECEIPT');
    seen.add(sample.subject);
    return sample;
  });
  check(seen.size >= 2 && seen.size === plan.subjects.length, 'MISSING_RECEIPT');
  // Unauthenticated files may be forged. Never echo their contents or automatically pass them.
  const expected = plan.forms.flatMap(form => form.records.map(r => form.name + '/' + r.name));
  for (const sample of samples) {
    const versions = new Map(sample.versions);
    check(versions.size === sample.versions.length && sample.versions.every(([key]) => expected.includes(key)),
      'INVALID_RECEIPT');
    for (const form of plan.forms) {
      for (const record of form.records) {
        if (form.expect[sample.subject].records[record.name].access === 'allow') {
          check(versions.has(form.name + '/' + record.name), 'MISSING_VERSION');
        }
      }
    }
  }
  const result = summarize(plan, samples, { external: true });
  result.samples = samples.map(s => ({ subject: s.subject, time: s.time, cells: s.checks.length,
    observed: s.checks.filter(c => c.result === 'observed').length,
    failed: s.checks.filter(c => c.result === 'failed').length, unknown: s.checks.filter(c => c.result === 'unknown').length }));
  return result;
}

async function run(args) {
  if (!args.length || args.includes('--help')) { console.log(t('permission_verify.usage')); return; }
  check(!readManagedContext(process.env) && !store.hasEnvTokenCredential() && !store.isEnvTokenAuthMode(),
    'USER_SESSION_REQUIRED');
  const [appType, flag, file, ...options] = args.filter(arg => arg !== '--json');
  check(flag === '--plan' && file && (!options.length || options[0] === '--subject' && options.length === 2 ||
    options[0] === '--compare' && options.length >= 3), 'USAGE');
  // Live probes need distinct local profiles. Comparing saved samples does not.
  const external = require('../auth/auth-provider');
  if (options[0] !== '--compare' && external.hasAuthProvider()) { external.rejectAuthProviderOperation(); }
  const plan = validate(read(file), appType);
  const result = options[0] === '--compare' ? compare(plan, options.slice(1).map(read))
    : await verify(plan, options[1]);
  if (['incomplete', 'failed', 'changed'].includes(result.status)) {
    throw new CliError(t('permission_verify.failed', result.status),
      { code: 'PERMISSION_VERIFY_' + result.status.toUpperCase(), details: result });
  }
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = { run, validate, verify, compare, summarize, fieldExpectations };
