'use strict';

const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');
const { fail, sha256 } = require('./files');
const { readDependencyLock, verifyDependencies, expectedProjectLock } = require('./code-app-dependencies');
const { typecheck } = require('./code-app-typecheck');
const { compileCss } = require('./code-app-css');

const APP_TAG = 'CODE_APP';
const ABI = 'yida-code-app/react19-iife-v1';
const TOOLCHAIN = 'openyida/esbuild@0.25.12/iife-v1';

function requireCodeAppRecipe(recipe, files) {
  if (recipe.runtimeAbi !== ABI || recipe.toolchainRef !== TOOLCHAIN ||
      !recipe.entries || Array.isArray(recipe.entries) || Object.keys(recipe.entries).length !== 1 || !recipe.entries.main) {
    fail('CODE_APP projects require the React 19 CodeApp ABI, the pinned esbuild toolchain and one main entry');
  }
  if (files && !Buffer.from(JSON.stringify(expectedProjectLock(), null, 2) + '\n').equals(files[recipe.lockfilePath])) {
    fail('CodeApp lockfile does not match the supported React 19 toolchain', 'CODE_APP_TOOLCHAIN_MISMATCH');
  }
  if (files?.['package.json']) {
    const project = JSON.parse(files['package.json']);
    const lock = readDependencyLock();
    for (const [name, version] of Object.entries({ ...project.dependencies, ...project.devDependencies })) {
      const pinned = lock.packages['node_modules/' + name];
      if ((!lock.imports.includes(name) && !lock.tools.includes(name)) || pinned?.version !== version) {
        fail('CodeApp dependency must use the pinned version: ' + name, 'CODE_APP_TOOLCHAIN_MISMATCH');
      }
    }
  }
}

function codeAppUrl(baseUrl, appType, params = {}) {
  const url = new URL('/' + encodeURIComponent(appType) + '/code-app', baseUrl || 'https://workspace.invalid');
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return baseUrl ? url.href : url.pathname + url.search;
}

async function testUrl(api, appType, _draftVersion) {
  const link = await api.version('getPreviewUrl');
  if (typeof link !== 'string' || !link) {
    fail('Unable to identify the current CodeApp test version', 'CODE_WORKSPACE_TEST_CONTEXT_UNAVAILABLE');
  }
  const base = new URL(api.baseUrl);
  const url = new URL(link, base);
  if (url.origin !== base.origin || url.pathname !== `/${appType}/preview`) {
    fail('Unable to identify the current CodeApp test version', 'CODE_WORKSPACE_TEST_CONTEXT_UNAVAILABLE');
  }
  return url.href;
}

function codeAppCompilerPlugin(files, entry, lock) {
  const dependencyResolver = {
    locations: Object.entries(lock.locations).sort((a, b) => b[1].length - a[1].length),
    ids: Object.keys(lock.locations).sort((a, b) => b.length - a.length),
    packages: new Map(), requires: new Map(), resolutions: new Map(), paths: new Map(),
  };
  const aliases = {
    react: 'React',
    'react-dom': 'ReactDOM',
    'react/jsx-runtime': 'jsxRuntime',
  };
  const loaders = { '.js': 'js', '.jsx': 'jsx', '.ts': 'ts', '.tsx': 'tsx', '.css': 'css', '.json': 'json' };
  const extensions = ['.tsx', '.ts', '.jsx', '.js', '.json', '.css'];
  return {
    name: 'code-app-source',
    setup(build) {
      build.onResolve({ filter: /^workspace-entry$/ }, args =>
        args.kind === 'entry-point' ? { path: args.path, namespace: 'workspace-entry' } : null);
      build.onLoad({ filter: /.*/, namespace: 'workspace-entry' }, () => ({
        contents: 'import Workspace from ' + JSON.stringify('./' + entry) + '; export default Workspace;',
        loader: 'js',
      }));
      build.onResolve({ filter: /.*/ }, args => {
        if (Object.hasOwn(aliases, args.path)) {
          return { path: args.path, namespace: 'workspace-runtime' };
        }
        if (args.path.startsWith('react-dom/') || args.path.startsWith('react/')) {
          fail('CodeApp root and React runtime are provided by the host: ' + args.path);
        }
        if (args.namespace === 'code-app-dependency' ||
            (!args.path.startsWith('.') && !args.path.startsWith('@/') && args.namespace !== 'workspace-entry')) {
          return resolveDependency(args, lock, dependencyResolver);
        }
        if (!args.path.startsWith('./') && !args.path.startsWith('../') && !args.path.startsWith('@/')) {
          fail('Unsupported CodeApp import: ' + args.path);
        }
        const target = args.path.startsWith('@/') ? path.posix.join('src', args.path.slice(2))
          : path.posix.join(path.posix.dirname(args.importer), args.path);
        const candidates = [target, ...extensions.map(ext => target + ext),
          ...extensions.slice(0, 4).map(ext => path.posix.join(target, 'index' + ext))];
        const source = candidates.find(candidate => Object.hasOwn(files, candidate));
        if (!source) {
          fail('CodeApp import is outside the project, missing, or unsupported: ' + args.path);
        }
        return { path: source, namespace: 'workspace-source' };
      });
      build.onLoad({ filter: /.*/, namespace: 'workspace-runtime' }, args => ({
        contents: 'const host = window.__YIDA_CODE_APP_RUNTIME__;\n' +
          'if (!host || host.abi !== ' + JSON.stringify(ABI) + ' || host.reactVersion !== "19.2.7") ' +
          'throw new Error("CodeApp React 19 runtime is unavailable");\nmodule.exports = host.' + aliases[args.path] + ';',
        loader: 'js',
      }));
      build.onLoad({ filter: /.*/, namespace: 'code-app-dependency' }, args => ({
        contents: fs.readFileSync(dependencyPath(args.path, lock, dependencyResolver)), loader: loaders[path.extname(args.path)] || 'js',
      }));
      build.onLoad({ filter: /.*/, namespace: 'workspace-source' }, args => {
        const loader = loaders[path.posix.extname(args.path).toLowerCase()];
        if (!loader) {
          fail('Unsupported CodeApp source file: ' + args.path);
        }
        return { contents: files[args.path], loader };
      });
    },
  };
}

