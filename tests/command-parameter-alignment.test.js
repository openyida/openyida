'use strict';

const fs = require('fs');
const path = require('path');
const { flattenCommandManifest, buildCommandManifest } = require('../lib/core/command-manifest');
const { DATA_COMMAND_PATHS } = require('../lib/core/command-usages');
const { validateSkillCommandReferences, validateManagedCommandPaths, validateCommandArguments,
  validateParameterDeclarations, validateDeclaredUsages, validateSkillCommandExamples } = require('../scripts/lib/command-alignment');
const { validateDeclaredCommandPaths } = require('../scripts/lib/command-alignment');
const { getSupportedDataCommandPaths } = require('../lib/core/query-data');
const { assertManagedInvocation } = require('../lib/agent/managed-run');

const entries = flattenCommandManifest();
const entry = id => entries.find(command => command.id === id);
const args = (id, tokens) => validateCommandArguments(entry(id), tokens);

test.each(['bash', 'text'])('checks the import theme prerequisite in %s command blocks', language => {
  const block = command => '```' + language + '\n' + command + '\n```';
  expect(validateSkillCommandExamples(block('openyida import ./application.json --json'), entries))
    .toContain('import: missing theme-mode');
  expect(validateSkillCommandExamples(block('openyida import ./application.json --theme-mode modern --json'), entries))
    .toEqual([]);
});

test('flow draft metadata retains file, outline and stdin modes without inventing a JSON flag', () => {
  const draft = entry('process.draft');
  expect(draft).toMatchObject({ requiresLogin: false, output: 'json', managedRun: { scope: 'local' } });
  expect(draft.args.flatMap(arg => arg.builder_options)).toEqual([
    '--draft-file', '--data-file', '--kind', '--app-type', '--selected', '--outline', '--index', '--inspect', '--output', '--summary-only',
  ]);
  expect(draft.args.find(arg => arg.name === 'outline')).toMatchObject({ type: 'boolean', default: false });
  expect(draft.usageVariants).toHaveLength(3);
  expect(args('process.draft', [])).toEqual([]);
  expect(args('process.draft', ['--draft-file', 'canvas.json', '--kind', 'logic_flow', '--outline',
    '--app-type', 'APP', '--selected', 'node-1,node-2'])).toEqual([]);
  expect(args('process.draft', ['--draft-file', 'canvas.json', '--kind', 'approval_flow',
    '--data-file', 'changes.json', '--output', 'candidate.json', '--summary-only'])).toEqual([]);
  expect(args('process.draft', ['--index'])).toEqual([]);
  expect(args('process.draft', ['--inspect', 'lookup,notice'])).toEqual([]);
  expect(args('process.draft', ['--json'])).toContain('process.draft: unknown option --json');
  expect(args('process.draft', ['--selected'])).toContain('process.draft: missing value for --selected');
});

test.each(['bash', 'text'])('validates executable examples in %s blocks', language => {
  const content = '```' + language + '\nopenyida code-workspace build APP ./workspace --build-where server\n```';
  expect(validateSkillCommandExamples(content, entries))
    .toContain('code-workspace: unknown option --build-where');
  expect(validateSkillCommandExamples('```' + language + '\nopenyida process draft --kind logic_flow --typo\n```', entries))
    .toContain('process.draft: unknown option --typo');
});

