'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _private: { buildEmptyFormSchema } } = require('../lib/app/create-form');

const bin = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');

function runDraft(workspace, input, args = []) {
  return spawnSync(process.execPath, [bin, 'create-form', 'draft', ...args], {
    cwd: workspace,
    env: { HOME: workspace, USERPROFILE: workspace, OPENYIDA_LANG: 'en', NO_COLOR: '1' },
    input,
    encoding: 'utf8',
    timeout: 5000,
  });
}

test('draft CLI returns a complete candidate without initializing a workspace', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-draft-cli-'));
  try {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
    const changes = [{ action: 'add', field: { type: 'EmployeeField', label: '负责人' } }];
    const result = runDraft(workspace, JSON.stringify({ draft, changes }));

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    expect(candidate.draft.schemaVersion).toBe('5.0');
    expect(candidate.draft).not.toHaveProperty('pages');
    expect(candidate.draft.componentsMap).toEqual(expect.arrayContaining([
      expect.objectContaining({ componentName: 'EmployeeField' }),
    ]));
    expect(candidate.changes).toMatchObject([{ action: 'add', label: '负责人' }]);
    expect(fs.readdirSync(workspace)).toEqual([]);

    const invalid = runDraft(workspace, '{');
    expect(invalid.status).not.toBe(0);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('Expected a JSON object on stdin');
    const help = runDraft(workspace, '', ['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('create-form draft');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
