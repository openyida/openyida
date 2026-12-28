'use strict';

const fs = require('fs');
const path = require('path');
const { collectFiles, describe, sha256, safePath, fail, readRecipe, readState } = require('./files');
const { bindPage, canvases } = require('./page-binding');
const { buildCanvasPageSchemaObject } = require('../app/services/canvas-page-schema-builder');
const { canonical } = require('./modules');

const PLAN = '.openyida/migration.json';
const digest = value => sha256(Buffer.from(JSON.stringify(canonical(value)) ?? 'null'));
function nodes(schema) {
  const result = [];
  const visit = node => {
    if (!node || typeof node !== 'object') { return; }
    result.push(node);
    if (Array.isArray(node.children)) { node.children.forEach(visit); }
  };
  (schema.pages || []).forEach(page => (page.componentsTree || []).forEach(visit));
  return result;
}
function writeFile(root, name, content) {
  safePath(name);
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, { flag: 'wx', mode: 0o600 });
}
function readLocal(root, name) {
  safePath(name);
  let current = path.resolve(root);
  for (const part of ['', ...name.split('/')]) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) { fail('Migration files cannot be symbolic links'); }
  }
  return fs.readFileSync(current);
}
function sameContext(left, right) {
  return ['appType', 'corpId', 'baseUrl'].every(key => left[key] && left[key] === right[key]);
}

async function prepareMigration(options, api) {
  const { appType, directory } = options;
  if (fs.existsSync(directory)) { fail('migrate requires a new output directory'); }
  const context = await api.migrationContext();
  if (await api.get('current')) { fail('Application code already exists; pull and edit its current workspace'); }
  const files = collectFiles(options.template);
  const recipe = readRecipe(options.template, files, { allowEmptyEntries: true });
  const entries = {};
  const pages = [];
  const backups = {};
  const skipped = [];
  const seen = new Set();
  for (const page of await api.listPages()) {
    if (page.formType !== 'display') { continue; }
    if (!/^FORM-[A-Za-z0-9_-]+$/.test(page.formUuid || '') || seen.has(page.formUuid)) { fail('Invalid or duplicate page identity'); }
    seen.add(page.formUuid);
    const remote = await api.readPage(page.formUuid);
    const components = nodes(remote.schema);
    const targets = components.filter(node => ['YidaCodeCanvas', 'Jsx'].includes(node.componentName));
    if (!targets.length) { skipped.push({ formUuid: page.formUuid, reason: 'NO_CODE_COMPONENT' }); continue; }
    if (targets.some(node => node.props?.codeBundle?.version === '2')) { fail('Page already references application code; reconcile its existing workspace first'); }
    const pageIndex = pages.length + 1;
    const backupPath = `.openyida/migration-backup/page${pageIndex}.json`;
    backups[backupPath] = Buffer.from(JSON.stringify(remote.schema, null, 2) + '\n');
    const bindings = [];
    for (const [index, node] of targets.entries()) {
      if (!node.id || targets.filter(item => item.id === node.id).length !== 1) { fail('Migration requires unique code component IDs'); }
      const entry = `page${pageIndex}_${index + 1}`;
      const target = `src/migrated/${entry}/index.jsx`;
      if (Object.hasOwn(files, target)) { fail('Migration source path already exists: ' + target); }
      const kind = node.componentName === 'Jsx' ? 'JSX' : 'CANVAS';
      let source;
      if (kind === 'CANVAS') {
        source = node.props?.codeBundle ? await api.legacySource(page.formUuid, node.props.codeBundle) : node.props?.code;
      } else {
        source = remote.schema.actions?.module?.source;
        if (typeof source !== 'string' || !source.trim()) { fail('JSX page has no editable actions.module.source; compiled code cannot be migrated'); }
      }
      if (typeof source !== 'string' || !source.trim()) { fail('Page has no editable source: ' + page.formUuid); }
      const sourceBackup = `.openyida/migration-backup/${entry}.${kind === 'JSX' ? 'oyd' : 'canvas'}.jsx`;
      backups[sourceBackup] = Buffer.from(source);
      if (kind === 'CANVAS') { files[target] = Buffer.from(source); }
      entries[entry] = target;
      bindings.push({ nodeId: node.id, entry, target, kind, sourceBackup,
        sourceSha256: sha256(Buffer.from(source)), status: kind === 'JSX' ? 'NEEDS_CONVERSION' : 'READY' });
    }
    pages.push({ formUuid: page.formUuid, name: page.formName, schemaSha256: digest(remote.schema), backupPath, bindings });
  }
  if (!pages.length) { fail('No legacy code pages were found'); }
  // Every original entry is explicitly replaced by the discovered page map. Template
  // dependencies and lockfile remain intact; no compiler or dependency is invented.
  files['project.json'] = Buffer.from(JSON.stringify({ ...recipe, entries }, null, 2) + '\n');
  const plan = { formatVersion: 1, appType, context, pages, skipped };
  fs.mkdirSync(directory, { recursive: false });
  for (const [name, bytes] of Object.entries(files)) { writeFile(directory, name, bytes); }
  for (const [name, bytes] of Object.entries(backups)) { writeFile(directory, name, bytes); }
  writeFile(directory, PLAN, JSON.stringify(plan, null, 2) + '\n');
  return { appType, directory, planFile: path.join(directory, PLAN), pages,
    skipped, requiresConversion: pages.flatMap(page => page.bindings).filter(binding => binding.kind === 'JSX').length,
    remoteWritten: false, published: false, runtimeVerified: false };
}