test.each([
  ['limits', 'APP'], ['current', 'APP'], ['modules', 'APP'],
  ['module-source', 'APP', './module', '--module-id', 'a'.repeat(32)],
  ['prepare', 'APP', './workspace'], ['prepare-status', 'APP', './workspace'],
  ['pull', 'APP', './workspace', '--snapshot', 'snapshot'], ['check', 'APP', './workspace'],
  ['push', 'APP', './workspace', '--expected-revision', '0', '--module-changes', 'modules.json'],
  ['register', 'APP', './workspace', '--build-dir', './build'],
  ['save-test-draft', 'APP', './workspace', '--draft-version', 'DRAFT', '--publish-id', 'stable-id'],
  ['publish', 'APP', './workspace', '--draft-version', 'DRAFT', '--publish-id', 'stable-id'],
  ['restore', 'APP', './workspace', '--snapshot', 'snapshot'],
  ['bind', 'APP', './workspace', '--form-uuid', 'FORM-page', '--entry', 'home', '--create-canvas'],
  ['start-test', 'APP'], ['migrate', 'APP', './workspace', '--template', './template'],
  ['migrate-bind', 'APP', './workspace', '--jsx-review', './review.json'],
  ['init', 'APP', './workspace'], ['build', 'APP', './workspace', '--build-dir', './build'],
  ['preview', 'APP', './workspace', '--entry', 'home', '--port', '0'],
  ['guide', 'APP'], ['lint', 'APP', './workspace'],
  ['doctor', 'APP', '--host-report', './host.json'], ['status', 'APP'],
  ['verify', 'APP', '--form-uuid', 'FORM-page', '--canvas-node-id', 'canvas'],
  ['diff', 'APP', './workspace'], ['sync', 'APP', './workspace', '--output', './merged'],
  ['resolve-selection', 'APP', './workspace', '--reference-file', './selection.json'],
].map(tokens => [tokens]))('workspace invocation %j matches the actual parser and manifest', tokens => {
  expect(args('code-workspace', [...tokens, '--json'])).toEqual([]);
  expect(require('../lib/code-workspace').parseArgs([...tokens, '--json'])).toMatchObject({ action: tokens[0], appType: 'APP' });
});

test.each([
  ['build', 'APP'], ['register', 'APP', './workspace'], ['publish', 'APP', './workspace'],
  ['bind', 'APP', './workspace', '--form-uuid', 'FORM-page'],
  ['verify', 'APP', '--form-uuid', 'FORM-page'], ['sync', 'APP', './workspace'],
  ['resolve-selection', 'APP', './workspace'], ['migrate', 'APP', './workspace'],
  ['build', 'APP', './workspace', '--snapshot', 'snapshot'],
  ['limits', 'APP', '--build-dir', './build'],
  ['check', 'APP', './workspace', 'extra-directory'],
  ['build', 'APP', './workspace', '--build-dir=./build'],
  ['future-action', 'APP'],
].map(tokens => [tokens]))('invalid workspace invocation %j is rejected before execution', tokens => {
  expect(args('code-workspace', tokens).length).toBeGreaterThan(0);
  expect(() => require('../lib/code-workspace').parseArgs(tokens)).toThrow();
});

test('workspace action declarations cover the real CLI and managed policies', () => {
  const { ACTIONS } = require('../lib/code-workspace/cli-contract');
  expect(validateDeclaredCommandPaths(entry('code-workspace'), ACTIONS)).toEqual([]);
  expect(validateManagedCommandPaths(entry('code-workspace'), ACTIONS)).toEqual([]);
  expect(validateDeclaredUsages(entry('code-workspace'))).toEqual([]);
  expect(entry('code-workspace').invocations.find(item => item.path[0] === 'build').requires_login).toBe(false);
  expect(entry('code-workspace').invocations.find(item => item.path[0] === 'publish').requires_login).toBe(true);
});

test('all structured Skill examples are checked, including JSON samples and workspace gates', () => {
  const valid = '```bash\nopenyida --version\nopenyida sample yida-app fast-theme --style-id app-simple --primary-color "#1677ff" --json\n```';
  expect(validateSkillCommandExamples(valid, entries)).toEqual([]);
  expect(validateSkillCommandExamples('```bash\nopenyida sample yida-app fast-theme --typo\n```', entries))
    .toContain('sample: unknown option --typo');
  expect(validateSkillCommandExamples('```bash\nopenyida code-workspace register APP ./workspace\n```', entries))
    .toContain('code-workspace: missing build-dir');
  expect(validateSkillCommandExamples('```bash\nopenyida missing-command APP\n```', entries))
    .toContain('unknown command missing-command');
  expect(args('import', [])).toContain('import: missing file');
  expect(args('import', ['./application.json', '新应用'])).toContain('import: missing theme-mode');
  expect(args('import', ['./application.json', '新应用', '--theme-mode', 'modern'])).toEqual([]);
  expect(args('import', ['./application.json', '新应用', '--theme-mode', 'modern', '--json'])).toEqual([]);
  expect(args('import', ['./application.json', '--theme-mode', 'legacy'])).toEqual([]);
});

