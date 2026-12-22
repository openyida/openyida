'use strict';

const fs = require('node:fs');
const { readManagedContext } = require('../agent/managed-context');
const { createAuthRef } = require('../core/yida-client');
const { changeApprover } = require('./change-approver');
const { invalid } = require('./services/process-edit-plan');

const USAGE = 'process edit <appType> <formUuid> [--patch-file <path>] (--dry-run | --save --expect <hash> | --publish <draftId> --expect <hash>) [--json]';

function parseArgs([appType, formUuid, ...args]) {
  const flags = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (flags.has(key)) { invalid('duplicate_option'); }
    if (['--patch-file', '--publish', '--expect'].includes(key)) {
      const value = args[++i];
      if (!value || value.startsWith('-')) { invalid('missing_argument'); }
      flags.set(key, value);
    } else if (['--save', '--dry-run', '--json'].includes(key)) {
      flags.set(key, true);
    } else { invalid('unknown_option'); }
  }
  const modes = ['--save', '--publish', '--dry-run'].filter(flag => flags.has(flag));
  const expect = flags.get('--expect');
  const draftId = flags.get('--publish');
  const file = flags.get('--patch-file');
  if (!/^APP_[A-Za-z0-9_-]+$/.test(appType || '') || !/^FORM[-_][A-Za-z0-9_-]+$/.test(formUuid || '')
    || modes.length !== 1 || (flags.has('--dry-run') ? expect !== undefined : !file || !/^[a-f0-9]{64}$/.test(expect || ''))
    || (draftId && !/^[1-9]\d*$/.test(draftId))) { invalid(USAGE); }
  if (readManagedContext()) { invalid('local_interactive_profile_required'); }
  let patch = [];
  if (file) {
    try { patch = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { invalid('invalid_patch_file'); }
    if (!Array.isArray(patch) || !patch.length) { invalid('nonempty_patch_array_required'); }
  }
  return { appType, formUuid, patch, expect, draftId, action: flags.has('--save') ? 'save' : draftId ? 'publish' : undefined };
}

async function run(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log('openyida ' + USAGE);
    return;
  }
  const input = parseArgs(args);
  const result = await changeApprover(createAuthRef(), input);
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { run, parseArgs };
