'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { contract } = require('./build');
const { npmProgram } = require('./build-dependencies');

/** Probe actual compiler execution and writable temporary space, not just a Node version string. */
async function inspectBuildEnvironment(directory, needsDependencies = false) {
  const checks = { node: Number(process.versions.node.split('.')[0]) >= 18, compiler: false, storage: false,
    packageManager: !needsDependencies };
  try {
    const compiler = require('esbuild');
    checks.compiler = compiler.version === contract.compilerVersion &&
      !!(await compiler.transform('export default 1', { format: 'iife', target: 'es2017' })).code;
  } catch { /* This environment cannot execute the frozen compiler. */ }
  const target = path.join(directory, '.openyida');
  let probe;
  try {
    fs.mkdirSync(target, { recursive: true });
    if (!fs.lstatSync(target).isSymbolicLink()) {
      probe = path.join(target, 'probe-' + randomUUID());
      fs.writeFileSync(probe, 'probe', { flag: 'wx' });
      checks.storage = fs.readFileSync(probe, 'utf8') === 'probe';
    }
  } catch { /* Fall back only after reporting the missing capability. */ }
  finally { if (probe && fs.existsSync(probe)) { fs.unlinkSync(probe); } }
  if (needsDependencies) {
    try { npmProgram(); checks.packageManager = true; } catch { /* No installation is attempted here. */ }
  }
  return { available: Object.values(checks).every(Boolean), checks, nodeVersion: process.versions.node,
    compilerVersion: contract.compilerVersion };
}

module.exports = { inspectBuildEnvironment };
