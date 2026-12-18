'use strict';

const fs = require('fs');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { invoke } = require('./client');
const { operations, confirmedActions, atomicUsage, conversationCommands, conversationUsages } = require('./contract');

function invalid() {
  throw new CliError(t('ask.invalid_arguments'), { code: 'INVALID_ARGUMENTS', usage: 'openyida ' + atomicUsage });
}

function parseArgs(args) {
  const positionals = [];
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('-')) { positionals.push(arg); continue; }
    if (!['--input', '--data', '--confirm', '--json'].includes(arg) || Object.hasOwn(flags, arg)) { invalid(); }
    if (['--confirm', '--json'].includes(arg)) { flags[arg] = true; continue; }
    const value = args[++index];
    if (!value || value.startsWith('--')) { invalid(); }
    flags[arg] = value;
  }
  const [operation, selectedOperation] = positionals;
  if (positionals.length > (operation === 'capabilities' ? 2 : 1) ||
    (operation !== 'capabilities' && !Object.hasOwn(operations, operation)) ||
    (selectedOperation && !Object.hasOwn(operations, selectedOperation)) ||
    (flags['--input'] && flags['--data'])) { invalid(); }
  if (operation === 'capabilities' && (flags['--input'] || flags['--data'] || flags['--confirm'])) { invalid(); }
  if (flags['--confirm'] && !confirmedActions.includes(operation)) { invalid(); }
  let payload = {};
  try {
    const input = flags['--input'] ? fs.readFileSync(flags['--input'], 'utf8') : flags['--data'];
    if (input !== undefined) { payload = JSON.parse(input); }
  } catch { invalid(); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { invalid(); }
  // Reject retired host bindings even when talking to an older server.
  if (['prepare-yida-monitor', 'get-yida-monitor-draft', 'register-yida-monitor'].includes(operation)
    && Object.hasOwn(payload, 'externalTaskId')) { invalid(); }
  // user_id is a target user only for the explicit permission lookup DTO.
  const forbidden = ['corp_id', 'corpId', 'userId', 'orgId', 'org_id', 'workspaceId', 'workspace_id',
    'access_token', 'refresh_token', 'token', 'cookie', 'headers', 'endpoint', 'base_url', 'agent_api_base_url',
    'purpose', 'requested_scopes', 'actionPolicy'];
  // These operations use scope as a business selector; token scopes remain server-owned.
  const allowsBusinessScope = ['query-subtable-data', 'get-yida-ask-initialization-status'].includes(operation);
  if (Object.keys(payload).some(key => forbidden.includes(key)
    || (key === 'user_id' && operation !== 'calc-form-permission-tool')
    || (key === 'scope' && !allowsBusinessScope))) { invalid(); }
  if (confirmedActions.includes(operation) && !flags['--confirm']) {
    throw new CliError(t('ask.confirmation_required'), { code: 'ASK_CONFIRMATION_REQUIRED' });
  }
  if (operation === 'execute-action' &&
    (Object.keys(payload).some(key => !['proposal_id', 'proposal_hash'].includes(key)) ||
      !['proposal_id', 'proposal_hash'].every(key => typeof payload[key] === 'string' && payload[key].trim()))) { invalid(); }
  return { operation, selectedOperation, payload };
}

function isFailure(result) {
  const failures = ['failed', 'error', 'unknown', 'outcome_unknown', 'conflicted', 'expired',
    'stale', 'not_found', 'unavailable', 'cancelled', 'canceled', 'denied',
    'action_not_current', 'unverified', 'succeeded_unverified', 'blocked'];
  return result.success === false || Boolean(result.error)
    || Boolean(result.execution?.errorCode && result.execution.errorCode !== 'OK')
    || [result.status, result.outcome, result.execution_status, result.execution?.status]
      .some(status => failures.includes(String(status || '').toLowerCase()));
}

async function run(args = []) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    if (conversationCommands.includes(args[0])) {
      console.log('openyida ' + conversationUsages[args[0]]);
      return false;
    }
    console.log([
      'openyida app-list --keyword <app-name> --size 100 --json',
      t('ask.app_selection_help'),
      'openyida ask initialize-yida-app --data \'{"app_type":"APP_ID"}\' --json',
      ...Object.values(conversationUsages).map(value => 'openyida ' + value),
      '',
      'openyida ' + atomicUsage,
    ].join('\n'));
    return false;
  }
  if (conversationCommands.includes(args[0])) {return require('./conversation').run(args);}
  const { operation, selectedOperation, payload } = parseArgs(args);
  if (operation === 'request-yida-use-or-app-create') { payload.confirmed = true; }
  const result = await invoke(operation, payload);
  if (selectedOperation && !result.operations.some(item => item.operation === selectedOperation)) {
    throw new CliError(t('ask.capability_unavailable'), { code: 'ASK_CAPABILITY_UNAVAILABLE', details: { operation: selectedOperation, reason: 'operation_missing', retryable: false } });
  }
  const output = selectedOperation ? { ...result, operations: result.operations.filter(item => item.operation === selectedOperation) } : result;
  console.log(JSON.stringify(output, null, 2));
  return isFailure(result);
}

module.exports = { run, parseArgs, isFailure };
