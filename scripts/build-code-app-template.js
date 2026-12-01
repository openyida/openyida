'use strict';

const fs = require('fs');
const path = require('path');
const { inspect } = require('util');
const { ROOT, expectedProjectLock } = require('../lib/code-workspace/code-app-dependencies');
const { sha256 } = require('../lib/code-workspace/files');
const directory = path.join(ROOT, 'lib/code-workspace');
const target = path.join(directory, 'templates/yida-code-app-v1.json');
const template = JSON.parse(fs.readFileSync(target, 'utf8'));
const scaffold = path.join(directory, 'scaffold');
// src is owned by the editable scaffold; removed sources must not survive in new projects.
for (const name of Object.keys(template.files)) {
  if (name.startsWith('src/') && !fs.existsSync(path.join(scaffold, name))) {delete template.files[name];}
}
function includeSource(relative = '') {
  for (const entry of fs.readdirSync(path.join(scaffold, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {includeSource(name);}
    else {template.files[name] = fs.readFileSync(path.join(scaffold, name), 'utf8');}
  }
}
includeSource();
template.files['workspace.lock.json'] = JSON.stringify(expectedProjectLock(), null, 2) + '\n';
const project = JSON.parse(template.files['project.json']);
project.lockfileHash = sha256(template.files['workspace.lock.json']);
template.files['project.json'] = JSON.stringify(project, null, 2) + '\n';
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const projectPackage = JSON.parse(template.files['package.json']);
const toolchain = JSON.parse(fs.readFileSync(path.join(directory, 'code-app-dependencies.json'), 'utf8'));
for (const name of toolchain.imports) {
  projectPackage.dependencies[name] = packageJson.dependencies[name];
}
for (const section of ['dependencies', 'devDependencies']) {
  for (const name of Object.keys(projectPackage[section] || {})) {
    projectPackage[section][name] = packageJson.dependencies[name];
  }
}
template.files['package.json'] = JSON.stringify(projectPackage, null, 2) + '\n';
const bytes = JSON.stringify(template, null, 2) + '\n';
fs.writeFileSync(target, bytes);
const reader = path.join(directory, 'code-app-template.js');
fs.writeFileSync(reader, fs.readFileSync(reader, 'utf8').replace(/const DIGEST = '[a-f0-9]{64}';/,
  "const DIGEST = '" + sha256(bytes) + "';")
  .replace(/const PATHS = .*;/, 'const PATHS = ' + inspect(Object.keys(template.files), {
    breakLength: Infinity, compact: true, maxArrayLength: Infinity,
  }) + ';'));
console.log('CodeApp starter refreshed');
