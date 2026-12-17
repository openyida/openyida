'use strict';

const fs = require('fs');
const path = require('path');
const { fail, sha256 } = require('./files');

const ROOT = path.resolve(__dirname, '../..');
const LOCK_PATH = path.join(__dirname, 'code-app-dependencies.json');

function packageDirectory(name, from, project) {
  let directory = from;
  while (directory) {
    const candidate = path.join(directory, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) { return fs.realpathSync(candidate); }
    if (directory === project) { break; }
    const parent = path.dirname(directory);
    if (parent === directory) { break; }
    directory = parent;
  }
  fail('Missing CodeApp dependency: ' + name + '. Run npm ci --include=dev --ignore-scripts in ' + project,
    'CODE_APP_DEPENDENCIES_MISSING');
}

function packageDigest(directory) {
  const descriptors = [];
  function walk(relative) {
    for (const entry of fs.readdirSync(path.join(directory, relative), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name === 'node_modules' || entry.name === '.DS_Store') { continue; }
      // npm omits package-root release notes from bundled dependencies. They do not affect builds.
      const nameLower = entry.name.toLowerCase();
      if (!relative && (nameLower === 'changelog.md' || nameLower === 'history.md')) { continue; }
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isSymbolicLink()) { fail('CodeApp dependency contains a symbolic link: ' + name); }
      if (entry.isDirectory()) { walk(name); }
      else if (entry.isFile()) { descriptors.push([name, sha256(fs.readFileSync(path.join(directory, name)))]); }
    }
  }
  walk('');
  return sha256(JSON.stringify(descriptors));
}

function readDependencyLock() {
  return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
}

function verifyDependencies(directory) {
  const project = fs.realpathSync(directory);
  const lock = readDependencyLock();
  const locations = {};
  function visit(relative, directory) {
    if (locations[relative]) { return; }
    const descriptor = lock.packages[relative];
    const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    if (pkg.name !== descriptor.name || pkg.version !== descriptor.version || packageDigest(directory) !== descriptor.sha256) {
      fail('CodeApp dependency integrity mismatch: ' + descriptor.name, 'CODE_APP_TOOLCHAIN_INTEGRITY_ERROR');
    }
    locations[relative] = directory;
    for (const [name, child] of Object.entries(descriptor.dependencies)) {
      visit(child, packageDirectory(name, directory, project));
    }
  }
  for (const [name, relative] of Object.entries(lock.roots)) {
    visit(relative, packageDirectory(name, project, project));
  }
  for (const [name, digest] of Object.entries(lock.compilerFiles)) {
    if (sha256(fs.readFileSync(path.join(__dirname, name))) !== digest) {
      fail('CodeApp compiler integrity mismatch: ' + name, 'CODE_APP_TOOLCHAIN_INTEGRITY_ERROR');
    }
  }
  return { ...lock, locations, project, load: name => require(locations[lock.roots[name]]) };
}

function expectedProjectLock() {
  return { formatVersion: 1, template: 'yida-code-app-v1', toolchainRef: 'openyida/esbuild@0.25.12/iife-v1',
    runtime: { react: '19.2.7', 'react-dom': '19.2.7' }, dependencies: readDependencyLock() };
}

module.exports = { ROOT, LOCK_PATH, packageDirectory, packageDigest, readDependencyLock, verifyDependencies, expectedProjectLock };
