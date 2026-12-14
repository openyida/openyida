'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _private: { buildFormSchema } } = require('../lib/app/create-form');
const {
  assertDesignerDraftInvocation,
  readDesignerDraftContext,
} = require('../lib/core/designer-draft');

const bin = process.env.OPENYIDA_TEST_BIN || path.resolve(__dirname, '../bin/yida.js');

function designerEnv(draftFile, overrides = {}) {
  return {
    OPENYIDA_DESIGNER_DRAFT_FILE: draftFile,
    OPENYIDA_DESIGNER_KIND: 'form',
    OPENYIDA_DESIGNER_APP_TYPE: 'APP_TEST',
    ...overrides,
  };
}

function buildCanvas() {
  const { pages: [page], ...root } = buildFormSchema('草稿', [{ type: 'TextField', label: '姓名' }], 'FORM_TEST', 'corp', 'APP_TEST');
  return { ...root, ...page, schemaType: 'superform', schemaVersion: '5.0' };
}

function flowCanvas() {
  return {
    schema: {
      componentName: 'CanvasEngine', id: 'canvas', props: {},
      children: [
        { componentName: 'ApplyNode', id: 'apply', props: {} },
        { componentName: 'EndNode', id: 'end', props: {} },
      ],
    },
  };
}

describe('designer draft guard', () => {
  test('does nothing outside designer draft mode', () => {
    expect(readDesignerDraftContext({})).toBeNull();
    expect(assertDesignerDraftInvocation('create-form', ['update', 'APP_TEST', 'FORM_TEST'], { env: {} })).toBeNull();
  });

  test('resolves relative draft files against the project root', () => {
    const projectRoot = path.resolve('workspace', 'project');
    const context = readDesignerDraftContext(
      designerEnv('.cache/openyida/designer-draft.json', { OPENYIDA_DESIGNER_SELECTED: 'a, b' }),
      { resolveRoot: () => projectRoot },
    );
    expect(context).toEqual({
      draftFile: path.join(projectRoot, '.cache', 'openyida', 'designer-draft.json'),
      kind: 'form',
      appType: 'APP_TEST',
      selectedNodeIds: ['a', 'b'],
    });
  });

  test('requires a valid designer kind and appType', () => {
    expect(() => readDesignerDraftContext(designerEnv('/tmp/d.json', { OPENYIDA_DESIGNER_KIND: 'page' })))
      .toThrow(expect.objectContaining({ code: 'DESIGNER_DRAFT_COMMAND_BLOCKED' }));
    expect(() => readDesignerDraftContext(designerEnv('/tmp/d.json', { OPENYIDA_DESIGNER_APP_TYPE: 'bad' })))
      .toThrow(expect.objectContaining({ code: 'DESIGNER_DRAFT_COMMAND_BLOCKED' }));
  });

  test.each([
    ['create-form', ['draft', '--data-file', 'changes.json']],
    ['process', ['draft', '--data-file', 'changes.json']],
    ['formula', ['check', 'SUM(1,2)']],
    ['get-schema', ['APP_TEST', 'FORM_TEST']],
    ['create-form', ['update', '--help']],
  ])('allows read-only or offline command %s %j', (command, args) => {
    const env = designerEnv('/tmp/designer.json');
    expect(assertDesignerDraftInvocation(command, args, { env })).toMatchObject({ appType: 'APP_TEST' });
  });

  test.each([
    ['create-form', ['update', 'APP_TEST', 'FORM_TEST', '[]']],
    ['publish', ['APP_TEST', 'FORM_TEST']],
    ['configure-process', ['APP_TEST', 'FORM_TEST', 'process.json']],
    ['login', []],
    ['logout', []],
    ['definitely-unknown', []],
  ])('blocks online writes, identity changes and unknown commands: %s %j', (command, args) => {
    const env = designerEnv('/tmp/designer.json');
    expect(() => assertDesignerDraftInvocation(command, args, { env }))
      .toThrow(expect.objectContaining({ code: 'DESIGNER_DRAFT_COMMAND_BLOCKED' }));
  });

  test('blocks read-only queries for another application', () => {
    const env = designerEnv('/tmp/designer.json');
    expect(() => assertDesignerDraftInvocation('get-schema', ['APP_OTHER', 'FORM_TEST'], { env }))
      .toThrow(expect.objectContaining({ code: 'DESIGNER_DRAFT_COMMAND_BLOCKED', details: expect.objectContaining({ appType: 'APP_OTHER' }) }));
  });
});