test.each([
  ['--list', '--json'],
  ['yida-code-workspace', 'analysis-card', '--output', 'card.jsx', '--json'],
  ['yida-app', 'fast-theme-input', '--output', 'theme-input.json', '--json'],
])('sample JSON invocation %j stays aligned after merging theme and workspace features', (...tokens) => {
  expect(args('sample', tokens)).toEqual([]);
  const usages = entry('sample').usageVariants;
  expect(usages.some(usage => usage.includes('--list') && usage.includes('--json'))).toBe(true);
  expect(usages.some(usage => usage.includes('fast-theme-input') && usage.includes('--json'))).toBe(true);
});

test('Skill command IDs resolve to existing manifest entries and stale IDs fail the same validator', () => {
  const index = require('../yida-skills/skills-index.json');
  expect(validateSkillCommandReferences(index, entries)).toEqual([]);
  const invalid = { skills: [{ name: 'integration', command_ids: ['integration.log-detail'] }] };
  expect(validateSkillCommandReferences(invalid, entries)).toEqual([expect.stringContaining('integration.log-detail')]);
});

test('managed data paths contain only implemented actions and a reintroduced get subform is rejected', () => {
  const implemented = getSupportedDataCommandPaths();
  expect([...DATA_COMMAND_PATHS].sort()).toEqual([...implemented].sort());
  expect(validateDeclaredCommandPaths(entry('data'), implemented)).toEqual([]);
  expect(validateDeclaredCommandPaths(entry('data'), implemented.filter(path => path !== 'query form')))
    .toEqual([expect.stringContaining('has no CLI implementation')]);
  expect(validateManagedCommandPaths(entry('data'), implemented)).toEqual([]);
  const invalid = structuredClone(entry('data'));
  invalid.managedRun.actions.get.actions.subform = { scope: 'app', appPosition: 2 };
  expect(validateManagedCommandPaths(invalid, DATA_COMMAND_PATHS)).toEqual([expect.stringContaining('get subform')]);
  const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND',
    OPENYIDA_AGENT_CORP_ID: 'corp', OPENYIDA_AGENT_USER_ID: 'user', OPENYIDA_AGENT_RUN_ID: 'run',
    OPENYIDA_AGENT_ATTEMPT_ID: 'attempt', OPENYIDA_AGENT_BASE_URL: 'https://fixture.invalid',
    OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48) };
  expect(() => assertManagedInvocation('data', ['get', 'subform', 'APP_BOUND'], { env }))
    .toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
  expect(assertManagedInvocation('data', ['query', 'subform', 'APP_BOUND', 'FORM_target',
    '--inst-id', 'FINST_target', '--table-field-id', 'tableField_1'], { env })).toMatchObject({ appType: 'APP_BOUND' });
});

test('query and get have different required instance and form parameters', () => {
  expect(args('data', ['query', 'form', 'APP', 'FORM'])).toEqual([]);
  expect(args('data', ['query', 'form', 'APP', 'FORM', '--all', '--page', '2', '--size', '2', '--max-pages', '3', '--ids-only', '--json']))
    .toEqual([]);
  expect(args('data', ['get', 'form', 'APP'])).toContain('data: missing instId');
  expect(args('data', ['get', 'form', 'APP', '--inst-id', 'FINST'])).toEqual([]);
  expect(args('data', ['get', 'form', 'APP', '--inst-id', 'FINST', '--quiet'])).toEqual([]);
  expect(args('data', ['--help'])).toEqual([]);
  expect(args('data', ['query', 'subform', 'APP', 'FORM', '--inst-id', 'FINST']))
    .toContain('data: missing tableFieldId');
  expect(args('data', ['get', 'subform', 'APP'])).toContain('data: unknown subcommand');
});

