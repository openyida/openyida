'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT, expectedProjectLock } = require('../lib/code-workspace/code-app-dependencies');
const { sha256 } = require('../lib/code-workspace/files');
const directory = path.join(ROOT, 'lib/code-workspace');
const target = path.join(directory, 'templates/yida-code-app-v1.json');
const template = JSON.parse(fs.readFileSync(target, 'utf8'));
template.files['workspace.lock.json'] = JSON.stringify(expectedProjectLock(), null, 2) + '\n';
const project = JSON.parse(template.files['project.json']);
project.lockfileHash = sha256(template.files['workspace.lock.json']);
template.files['project.json'] = JSON.stringify(project, null, 2) + '\n';
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const projectPackage = JSON.parse(template.files['package.json']);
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
  "const DIGEST = '" + sha256(bytes) + "';"));
console.log('CodeApp starter refreshed');