function resolveDependency(args, lock, resolver) {
  const name = args.path.startsWith('@') ? args.path.split('/').slice(0, 2).join('/') : args.path.split('/')[0];
  if (args.namespace !== 'code-app-dependency' && !lock.imports.includes(name)) {
    fail('Unsupported CodeApp import: ' + args.path);
  }
  const importer = args.namespace === 'code-app-dependency' ? dependencyPath(args.importer, lock, resolver) : path.join(lock.project, 'package.json');
  const importerDirectory = path.dirname(importer);
  const key = importerDirectory + '\0' + args.path;
  if (resolver.resolutions.has(key)) {return resolver.resolutions.get(key);}
  if (!resolver.requires.has(importerDirectory)) {resolver.requires.set(importerDirectory, createRequire(importer));}
  const resolved = resolver.requires.get(importerDirectory).resolve(args.path);
  for (const [id, directory] of resolver.locations) {
    const relative = path.relative(directory, resolved).split(path.sep).join('/');
    if (!relative.startsWith('../') && !path.isAbsolute(relative) && !relative.includes('/node_modules/')) {
      if (!resolver.packages.has(directory)) {
        resolver.packages.set(directory, JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')));
      }
      const pkg = resolver.packages.get(directory);
      // Frozen UI packages publish both CJS and ESM. Preserve their ESM exports and
      // sideEffects contract so one icon does not pull the entire CJS icon catalog.
      let entry = relative;
      if (args.path === pkg.name && typeof pkg.module === 'string') {
        const candidate = path.resolve(directory, pkg.module);
        const moduleRelative = path.relative(directory, candidate).split(path.sep).join('/');
        if (!moduleRelative.startsWith('../') && !path.isAbsolute(moduleRelative) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          entry = moduleRelative;
        }
      }
      const resolution = { path: id + '/' + entry, namespace: 'code-app-dependency',
        sideEffects: pkg.sideEffects === false ? false : undefined };
      resolver.resolutions.set(key, resolution);
      return resolution;
    }
  }
  fail('CodeApp import is not in the frozen dependency set: ' + args.path);
}

function dependencyPath(id, lock, resolver) {
  if (resolver.paths.has(id)) {return resolver.paths.get(id);}
  const pkg = resolver.ids.find(name => id.startsWith(name + '/'));
  if (!pkg) { fail('CodeApp dependency is outside the frozen set: ' + id); }
  const resolved = path.join(lock.locations[pkg], id.slice(pkg.length + 1));
  resolver.paths.set(id, resolved);
  return resolved;
}

async function compileCodeApp(files, recipe, state, directory) {
  requireCodeAppRecipe(recipe, files);
  const lock = verifyDependencies(directory);
  typecheck(files, recipe, lock);
  const esbuild = lock.load('esbuild-wasm');
  if (TOOLCHAIN !== 'openyida/esbuild@' + esbuild.version + '/iife-v1') {
    fail('Installed esbuild version does not match the CodeApp recipe');
  }
  const build = await esbuild.build({
    entryPoints: ['workspace-entry'],
    outfile: 'main.js',
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'YidaCodeApp',
    platform: 'browser',
    target: 'es2017',
    jsx: 'automatic',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent',
    logOverride: { 'unsupported-dynamic-import': 'error', 'unsupported-require-call': 'error' },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [codeAppCompilerPlugin(files, recipe.entries.main, lock)],
  });
  const output = Object.create(null);
  const entry = { runtimeFiles: ['main.js'], cssFiles: [], assetFiles: [], importedModules: [] };
  for (const file of build.outputFiles) {
    const name = path.basename(file.path);
    const content = name === 'main.css' ? await compileCss(file.text, files, lock.load) : Buffer.from(file.contents);
    output['files/' + name] = content;
    if (name === 'main.css') {
      entry.cssFiles.push(name);
    } else if (name !== 'main.js') {
      fail('Unsupported CodeApp build output: ' + name);
    }
  }
  const descriptors = Object.entries(output).map(([name, content]) => ({ path: name.slice(6), size: content.length,
    sha256: sha256(content), mediaType: name.endsWith('.js') ? 'application/javascript' : 'text/css', audience: 'runtime' }))
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const manifest = {
    formatVersion: 2,
    workspaceId: state.workspaceId,
    sourceSnapshotId: state.sourceSnapshotId,
    runtimeAbi: ABI,
    files: descriptors,
    entries: { main: entry },
  };
  manifest.buildId = sha256(JSON.stringify(manifest)).slice(0, 32);
  output['runtime.manifest.json'] = Buffer.from(JSON.stringify(manifest));
  return output;
}

module.exports = { APP_TAG, ABI, TOOLCHAIN, compileCodeApp, requireCodeAppRecipe, testUrl, codeAppUrl };
