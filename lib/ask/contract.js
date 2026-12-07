'use strict';

// Keep operation names and scopes aligned with the versioned CLI ask API.
const policy = require('./operations.json');
const operations = Object.freeze(Object.fromEntries(policy.operations.map(item => [item.operation, item.forward_scopes])));
const discoveryParameters = Object.freeze(Object.fromEntries(policy.operations.filter(item => item.discovery_parameters).map(item => [item.operation, item.discovery_parameters])));
const confirmedActions = policy.operations.filter(item => item.requires_confirmation).map(item => item.operation);
const readActions = ['capabilities', ...policy.operations.filter(item => !item.mutating).map(item => item.operation)];
const mutatingActions = policy.operations.filter(item => item.mutating).map(item => item.operation);
const usage = 'ask <capabilities [operation]|operation> [--input <file.json>|--data <json>] [--confirm] [--json]';
const askCommand = ['ask', ['ask'], usage, 'ask.description', {
  output: 'json',
  managedRun: { scope: 'denied', reason: 'requires_cli_user_session' },
  args: [
    { name: 'operation', type: 'string', source: 'positional', position: 0, required: true },
    { name: 'input', type: 'file', source: 'option', builder_options: ['--input'] },
    { name: 'data', type: 'string', source: 'option', builder_options: ['--data'] },
    { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] },
    { name: 'progress', type: 'boolean', source: 'option', builder_options: ['--progress'] },
    { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
  ],
  examples: [
    'openyida app-list --keyword "进销存" --size 100 --json',
    'openyida ask initialize-yida-app --data \'{"app_type":"APP_ID"}\' --json',
    'openyida ask question \'客户有多少？\' --app APP_ID --progress --json',
    'openyida ask capabilities query-form-data --json',
    'openyida ask search-yida-platform-objects --data \'{"object_type":"application","query":"采购"}\' --json',
    'openyida ask prepare-action --input proposal-input.json --json',
    'openyida ask execute-action --input confirmed-proposal.json --confirm --json',
  ],
  notes: ['Only question/reply accept --progress. It writes public text deltas to ordinary stderr for the existing tool output view; stdout remains the final JSON. Hosts may include stderr in the final tool result. Other commands retain their existing output.', 'Use --data for short query objects; --input remains available for long or reusable JSON. Do not create parameter files for simple queries. Uses the current CLI user session on desktop and Web. capabilities returns versioned server input schemas; scope_authorized describes internal token scopes, not business permissions. Names are fixed; there is no arbitrary URL, token or acting-identity override. Query operations may initialize application knowledge. Each invocation uses the existing CLI session against the Tianshu relay; internal tokens stay on the server. Business requests are never automatically replayed. Additive operations and parameters are checked against live capabilities before dispatch. Output retains business status, warnings, pagination, proposal data and optional ask_context with verified sources and suggested next actions; suggestions are never executed automatically; HTTP 200 does not imply success. Execute requires the exact latest proposal_id/hash and --confirm after showing reviewMarkdown and receiving explicit user confirmation. Notification and access applications also require --confirm. Unknown mutation outcomes require readback, not retries. Managed task grants are separate credentials and cannot use this command.'],
}];
module.exports = { operations, discoveryParameters, confirmedActions, readActions, mutatingActions, usage, askCommand };
