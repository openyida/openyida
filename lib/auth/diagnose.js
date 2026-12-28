'use strict';

const fs = require('fs');
const path = require('path');
const { version } = require('../../package.json');
const { CliError } = require('../core/cli-error');
const { detectRuntimeCapabilities, findProjectRoot } = require('../core/utils');
const { resolveUserAuthDir, getTokenFilePath, isEnvTokenAuthMode, hasEnvTokenCredential } = require('./token-store');

function errorFields(error) {
  return { code: error.code || 'UNKNOWN', ...(Number.isInteger(error.errno) ? { errno: error.errno } : {}), syscall: error.syscall || null };
}

function nearestDirectory(target) {
  const resolved = path.resolve(target);
  let current = resolved;
  for (;;) {
    try {
      fs.statSync(current);
      return { directory: current, targetExists: current === resolved };
    } catch (error) {
      // existsSync hides access errors as "missing". Probe the denied path
      // itself so a writable ancestor cannot conceal the original denial.
      if (error.code !== 'ENOENT') {
        return { directory: current, targetExists: current === resolved ? null : false, lookupError: errorFields(error) };
      }
      const parent = path.dirname(current);
      if (parent === current) { return { directory: current, targetExists: false }; }
      current = parent;
    }
  }
}

/**
 * Probe disposable files in an existing target or its nearest existing parent.
 * @param {string} target Intended storage directory; credentials are never read.
 * @returns {object} Actual directory, native errors and independent stage results.
 */
function probeDirectory(target) {
  const location = nearestDirectory(target);
  const result = { target, probed_directory: location.directory, target_exists: location.targetExists,
    ...(location.lookupError ? { lookup_error: location.lookupError } : {}), steps: [] };
  let directory;
  let failed = false;
  const measure = (stage, action) => {
    if (failed) { result.steps.push({ stage, status: 'skipped' }); return; }
    try { action(); result.steps.push({ stage, status: 'ok' }); }
    catch (error) { failed = true; result.steps.push({ stage, status: 'failed', ...errorFields(error) }); }
  };
  measure('mkdir', () => { directory = fs.mkdtempSync(path.join(location.directory, '.openyida-auth-probe-')); });
  const original = () => path.join(directory, 'probe.txt');
  const renamed = () => path.join(directory, 'renamed.txt');
  measure('write', () => fs.writeFileSync(original(), 'OpenYida storage probe', { flag: 'wx', mode: 0o600 }));
  measure('rename', () => fs.renameSync(original(), renamed()));
  measure('read', () => {
    if (fs.readFileSync(renamed(), 'utf8') !== 'OpenYida storage probe') { throw Object.assign(new Error(), { code: 'CONTENT_MISMATCH' }); }
  });
  if (directory) {
    try {
      // Delete only the two files we own. Never recursively remove a directory
      // containing unexpected files, even if the diagnostic was interrupted.
      for (const file of [original(), renamed()]) {
        try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') { throw error; } }
      }
      fs.rmdirSync(directory);
      result.steps.push({ stage: 'cleanup', status: 'ok' });
    } catch (error) {
      failed = true;
      result.steps.push({ stage: 'cleanup', status: 'failed', ...errorFields(error) });
      result.residual_directory = directory;
    }
  } else { result.steps.push({ stage: 'cleanup', status: 'skipped' }); }
  result.ok = !failed;
  return result;
}

/**
 * Describe the running CLI without network requests or credential reads.
 * File probes require an explicit probe option and exclude hosted credentials.
 * @param {object} [options] Runtime context and opt-in probe flag.
 * @returns {object} JSON-serializable diagnostics without environment secrets.
 */
function buildAuthDiagnostics(options = {}) {
  const env = options.env || process.env;
  const runtime = options.runtime || detectRuntimeCapabilities(options);
  const projectRoot = options.projectRoot || findProjectRoot();
  const external = require('./auth-provider');
  const hosted = external.hasAuthProvider() || runtime.tool === 'qwenwork' || env.OPENYIDA_MANAGED_RUN === '1' || isEnvTokenAuthMode(env) || hasEnvTokenCredential(env);
  const result = {
    schema_version: 1, type: 'auth_diagnostics',
    runtime: { tool: runtime.tool, platform: options.platform || process.platform, node_version: process.version,
      node_executable: process.execPath, cli_version: version, cli_entry: external.resolveCliEntry(path.resolve(__dirname, '../../bin/yida.js')),
      working_directory: options.cwd || process.cwd(), node_options_present: Boolean(env.NODE_OPTIONS) },
    // A config file or environment variable cannot establish the permissions of
    // the actual Codex command runner. Do not claim an effective sandbox mode.
    effective_permissions: 'not_observable_from_cli',
    probe_requested: options.probe === true,
    probe_performed: false,
  };
  if (hosted) { return { ...result, reason: 'host_managed_credentials' }; }
  const authDir = resolveUserAuthDir(options);
  result.directories = { workspace: projectRoot, user_auth: authDir, profiles: path.join(authDir, 'profiles'), project_cache: path.dirname(getTokenFilePath({ ...options, projectRoot })) };
  if (options.probe === true) {
    result.probe_performed = true;
    result.probes = Object.entries(result.directories).map(([store, directory]) => ({ store, ...probeDirectory(directory) }));
    result.ok = result.probes.every(probe => probe.ok);
  }
  return result;
}

function run(args) {
  const allowed = new Set(['--auth', '--json', '--probe-auth-store', '--help', '-h']);
  if (args.some(arg => !allowed.has(arg))) {
    throw new CliError('doctor --auth [--json] [--probe-auth-store]', { code: 'CLI_USAGE' });
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log(JSON.stringify({ usage: 'openyida doctor --auth [--json] [--probe-auth-store]' }));
    return;
  }
  console.log(JSON.stringify(buildAuthDiagnostics({ probe: args.includes('--probe-auth-store') }), null, 2));
}

module.exports = { run, buildAuthDiagnostics, probeDirectory };
