'use strict';

const fs = require('fs');
const path = require('path');
const { sha256, describe } = require('./files');
const contract = require('./runtime-contract.json');

function canonical(value) {
  if (Array.isArray(value)) { return value.map(canonical); }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}
const digest = value => sha256(Buffer.from(JSON.stringify(canonical(value))));

/** These same shipped files define the builder in an Agent process and in a server worker. */
function buildIdentity(files, recipe) {
  const builderDigest = digest(Object.fromEntries(['build.js', 'build-dependencies.js', 'build-identity.js', 'files.js',
    'theme-check.js', '../app/canvas-theme-guard.js', 'runtime-contract.json']
    .map(name => [name, sha256(fs.readFileSync(path.join(__dirname, name)))])));
  const sourceDigest = digest(describe(files));
  return { sourceDigest, builderDigest, compilerVersion: contract.compilerVersion,
    inputDigest: digest({ sourceDigest, builderDigest, recipe, runtime: contract }) };
}

const runtimeBuildId = (inputDigest, sourceSnapshotId, runtimeAbi, files, entries) =>
  digest({ inputDigest, sourceSnapshotId, runtimeAbi, files, entries }).slice(0, 32);

module.exports = { buildIdentity, runtimeBuildId, canonical, digest };
