'use strict';

const fs = require('fs');
const path = require('path');
const contract = require('./runtime-contract.json');
const { collectFiles, readRecipe, validateRecipe, readState, describe, sha256, safePath, fail } = require('./files');
const { readDependencies, prepareDependencies, environmentCodes } = require('./build-dependencies');
const { buildIdentity, runtimeBuildId } = require('./build-identity');

/** Resolve external prerequisites in evaluation order without bundling host libraries. */
function runtimeModules(names) {
  const result = new Set();
  const add = input => {
    const name = /^react\/jsx-(dev-)?runtime$/.test(input) ? 'react' : input;
    if (!Object.hasOwn(contract.modules, name)) { fail('Unsupported workspace dependency: ' + input); }
    if (result.has(name)) { return; }
    (contract.modules[name].requires || []).forEach(add);
    result.add(name);
  };
  names.forEach(add);
  return [...result];
}
/** Normalize native compiler paths, including Windows drive letters, to manifest POSIX paths. */
function runtimeOutputPath(file, root = path.resolve('/application'), platformPath = path) {
  const name = platformPath.relative(root, file).split(platformPath.sep).join('/');
  if (!/^(shared|entries)\/[A-Za-z0-9_-]+\.(js|css)$/.test(name)) { fail('Invalid runtime output'); }
  return name;
}
/** In-memory resolution matches the browser working-copy adapter; never read arbitrary node_modules. */
function buildOptions(files, entry, outfile, globalName, shared, dependency) {
  return { entryPoints: [entry], outfile: path.resolve('/application', outfile), bundle: true, write: false,
    metafile: true, format: 'iife', globalName, platform: 'browser', target: 'es2017', jsx: 'transform',
    legalComments: 'none', minifyWhitespace: true, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl', '.gif': 'dataurl', '.svg': 'dataurl',
      '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    plugins: [{ name: 'working-copy', setup(build) {
      const resolveDependency = async (name, resolveDir, kind) => {
        const resolved = await build.resolve(name, { resolveDir, kind, pluginData: { dependencyResolution: true } });
        if (resolved.errors.length || resolved.external || resolved.namespace !== 'file') { return resolved; }
        const real = fs.realpathSync(resolved.path);
        const relative = path.relative(dependency.directory, real);
        if (!relative.startsWith('node_modules' + path.sep)) { throw new Error('Dependency resolved outside the frozen installation'); }
        return { ...resolved, path: relative.split(path.sep).join('/'), namespace: 'frozen-dependency', pluginData: undefined };
      };
      build.onResolve({ filter: /.*/ }, args => {
        const name = args.path;
        if (args.pluginData?.dependencyResolution) { return; }
        if (Object.hasOwn(contract.modules, name) || /^react\/jsx-(dev-)?runtime$/.test(name)) {
          return { path: name, namespace: 'preview-runtime' };
        }
        if (args.namespace === 'frozen-dependency') { return resolveDependency(name, args.resolveDir, args.kind); }
        if (args.namespace === 'file') { return; }
        let target;
        if (args.kind === 'entry-point') { target = name; }
        else if (name.startsWith('@/')) { target = 'src/' + name.slice(2); }
        else if (name.startsWith('.')) { target = path.posix.normalize(path.posix.join(path.posix.dirname(args.importer), name)); }
        else if (dependency && dependency.names.includes(name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0])) {
          return resolveDependency(name, dependency.directory, args.kind);
        } else { throw new Error('Unsupported workspace dependency: ' + name); }
        safePath(target);
        const resolved = [target, ...['.tsx', '.ts', '.jsx', '.js', '.json', '.css'].map(ext => target + ext),
          ...['tsx', 'ts', 'jsx', 'js'].map(ext => target + '/index.' + ext)].find(candidate => Object.hasOwn(files, candidate));
        if (!resolved) { throw new Error('Missing workspace import: ' + name + ' in ' + args.importer); }
        if (shared && resolved === 'src/shared/index.ts') { return { path: 'workspace-shared', namespace: 'preview-runtime' }; }
        return { path: resolved, namespace: 'working-copy' };
      });
      build.onLoad({ filter: /.*/, namespace: 'preview-runtime' }, ({ path: name }) => {
        const contents = name === 'workspace-shared' ? 'module.exports=YidaWorkspaceShared;'
          : /^react\/jsx-(dev-)?runtime$/.test(name)
            ? 'exports.Fragment=window.React.Fragment;exports.jsx=exports.jsxs=exports.jsxDEV=function(type,props,key){return window.React.createElement(type,key===undefined?props:Object.assign({},props,{key:key}));};'
            : `module.exports=window[${JSON.stringify(contract.modules[name].global)}];`;
        return { contents, loader: 'js' };
      });
      build.onLoad({ filter: /.*/, namespace: 'working-copy' }, ({ path: name }) => {
        const ext = path.posix.extname(name).slice(1).toLowerCase();
        if (['scss', 'sass', 'less', 'mdx'].includes(ext)) { throw new Error('Unsupported workspace file: ' + name); }
        return { contents: files[name], loader: ['tsx', 'ts', 'jsx', 'js', 'mjs', 'json', 'css'].includes(ext) ? (ext === 'mjs' ? 'js' : ext) : 'dataurl' };
      });
      build.onLoad({ filter: /.*/, namespace: 'file' }, ({ path: name }) => {
        const root = dependency && path.join(dependency.directory, 'node_modules') + path.sep;
        if (!root || !fs.realpathSync(name).startsWith(root)) { throw new Error('Dependency resolved outside the frozen installation'); }
      });
      build.onLoad({ filter: /.*/, namespace: 'frozen-dependency' }, ({ path: name }) => {
        const file = path.join(dependency.directory, name);
        if (!fs.realpathSync(file).startsWith(path.join(dependency.directory, 'node_modules') + path.sep)) {
          throw new Error('Dependency resolved outside the frozen installation');
        }
        const extension = path.extname(name).slice(1).toLowerCase();
        const loader = ['mjs', 'cjs'].includes(extension) ? 'js' : extension;
        const images = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'woff', 'woff2', 'ttf'];
        if (!['js', 'jsx', 'ts', 'tsx', 'json', 'css', 'txt', ...images].includes(loader)) { throw new Error('Unsupported dependency file: ' + name); }
        return { contents: fs.readFileSync(file), loader: images.includes(loader) ? 'dataurl' : loader === 'txt' ? 'text' : loader,
          resolveDir: path.dirname(file) };
      });
    } }],
  };
}