test('write payload choices and identity/confirmation gates are declared per operation', () => {
  const create = ['create', 'form', 'APP', 'FORM', '--expect-form-name', '客户', '--expect-form-type', 'receipt'];
  expect(args('data', create)).toContain('data: exactly_one of dataJson, dataFile');
  expect(args('data', [...create, '--data-json', '{}'])).toEqual([]);
  expect(args('data', [...create, '--data-json', '{}', '--data-file', 'data.json']))
    .toContain('data: exactly_one of dataJson, dataFile');
  expect(args('data', ['delete', 'form', 'APP', 'FORM', '--inst-id', 'FINST',
    '--expect-form-name', '客户', '--expect-form-type', 'receipt'])).toContain('data: missing confirm');
  expect(args('data', ['seed', 'form', 'APP', 'FORM', '--expect-form-name', '客户', '--records-file', 'records.json']))
    .toEqual([]);
});

test('i18n config nesting, partial settings, locale text, bindings and aliases retain their real shapes', () => {
  expect(args('i18n', ['config', 'get', 'APP'])).toEqual([]);
  expect(args('i18n', ['config', 'APP_BOUND'])).toEqual([]);
  expect(entry('i18n').invocations.find(item => item.path.join(' ') === 'config').args[0].pattern).toBe('^APP_');
  expect(args('i18n', ['config', 'set', 'APP', '--default', 'en_US'])).toEqual([]);
  expect(args('i18n', ['upsert', 'APP', 'welcome', '--en-US', 'Welcome'])).toEqual([]);
  expect(args('i18n', ['set', 'APP', 'welcome', '--ext-custom', 'Hello'])).toEqual([]);
  expect(args('i18n', ['upsert', 'APP', 'welcome'])).toContain('i18n: at_least_one of localeText');
  expect(args('i18n', ['bind', 'APP', '--form-uuid', 'FORM', '--keys', 'welcome'])).toEqual([]);
  expect(args('i18n', ['bind', 'APP', 'FORM', '--keys', 'welcome'])).toEqual([]);
  expect(args('i18n', ['get', 'APP'])).toContain('i18n: missing i18nKey');
  expect(args('i18n', ['delete', 'APP', 'welcome'])).toContain('i18n: missing confirm');
});

test('report and schema required inputs are exposed in JSON metadata without hiding them in ellipses', () => {
  const manifest = buildCommandManifest();
  for (const id of ['create-report', 'append-chart', 'verify-short-url', 'save-share-config', 'get-schema', 'i18n']) {
    expect(manifest.commands.find(item => item.id === id).args.length).toBeGreaterThan(0);
  }
  expect(args('create-report', ['APP', '报表'])).toContain('create-report: missing configJsonOrFile');
  expect(args('append-chart', ['APP', 'REPORT'])).toContain('append-chart: missing chartsJsonOrFile');
  expect(args('get-schema', ['APP'])).toContain('get-schema: at_least_one of formUuid, all, resolveForms');
  expect(args('get-schema', ['APP', '--all', '--analysis-json', '--concurrency', '5'])).toEqual([]);
  expect(args('get-schema', ['APP', 'FORM', '--field-map-json'])).toEqual([]);
});

test('validation rejects a usage missing a required config and a constraint referencing an undeclared parameter', () => {
  const invalidUsage = { ...entry('create-report'), usage: 'create-report <appType> "<name>"' };
  expect(validateDeclaredUsages(invalidUsage)).toEqual([expect.stringContaining('missing configJsonOrFile')]);
  const invalidConstraint = { ...entry('create-report'), constraints: [{ kind: 'at_least_one', args: ['missingOption'] }] };
  expect(validateParameterDeclarations(invalidConstraint)).toEqual([expect.stringContaining('unknown argument missingOption')]);
});

