'use strict';

const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { payloadArgs, payloadConstraint, confirmArg } = require('../ask/contract');

const operations = Object.freeze({
  capabilities: 'get-yida-monitor-capabilities', prepare: 'prepare-yida-monitor',
  draft: 'get-yida-monitor-draft', register: 'register-yida-monitor',
  list: 'list-yida-monitors', get: 'get-yida-monitor', pause: 'pause-yida-monitor',
  resume: 'resume-yida-monitor', stop: 'stop-yida-monitor',
  runs: 'list-yida-monitor-runs', report: 'get-yida-monitor-report',
});
const readActions = ['capabilities', 'draft', 'list', 'get', 'runs', 'report'];
const mutatingActions = ['prepare', 'register', 'pause', 'resume', 'stop'];
const usage = 'monitor <capabilities|prepare|draft|get|list|register|pause|resume|stop|runs|report> [--data <json>|--input <file.json>] [--confirm] [--json]';
const parameters = {
  args: [
    { name: 'action', type: 'string', source: 'positional', position: 0, required: true, enum: Object.keys(operations) },
    { name: 'draftAction', type: 'string', source: 'positional', position: 1, enum: ['get'] },
    ...payloadArgs, confirmArg,
  ],
  invocations: Object.keys(operations).map(action => ({
    path: [action],
    ...(action === 'draft' ? { aliases: [['draft', 'get']] } : {}),
    args: [...payloadArgs, ...(action === 'register' ? [{ ...confirmArg, required: true }] : [])],
    constraints: [payloadConstraint],
  })),
  usageVariants: Object.keys(operations).map(action => 'openyida monitor ' + action
    + ' [--data <json>|--input <file.json>]' + (action === 'register' ? ' --confirm' : '') + ' [--json]'),
};

async function run(args = []) {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log('openyida ' + usage);
    return false;
  }
  const [action, ...rest] = args;
  if (!Object.hasOwn(operations, action)) {
    throw new CliError(t('ask.invalid_arguments'), { code: 'INVALID_ARGUMENTS', usage: 'openyida ' + usage });
  }
  const tail = action === 'draft' && rest[0] === 'get' ? rest.slice(1) : rest;
  const { run: runAsk } = require('../ask/ask');
  return runAsk([operations[action], ...tail]);
}

const monitorCommand = ['monitor', ['monitor'], usage, 'monitor.description', {
  output: 'json', managedRun: { scope: 'denied', reason: 'requires_cli_user_session' },
  args: parameters.args,
  examples: ['openyida monitor capabilities --json', 'openyida monitor register --input confirmed-monitor.json --confirm --json'],
  notes: ['Uses the current CLI user session and the fixed Tianshu relay. Omit externalTaskId to prepare and register a native YiDA monitor. Native registration activates the monitor; the existing native creation callback establishes and writes back the Qwen task association when enabled. Do not create a Qwen task first. Only pass externalTaskId for a real existing host task; this legacy registration remains paused until the host saves its association. Resume uses monitorTaskId, clientRequestId and expectedTaskVersion. Preserve request IDs for readback. User and tenant identity come from the verified token. Webhook HTTP success does not mean execution is complete. Managed task grants cannot substitute for a CLI user session.'],
}];

module.exports = { run, operations, readActions, mutatingActions, monitorCommand, parameters };
