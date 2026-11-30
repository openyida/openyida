'use strict';

const fs = require('fs');
const path = require('path');
const { fail, readRecipe, safePath, sha256 } = require('./files');
const { requireCodeAppRecipe } = require('./code-app');

const VERSION = 'yida-code-app-v1';
// Generated with the embedded template by scripts/build-code-app-template.js.
const DIGEST = '2c96be05908c60736c308c00edc4c655acbd9501ed14d38f9d02c21a70214da4';
const PATHS = [ 'README.md', 'project.json', 'workspace.lock.json', 'package.json', 'tsconfig.json', 'src/host-contract.ts', 'src/styles/app.css', 'src/main.tsx', 'src/App.tsx', 'src/code-app/connector.ts', 'src/code-app/feedback.css', 'src/code-app/feedback.tsx', 'src/code-app/index.ts', 'src/code-app/lifecycle.ts', 'src/code-app/provider.tsx', 'src/code-app/types.ts', 'src/code-app/utils.ts', 'src/code-app/yida.ts' ];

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
