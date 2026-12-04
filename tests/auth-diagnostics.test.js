'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildAuthDiagnostics, probeDirectory } = require('../lib/auth/diagnose');

describe('explicit authentication diagnostics', () => {
  let directory; let options;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-auth-probe-test-'));
    options = { projectRoot: directory, authDir: path.join(directory, 'auth'), envName: 'public', env: {}, runtime: { tool: 'codex' } };
  });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

  test('public command discovery exposes diagnostics flags, JSON output and read/write boundaries', () => {
    fs.writeFileSync(path.join(directory, 'config.json'), '{}');
    const env = { ...process.env, HOME: directory, USERPROFILE: directory, OPENYIDA_AUTH_DIR: options.authDir,
      OPENYIDA_MANAGED_RUN: '', OPENYIDA_AUTH_MODE: '', OPENYIDA_ACCESS_TOKEN: '', OPENYIDA_REFRESH_TOKEN: '',
      AGENT_PLATFORM: '', CODEX_THREAD_ID: 'fixture', OPENYIDA_NO_AUTO_UPDATE: '1' };
    for (const key of Object.keys(env)) { if (key.startsWith('QWENWORK')) { delete env[key]; } }
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'commands'],
      { cwd: directory, env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    const manifest = JSON.parse(result.stdout);
    const doctor = manifest.commands.find(command => command.id === 'doctor');
    expect(doctor).toMatchObject({ output: 'text|json', requires_login: false, managed_run: { scope: 'denied' } });
    for (const flag of ['--fix', '--auth', '--json', '--probe-auth-store']) {
      expect(doctor.args).toContainEqual(expect.objectContaining({ type: 'boolean', source: 'option', builder_options: [flag] }));
    }
    expect(doctor.side_effect.read_actions).toContain('--auth');
    expect(doctor.permission.read_actions).toContain('--auth');
    expect(doctor.side_effect.read_actions).not.toContain('--probe-auth-store');
    expect(doctor.side_effect.mutating_actions).toEqual(expect.arrayContaining(['--fix', '--probe-auth-store']));
    expect(doctor.permission.preauthorized_actions).toContain('--probe-auth-store');
    const skill = fs.readFileSync(path.join(__dirname, '../yida-skills/skills/yida-login/SKILL.md'), 'utf8');
    for (const id of ['login', 'auth']) {
      const entry = manifest.commands.find(command => command.id === id);
      expect(entry.output).toBe('json');
      for (const reason of ['auth_persistence_failed', 'auth_store_access_denied']) {
        expect(entry.notes.join(' ')).toContain(reason);
        expect(skill).toContain(reason);
      }
    }
    const guidance = fs.readFileSync(path.join(__dirname, '../yida-skills/skills/yida-login/references/codex-windows.md'), 'utf8');
    const commands = guidance.match(/^openyida doctor .+$/gm);
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      expect(doctor.examples).toContain(command);
      for (const flag of command.split(/\s+/).slice(2)) {
        expect(doctor.args.some(arg => arg.builder_options.includes(flag))).toBe(true);
      }
      const invocation = spawnSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), ...command.split(/\s+/).slice(1)],
        { cwd: directory, env, encoding: 'utf8' });
      expect(invocation.status).toBe(0);
      expect(JSON.parse(invocation.stdout)).toMatchObject({ type: 'auth_diagnostics',
        probe_performed: command.includes('--probe-auth-store') });
    }
    for (const flags of [['--probe-auth-store', '--json'], ['--auth', '--fix', '--json']]) {
      const invalid = spawnSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'doctor', ...flags],
        { cwd: directory, env, encoding: 'utf8' });
      expect(invalid.status).toBe(1);
      expect(invalid.stderr).toContain('CLI_USAGE');
    }
  });

  test('metadata mode creates no files and does not read credentials or dump environment secrets', () => {
    const read = jest.spyOn(fs, 'readFileSync'); const write = jest.spyOn(fs, 'writeFileSync'); const mkdir = jest.spyOn(fs, 'mkdirSync');
    const result = buildAuthDiagnostics({ ...options, env: { NODE_OPTIONS: '--require secret-value' } });
    expect(result).toMatchObject({ probe_performed: false, runtime: { node_executable: process.execPath, node_options_present: true } });
    expect(result.effective_permissions).toBe('not_observable_from_cli');
    expect(JSON.stringify(result)).not.toContain('secret-value');
    expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled(); expect(mkdir).not.toHaveBeenCalled();
  });

  test('CLI metadata mode creates neither storage probes nor command-history files', () => {
    fs.writeFileSync(path.join(directory, 'config.json'), '{}');
    const env = { ...process.env, HOME: directory, USERPROFILE: directory, OPENYIDA_AUTH_DIR: options.authDir,
      OPENYIDA_MANAGED_RUN: '', OPENYIDA_AUTH_MODE: '', OPENYIDA_ACCESS_TOKEN: '', OPENYIDA_REFRESH_TOKEN: '',
      OPENYIDA_NO_AUTO_UPDATE: '', OPENYIDA_SKIP_UPDATE_CHECK: '', QWENWORK_INTEGRATION_MODE: '', QWENWORK_SANDBOX_ID: '' };
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'doctor', '--auth', '--json'],
      { cwd: directory, env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ type: 'auth_diagnostics', probe_performed: false });
    expect(fs.readdirSync(directory)).toEqual(['config.json']);
  });

  test('explicit probes exercise every stage and preserve existing authentication files', () => {
    fs.mkdirSync(options.authDir); const credentialFile = path.join(options.authDir, 'existing.json');
    fs.writeFileSync(credentialFile, 'fixture-credential-do-not-read');
    const result = buildAuthDiagnostics({ ...options, probe: true });
    expect(result.ok).toBe(true); expect(result.probes).toHaveLength(4);
    for (const probe of result.probes) { expect(probe.steps.map(step => step.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']); }
    expect(JSON.stringify(result)).not.toContain('fixture-credential-do-not-read');
    expect(fs.readFileSync(credentialFile, 'utf8')).toBe('fixture-credential-do-not-read');
    expect(fs.readdirSync(options.authDir)).toEqual(['existing.json']);
  });

  test('mkdir failure records the native error and skips dependent stages', () => {
    jest.spyOn(fs, 'mkdtempSync').mockImplementation(() => { throw Object.assign(new Error('not printed'), { code: 'EPERM', errno: -4048, syscall: 'mkdir' }); });
    const result = probeDirectory(directory);
    expect(result.ok).toBe(false);
    expect(result.steps[0]).toMatchObject({ stage: 'mkdir', status: 'failed', code: 'EPERM', errno: -4048 });
    expect(result.steps.slice(1).every(step => step.status === 'skipped')).toBe(true);
  });

  test('missing targets explicitly identify the existing ancestor actually probed', () => {
    const target = path.join(directory, 'missing', 'profiles'); const result = probeDirectory(target);
    expect(result).toMatchObject({ ok: true, target_exists: false, probed_directory: directory });
    expect(fs.existsSync(path.join(directory, 'missing'))).toBe(false);
  });

  test('access-denied targets are not mistaken for missing directories or replaced by writable parents', () => {
    const stat = fs.statSync;
    jest.spyOn(fs, 'statSync').mockImplementation((target, ...args) => {
      if (target === options.authDir) { throw Object.assign(new Error('fixture denied'), { code: 'EACCES', syscall: 'stat' }); }
      return stat(target, ...args);
    });
    const mkdir = jest.spyOn(fs, 'mkdtempSync').mockImplementation(() => {
      throw Object.assign(new Error('fixture denied'), { code: 'EACCES', syscall: 'mkdir' });
    });
    const result = probeDirectory(options.authDir);
    expect(result).toMatchObject({ target_exists: null, probed_directory: options.authDir, ok: false,
      lookup_error: { code: 'EACCES', syscall: 'stat' } });
    expect(mkdir).toHaveBeenCalledWith(path.join(options.authDir, '.openyida-auth-probe-'));
  });

  test.each([['write', 'writeFileSync'], ['rename', 'renameSync'], ['read', 'readFileSync']])('%s failures skip dependent operations and clean only probe files', (stage, method) => {
    jest.spyOn(fs, method).mockImplementation(() => { throw Object.assign(new Error('fixture failure'), { code: 'EACCES', syscall: stage }); });
    const result = probeDirectory(directory);
    const failedIndex = result.steps.findIndex(step => step.stage === stage);
    expect(result.ok).toBe(false);
    expect(result.steps[failedIndex]).toMatchObject({ stage, status: 'failed', code: 'EACCES' });
    expect(result.steps.slice(failedIndex + 1, -1).every(step => step.status === 'skipped')).toBe(true);
    expect(result.steps.at(-1)).toEqual({ stage: 'cleanup', status: 'ok' });
    expect(fs.readdirSync(directory)).toEqual([]);
  });

  test('cleanup reports residual directories without removing unexpected files', () => {
    const create = fs.mkdtempSync;
    jest.spyOn(fs, 'mkdtempSync').mockImplementation((prefix) => {
      const probe = create(prefix); fs.writeFileSync(path.join(probe, 'unrelated.txt'), 'keep'); return probe;
    });
    const result = probeDirectory(directory);
    expect(result.ok).toBe(false);
    expect(result.steps.at(-1)).toMatchObject({ stage: 'cleanup', status: 'failed' });
    expect(fs.readdirSync(result.residual_directory)).toEqual(['unrelated.txt']);
    expect(fs.readFileSync(path.join(result.residual_directory, 'unrelated.txt'), 'utf8')).toBe('keep');
  });

  test.each([
    { runtime: { tool: 'qwenwork' } },
    { env: { OPENYIDA_AUTH_MODE: 'token' } },
    { env: { OPENYIDA_ACCESS_TOKEN: 'fixture-secret' } },
    { env: { OPENYIDA_MANAGED_RUN: '1' } },
  ])('host-managed authentication never probes personal stores: %j', (host) => {
    const mkdir = jest.spyOn(fs, 'mkdtempSync');
    const result = buildAuthDiagnostics({ ...options, ...host, probe: true });
    expect(result).toMatchObject({ probe_performed: false, reason: 'host_managed_credentials' });
    expect(result.directories).toBeUndefined(); expect(mkdir).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('fixture-secret');
  });
});
