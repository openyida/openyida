'use strict';

const { flattenCommandManifest } = require('../lib/core/command-manifest');
const { validateCommandArguments, validateDeclaredCommandPaths, validateSkillCommandExamples } = require('../scripts/lib/command-alignment');
const { operations, conversationCommands } = require('../lib/ask/contract');
const { operations: monitorOperations } = require('../lib/monitor/monitor');
const { parse } = require('../lib/ask/conversation');

const entries = Object.fromEntries(flattenCommandManifest().map(entry => [entry.id, entry]));

test('merged documentation validates workspace, ask and monitor contracts together', () => {
  const { PARAMETER_CONTRACT_IDS } = require('../lib/core/command-usages');
  const content = '```bash\n' + [
    'openyida code-workspace status APP_example --progress',
    'openyida ask status --session s --run r --progress',
    'openyida monitor prepare --data "{}" --confirm',
    'openyida --version',
    'openyida <command> --json',
  ].join('\n') + '\n```';
  expect(validateSkillCommandExamples(content, Object.values(entries), PARAMETER_CONTRACT_IDS)).toEqual([
    'code-workspace: unknown option --progress',
    'ask: unknown option --progress',
    'monitor: unknown option --confirm',
  ]);
});

test('ask and monitor skill dependencies validate the commands their workflows call', () => {
  const { skills } = require('../yida-skills/skills-index.json');
  const check = (skill, command) => validateSkillCommandExamples('```bash\n' + command + '\n```',
    Object.values(entries), skills.find(item => item.name === skill).command_ids);
  expect(check('yida-ask', 'openyida app-list --keyword 应用 --size 100 --json')).toEqual([]);
  expect(check('yida-ask', 'openyida app-list --progress')).toContain('app-list: unknown option --progress');
  expect(check('yida-monitor', 'openyida ask capabilities prepare-yida-monitor --json')).toEqual([]);
  expect(check('yida-monitor', 'openyida ask status --session s --run r --progress'))
    .toContain('ask: unknown option --progress');
});

test.each(['bash', 'text'])('%s documentation checks real command paths and action-specific flags', language => {
  const block = command => '```' + language + '\n' + command + '\n```';
  const check = command => validateSkillCommandExamples(block(command), Object.values(entries), Object.keys(entries));
  expect(check('openyida agent-capabilities --summary-json')).toEqual([]);
  expect(check('openyida ask question "原话" --app APP_example --progress --json')).toEqual([]);
  expect(check('openyida ask status --session s --run r --progress'))
    .toContain('ask: unknown option --progress');
  expect(check('openyida monitor prepare --data "{}" --confirm'))
    .toContain('monitor: unknown option --confirm');
  expect(check('openyida future-ask-command --json')).toContain('unknown command future-ask-command');
});

test.each([
  ['question', '原样问题', '--app', 'APP_example', '--progress', '--json'],
  ['question', '继续追问', '--session', 'session-example'],
  ['reply', '--session', 'session-example', '--interrupt', 'interrupt-example', '--answer', '补充说明'],
  ['reply', '--data', '{"session_id":"s","interrupt_id":"i","confirmed":false,"revision":"v1"}'],
  ['status', '--session', 'session-example', '--run', 'run-example'],
  ['result', '--session', 'session-example', '--run', 'run-example'],
  ['cancel', '--session', 'session-example', '--run', 'run-example'],
  ['report-link', '--resource', 'resource-example'],
])('published conversation arguments are accepted by manifest and CLI: %j', (...argv) => {
  expect(validateCommandArguments(entries.ask, argv)).toEqual([]);
  expect(() => parse(argv)).not.toThrow();
});

test.each([
  ['status', '--session', 's'],
  ['status', '--session', 's', '--run', 'r', '--progress'],
  ['question', 'q', '--app', 'APP_example', '--run', 'r'],
  ['reply', '--session', 's', '--interrupt', 'i', '--approve', '--reject'],
])('invalid action-specific arguments are rejected by manifest and CLI: %j', (...argv) => {
  expect(validateCommandArguments(entries.ask, argv).length).toBeGreaterThan(0);
  expect(() => parse(argv)).toThrow();
});

test('discovery declares every implemented ask and monitor action', () => {
  expect(validateDeclaredCommandPaths(entries.ask, ['capabilities', ...Object.keys(operations), ...conversationCommands])).toEqual([]);
  expect(validateDeclaredCommandPaths(entries.monitor, Object.keys(monitorOperations))).toEqual([]);
  expect(validateCommandArguments(entries.monitor, ['draft', 'get', '--data', '{"clientRequestId":"prepare-example"}'])).toEqual([]);
  expect(validateCommandArguments(entries.monitor, ['register', '--data', '{}']).length).toBeGreaterThan(0);
  expect(validateCommandArguments(entries.monitor, ['register', '--data', '{}', '--confirm'])).toEqual([]);
  expect(validateCommandArguments(entries.monitor, ['prepare', '--data', '{}', '--confirm']).length).toBeGreaterThan(0);
});

test('conversation result reads and approval resumes retain distinct permissions', () => {
  expect(entries.ask.permission.read_actions).toEqual(expect.arrayContaining(['status', 'result', 'report-link']));
  expect(entries.ask.permission.ask_actions).toContain('reply');
  expect(entries.ask.permission.preauthorized_actions).toContain('question');
  expect(entries.ask.permission.preauthorized_actions).not.toContain('reply');
  expect(entries.ask.managedRun.scope).toBe('denied');
  expect(entries.monitor.managedRun.scope).toBe('denied');
});