test('Skill example checks catch unsupported options and write gates without stripping actual JSON arrays', () => {
  const invalid = '```bash\nopenyida save-share-config <appType> <formUuid> --hide-nav --internal\n```';
  expect(validateSkillCommandExamples(invalid, entries, ['save-share-config']))
    .toEqual(expect.arrayContaining([expect.stringContaining('unknown option --hide-nav')]));
  const missingGate = '```bash\nopenyida data delete form APP FORM --inst-id FINST\n```';
  expect(validateSkillCommandExamples(missingGate, entries, ['data']))
    .toEqual(expect.arrayContaining([expect.stringContaining('missing confirm')]));
  const valid = '```bash\nopenyida data create form APP FORM --data-json \'{"items":[1,2]}\' --expect-form-name 客户 --expect-form-type receipt\n```';
  expect(validateSkillCommandExamples(valid, entries, ['data'])).toEqual([]);
});

test('report and Schema metadata accept inputs consumed by the actual parsers', () => {
  const create = ['APP', '业务报表', 'config.json'];
  const append = ['APP', 'REPORT', 'charts.json'];
  expect(args('create-report', create)).toEqual([]);
  expect(require('../lib/report/index').parseArgs(create)).toMatchObject({ chartsJsonOrFile: 'config.json' });
  expect(args('append-chart', append)).toEqual([]);
  expect(require('../lib/report/append').parseArgs(append)).toMatchObject({ chartsJsonOrFile: 'charts.json' });
  const schema = ['APP', '--all', '--parallel', '5', '--retry', '2', '--analysis-json'];
  expect(args('get-schema', schema)).toEqual([]);
  expect(require('../lib/app/get-schema').parseArgs(schema)).toMatchObject({ all: true, concurrency: 5, retries: 2, analysisJson: true });
  const resolveForms = [{ formUuid: 'FORM-EXAMPLE', fields: ['金额'] }];
  const targetedSchema = ['APP', '--resolve-forms', JSON.stringify(resolveForms)];
  expect(args('get-schema', targetedSchema)).toEqual([]);
  expect(require('../lib/app/get-schema').parseArgs(targetedSchema)).toMatchObject({ resolveForms });
});

test('the dashboard share/navigation examples pass the actual parsers without network calls', () => {
  const source = fs.readFileSync(path.join(__dirname, '../yida-skills/skills/yida-dashboard/references/interaction-patterns.md'), 'utf8');
  const section = source.split('### 5.1 ')[1].split('### 5.2 ')[0];
  const { parseCommandLine } = require('../lib/core/batch');
  const values = { appType: 'APP', formUuid: 'FORM', '/o/path|/s/path': '/s/team', 'y|n': 'n', 当前页面标题: '业务看板' };
  const commands = section.split('\n').filter(line => line.startsWith('openyida '))
    .map(line => parseCommandLine(line.replace(/<([^>]+)>/g, (_, name) => values[name] || name)));
  const share = require('../lib/page-config/save-share-config');
  const verify = require('../lib/page-config/verify-short-url');
  const update = require('../lib/app/update-form-config');
  for (const [command, ...tokens] of commands) {
    const id = tokens.shift();
    expect(command).toBe('openyida');
    if (id === 'save-share-config') {
      expect(args(id, tokens)).toEqual([]);
      expect(share.validateParams(share.parseArgs(tokens))).toBe(true);
    } else if (id === 'verify-short-url') {
      expect(args(id, tokens)).toEqual([]);
      const parsed = verify.parseArgs(tokens);
      expect(verify.validateUrl(parsed.url, parsed.urlType)).toBe(true);
    } else if (id === 'update-form-config') {
      expect(update.parseArgs(tokens)).toMatchObject({ isRenderNav: 'false', title: '业务看板' });
    }
  }
  expect(args('save-share-config', ['APP', 'FORM', '--hide-nav', '--internal']))
    .toEqual(expect.arrayContaining([expect.stringContaining('unknown option --hide-nav')]));
});