function convertJsxSchema(original, page, workspaceId) {
  const next = JSON.parse(JSON.stringify(original));
  const all = nodes(next);
  const binding = page.bindings[0];
  const root = next.pages?.[0]?.componentsTree?.[0];
  // Page-level actions and lifecycle belong to this one JSX program. Mixed designer
  // pages require an explicit redesign; replacing shared actions would break siblings.
  if (next.pages?.length !== 1 || next.pages[0].componentsTree?.length !== 1 || page.bindings.length !== 1 ||
      !root || all.some(node => !['Page', 'RootHeader', 'RootContent', 'RootFooter', 'Jsx'].includes(node.componentName)) ||
      all.filter(node => node.componentName === 'Jsx').length !== 1 ||
      Object.keys(root.methods || {}).some(name => name !== '__initMethods__')) {
    fail('JSX migration requires a dedicated single-JSX page; preserve mixed designer pages for manual conversion');
  }
  const generated = buildCanvasPageSchemaObject('', '', '[]', page.formUuid);
  const generatedPage = generated.pages[0];
  const generatedRoot = generatedPage.componentsTree[0];
  const node = all.find(item => item.id === binding.nodeId);
  if (!node || node.componentName !== 'Jsx') { fail('Original JSX component is missing'); }
  const check = JSON.parse(JSON.stringify(next));
  delete check.actions;
  const checkRoot = check.pages[0].componentsTree[0];
  if (digest(root.methods || {}) !== digest(generatedRoot.methods) ||
      digest(root.lifeCycles?.constructor) !== digest(generatedRoot.lifeCycles.constructor) ||
      Object.keys(root.lifeCycles || {}).some(key => !['constructor', 'componentDidMount', 'componentWillUnmount'].includes(key))) {
    fail('Custom JSX schema lifecycle or methods require manual conversion');
  }
  delete checkRoot.methods;
  delete checkRoot.lifeCycles;
  const checkNode = nodes(check).find(item => item.id === binding.nodeId);
  delete checkNode.props.render;
  function hasActionReference(value) {
    if (!value || typeof value !== 'object') { return false; }
    return value.type === 'actionRef' || Object.values(value).some(hasActionReference);
  }
  if (hasActionReference(check)) { fail('JSX schema has shared action references that require manual conversion'); }
  node.componentName = 'YidaCodeCanvas';
  node.props = { ...canvases(generated)[0].props, ...(node.props?.__style__ ? { __style__: node.props.__style__ } : {}),
    codeBundle: { version: '2', workspaceId, entryId: binding.entry } };
  delete node.props.code;
  delete node.props.runtimeCode;
  root.methods = generatedRoot.methods;
  root.lifeCycles = generatedRoot.lifeCycles;
  next.actions = generated.actions;
  const componentMap = next.pages[0].componentsMap || [];
  if (!Array.isArray(componentMap)) { fail('Invalid JSX page component map'); }
  next.pages[0].componentsMap = [...componentMap.filter(item => item.componentName !== 'YidaCodeCanvas'),
    ...generatedPage.componentsMap.filter(item => item.componentName === 'YidaCodeCanvas')];
  return next;
}

