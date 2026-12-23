'use strict';
const { scaffoldRoot } = require('./helpers/code-app');

const fs = require('fs');
const path = require('path');
const { readCodeAppTemplate } = require('../lib/code-workspace/code-app-template');
const { readRecipe } = require('../lib/code-workspace/files');
const { compileCodeApp, ABI } = require('../lib/code-workspace/code-app');

test('published CodeApp data, connector and report examples typecheck with the shipped starter', async () => {
  const { files } = readCodeAppTemplate();
  const directory = path.resolve(__dirname, '../yida-skills/skills/yida-code-app/references');
  let count = 0;
  for (const name of ['data-and-tools.md', 'report-cards.md']) {
    const markdown = fs.readFileSync(path.join(directory, name), 'utf8');
    for (const match of markdown.matchAll(/```tsx\n([\s\S]*?)```/g)) {
      files[`src/skill-examples/example-${count++}.tsx`] = Buffer.from(match[1]);
    }
  }
  expect(count).toBeGreaterThan(0);
  // The real compiler checks unused example modules too; no credentials or live API are needed.
  const built = await compileCodeApp(files, readRecipe('', files), {
    workspaceId: '1'.repeat(32), sourceSnapshotId: 'a'.repeat(16),
  }, scaffoldRoot);
  expect(JSON.parse(built['runtime.manifest.json']).runtimeAbi).toBe(ABI);
}, 30000);
