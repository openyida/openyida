'use strict';

// Keep operation names and scopes aligned with the versioned CLI ask API.
const policy = require('./operations.json');
const operations = Object.freeze(Object.fromEntries(policy.operations.map(item => [item.operation, item.forward_scopes])));
const discoveryParameters = Object.freeze(Object.fromEntries(policy.operations.filter(item => item.discovery_parameters).map(item => [item.operation, item.discovery_parameters])));
const confirmedActions = policy.operations.filter(item => item.requires_confirmation).map(item => item.operation);
const readActions = ['capabilities', ...policy.operations.filter(item => !item.mutating).map(item => item.operation)];
const mutatingActions = policy.operations.filter(item => item.mutating).map(item => item.operation);
const usage = 'ask <command> [options] [--json]';
const atomicUsage = 'ask <operation> [--input <file.json>|--data <json>] [--confirm] [--json]';
const conversationUsages = Object.freeze({
  question: 'ask question "<question>" --app <appType> [--session <id>] [--progress] [--json]',
  reply: 'ask reply --session <id> --interrupt <id> (--answer <text>|--approve|--reject) [--progress] [--json]',
  status: 'ask status --session <id> --run <id> [--json]',
  result: 'ask result --session <id> --run <id> [--json]',
  cancel: 'ask cancel --session <id> --run <id> [--json]',
  upload: 'ask upload --file <path> [--session <id>] [--json]',
  'report-link': 'ask report-link --resource <id> [--json]',
});
const conversationCommands = Object.freeze(Object.keys(conversationUsages));
const payloadArgs = [
  { name: 'input', type: 'file', source: 'option', builder_options: ['--input'] },
  { name: 'data', type: 'string', source: 'option', builder_options: ['--data'] },
  { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
];
const payloadConstraint = { kind: 'exactly_one', args: ['input', 'data'] };
const confirmArg = { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] };
const conversationArgs = [
  ...['app', 'session', 'run', 'interrupt', 'answer', 'resource'].map(name => ({
    name, type: 'string', source: 'option', builder_options: ['--' + name],
  })),
  { name: 'file', type: 'file', source: 'option', builder_options: ['--file'] },
  ...['approve', 'reject', 'progress'].map(name => ({
    name, type: 'boolean', source: 'option', builder_options: ['--' + name],
  })),
];
const requiredValue = name => ({ kind: 'at_least_one', args: [name, 'input', 'data'], required: true });
const conversationOptionNames = {
  question: ['app', 'session', 'progress'],
  reply: ['session', 'interrupt', 'answer', 'approve', 'reject', 'progress'],
  status: ['session', 'run'], result: ['session', 'run'], cancel: ['session', 'run'],
  upload: ['file', 'session'], 'report-link': ['resource'],
};
const conversationInvocations = conversationCommands.map(command => ({
  path: [command],
  args: [
    ...(command === 'question' ? [{ name: 'question', type: 'string', source: 'positional', position: 0 }] : []),
    ...conversationArgs.filter(arg => conversationOptionNames[command].includes(arg.name)),
    ...payloadArgs,
  ],
  constraints: [
    payloadConstraint,
    ...(command === 'question' ? [requiredValue('question'),
      { kind: 'at_least_one', args: ['app', 'session', 'input', 'data'], required: true }]
      : command === 'reply' ? [requiredValue('session'), requiredValue('interrupt'),
        { kind: 'at_least_one', args: ['answer', 'approve', 'reject', 'input', 'data'], required: true },
        { kind: 'exactly_one', args: ['approve', 'reject'] }]
        : command === 'upload' ? [requiredValue('file')]
          : command === 'report-link' ? [requiredValue('resource')]
            : [requiredValue('session'), requiredValue('run')]),
  ],
}));
const parameters = {
  args: [
    { name: 'command', type: 'string', source: 'positional', position: 0, required: true,
      enum: ['capabilities', ...Object.keys(operations), ...conversationCommands] },
    { name: 'questionOrOperation', type: 'string', source: 'positional', position: 1 },
    ...payloadArgs, confirmArg, ...conversationArgs,
  ],
  invocations: [
    { path: ['capabilities'], args: [
      { name: 'operation', type: 'string', source: 'positional', position: 0, enum: Object.keys(operations) },
      payloadArgs.find(arg => arg.name === 'json'),
    ] },
    ...Object.keys(operations).map(operation => ({
      path: [operation],
      args: [...payloadArgs, ...(confirmedActions.includes(operation) ? [{ ...confirmArg, required: true }] : [])],
      constraints: [payloadConstraint],
    })),
    ...conversationInvocations,
  ],
  usageVariants: [
    'openyida ask capabilities [operation] [--json]',
    ...Object.values(conversationUsages).map(value => 'openyida ' + value),
    'openyida ask question "<question>" --session <id> [--progress] [--json]',
    ...Object.keys(operations).map(operation => 'openyida ask ' + operation
      + ' [--input <file.json>|--data <json>]'
      + (confirmedActions.includes(operation) ? ' --confirm' : '') + ' [--json]'),
  ],
};
const manifestReadActions = [...readActions, 'status', 'result', 'report-link'];
const manifestMutatingActions = [...mutatingActions, 'question', 'reply', 'cancel', 'upload'];
const manifestConfirmedActions = [...confirmedActions, 'reply'];
const askCommand = ['ask', ['ask'], usage, 'ask.description', {
  output: 'json',
  managedRun: { scope: 'denied', reason: 'requires_cli_user_session' },
  args: parameters.args,
  examples: [
    'openyida app-list --keyword "进销存" --size 100 --json',
    'openyida ask initialize-yida-app --data \'{"app_type":"APP_ID"}\' --json',
    'openyida ask question \'客户有多少？\' --app APP_ID --progress --json',
    'openyida ask capabilities query-form-data --json',
    'openyida ask search-yida-platform-objects --data \'{"object_type":"application","query":"采购"}\' --json',
    'openyida ask prepare-action --input proposal-input.json --json',
    'openyida ask execute-action --input confirmed-proposal.json --confirm --json',
  ],
  notes: ['Conversation JSON snapshots preserve public answer, artifacts, errors, proposals and handoffs; populated snapshots override repeated events and empty defaults retain event data. Explicit errors yield a nonzero exit; status and interaction still determine completion.', 'Only question/reply accept --progress. It writes public text deltas to ordinary stderr for the existing tool output view; stdout remains the final JSON. Hosts may include stderr in the final tool result. Other commands retain their existing output.', 'Use --data for short query objects; --input remains available for long or reusable JSON. Do not create parameter files for simple queries. Uses the current CLI user session on desktop and Web. capabilities returns versioned server input schemas; scope_authorized describes internal token scopes, not business permissions. Names are fixed; there is no arbitrary URL, token or acting-identity override. Query operations may initialize application knowledge. Each invocation uses the existing CLI session against the Tianshu relay; internal tokens stay on the server. Business requests are never automatically replayed. Additive operations and parameters are checked against live capabilities before dispatch. Output retains business status, warnings, pagination, proposal data and optional ask_context with verified sources and suggested next actions; suggestions are never executed automatically; HTTP 200 does not imply success. Execute requires the exact latest proposal_id/hash and --confirm after showing reviewMarkdown and receiving explicit user confirmation. Notification and access applications also require --confirm. Unknown mutation outcomes require readback, not retries. Managed task grants are separate credentials and cannot use this command.'],
}];
module.exports = { operations, discoveryParameters, confirmedActions, readActions, mutatingActions,
  usage, atomicUsage, askCommand, parameters, payloadArgs, payloadConstraint, confirmArg,
  conversationCommands, conversationUsages, conversationInvocations,
  manifestReadActions, manifestMutatingActions, manifestConfirmedActions };
