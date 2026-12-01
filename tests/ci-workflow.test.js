'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const workflow = yaml.load(fs.readFileSync(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8'));

describe('CI workflow triggers', () => {
  test('validates PRs targeting main and stacked release branches', () => {
    expect(workflow.on).toHaveProperty('pull_request');
    const pullRequest = workflow.on.pull_request || {};
    expect(pullRequest).not.toHaveProperty('branches');
    expect(pullRequest).not.toHaveProperty('branches-ignore');
    expect(pullRequest).not.toHaveProperty('types');
  });

  test('keeps branch pushes restricted to main', () => {
    expect(workflow.on.push).toEqual({ branches: ['main'] });
  });

  test('does not grant extra permissions or run privileged PR events', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.on).not.toHaveProperty('pull_request_target');
  });

  test('pins the macOS runner without changing check names or matrix coverage', () => {
    const job = workflow.jobs.test;
    const matrix = job.strategy.matrix;
    const combinations = matrix.os.flatMap(os => matrix['node-version'].map(version => ({ os, 'node-version': version })))
      .filter(item => !matrix.exclude.some(excluded => Object.entries(excluded).every(([key, value]) => item[key] === value)));
    expect(combinations.map(item => `${item.os}/${item['node-version']}`).sort()).toEqual([
      'ubuntu-latest/18', 'ubuntu-latest/20', 'ubuntu-latest/22', 'ubuntu-latest/24',
      'macos-latest/20', 'windows-latest/20',
    ].sort());
    expect(matrix.include).toEqual([{ os: 'macos-latest', 'node-version': '20', runner: 'macos-15-intel' }]);
    expect(job['runs-on']).toBe('${{ matrix.runner || matrix.os }}');
    expect(job.name).toBe('Test (Node ${{ matrix.node-version }}, ${{ matrix.os }})');
    expect(job.strategy['fail-fast']).toBe(false);
  });

  test('keeps full Linux tests and the native runtime checks required', () => {
    const steps = workflow.jobs.test.steps;
    const tests = steps.find(step => step.name === 'Run tests');
    expect(tests.if).toBe("runner.os == 'Linux'");
    expect(tests.run).toBe('npm run test:unit');
    const native = steps.find(step => step.name === 'Verify native Local Agent processes and runtime');
    expect(native.if).toBe("(success() || failure()) && (runner.os == 'Windows' || runner.os == 'macOS')");
    expect(native.run).toBe('node scripts/local-agent-native-smoke.js');
    expect(workflow.jobs.test).not.toHaveProperty('continue-on-error');
    for (const step of [tests, native]) {expect(step).not.toHaveProperty('continue-on-error');}
  });

  test('runs the real macOS browser probe serially and covers every suite once', () => {
    const steps = workflow.jobs.test.steps;
    const browser = steps.find(step => step.name === 'Run macOS browser theme test');
    const remaining = steps.find(step => step.name === 'Run remaining macOS tests');
    expect(browser.if).toBe("runner.os == 'macOS'");
    expect(browser.env.OPENYIDA_BROWSER_BIN).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    expect(browser.run.split(/\s+/)).toContain('--runInBand');
    const serialSuites = browser.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const excludedSuites = remaining.run.split('--testPathIgnorePatterns ')[1].trim().split(/\s+/);
    expect(serialSuites).toEqual(['tests/analysis-theme-browser.test.js']);
    expect(excludedSuites).toEqual(serialSuites);
    expect(steps.indexOf(browser)).toBeLessThan(steps.indexOf(remaining));
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    for (const step of [browser, remaining]) {expect(step).not.toHaveProperty('continue-on-error');}
  });

  test('isolates Windows process and installation probes and runs each suite exactly once', () => {
    const steps = workflow.jobs.test.steps;
    const probes = steps.find(step => step.name === 'Run Windows process probes');
    const remaining = steps.find(step => step.name === 'Run remaining Windows tests');
    expect(probes.if).toBe("runner.os == 'Windows'");
    expect(probes.run.split(/\s+/)).toContain('--runInBand');
    const serialSuites = probes.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const excludedSuites = remaining.run.split('--testPathIgnorePatterns ')[1].trim().split(/\s+/);
    expect(serialSuites).toContain('tests/agent-parent-watch.test.js');
    expect(serialSuites).toContain('tests/postinstall-codex.test.js');
    expect(new Set(serialSuites).size).toBe(serialSuites.length);
    expect(excludedSuites.slice().sort()).toEqual(serialSuites.slice().sort());
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'Windows'");
  });
});
