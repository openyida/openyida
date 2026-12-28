'use strict';

jest.mock('../scripts/e2e-real/full-runner', () => ({
  run: jest.fn(async () => ({ skipped: true })),
}));

describe('eval runner', () => {
  let logSpy;
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
  });

  test('runE2e waits for async full runner result', async () => {
    const { runE2e } = require('../scripts/eval/runner');

    await expect(runE2e({})).resolves.toEqual({ skipped: true });
  });

  test('CRM 报告、运行时诊断与优化清单不写入参考应用标识', async () => {
    const fs = require('fs');
    const path = require('path');
    const { runGenerate } = require('../scripts/eval/runner');
    const generate = require('../scripts/eval/generate');
    const screenshot = require('../scripts/eval/screenshot');
    const reference = 'APP_' + 'TEST1'.repeat(4);
    const url = 'https://example.com/APP_TEST/page';
    const env = jest.replaceProperty(process, 'env', {
      ...process.env, OPENYIDA_E2E: '1', OPENYIDA_EVAL_CRM_REFERENCE_APP_TYPE: reference,
    });
    const run = generate.runGenerationEval;
    const agent = jest.spyOn(generate, 'runGenerationEval').mockImplementation(() => run({
      scenarios: [{ id: 'crm', prompt: 'CRM', requiresReferenceApp: true }],
      skillContext: '', collectEvidence: () => ({}),
      runGenerationAgent: () => ({
        ok: true, text: JSON.stringify({ appType: 'APP_TEST', targets: [url, `https://example.com/${reference}`] }),
        commandTrace: [{ args: ['list-forms', reference], ok: true }],
      }),
    }));
    const capture = jest.spyOn(screenshot, 'captureScreenshots').mockImplementation(async ({ targets }) => ({
      available: true,
      screenshots: targets.map(t => ({ ...t, ok: false, runtimeChecks: [{ ok: false, detail: reference }] })),
    }));
    const mkdir = jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {});
    const files = {};
    const write = jest.spyOn(fs, 'writeFileSync').mockImplementation((file, data) => {
      files[path.basename(file)] = data;
    });
    try {
      await runGenerate({ screenshot: true });
      expect(capture.mock.calls[0][0].targets.map(t => t.url)).toEqual([url]);
      for (const name of ['generation-report.json', 'optimization-backlog.json', 'eval-report.html', 'scoring.md']) {
        expect(files[name]).toBeTruthy();
        expect(files[name]).not.toContain(reference);
      }
      expect(files['generation-report.json']).toContain('protected-resource-referenced');
      expect(files['generation-report.json']).toContain('browser-runtime-signal-failed');
      expect(files['scoring.md']).toContain(url);
    } finally {
      write.mockRestore();
      mkdir.mockRestore();
      capture.mockRestore();
      agent.mockRestore();
      env.restore();
    }
  });
});
