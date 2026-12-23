'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { verifyDependencies } = require('../lib/code-workspace/code-app-dependencies');
const ts = verifyDependencies(path.resolve(__dirname, '../lib/code-workspace/scaffold')).load('typescript');
const { initWorkspace, localAction } = require('../lib/code-workspace/local');

let directory, workspace;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-authoring-'));
  workspace = path.join(directory, 'app');
  initWorkspace({ appType: 'APP_TYPES', directory: workspace });
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

/** Typecheck actual init output and authored code against the compiler's standard DOM declarations. */
function diagnostics(source) {
  const file = path.join(directory, 'card.ts');
  fs.writeFileSync(file, source);
  const program = ts.createProgram([path.join(workspace, 'src/workspace-host.d.ts'), file], {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2020,
    types: [], lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'],
  });
  return ts.getPreEmitDiagnostics(program).map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n'));
}

const query = `const config: OpenYida.Query = {version:2,cubeCode:'FORM_TYPES',dimensions:[{field:'region',as:'region'}],
  metrics:[{field:'amount',as:'total',aggregation:'SUM'}]};`;

test('generated host types support current card hooks, pagination, tasks and aggregate CSV export', async () => {
  const guide = await localAction({ action: 'guide' });
  expect(fs.readFileSync(path.join(workspace, 'src/workspace-host.d.ts'), 'utf8')).toBe(guide.types);
  expect(diagnostics(`${query}
    declare const analysis: OpenYida.Analysis;
    const host = window.__VcDeepYidaUtils__!;
    const state: OpenYida.AnalysisQueryState = host.analysisApi.useQuery(config, [{field:'city',as:'city'}]);
    const unconfigured = analysis.api.useQuery(undefined);
    state.select({region:'east',total:0}); state.back(0); state.refresh();
    async function load() {
      await analysis.api.capabilities(); await host.analysisApi.validate(config);
      const rows: OpenYida.AnalysisRow[] = await analysis.api.query(config);
      const page: OpenYida.AnalysisQueryResult = await host.analysisApi.queryResult(config);
      const task = await analysis.api.startQuery(config);
      if (task.taskId) await host.analysisApi.poll(task.taskId);
      const file: OpenYida.AnalysisExport = await analysis.api.export(config);
      const csv: string = file.content;
      const blob = new Blob([csv], {type:file.mimeType});
      return {rows,page,blob,scope:file.scope};
    }
    host.YidaAnalysisCard({query:config,renderContent:current=>current.rows.length});
  `)).toEqual([]);
});

test('the host contract still rejects malformed V2 queries, drill dimensions and task identities', () => {
  const errors = diagnostics(`${query}
    const api = window.__VcDeepYidaUtils__!.analysisApi;
    api.query({...config,version:1});
    api.export({});
    api.useQuery(config,['region']);
    api.poll(42);
  `);
  expect(errors).toHaveLength(4);
  expect(errors.join('\n')).toContain('not assignable');
});
