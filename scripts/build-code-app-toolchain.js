'use strict';

// Maintainer-only generation. Compilation never installs packages or runs project configuration.
const fs = require('fs');
const path = require('path');
const { ROOT, LOCK_PATH, packageDirectory, packageDigest } = require('../lib/code-workspace/code-app-dependencies');
const { sha256 } = require('../lib/code-workspace/files');

const imports = ['react', 'react-dom', 'react-router-dom', 'clsx', 'tailwind-merge', 'class-variance-authority',
  '@radix-ui/react-dialog', '@radix-ui/react-slot', '@radix-ui/react-label', '@radix-ui/react-tabs',
  '@radix-ui/react-separator', 'lucide-react', 'sonner', '@tanstack/react-table', 'react-error-boundary'].sort();
const tools = ['typescript', '@types/react', '@types/react-dom', 'esbuild-wasm', 'tailwindcss', 'postcss', 'autoprefixer', 'tailwindcss-animate'];
const npmLock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
const packages = {};
function visit(name, from) {
  const directory = packageDirectory(name, from);
  const relative = path.relative(ROOT, directory).split(path.sep).join('/');
  if (!relative.startsWith('node_modules/')) { throw new Error('Dependency is outside this installation: ' + name); }
  if (packages[relative]) { return relative; }
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const metadata = npmLock.packages[relative];
  if (!metadata?.integrity || pkg.version !== metadata.version) { throw new Error('Unfrozen dependency: ' + name); }
  packages[relative] = { name: pkg.name, version: pkg.version, integrity: metadata.integrity,
    sha256: packageDigest(directory), dependencies: {} };
  const dependencies = { ...pkg.dependencies, ...Object.fromEntries(Object.entries(pkg.peerDependencies || {})
    .filter(([peer]) => !pkg.peerDependenciesMeta?.[peer]?.optional)) };
  for (const dependency of Object.keys(dependencies).sort()) {
    if (!Object.hasOwn(pkg.optionalDependencies || {}, dependency)) {
      packages[relative].dependencies[dependency] = visit(dependency, directory);
    }
  }
  return relative;
}
const roots = Object.fromEntries([...imports, ...tools].map(name => [name, visit(name, ROOT)]));
const compilerFiles = Object.fromEntries(['code-app.js', 'code-app-dependencies.js', 'code-app-typecheck.js', 'code-app-css.js']
  .map(name => [name, sha256(fs.readFileSync(path.join(path.dirname(LOCK_PATH), name)))]));
const lock = { formatVersion: 1, imports, tools, roots,
  packages: Object.fromEntries(Object.entries(packages).sort(([a], [b]) => a.localeCompare(b, 'en'))), compilerFiles };
fs.writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n');
console.log('CodeApp toolchain frozen: ' + Object.keys(packages).length + ' packages');
