'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const { initWorkspace } = require('../lib/code-workspace/local');
const { collectFiles, describe, sha256 } = require('../lib/code-workspace/files');
const { applyModuleChanges } = require('../lib/code-workspace/modules');
const { exportWorkspace, validateWorkspace, stageWorkspace, importWorkspace, remapBindings, remapSource, digest } = require('../lib/code-workspace/portable');

let root, recipe, files, head, forms, api;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-portable-test-'));
  ({ recipe } = initWorkspace({ appType: 'APP_OLD', directory: path.join(root, 'source') }));
  files = collectFiles(path.join(root, 'source'));
  files['src/pages/home.jsx'] = Buffer.from("import React from 'react';import './home.css';export default()=> <a href={'/APP_OLD/view/FORM-OLD'}>Home</a>;\n");
  const { entries, ...frozen } = recipe;
  head = { workspaceId: 'OLD_WORKSPACE', sourceSnapshotId: 'OLD_SNAPSHOT', revision: 4, files: describe(files),
    modules: [{ moduleId: 'OLD_MODULE', name: 'Shared home', entryPath: recipe.entries.home, defaultInstall: true }],
    sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: sha256(Buffer.from(JSON.stringify(frozen))) };
  forms = [{ formUuid: 'FORM-OLD', formType: 'display', schema: { pages: [{ componentsTree: [{ componentName: 'YidaCodeCanvas',
    props: { codeBundle: { version: '2', workspaceId: head.workspaceId, entryId: 'home', buildId: 'OLD_BUILD' } } }] }] } }];
  api = { get: jest.fn(async () => head), downloadArchive: jest.fn(async () => zipSync({
    'workspace.json': Buffer.from(JSON.stringify({ ...head, formatVersion: 1, buildRecipe: frozen, entries })),
    ...Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['files/' + name, bytes])),
  })) };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const exported = () => exportWorkspace('APP_OLD', forms, api);

test('portable export contains full verified source, CSS, recipe and module catalog, excluding build identities', async () => {
  const portable = await exported();
  expect(portable).toMatchObject({ format: 'openyida.workspace-package@1', sourceKind: 'draft', recipe, modules: head.modules });
  expect(portable.buildId).toBeUndefined();
  expect(validateWorkspace(portable, forms)).toEqual(files);
  const staged = stageWorkspace(portable, forms);
  try { expect(collectFiles(staged.directory)).toEqual(files); }
  finally { staged.cleanup(); }
});

test('source-only workspaces can be exported explicitly without page bindings', async () => {
  expect(await exportWorkspace('APP_OLD', [], api)).toBeNull();
  expect(await exportWorkspace('APP_OLD', [], api, true)).toMatchObject({ recipe });
});

test.each(['checksum', 'content', 'path', 'entry', 'module'])('preflight rejects damaged %s before target writes', async kind => {
  const portable = await exported();
  if (kind === 'checksum') { portable.sha256 = 'bad'; }
  if (kind === 'content') { portable.files['src/pages/home.jsx'].content = Buffer.from('bad').toString('base64'); }
  if (kind === 'path') { portable.files['../escape'] = portable.files['src/pages/home.jsx']; }
  if (kind === 'entry') { portable.recipe.entries = {}; }
  if (kind === 'module') { portable.modules[0].entryPath = 'missing.ts'; }
  if (kind !== 'checksum') { const payload = { ...portable }; delete payload.sha256; portable.sha256 = digest(payload); }
  expect(() => validateWorkspace(portable, forms)).toThrow();
});

test('export rejects concurrent source updates instead of mixing versions', async () => {
  api.get.mockResolvedValueOnce(head).mockResolvedValueOnce({ ...head, sourceSnapshotId: 'NEW', revision: 5 });
  await expect(exported()).rejects.toMatchObject({ code: 'CODE_WORKSPACE_DRAFT_CONFLICT' });
});

test('import creates new workspace/modules/build, maps source references and preserves source package', async () => {
  const portable = await exported();
  const original = JSON.stringify(portable);
  const staged = stageWorkspace(portable, forms);
  let current = null;
  let savedFiles;
  const target = {
    get: jest.fn(async action => action === 'limits' ? { maxSourceFileCount: 1000, maxSourceSnapshotBytes: 64 * 1024 * 1024 } : current),
    multipart: jest.fn(async (action, fields, body) => {
      if (action === 'registerBuild') { return { workspaceId: current.workspaceId, sourceSnapshotId: current.sourceSnapshotId,
        buildId: JSON.parse(body.runtimeManifest.content).buildId }; }
      expect(action).toBe('saveDraft');
      savedFiles = Object.fromEntries(fields.path.map((name, index) => [name, body.files[index].content]));
      const changes = JSON.parse(fields.moduleChanges);
      const catalog = applyModuleChanges([], changes, 'NEW_WORKSPACE', 0, savedFiles);
      current = { workspaceId: 'NEW_WORKSPACE', sourceSnapshotId: 'NEW_SNAPSHOT', revision: 1, files: describe(savedFiles), modules: catalog.modules,
        createdModuleIds: catalog.createdModuleIds };
      return current;
    }),
  };
  try {
    const result = await importWorkspace(portable, staged, 'APP_NEW', 'APP_OLD', new Map([['FORM-OLD', 'FORM-NEW']]), target);
    expect(result).toMatchObject({ status: 'registered', workspaceId: 'NEW_WORKSPACE', sourceSnapshotId: 'NEW_SNAPSHOT', published: false });
    expect(result.moduleIdMap.OLD_MODULE).toMatch(/^[a-f0-9]{32}$/);
    expect(result.buildId).toMatch(/^[a-f0-9]{32}$/);
    expect(savedFiles['src/pages/home.jsx'].toString()).toContain('/APP_NEW/view/FORM-NEW');
    expect(savedFiles['src/pages/home.css']).toEqual(files['src/pages/home.css']);
    expect(JSON.stringify(portable)).toBe(original);
    const schema = remapBindings(structuredClone(forms[0].schema), 'OLD_WORKSPACE', result.workspaceId);
    expect(schema.pages[0].componentsTree[0].props.codeBundle).toEqual({ version: '2', workspaceId: 'NEW_WORKSPACE', entryId: 'home' });
  } finally { staged.cleanup(); }
});

test('source remapping preserves executable code and unrelated identifiers while mapping literal URLs/templates', () => {
  const result = remapSource({ 'app.ts': Buffer.from('const APP_OLD_suffix=1; const url=`/APP_OLD/${id}/FORM-OLD`; const x="APP_OLD";') },
    'APP_OLD', 'APP_NEW', new Map([['FORM-OLD', 'FORM-NEW']]));
  expect(result['app.ts'].toString()).toBe('const APP_OLD_suffix=1; const url=`/APP_NEW/${id}/FORM-NEW`; const x="APP_NEW";');
});
