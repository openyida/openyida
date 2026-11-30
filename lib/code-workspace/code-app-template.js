'use strict';

const fs = require('fs');
const path = require('path');
const { fail, readRecipe, safePath, sha256 } = require('./files');
const { requireCodeAppRecipe } = require('./code-app');

const VERSION = 'yida-code-app-v1';
const DIGEST = '9e6232c07ddecff6f74592f24c0bea240d8416a0ebe2b9b495a3ed751f0bbb5c';
const PATHS = ['README.md', 'project.json', 'workspace.lock.json', 'package.json', 'tsconfig.json', 'src/host-contract.ts', 'src/styles/app.css', 'src/main.tsx'];

function readCodeAppTemplate() {
  const raw = fs.readFileSync(path.join(__dirname, 'templates', VERSION + '.json'));
  if (sha256(raw) !== DIGEST) {
    fail('CodeApp starter integrity check failed', 'CODE_WORKSPACE_TEMPLATE_INTEGRITY_ERROR');
  }
  const { version, files: source } = JSON.parse(raw.toString('utf8'));
  if (version !== VERSION || !source || Object.keys(source).length !== PATHS.length ||
      PATHS.some(name => typeof source[name] !== 'string')) {
    fail('CodeApp starter is invalid', 'CODE_WORKSPACE_TEMPLATE_INTEGRITY_ERROR');
  }
  const files = Object.fromEntries(PATHS.map(name => [safePath(name), Buffer.from(source[name], 'utf8')]));
  requireCodeAppRecipe(readRecipe('', files), files);
  return { version, files };
}

module.exports = { readCodeAppTemplate };