/** Compile the frozen recipe and emit a registerable manifest only for the exact saved source bytes. */
function validateBuildRecipe(recipe) {
  if (recipe.runtimeAbi !== contract.runtimeAbi ||
      ![`openyida/esbuild@${contract.compilerVersion}/iife-v1`, `openyida/esbuild@${contract.compilerVersion}/shared-iife-v1`].includes(recipe.toolchainRef)) {
    fail('Workspace compiler/ABI does not match the frozen recipe', 'CODE_WORKSPACE_UNSUPPORTED_TOOLCHAIN');
  }
}

async function buildWorkspace(options) {
  const { directory } = options;
  const files = collectFiles(directory);
  const recipe = options.recipe ? validateRecipe(options.recipe, files) : readRecipe(directory, files);
  validateBuildRecipe(recipe);
  const identity = buildIdentity(files, recipe);
  let compiler;
  try { compiler = require('esbuild'); } catch { fail('Node compiler is unavailable', 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE'); }
  if (compiler.version !== contract.compilerVersion) {
    fail('Node compiler does not match the frozen version', 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE');
  }
  const shared = recipe.toolchainRef.endsWith('/shared-iife-v1');
  const dependenciesInput = readDependencies(files, recipe);
  const dependencyDirectory = await prepareDependencies(directory, dependenciesInput);
  const dependency = dependencyDirectory ? { directory: dependencyDirectory, names: dependenciesInput.names } : null;
  const artifacts = {}, dependencies = {}, entries = {};
  const compile = async (entry, outfile, globalName, externalShared) => {
    let result;
    try {
      if (entry !== 'src/shared/index.ts') {
        await require('./theme-check').checkWorkspaceTheme(compiler,
          buildOptions(files, entry, outfile, globalName, false, dependency), entry);
      }
      result = await compiler.build(buildOptions(files, entry, outfile, globalName, externalShared, dependency));
    }
    catch (error) {
      if (!Array.isArray(error.errors) && (environmentCodes.has(error.code) ||
          /^(The service was stopped|The service is no longer running)/.test(error.message || ''))) {
        fail('Node compiler process is unavailable', 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE');
      }
      throw error;
    }
    if (result.warnings.some(warning => ['unsupported-dynamic-import', 'unsupported-require-call'].includes(warning.id))) {
      fail('Imports must use fixed module paths', 'CODE_WORKSPACE_BUILD_FAILED');
    }
    const outputs = [];
    for (const file of result.outputFiles || []) {
      const name = runtimeOutputPath(file.path);
      if (artifacts[name]) { fail('Invalid runtime output'); }
      artifacts[name] = Buffer.from(file.contents); outputs.push(name);
    }
    if (!outputs.includes(outfile)) { fail('Compiler did not produce an entry'); }
    dependencies[outfile] = runtimeModules(['react', 'react-dom', ...Object.keys(result.metafile.inputs)
      .filter(name => name.startsWith('preview-runtime:')).map(name => name.slice(16)).filter(name => name !== 'workspace-shared')]);
    return outputs;
  };
  try {
    const common = shared ? await compile('src/shared/index.ts', 'shared/application.js', 'YidaWorkspaceShared') : [];
    for (const id of Object.keys(recipe.entries).sort()) {
      const entry = recipe.entries[id];
      const outputs = [...common, ...await compile(entry, `entries/${id}.js`, 'YidaComp', shared)];
      const runtimeFiles = outputs.filter(name => name.endsWith('.js'));
      entries[id] = { runtimeFiles, cssFiles: outputs.filter(name => name.endsWith('.css')), assetFiles: [],
        importedModules: runtimeModules(runtimeFiles.flatMap(name => dependencies[name] || [])) };
    }
  } finally {
    if (dependencyDirectory) { fs.rmSync(dependencyDirectory, { recursive: true, force: true }); }
  }
  return writeWorkspaceBuild(options, { files, recipe, identity, artifacts, entries });
}

/** Bind the exact compiled bytes to a local saved source, without compiling a second time. */
function writeWorkspaceBuild(options, { files, recipe, identity, artifacts, entries }) {
  const { appType, directory } = options;
  const descriptors = Object.entries(artifacts).map(([name, bytes]) => ({ path: name, size: bytes.length,
    sha256: sha256(bytes), mediaType: name.endsWith('.css') ? 'text/css' : 'application/javascript', audience: 'runtime' }));
  const state = readState(directory, appType);
  const sourceFiles = describe(files);
  const saved = !!state && Object.keys(sourceFiles).length === Object.keys(state.files).length &&
    Object.entries(sourceFiles).every(([name, value]) => state.files[name]?.sha256 === value.sha256 && state.files[name]?.size === value.size);
  const buildId = runtimeBuildId(identity.inputDigest, saved ? state.sourceSnapshotId : null, recipe.runtimeAbi, descriptors, entries);
  const manifest = { formatVersion: 2, ...(saved ? { workspaceId: state.workspaceId, sourceSnapshotId: state.sourceSnapshotId } : {}),
    buildId, runtimeAbi: recipe.runtimeAbi, files: descriptors, entries };
  const sourceRoot = fs.realpathSync(directory);
  let buildRoot = options['build-dir'] ? path.resolve(options['build-dir']) : path.join(sourceRoot, '.openyida', 'build-' + buildId);
  if (options['build-dir']) {
    if (fs.existsSync(buildRoot) && fs.lstatSync(buildRoot).isSymbolicLink()) { fail('Build output cannot be a symbolic link'); }
    let parent = path.dirname(buildRoot);
    while (!fs.existsSync(parent)) { parent = path.dirname(parent); }
    // Resolve the caller's parent path (including macOS /tmp and /var aliases), not output-owned links.
    buildRoot = path.join(fs.realpathSync(parent), path.relative(parent, buildRoot));
  }
  const relative = path.relative(sourceRoot, buildRoot);
  if (!relative.startsWith('..') && !path.isAbsolute(relative) && !relative.startsWith('.openyida' + path.sep)) {
    fail('Build output must be outside source files or inside .openyida');
  }
  // Refuse symlinked output paths before creating directories or writing artifacts.
  let ancestor = buildRoot;
  while (!fs.existsSync(ancestor)) { ancestor = path.dirname(ancestor); }
  for (let current = ancestor; ; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) { fail('Build output cannot be a symbolic link'); }
    if (path.dirname(current) === current) { break; }
  }
  const output = { 'build.json': Buffer.from(JSON.stringify({ ...identity, sourceFiles, registerable: saved, manifest }, null, 2) + '\n'),
    ...(saved ? { 'runtime.manifest.json': Buffer.from(JSON.stringify(manifest, null, 2) + '\n') } : {}),
    ...Object.fromEntries(Object.entries(artifacts).map(([name, bytes]) => ['files/' + name, bytes])) };
  for (const [name, bytes] of Object.entries(output)) {
    const target = path.join(buildRoot, name);
    let folder = buildRoot;
    for (const part of ['', ...name.split('/').slice(0, -1)]) {
      folder = path.join(folder, part);
      if (fs.existsSync(folder) && fs.lstatSync(folder).isSymbolicLink()) { fail('Build output cannot be a symbolic link'); }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      if (fs.lstatSync(target).isSymbolicLink() || !fs.readFileSync(target).equals(bytes)) { fail('Build output already contains different files'); }
    } else { fs.writeFileSync(target, bytes, { flag: 'wx' }); }
  }
  return { appType, ...identity, buildId, buildDirectory: buildRoot, registerable: saved, compilationVerified: true,
    sourceFilesSha256: sha256(Buffer.from(JSON.stringify(sourceFiles))), entries, manifest, artifacts, published: false };
}
module.exports = { buildWorkspace, writeWorkspaceBuild, validateBuildRecipe, buildOptions, runtimeModules, runtimeOutputPath, contract };
