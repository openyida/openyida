'use strict';

const { assertManagedInvocation } = require('../lib/agent/managed-run');
const { readManagedContext } = require('../lib/agent/managed-context');
const { tokenStatus, tokenRefresh } = require('../lib/auth/token-auth');
const { resolveBearerAuthHeaders, loadAuthData } = require('../lib/core/utils');
const { isAutoUpdateDisabled } = require('../lib/core/update');
const { classifyManagedMutation } = require('../lib/agent/managed-command-map');

function context() {
  return {
    OPENYIDA_MANAGED_RUN: '1',
    OPENYIDA_AGENT_APP_TYPE: 'APP_BOUND', OPENYIDA_AGENT_CORP_ID: 'corp-a', OPENYIDA_AGENT_USER_ID: 'user-a',
    OPENYIDA_AGENT_RUN_ID: 'run-a', OPENYIDA_AGENT_ATTEMPT_ID: 'attempt-a',
    OPENYIDA_AGENT_BASE_URL: 'https://platform.example.test', OPENYIDA_AGENT_TASK_GRANT: 'task_' + 'g'.repeat(48),
  };
}

describe('managed task-grant preflight', () => {
  test('report edits respect app boundaries and dry-run is not a mutation', () => {
    const args = ['edit', 'APP_BOUND', 'REPORT_1', '--file', 'edits.json'];
    expect(assertManagedInvocation('report', args, { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
    expect(classifyManagedMutation('report', args)).toEqual({ operation: 'update_report', formUuid: 'REPORT_1' });
    expect(classifyManagedMutation('report', [...args, '--dry-run'])).toBeNull();
    expect(() => assertManagedInvocation('report', ['edit', 'APP_OTHER', ...args.slice(2)], { env: context() }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  });

  test('report preflight retains the app boundary without recording a create mutation', () => {
    const args = ['APP_BOUND', '经营报表', 'report.json', '--check', '--json'];
    expect(assertManagedInvocation('create-report', args, { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
    expect(classifyManagedMutation('create-report', args)).toBeNull();
    expect(classifyManagedMutation('create-report', args.filter(arg => arg !== '--check'))).toEqual({ operation: 'create_report' });
    expect(() => assertManagedInvocation('create-report', ['APP_OTHER', ...args.slice(1)], { env: context() }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  });
  test('linked resource reads are selected, read-only and produce no mutation', () => {
    const env = { ...context(), OPENYIDA_AGENT_INPUT_REFS: JSON.stringify([
      { type: 'ding_doc', docUrl: 'https://alidocs.dingtalk.com/i/nodes/test' },
      { type: 'tingji', taskUuid: 'minute-test' },
    ]) };
    expect(assertManagedInvocation('read-dingtalk-doc', ['https://alidocs.dingtalk.com/i/nodes/test', '--json'], { env })).not.toBeNull();
    expect(assertManagedInvocation('read-dingtalk-tingji', ['minute-test', '--json'], { env })).not.toBeNull();
    expect(() => assertManagedInvocation('read-dingtalk-tingji', ['other'], { env })).toThrow();
    expect(() => assertManagedInvocation('read-dingtalk-doc', ['https://alidocs.dingtalk.com/i/nodes/test', '--output', 'x'], { env })).toThrow();
    expect(() => assertManagedInvocation('read-dingtalk-tingji', ['minute-test'], { env: context() })).toThrow();
    expect(classifyManagedMutation('read-dingtalk-tingji', ['minute-test'], env)).toBeNull();
  });
  test('ordinary CLI is not a managed run', () => {
    expect(readManagedContext({ OPENYIDA_MANAGED_RUNTIME: 'local' })).toBeNull();
    expect(assertManagedInvocation('create-app', ['name'], { env: {} })).toBeNull();
  });

  test.each([
    'OPENYIDA_AGENT_APP_TYPE', 'OPENYIDA_AGENT_CORP_ID', 'OPENYIDA_AGENT_USER_ID',
    'OPENYIDA_AGENT_RUN_ID', 'OPENYIDA_AGENT_ATTEMPT_ID', 'OPENYIDA_AGENT_BASE_URL', 'OPENYIDA_AGENT_TASK_GRANT',
  ])('fails closed with missing %s', key => {
    const env = context();
    delete env[key];
    expect(() => readManagedContext(env)).toThrow(expect.objectContaining({ code: 'MANAGED_CONTEXT_INVALID' }));
  });

  test.each([
    ['get-schema', ['APP_BOUND', 'FORM-a']], ['list-forms', ['APP_BOUND']],
    ['report', ['inspect', 'APP_BOUND', 'FORM-a', '--config-only', '--json']],
    ['create-form', ['create', 'APP_BOUND', 'Title', 'fields.json']], ['create-form', ['batch', 'APP_BOUND', 'plan.json']],
    ['create-page', ['APP_BOUND', 'Title']], ['publish', ['src.js', 'APP_BOUND', 'FORM-a']],
    ['create-process', ['APP_BOUND', '采购审批']], ['create-report', ['APP_BOUND', '经营看板']],
    ['nav-group', ['list', 'APP_BOUND']], ['nav-group', ['move', 'APP_BOUND', 'FORM-a', '--to', 'NAV-a']],
    ['app-permission', ['get', 'APP_BOUND']], ['app-permission', ['add', 'APP_BOUND', 'dev']],
    ['ai-form-setting', ['get', 'APP_BOUND', 'FORM-a']], ['aggregate-table', ['list', 'APP_BOUND']],
    ['aggregate-table', ['query', 'APP_BOUND', 'FORM-VIEW', '--page', '1', '--size', '20', '--json']],
    ['auth', ['status', '--json']], ['env', ['--json']], ['agent-capabilities', ['--json']],
    ['login', ['--check-only']], ['login', ['--check-only', '--json', '--quiet']],
  ])('accepts audited %s invocation', (command, args) => {
    expect(assertManagedInvocation(command, args, { env: context() })).toMatchObject({ appType: 'APP_BOUND', runId: 'run-a' });
  });

  test.each([
    ['list-forms', ['--require-complete', '--json']],
    ['get-schema', ['--all', '--require-complete', '--analysis-json']],
  ])('%s strict navigation is read-only and app scoped', (command, flags) => {
    const args = ['APP_BOUND', ...flags];
    expect(assertManagedInvocation(command, args, { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
    expect(classifyManagedMutation(command, args, context())).toBeNull();
    expect(() => assertManagedInvocation(command, ['APP_OTHER', ...flags], { env: context() }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  });

  test('report config inspection remains read-only within the bound application', () => {
    const args = ['inspect', 'APP_BOUND', 'FORM-a', '--config-only', '--json'];
    expect(classifyManagedMutation('report', args, context())).toBeNull();
    args[1] = 'APP_OTHER';
    expect(() => assertManagedInvocation('report', args, { env: context() }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  });

  test.each(['create-app', 'logout', 'org', 'agent', 'batch', 'import', 'connector', 'unknown-future-command', 'design-plan'])('rejects unsupported command %s', command => {
    expect(() => assertManagedInvocation(command, ['anything'], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
  });

  test.each(['--env=other', '--intl', '--profile', '--endpoint=https://other.test', '--app-type', '--access-token'])('rejects override %s', flag => {
    expect(() => assertManagedInvocation('get-schema', ['APP_BOUND', 'FORM-a', flag], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_OVERRIDE_FORBIDDEN' }));
  });

  test('rejects mismatched application and ambiguous publish ordering', () => {
    expect(() => assertManagedInvocation('get-schema', ['APP_OTHER', 'FORM-a'], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
    expect(() => assertManagedInvocation('publish', ['APP_OTHER', 'APP_BOUND', 'src.js'], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
  });

  test('business HTTP uses only the task grant', async () => {
    const env = { ...context(), OPENYIDA_AGENT_FORM_UUID: 'FORM-A' };
    await expect(resolveBearerAuthHeaders({ env })).resolves.toEqual({ tokenAuth: true, headers: {
      Authorization: `Bearer ${env.OPENYIDA_AGENT_TASK_GRANT}`,
      'X-OpenYida-Local-Run-Id': 'run-a',
      'X-OpenYida-Local-Attempt-Id': 'attempt-a',
      'X-OpenYida-Local-App-Type': 'APP_BOUND',
    } });
    const original = process.env;
    process.env = { ...original, ...env };
    try {
      expect(loadAuthData()).toMatchObject({ auth_source: 'task_grant', base_url: env.OPENYIDA_AGENT_BASE_URL, corp_id: 'corp-a', user_id: 'user-a' });
    } finally {process.env = original;}
  });

  test('status is redacted and task grants cannot refresh', async () => {
    const status = tokenStatus({ env: context() });
    expect(status).toMatchObject({ ok: true, auth_source: 'task_grant', auth_store: 'runtime_memory', persistence_scope: 'attempt' });
    expect(JSON.stringify(status)).not.toContain(context().OPENYIDA_AGENT_TASK_GRANT);
    await expect(tokenRefresh({ env: context() })).rejects.toThrow();
  });

  test('managed updates are disabled', () => {
    expect(isAutoUpdateDisabled(context())).toBe(true);
  });

  test.each([
    ['--help', []], ['-h', ['--json']],
    ['create-form', ['--help']], ['create-form', ['batch', '--help', '--quiet', '--json']],
    ['create-form', ['create', '-h']], ['create-page', ['--help']],
    ['publish', ['--help']], ['nav-group', ['--help']], ['agent', ['--help']],
  ])('accepts static managed help for %s %j', (command, args) => {
    expect(assertManagedInvocation(command, args, { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
  });

  test.each([
    ['unknown-command', ['--help']], ['create-form', ['unknown', '--help']],
    ['create-page', ['APP_BOUND', '--help']], ['publish', ['source.js', 'APP_BOUND', 'FORM-a', '--help']],
    ['create-form', ['create', 'APP_BOUND', 'Title', '[]', '--help']],
    ['nav-group', ['list', 'APP_BOUND', '--help']], ['agent', ['connect', '--help']],
    ['commands', ['--help', 'unexpected']], ['create-form', ['--help', '--help']],
    ['--help', ['create-form']], ['create-form', ['batch', '--help', '--check']],
  ])('rejects non-static managed help for %s %j', (command, args) => {
    expect(() => assertManagedInvocation(command, args, { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
  });

  test.each(['--base-url', '--access-token', '--profile', '--corp-id', '--app-type'])('help cannot override identity using %s', flag => {
    expect(() => assertManagedInvocation('create-page', ['--help', flag, 'override'], { env: context() }))
      .toThrow(expect.objectContaining({ code: 'MANAGED_OVERRIDE_FORBIDDEN' }));
  });

  test.each(['--app-type', '--appType', '--app_type'])('admits PRD readback only for the explicit bound app using %s', flag => {
    const args = ['prd.md', flag, 'APP_BOUND', '--build-manifest', 'build-manifest.json', '--json'];
    expect(assertManagedInvocation('check-prd-completeness', args, { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
    expect(classifyManagedMutation('check-prd-completeness', args)).toBeNull();
    expect(() => assertManagedInvocation('check-prd-completeness', ['prd.md', flag, 'APP_OTHER'], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  });
  test.each(['appType', 'buildManifestPath'])('does not treat PRD filename %s as a duplicate option', file => {
    expect(assertManagedInvocation('check-prd-completeness', [file, '--app-type', 'APP_BOUND', '--build-manifest', 'manifest.json'], { env: context() })).toMatchObject({ appType: 'APP_BOUND' });
  });
  test.each([
    ['prd.md'], ['prd.md', '--app-type'],
    ['prd.md', '--app-type', '--json'],
    ['prd.md', '--app-type', 'APP_BOUND', '--appType', 'APP_BOUND'],
    ['prd.md', '--app-type', 'APP_BOUND', '--unknown'],
    ['prd.md', '--app-type=APP_BOUND'],
    ['prd.md', '--app-type', 'APP_BOUND', '--build-manifest'],
    ['prd.md', 'unexpected.md', '--app-type', 'APP_BOUND'],
  ].map(args => [args]))('rejects ambiguous or unaudited PRD readback args %j', args => {
    expect(() => assertManagedInvocation('check-prd-completeness', args, { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_COMMAND_UNSUPPORTED' }));
  });
  test.each(['--corp-id', '--user-id', '--base-url', '--profile', '--access-token'])('PRD readback still rejects identity override %s', flag => {
    expect(() => assertManagedInvocation('check-prd-completeness', ['prd.md', '--app-type', 'APP_BOUND', flag, 'anything'], { env: context() })).toThrow(expect.objectContaining({ code: 'MANAGED_OVERRIDE_FORBIDDEN' }));
  });
});
