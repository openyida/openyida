'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { initWorkspace } = require('../lib/code-workspace/local');
const { buildWorkspace } = require('../lib/code-workspace/build');
const { collectFiles, readRecipe, describe, writeState } = require('../lib/code-workspace/files');
const { buildIdentity } = require('../lib/code-workspace/build-identity');
const { execute, parseArgs } = require('../lib/code-workspace');

let directory, options;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'app-preview-'));
  options = { appType: 'APP_PREVIEW', directory: path.join(directory, 'app') };
  initWorkspace(options);
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

function savedBase() {
  const files = collectFiles(options.directory), recipe = readRecipe(options.directory, files);
  writeState(options.directory, { appType: options.appType, workspaceId: 'W1', sourceSnapshotId: 'S1', revision: 1,
    files: describe(files), recipe, sourceManifestSha256: 'a'.repeat(64), buildRecipeSha256: 'b'.repeat(64) });
}
test('application preview uploads exact bytes without saving source or test versions', async () => {
  savedBase();
  const built = await buildWorkspace(options);
  const api = { baseUrl: 'https://example.test', multipart: jest.fn(async (action, fields, uploads) => {
    expect(action).toBe('createPreview');
    const metadata = JSON.parse(fields.metadata);
    expect(metadata.baseVersion).toBe('V1');
    expect(metadata.expectedRevision).toBe(1);
    expect(uploads.files.every((file, i) => file.content.equals(built.artifacts[fields.path[i]]))).toBe(true);
    return { ...metadata, previewId: 'c'.repeat(32), expiresAt: Date.now() + 10000,
      pageEntries: { 'FORM-HOME': { canvas: 'home' } } };
  }) };
  const result = await execute({ ...options, action: 'app-preview', 'base-version': 'V1' }, api);
  expect(result.url).toBe(`https://example.test/APP_PREVIEW/code-preview/${'c'.repeat(32)}`);
  expect(result.sourceDraftSaved).toBe(false);
  expect(api.multipart).toHaveBeenCalledTimes(1);
});
test('changed source cannot reuse a previously previewed build or confirm it for saving', async () => {
  savedBase(); await buildWorkspace(options);
  const before = buildIdentity(collectFiles(options.directory), readRecipe(options.directory, collectFiles(options.directory)));
  fs.appendFileSync(path.join(options.directory, 'src/pages/home.jsx'), '\n// changed');
  const api = { multipart: jest.fn(), post: jest.fn(), get: jest.fn() };
  await expect(execute({ ...options, action: 'app-preview', 'base-version': 'V1' }, api)).rejects.toThrow(/Build the current source/);
  await expect(execute({ ...options, action: 'save-preview', 'preview-id': 'a'.repeat(32), 'source-digest': before.sourceDigest }, api)).rejects.toThrow(/Source changed/);
  expect(api.post).not.toHaveBeenCalled(); expect(api.multipart).not.toHaveBeenCalled();
});
test('the theme guard sees a Provider imported through a shared module and rejects hooks above it', async () => {
  fs.writeFileSync(path.join(options.directory, 'src/theme.jsx'), `import React from 'react';
    const CanvasThemeContext = React.createContext({});
    export function useCanvasThemeContext(){return React.useContext(CanvasThemeContext);}
    export function CanvasThemeProvider({children}){return <CanvasThemeContext.Provider value={{}}>{children}</CanvasThemeContext.Provider>;}`);
  const entry = path.join(options.directory, 'src/pages/home.jsx');
  fs.writeFileSync(entry, `import React from 'react'; import {CanvasThemeProvider,useCanvasThemeContext} from '../theme';
    function PageContent(){const theme=useCanvasThemeContext(); return <main/>;}
    export default function Home(){return <CanvasThemeProvider><PageContent/></CanvasThemeProvider>;}`);
  await expect(buildWorkspace(options)).resolves.toMatchObject({ compilationVerified: true });
  fs.writeFileSync(entry, `import React from 'react'; import {CanvasThemeProvider,useCanvasThemeContext} from '../theme';
    export default function Home(){const theme=useCanvasThemeContext(); return <CanvasThemeProvider><main/></CanvasThemeProvider>;}`);
  await expect(buildWorkspace(options)).rejects.toMatchObject({ code: 'OPENYIDA_CANVAS_THEME_PROVIDER_INVALID',
    errors: [{ location: { file: 'src/pages/home.jsx', line: 2 } }] });
});
test('independent preview CLI options remain separate from local standalone preview', () => {
  expect(parseArgs(['app-preview', 'APP_PREVIEW', options.directory, '--base-version', 'V1']).action).toBe('app-preview');
  expect(() => parseArgs(['preview', 'APP_PREVIEW', options.directory, '--base-version', 'V1'])).toThrow();
});
