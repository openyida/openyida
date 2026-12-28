'use strict';

jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), execFile: jest.fn() }));
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const childProcess = require('child_process');
const { initWorkspace } = require('../lib/code-workspace/local');
const { buildWorkspace } = require('../lib/code-workspace/build');
const { buildTemporarySources } = require('../lib/code-workspace/build-worker');
const { readDependencies, prepareDependencies } = require('../lib/code-workspace/build-dependencies');
const { buildIdentity } = require('../lib/code-workspace/build-identity');
const { collectFiles, readRecipe, sha256 } = require('../lib/code-workspace/files');

let root, options;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-deps-'));
  options = { appType: 'APP_DEPS', directory: path.join(root, 'app') };
  initWorkspace(options);
  const pkg = { name: 'app', version: '1.0.0', dependencies: { 'example-browser-package': '1.0.0' },
    scripts: { install: 'this must not execute' } };
  const lock = { name: 'app', version: '1.0.0', lockfileVersion: 3, packages: {
    '': { name: 'app', version: '1.0.0', dependencies: pkg.dependencies },
    'node_modules/example-browser-package': { version: '1.0.0', resolved: 'https://registry.example/package.tgz', integrity: 'sha512-Zg==' },
  } };
  fs.writeFileSync(path.join(options.directory, 'package.json'), JSON.stringify(pkg));
  const bytes = Buffer.from(JSON.stringify(lock));
  fs.writeFileSync(path.join(options.directory, 'package-lock.json'), bytes);
  const recipeFile = path.join(options.directory, 'project.json');
  const recipe = JSON.parse(fs.readFileSync(recipeFile));
  recipe.lockfilePath = 'package-lock.json'; recipe.lockfileHash = sha256(bytes);
  fs.writeFileSync(recipeFile, JSON.stringify(recipe));
  fs.writeFileSync(path.join(options.directory, 'src/pages/home.jsx'), "import Widget from 'example-browser-package';export default Widget;");
  childProcess.execFile.mockImplementation((_node, args, config, callback) => {
    expect(args).toContain('--ignore-scripts'); expect(args).toContain('ci');
    const folder = path.join(config.cwd, 'node_modules/example-browser-package');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'package.json'), '{"name":"example-browser-package","version":"1.0.0","main":"index.js"}');
    fs.writeFileSync(path.join(folder, 'index.js'), "const React=require('react');require('./style.css');module.exports=()=>React.createElement('span',null,'bundled');");
    fs.writeFileSync(path.join(folder, 'style.css'), '.widget{color:red}');
    callback(null, { stdout: '', stderr: '' });
  });
});
afterEach(() => { childProcess.execFile.mockReset(); fs.rmSync(root, { recursive: true, force: true }); });
function frozen() {
  const files = collectFiles(options.directory), recipe = readRecipe(options.directory, files);
  return { appType: options.appType, files, recipe, ...buildIdentity(files, recipe) };
}

test('a frozen browser dependency is bundled while transitive React remains the host React', async () => {
  const built = await buildWorkspace(options);
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) };
  const sandbox = { window: { React } };
  vm.runInNewContext(built.artifacts['entries/home.js'].toString(), sandbox);
  expect(sandbox.YidaComp.default()).toEqual({ type: 'span', props: null, children: ['bundled'] });
  expect(built.artifacts['entries/home.css'].toString()).toContain('color:red');
  expect(built.entries.home.importedModules).toEqual(['react', 'react-dom']);
  expect(childProcess.execFile).toHaveBeenCalledTimes(1);
  expect(fs.readdirSync(path.join(options.directory, '.openyida')).some(name => name.startsWith('dependencies-'))).toBe(false);
});
test('temporary install paths do not change Agent and worker artifact bytes', async () => {
  const input = frozen();
  const local = await buildWorkspace(options), server = await buildTemporarySources(input);
  expect(server.artifacts).toEqual(local.artifacts);
  expect(server.buildId).toBe(local.buildId);
});
test('network and registry-auth errors are environmental; dependency graph errors are not', async () => {
  const input = frozen();
  const dependency = readDependencies(input.files, input.recipe);
  for (const code of ['ENOTFOUND', 'E401', 'E403', 'ETIMEDOUT']) {
    await expect(prepareDependencies(options.directory, dependency, async () => { throw Object.assign(new Error('unreachable'), { code }); }))
      .rejects.toMatchObject({ code: 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE' });
  }
  await expect(prepareDependencies(options.directory, dependency, async () => { throw Object.assign(new Error('lock mismatch'), { stderr: 'npm error code EUSAGE' }); }))
    .rejects.toMatchObject({ code: 'CODE_WORKSPACE_DEPENDENCY_INVALID' });
});
test('unfrozen, linked and credential-bearing dependencies fail before installation', () => {
  const input = frozen();
  for (const update of [
    lock => { delete lock.packages['node_modules/example-browser-package'].integrity; },
    lock => { lock.packages['node_modules/example-browser-package'].link = true; },
    lock => { lock.packages['node_modules/example-browser-package'].resolved = 'https://user:secret@registry.example/package.tgz'; },
  ]) {
    const lock = JSON.parse(input.files['package-lock.json']); update(lock);
    const files = { ...input.files, 'package-lock.json': Buffer.from(JSON.stringify(lock)) };
    expect(() => readDependencies(files, input.recipe)).toThrow();
  }
  expect(childProcess.execFile).not.toHaveBeenCalled();
});
