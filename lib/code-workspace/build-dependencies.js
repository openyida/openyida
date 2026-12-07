'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { sha256, fail } = require('./files');
const contract = require('./runtime-contract.json');

const run = promisify(execFile);
const packageName = value => /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(value);
const environmentCodes = new Set(['ENOENT', 'EACCES', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET',
  'ECONNREFUSED', 'E401', 'E403', 'EHOSTUNREACH', 'ENETUNREACH']);

function npmProgram() {
  const candidates = [process.env.npm_execpath,
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    const file = path.join(directory, process.platform === 'win32' ? 'npm.cmd' : 'npm');
    if (fs.existsSync(file)) {
      candidates.push(process.platform === 'win32' ? path.join(directory, 'node_modules/npm/bin/npm-cli.js') : fs.realpathSync(file));
    }
  }
  const program = candidates.find(file => file && /npm-cli\.js$/.test(file) && fs.existsSync(file));
  if (!program) { fail('npm is unavailable; use server build or install npm', 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE'); }
  return program;
}

/** Only a frozen npm graph enables third-party resolution. Host libraries remain external. */
function readDependencies(files, recipe) {
  if (!files['package.json']) { return null; }
  let pkg, lock;
  try {
    pkg = JSON.parse(files['package.json'].toString('utf8'));
    lock = JSON.parse(files[recipe.lockfilePath].toString('utf8'));
  } catch { fail('Invalid dependency manifest or lockfile', 'CODE_WORKSPACE_DEPENDENCY_INVALID'); }
  const dependencies = pkg.dependencies || {};
  if (!Object.keys(dependencies).length) { return null; }
  if (recipe.lockfilePath !== 'package-lock.json' || ![2, 3].includes(lock.lockfileVersion) || !lock.packages?.['']) {
    fail('Browser dependencies require a frozen package-lock.json (version 2 or 3)', 'CODE_WORKSPACE_DEPENDENCY_INVALID');
  }
  if (pkg.workspaces || Object.keys(pkg.devDependencies || {}).length || Object.keys(pkg.optionalDependencies || {}).length) {
    fail('Application dependencies must be declared in dependencies without workspaces', 'CODE_WORKSPACE_DEPENDENCY_INVALID');
  }
  const pinned = lock.packages[''].dependencies || {};
  if (Object.keys(dependencies).length !== Object.keys(pinned).length || Object.entries(dependencies).some(([name, version]) =>
    !packageName(name) || typeof version !== 'string' || pinned[name] !== version || /^(file:|link:|git|https?:|npm:)/.test(version))) {
    fail('package.json dependencies do not match the frozen lockfile', 'CODE_WORKSPACE_DEPENDENCY_INVALID');
  }
  for (const [name, item] of Object.entries(lock.packages)) {
    if (!name) { continue; }
    if (!/^node_modules\/(?:[^/]+\/)*[^/]+$/.test(name) || name.split('/').some(part => part === '..' || part === '.') ||
        item.link || !item.version || typeof item.resolved !== 'string' || !/^https?:\/\//.test(item.resolved) ||
        !/^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(item.integrity || '')) {
      fail('Dependencies require registry tarballs with integrity hashes', 'CODE_WORKSPACE_DEPENDENCY_INVALID');
    }
    const url = new URL(item.resolved);
    if (url.username || url.password || url.hash) { fail('Dependency URLs cannot contain credentials', 'CODE_WORKSPACE_DEPENDENCY_INVALID'); }
  }
  for (const name of Object.keys(dependencies)) {
    if (!Object.hasOwn(contract.modules, name) && !lock.packages['node_modules/' + name]) {
      fail('Dependency is missing from the frozen lockfile: ' + name, 'CODE_WORKSPACE_DEPENDENCY_INVALID');
    }
  }
  return { names: Object.keys(dependencies), packageJson: files['package.json'], lockfile: files[recipe.lockfilePath],
    digest: sha256(Buffer.concat([files['package.json'], Buffer.from('\n'), files[recipe.lockfilePath]])) };
}

/** Install outside authored sources; never execute application or package lifecycle scripts. */
async function prepareDependencies(directory, dependency, execute = run) {
  if (!dependency) { return null; }
  const parent = path.join(fs.realpathSync(directory), '.openyida');
  fs.mkdirSync(parent, { recursive: true });
  if (fs.lstatSync(parent).isSymbolicLink()) { fail('Workspace state cannot be a symbolic link'); }
  const root = fs.mkdtempSync(path.join(parent, 'dependencies-'));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), dependency.packageJson, { flag: 'wx' });
    fs.writeFileSync(path.join(root, 'package-lock.json'), dependency.lockfile, { flag: 'wx' });
    // npm's program is run by the current Node, including on Windows (no shell command interpolation).
    const npmCli = npmProgram();
    const args = [npmCli, 'ci', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'];
    const userConfig = path.join(directory, '.npmrc');
    if (fs.existsSync(userConfig) && fs.lstatSync(userConfig).isFile()) { args.push('--userconfig', userConfig); }
    await execute(process.execPath, args, { cwd: root, timeout: 90_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false' } });
    if (!fs.readFileSync(path.join(root, 'package-lock.json')).equals(dependency.lockfile)) {
      fail('Dependency preparation changed the frozen lockfile', 'CODE_WORKSPACE_DEPENDENCY_INVALID');
    }
    return root;
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    if (error.code === 'CODE_WORKSPACE_DEPENDENCY_INVALID') { throw error; }
    const npmCode = String(error.stderr || '').match(/(?:npm (?:error|ERR!) code )([A-Z0-9_]+)/)?.[1];
    const unavailable = environmentCodes.has(error.code) || environmentCodes.has(npmCode) || error.killed || error.code === 'MODULE_NOT_FOUND';
    fail(unavailable ? 'Dependency environment is unavailable; use server build or check registry access'
      : 'Dependency installation failed; check package.json and the frozen lockfile',
    unavailable ? 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE' : 'CODE_WORKSPACE_DEPENDENCY_INVALID');
  }
}

module.exports = { readDependencies, prepareDependencies, environmentCodes, npmProgram };
