'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _private: { buildEmptyFormSchema, buildFormSchema } } = require('../lib/app/create-form');

const bin = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');
const draftUsage = 'openyida create-form draft < request.json';

function runCli(workspace, args, input) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: workspace,
    env: {
      HOME: workspace,
      USERPROFILE: workspace,
      OPENYIDA_LANG: 'en',
      OPENYIDA_NO_AUTO_UPDATE: '1',
      NO_COLOR: '1',
    },
    input,
    encoding: 'utf8',
    timeout: 5000,
  });
}

function formFields(draft) {
  const [page] = draft.componentsTree;
  const content = page.children.find(node => node.componentName === 'RootContent');
  return content.children.find(node => node.componentName === 'FormContainer').children;
}

describe('create-form draft CLI', () => {
  let workspace;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-draft-cli-'));
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  function runDraft(input, args = []) {
    return runCli(workspace, ['create-form', 'draft', ...args], input);
  }

  test('returns a complete candidate without initializing a workspace', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
    const changes = [{ action: 'add', field: { type: 'EmployeeField', label: '负责人' } }];
    const result = runDraft(JSON.stringify({ draft, changes }));

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    expect(candidate.draft.schemaVersion).toBe('5.0');
    expect(candidate.draft).not.toHaveProperty('pages');
    expect(candidate.draft.componentsMap).toEqual(expect.arrayContaining([
      expect.objectContaining({ componentName: 'EmployeeField' }),
    ]));
    expect(candidate.changes).toMatchObject([{ action: 'add', label: '负责人' }]);
    expect(fs.readdirSync(workspace)).toEqual([]);
  });

  test('inserts a native rich text field at the requested position and preserves unsaved content', () => {
    const { pages: [page], ...root } = buildFormSchema('缺陷反馈', [
      { type: 'TextField', label: '标题' },
      { type: 'TextareaField', label: '备注' },
    ], 'FORM_TEST', 'corp', 'APP_TEST');
    const draft = { ...root, ...page, extension: { customSetting: { enabled: true } } };
    const [title] = formFields(draft);
    title.props.placeholder = { zh_CN: '请填写未保存的标题' };
    const changes = [{
      action: 'add',
      after: '标题',
      field: { type: 'EditorField', label: '复现步骤', required: true },
    }];
    const request = JSON.stringify({ draft, changes });
    const inputDraft = JSON.parse(request).draft;
    const result = runDraft(request);

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const candidate = JSON.parse(result.stdout);
    const fields = formFields(candidate.draft);
    const [originalTitle, originalNote] = formFields(inputDraft);
    expect(fields).toEqual([
      originalTitle,
      expect.objectContaining({
        componentName: 'EditorField',
        props: expect.objectContaining({
          label: expect.objectContaining({ zh_CN: '复现步骤' }),
          saveType: 'asl',
          validation: expect.arrayContaining([expect.objectContaining({ type: 'required' })]),
        }),
      }),
      originalNote,
    ]);
    expect(candidate.draft.extension).toEqual(inputDraft.extension);
    expect(candidate.draft.actions).toEqual(inputDraft.actions);
    expect(candidate.draft.utils).toEqual(inputDraft.utils);
    expect(candidate.draft.componentsMap).toContainEqual(expect.objectContaining({ componentName: 'EditorField' }));
    expect(candidate.changes).toMatchObject([{ action: 'add', type: 'EditorField', label: '复现步骤' }]);
  });

  test('reports malformed JSON without writing a candidate', () => {
    const invalid = runDraft('{');
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('Expected a JSON object on stdin');
  });

  test('rejects the server selector V5 as a draft schema version', () => {
    const { pages: [page], ...root } = buildEmptyFormSchema();
    const draft = { ...root, ...page, schemaVersion: 'V5' };
    const changes = [{ action: 'add', field: { type: 'TextField', label: '说明' } }];
    const invalid = runDraft(JSON.stringify({ draft, changes }));
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('Expected a native superform 5.0 draft');
  });

  test('rejects an argument in place of stdin redirection', () => {
    const invalid = runDraft('', ['request.json']);
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain(draftUsage);
  });

  test('keeps the documented usage line used for capability detection', () => {
    const help = runDraft('', ['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout.split(/\r?\n/)).toContain(draftUsage);
  });

  test('advertises JSON output and a local argv without shell redirection tokens', () => {
    const result = runCli(workspace, ['commands', '--json']);
    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    const { commands } = JSON.parse(result.stdout);
    expect(commands.find(command => command.id === 'create-form.draft')).toMatchObject({
      usage: draftUsage,
      args: [],
      canonical: { argv_template: ['create-form', 'draft'] },
      requires_login: false,
      output: 'json',
      managed_run: { scope: 'local' },
      side_effect: { kind: 'local_read', mutates_local: false, mutates_yida: false },
    });
  });
});