describe('designer draft CLI', () => {
  let workspace;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-designer-draft-'));
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  function runCli(args, env = {}) {
    const systemEnv = process.platform === 'win32'
      ? Object.fromEntries(Object.entries(process.env)
        .filter(([name]) => /^(SystemRoot|WINDIR|ComSpec|PATH|PATHEXT|TEMP|TMP)$/i.test(name)))
      : { PATH: process.env.PATH };
    const result = spawnSync(process.execPath, [bin, ...args], {
      cwd: workspace,
      env: {
        ...systemEnv,
        HOME: workspace,
        USERPROFILE: workspace,
        OPENYIDA_LANG: 'en',
        OPENYIDA_NO_AUTO_UPDATE: '1',
        NO_COLOR: '1',
        ...env,
      },
      encoding: 'utf8',
      // A rejected online command still records its diagnostic locally. On
      // Windows, the first log directory uses a bounded PowerShell ACL probe
      // (15 seconds plus the directory batch), before the CLI can exit.
      timeout: process.platform === 'win32' ? 30000 : 10000,
    });
    if (result.error) { throw result.error; }
    return result;
  }

  test('form draft refines the designer draft file in place and prints only a summary', () => {
    const draftFile = path.join(workspace, 'designer-draft.json');
    fs.writeFileSync(draftFile, JSON.stringify(buildCanvas()));
    const env = designerEnv(draftFile);
    const first = runCli(['create-form', 'draft', '--data-file', JSON.stringify([
      { action: 'add', field: { type: 'TextField', label: '备注' } },
    ])], env);
    expect(first.status).toBe(0);
    const summary = JSON.parse(first.stdout);
    expect(summary).toMatchObject({ output: draftFile, changes: [expect.objectContaining({ action: 'add', label: '备注' })] });
    expect(summary.draft).toBeUndefined();

    const second = runCli(['create-form', 'draft', '--data-file', JSON.stringify([
      { action: 'add', field: { type: 'TextField', label: '电话' } },
    ])], env);
    expect(second.status).toBe(0);
    const candidate = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    const labels = JSON.stringify(candidate);
    expect(labels).toContain('备注');
    expect(labels).toContain('电话');
  });

  test('form draft writes to an explicit --output without designer mode', () => {
    const canvasFile = path.join(workspace, 'canvas.json');
    const outputFile = path.join(workspace, 'out', 'candidate.json');
    fs.writeFileSync(canvasFile, JSON.stringify(buildCanvas()));
    const result = runCli(['create-form', 'draft', '--draft-file', canvasFile, '--data-file', JSON.stringify([
      { action: 'add', field: { type: 'TextField', label: '备注' } },
    ]), '--output', outputFile]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ output: outputFile });
    expect(JSON.stringify(JSON.parse(fs.readFileSync(outputFile, 'utf8')))).toContain('备注');
    expect(JSON.stringify(JSON.parse(fs.readFileSync(canvasFile, 'utf8')))).not.toContain('备注');
  });

  test('form draft refuses a flow designer context', () => {
    const draftFile = path.join(workspace, 'designer-draft.json');
    fs.writeFileSync(draftFile, JSON.stringify(flowCanvas()));
    const result = runCli(['create-form', 'draft', '--data-file', '[{"action":"add","field":{"type":"TextField","label":"x"}}]'],
      designerEnv(draftFile, { OPENYIDA_DESIGNER_KIND: 'approval_flow' }));
    expect(result.status).not.toBe(0);
    expect(fs.readFileSync(draftFile, 'utf8')).toBe(JSON.stringify(flowCanvas()));
  });

  test('process draft uses the designer context defaults and writes the candidate', () => {
    const draftFile = path.join(workspace, 'designer-draft.json');
    fs.writeFileSync(draftFile, JSON.stringify(flowCanvas()));
    const result = runCli(['process', 'draft', '--data-file', JSON.stringify([
      { op: 'insert', afterId: 'apply', nodes: [{ type: 'approval', name: '负责人审批', approver: 'originator' }] },
    ])], designerEnv(draftFile, { OPENYIDA_DESIGNER_KIND: 'approval_flow' }));
    expect(result.status).toBe(0);
    const summary = JSON.parse(result.stdout);
    expect(summary).toMatchObject({ ok: true, output: draftFile, diffSummary: expect.any(Array), outline: expect.any(Object) });
    expect(summary.draft).toBeUndefined();
    const candidate = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    expect(candidate.schema.children.map(node => node.componentName)).toEqual(['ApplyNode', 'ApprovalNode', 'EndNode']);
  });

  test('process draft rejects a kind that differs from the designer context', () => {
    const draftFile = path.join(workspace, 'designer-draft.json');
    fs.writeFileSync(draftFile, JSON.stringify(flowCanvas()));
    const result = runCli(['process', 'draft', '--kind', 'logic_flow', '--data-file', '[]'],
      designerEnv(draftFile, { OPENYIDA_DESIGNER_KIND: 'approval_flow' }));
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 'FLOW_DRAFT_INVALID_ARGUMENTS' });
  });

  test('online write commands are blocked before any login or network access', () => {
    const draftFile = path.join(workspace, 'designer-draft.json');
    const source = JSON.stringify(buildCanvas());
    fs.writeFileSync(draftFile, source);
    const result = runCli(['create-form', 'update', 'APP_TEST', 'FORM_TEST', '[]', '--json'], designerEnv(draftFile));
    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('DESIGNER_DRAFT_COMMAND_BLOCKED');
    expect(fs.readFileSync(draftFile, 'utf8')).toBe(source);
  });
});
