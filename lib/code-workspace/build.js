'use strict';

const fs = require('fs');
const path = require('path');
const contract = require('./runtime-contract.json');
const { collectFiles, readRecipe, readState, describe, sha256, safePath, fail } = require('./files');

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
function buildOptions(files, entry, outfile, globalName, shared) {
  return { entryPoints: [entry], outfile: path.resolve('/application', outfile), bundle: true, write: false,
    metafile: true, format: 'iife', globalName, platform: 'browser', target: 'es2017', jsx: 'transform',
    legalComments: 'none', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'working-copy', setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        const name = args.path;
        if (Object.hasOwn(contract.modules, name) || /^react\/jsx-(dev-)?runtime$/.test(name)) {
          return { path: name, namespace: 'preview-runtime' };
        }
        let target;
        if (args.kind === 'entry-point') { target = name; }
        else if (name.startsWith('@/')) { target = 'src/' + name.slice(2); }
        else if (name.startsWith('.')) { target = path.posix.normalize(path.posix.join(path.posix.dirname(args.importer), name)); }
        else { throw new Error('Unsupported workspace dependency: ' + name); }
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
    } }],
  };
}

/** Compile the frozen recipe and emit a registerable manifest only for the exact saved source bytes. */
async function buildWorkspace(options) {
  const { directory, appType } = options;
  const files = collectFiles(directory);
  const recipe = readRecipe(directory, files);
  const compiler = require('esbuild');
  if (compiler.version !== contract.compilerVersion || recipe.runtimeAbi !== contract.runtimeAbi ||
      ![`openyida/esbuild@${compiler.version}/iife-v1`, `openyida/esbuild@${compiler.version}/shared-iife-v1`].includes(recipe.toolchainRef)) {
    fail('Workspace compiler/ABI does not match the frozen recipe');
  }
  const shared = recipe.toolchainRef.endsWith('/shared-iife-v1');
  const artifacts = {}, dependencies = {}, entries = {};
  const compile = async (entry, outfile, globalName, externalShared) => {
    const result = await compiler.build(buildOptions(files, entry, outfile, globalName, externalShared));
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
  const common = shared ? await compile('src/shared/index.ts', 'shared/application.js', 'YidaWorkspaceShared') : [];
  for (const [id, entry] of Object.entries(recipe.entries)) {
    const outputs = [...common, ...await compile(entry, `entries/${id}.js`, 'YidaComp', shared)];
    const runtimeFiles = outputs.filter(name => name.endsWith('.js'));
    entries[id] = { runtimeFiles, cssFiles: outputs.filter(name => name.endsWith('.css')), assetFiles: [],
      importedModules: runtimeModules(runtimeFiles.flatMap(name => dependencies[name] || [])) };
  }
  const descriptors = Object.entries(artifacts).map(([name, bytes]) => ({ path: name, size: bytes.length,
    sha256: sha256(bytes), mediaType: name.endsWith('.css') ? 'text/css' : 'application/javascript', audience: 'runtime' }));
  const state = readState(directory, appType);
  const sourceFiles = describe(files);
  const saved = !!state && Object.keys(sourceFiles).length === Object.keys(state.files).length &&
    Object.entries(sourceFiles).every(([name, value]) => state.files[name]?.sha256 === value.sha256 && state.files[name]?.size === value.size);
  const buildId = sha256(Buffer.from(JSON.stringify({ sourceSnapshotId: saved ? state.sourceSnapshotId : null,
    runtimeAbi: recipe.runtimeAbi, files: descriptors, entries }))).slice(0, 32);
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
  const output = { 'build.json': Buffer.from(JSON.stringify({ sourceFiles, registerable: saved, manifest }, null, 2) + '\n'),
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
  return { appType, buildId, buildDirectory: buildRoot, registerable: saved, compilationVerified: true,
    sourceFilesSha256: sha256(Buffer.from(JSON.stringify(sourceFiles))), entries, manifest, artifacts, published: false };
}
module.exports = { buildWorkspace, buildOptions, runtimeModules, runtimeOutputPath, contract };
