'use strict';

const LOCAL_ACTIONS = ['init', 'build', 'preview', 'guide', 'lint'];
const OPTIONAL_DIRECTORY = new Set(['capabilities', 'limits', 'current', 'modules', 'start-test', 'doctor', 'status', 'verify', 'guide', 'publish-tested', 'publish-application']);
const option = (name, type = 'string', extra = {}) => ({
  name, type, source: 'option', builder_options: ['--' + name], ...extra,
});
const OPTIONS = [
  option('expected-revision', 'integer', { min: 0 }), option('snapshot'), option('build-dir', 'file'),
  option('build-location', 'string', { choices: ['auto', 'local', 'server'], default: 'auto' }),
  option('base-version'), option('bindings', 'file'), option('schema-patches', 'file'), option('preview-id'), option('source-digest'),
  option('draft-version'), option('publish-id'), option('form-uuid'), option('canvas-node-id'),
  option('entry'), option('module-id'), option('port', 'integer', { min: 0, max: 65535, default: 0 }),
  ...['host-report', 'module-changes', 'output', 'reference-file', 'template', 'jsx-review'].map(name => option(name, 'file')),
  option('init-if-empty', 'boolean'), option('code-app', 'boolean'), option('build-id'), option('confirmation-token-file', 'file'),
  option('create-canvas', 'boolean'), option('json', 'boolean'),
];
const ACTION_OPTIONS = {
  capabilities: [], limits: [], current: [], modules: [], 'module-source': ['module-id'],
  prepare: [], 'prepare-status': [], pull: ['snapshot', 'init-if-empty'], check: [],
  push: ['expected-revision', 'module-changes'], register: ['build-dir'],
  'save-test': ['draft-version', 'publish-id'], 'publish-tested': ['draft-version', 'publish-id', 'build-id', 'confirmation-token-file'],
  'save-test-draft': ['draft-version', 'publish-id'], publish: ['draft-version', 'publish-id'],
  restore: ['snapshot', 'expected-revision'], bind: ['form-uuid', 'canvas-node-id', 'entry', 'create-canvas'],
  'start-test': ['code-app'], 'sync-test': ['expected-revision', 'module-changes'], migrate: ['template'], 'migrate-bind': ['jsx-review'],
  init: [], build: ['build-dir', 'build-location'], preview: ['build-dir', 'entry', 'port'], guide: [], lint: [],
  'app-preview': ['build-dir', 'base-version', 'bindings', 'schema-patches'], 'confirm-preview': ['preview-id', 'source-digest'],
  'save-preview': ['build-dir', 'preview-id', 'source-digest'],
  'publish-application': [],
  doctor: ['host-report', 'form-uuid'], status: ['host-report', 'form-uuid'],
  verify: ['form-uuid', 'canvas-node-id'], diff: [], sync: ['output'], 'resolve-selection': ['reference-file'],
};
const REQUIRED_OPTIONS = {
  'confirm-preview': ['preview-id', 'source-digest'],
  'save-preview': ['preview-id', 'source-digest'],
  'module-source': ['module-id'], register: ['build-dir'],
  'save-test': ['draft-version', 'publish-id'], 'publish-tested': ['draft-version', 'publish-id', 'build-id', 'confirmation-token-file'],
  'save-test-draft': ['draft-version', 'publish-id'], publish: ['draft-version', 'publish-id'],
  restore: ['snapshot'], bind: ['form-uuid', 'entry'], migrate: ['template'],
  verify: ['form-uuid', 'canvas-node-id'], sync: ['output'], 'resolve-selection': ['reference-file'],
};
const ACTIONS = Object.keys(ACTION_OPTIONS);
const VALUE_OPTIONS = OPTIONS.filter(arg => arg.type !== 'boolean').flatMap(arg => arg.builder_options);

function actionOptions(action) { return [...ACTION_OPTIONS[action], 'json']; }
function requiresDirectory(action) { return !OPTIONAL_DIRECTORY.has(action); }
function requiresLogin(action) { return ![...LOCAL_ACTIONS, 'check', 'prepare-status'].includes(action); }

function renderArgument(arg) {
  const value = arg.source === 'positional' ? '<' + (arg.choices?.join('|') || arg.name) + '>'
    : '--' + arg.name + (arg.type === 'boolean' ? '' : ' <' + arg.name + '>');
  return arg.required ? value : '[' + value + ']';
}

function getWorkspaceParameters() {
  const app = { name: 'appType', type: 'string', source: 'positional', required: true };
  const directory = { name: 'directory', type: 'file', source: 'positional' };
  const invocations = ACTIONS.map(action => ({
    path: [action],
    requires_login: requiresLogin(action),
    optionEquals: false,
    allowAdditionalPositionals: false,
    args: [
      { ...app, position: 0 },
      { ...directory, position: 1, required: requiresDirectory(action) },
      ...OPTIONS.filter(arg => actionOptions(action).includes(arg.name))
        .map(arg => ({ ...arg, required: (REQUIRED_OPTIONS[action] || []).includes(arg.name) })),
    ],
  }));
  const args = [
    { name: 'action', type: 'string', source: 'positional', position: 0, required: true, choices: [...ACTIONS] },
    { ...app, position: 1 }, { ...directory, position: 2 }, ...OPTIONS,
  ];
  return {
    usage: 'code-workspace ' + args.map(renderArgument).join(' '),
    args,
    invocations,
    usageVariants: invocations.map(({ path, args: parameters }) =>
      'openyida code-workspace ' + path[0] + ' ' + parameters.map(renderArgument).join(' ')),
  };
}

module.exports = { ACTIONS, LOCAL_ACTIONS, VALUE_OPTIONS, actionOptions, requiresDirectory, requiresLogin, getWorkspaceParameters };
