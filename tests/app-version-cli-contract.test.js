'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BIN = path.join(__dirname, '../bin/yida.js');
let directory;

beforeAll(() => {directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-version-contract-'));});
afterAll(() => {fs.rmSync(directory, { recursive: true, force: true });});

/** 在临时身份目录运行真实入口，只测试帮助和请求前校验，不连接业务资源。 */
function cli(args, env = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: directory, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, HOME: directory, USERPROFILE: directory,
      OPENYIDA_AUTH_DIR: path.join(directory, 'auth'), OPENYIDA_LANG: 'en',
      OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_SKIP_SETUP: '1', NODE_NO_WARNINGS: '1',
      OPENYIDA_MANAGED_RUN: '', OPENYIDA_AGENT_MODE: '',
      OPENYIDA_ACCESS_TOKEN: '', OPENYIDA_REFRESH_TOKEN: '', ...env },
  });
}

test.each([
  ['--session-id', 'prefix', 'app-version', 'list', '--help', '--json'],
  ['app-version', 'list', '--session-id', 'suffix', '--help', '--json'],
  ['--session-id=equal', 'app-version', 'list', '--help', '--json'],
])('the actual CLI resolves documented trace syntax %j', (...args) => {
  const result = cli(args);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ success: true, help: true, action: 'list' });
});

test('root JSON help exposes all four actions and their positional requirements', () => {
  const result = cli(['app-version', '--help', '--json']);
  expect(result.status).toBe(0);
  const help = JSON.parse(result.stdout);
  expect(help.invocations.map(action => action.path[0])).toEqual(['create', 'list', 'rollback', 'publish']);
  expect(help.invocations.find(action => action.path[0] === 'rollback').args)
    .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'version', position: 1, required: true })]));
});

test.each([
  ['app-version', 'list', 'APP_TEST', '--description', 'ignored', '--json'],
  ['app-version', 'list', 'APP_TEST', '--session-id', '--json'],
  ['app-version', 'rollback', 'APP_TEST', '--json'],
])('invalid arguments fail with structured errors before login: %j', (...args) => {
  const result = cli(args);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(/CLI_INVALID_ARGUMENTS|APP_VERSION_USAGE/);
});

test('global trace syntax does not bypass the managed command boundary', () => {
  const result = cli(['--session-id', 'managed', 'app-version', 'list', 'APP_BOUND', '--json'], {
    OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND',
    OPENYIDA_AGENT_CORP_ID: 'test-corp', OPENYIDA_AGENT_USER_ID: 'test-user',
    OPENYIDA_AGENT_RUN_ID: 'test-run', OPENYIDA_AGENT_ATTEMPT_ID: 'test-attempt',
    OPENYIDA_AGENT_BASE_URL: 'https://platform.example.test',
    OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48),
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(JSON.parse(result.stderr)).toMatchObject({ errorCode: 'MANAGED_COMMAND_UNSUPPORTED', details: { reason: 'scope_not_audited' } });
});