async function bindMigration(options, api) {
  const { appType, directory } = options;
  const plan = JSON.parse(readLocal(directory, PLAN));
  const context = await api.migrationContext();
  if (plan.formatVersion !== 1 || plan.appType !== appType || !sameContext(plan.context, context) || !plan.pages?.length) {
    fail('Migration belongs to another application or login environment');
  }
  const files = collectFiles(directory);
  const recipe = readRecipe(directory, files);
  const state = readState(directory, appType);
  const head = await api.get('current');
  if (!state?.build?.buildId || state.build.sourceSnapshotId !== state.sourceSnapshotId ||
      head?.sourceSnapshotId !== state.sourceSnapshotId || head?.workspaceId !== state.workspaceId || head?.revision !== state.revision ||
      digest(describe(files)) !== digest(state.files)) {
    fail('Push and register the complete converted workspace before migrating page bindings');
  }
  const jsxEntries = plan.pages.flatMap(page => page.bindings).filter(binding => binding.kind === 'JSX').map(binding => binding.entry);
  if (jsxEntries.length) {
    const review = options['jsx-review'] && JSON.parse(fs.readFileSync(options['jsx-review'], 'utf8'));
    if (!review || review.sourceFilesSha256 !== digest(describe(files)) ||
        !jsxEntries.every(entry => review.entries?.includes(entry))) {
      fail('Review all converted JSX behavior and provide --jsx-review for these exact workspace bytes');
    }
  }
  await api.enterTest();
  const prepared = [];
  const completed = [];
  const pageIds = new Set();
  // Preflight every page before the first write. Each save still uses its own
  // server revision; page writes are not an atomic multi-page transaction.
  for (const page of plan.pages) {
    if (!/^FORM-[A-Za-z0-9_-]+$/.test(page.formUuid || '') || pageIds.has(page.formUuid)) { fail('Invalid migration page identity'); }
    pageIds.add(page.formUuid);
    const original = JSON.parse(readLocal(directory, page.backupPath));
    if (digest(original) !== page.schemaSha256) { fail('Original page backup changed'); }
    let target = original;
    const hasJsx = page.bindings.some(binding => binding.kind === 'JSX');
    for (const binding of page.bindings) {
      if (recipe.entries[binding.entry] !== binding.target || !files[binding.target]) { fail('Converted entry is missing'); }
      if (sha256(readLocal(directory, binding.sourceBackup)) !== binding.sourceSha256) { fail('Original source backup changed'); }
      if (binding.kind === 'JSX') {
        const ast = require('@babel/parser').parse(files[binding.target].toString('utf8'), { sourceType: 'module', plugins: ['jsx'] });
        let hasThis = false;
        require('@babel/traverse').default(ast, { ThisExpression() { hasThis = true; } });
        if (hasThis || !ast.program.body.some(statement => statement.type === 'ExportDefaultDeclaration')) {
          fail('Convert JSX instance APIs to a default React component before binding');
        }
      }
    }
    if (hasJsx) { target = convertJsxSchema(original, page, state.workspaceId); }
    else {
      for (const binding of page.bindings) {
        target = bindPage(target, { entry: binding.entry, 'canvas-node-id': binding.nodeId }, state.workspaceId).schema;
      }
    }
    const remote = await api.readPage(page.formUuid);
    if (digest(remote.schema) === digest(target)) { completed.push(page.formUuid); continue; }
    if (digest(remote.schema) !== page.schemaSha256) { fail('Page changed since migration preparation: ' + page.formUuid, 'CODE_WORKSPACE_DRAFT_CONFLICT'); }
    prepared.push({ page, target, revision: remote.revision });
  }
  try {
    for (const item of prepared) {
      const current = await api.get('current');
      if (current?.sourceSnapshotId !== state.sourceSnapshotId || current?.revision !== state.revision) {
        fail('Source draft changed during migration', 'CODE_WORKSPACE_DRAFT_CONFLICT');
      }
      await api.savePage(item.page.formUuid, item.target, item.revision);
      const readback = await api.readPage(item.page.formUuid);
      if (digest(readback.schema) !== digest(item.target)) { fail('Migrated page readback mismatch', 'CODE_WORKSPACE_READBACK_FAILED'); }
      completed.push(item.page.formUuid);
    }
  } catch (error) {
    error.details = { ...error.details, completedPages: completed, pendingPages: plan.pages.map(page => page.formUuid).filter(id => !completed.includes(id)),
      published: false, next: 'Read back test pages before retrying; do not publish a partial migration.' };
    throw error;
  }
  return { appType, completedPages: completed, pageBindingReadbackVerified: true, published: false, runtimeVerified: false };
}

module.exports = { prepareMigration, bindMigration, convertJsxSchema };
