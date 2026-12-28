'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildWorkspace, contract } = require('./build');
const { buildIdentity } = require('./build-identity');
const { safePath, validateRecipe, fail } = require('./files');

function capabilities() {
  let available = false;
  try {
    const compiler = require('esbuild');
    available = Number(process.versions.node.split('.')[0]) >= 18 && compiler.version === contract.compilerVersion &&
      !!compiler.transformSync('export default 1', { format: 'iife' }).code;
  } catch { /* Report an unusable Node/compiler before accepting source uploads. */ }
  return { available, ...buildIdentity({}, {}), runtimeAbi: contract.runtimeAbi, protocolVersion: 1 };
}

/** A server worker calls the exact Agent builder; no source draft, test version or publication is written. */
async function buildTemporarySources({ appType, files, recipe, inputDigest, builderDigest }) {
  const validated = validateRecipe(recipe, files);
  const identity = buildIdentity(files, validated);
  if (identity.inputDigest !== inputDigest || identity.builderDigest !== builderDigest) {
    fail('Temporary build input or builder identity does not match', 'CODE_WORKSPACE_BUILD_INPUT_MISMATCH');
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-build-'));
  try {
    for (const [name, bytes] of Object.entries(files)) {
      safePath(name);
      if (name.split('/').some(part => ['.openyida', 'node_modules', '.git'].includes(part)) ||
          /(^|\/)(\.env(?:\..*)?|\.npmrc|\.yarnrc)$/.test(name) || !Buffer.isBuffer(bytes)) {
        fail('Temporary build contains a reserved file', 'CODE_WORKSPACE_INVALID_INPUT');
      }
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: 'wx' });
    }
    const built = await buildWorkspace({ appType, directory: root, recipe: validated });
    const metadata = JSON.parse(fs.readFileSync(path.join(built.buildDirectory, 'build.json')));
    return { ...built, buildDirectory: undefined, metadata, remoteWritten: false, registerable: false };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

module.exports = { capabilities, buildTemporarySources };
