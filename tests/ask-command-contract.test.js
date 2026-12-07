'use strict';

const { flattenCommandManifest } = require('../lib/core/command-manifest');
const { validateCommandArguments, validateDeclaredCommandPaths } = require('../scripts/lib/command-alignment');
const { operations, conversationCommands } = require('../lib/ask/contract');
const { operations: monitorOperations } = require('../lib/monitor/monitor');
const { parse } = require('../lib/ask/conversation');

const entries = Object.fromEntries(flattenCommandManifest().map(entry => [entry.id, entry]));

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
