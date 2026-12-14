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

  test('uses current main runner labels and retains complete matrix coverage', () => {
    const job = workflow.jobs.test;
    const matrix = job.strategy.matrix;
    const combinations = matrix.os.flatMap(os => matrix['node-version'].map(version => ({ os, 'node-version': version })))
      .filter(item => !matrix.exclude.some(excluded => Object.entries(excluded).every(([key, value]) => item[key] === value)));
    expect(combinations.map(item => `${item.os}/${item['node-version']}`).sort()).toEqual([
      'ubuntu-latest/18', 'ubuntu-latest/20', 'ubuntu-latest/22', 'ubuntu-latest/24',
      'macos-15-intel/20', 'windows-latest/20',
    ].sort());
    expect(matrix).not.toHaveProperty('include');
    expect(job['runs-on']).toBe('${{ matrix.os }}');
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
    const install = steps.find(step => step.name === 'Install macOS headless browser');
    const browser = steps.find(step => step.name === 'Run macOS browser theme test');
    const processes = steps.find(step => step.name === 'Run macOS process probes');
    const remaining = steps.find(step => step.name === 'Run remaining macOS tests');
    expect(install.if).toBe("runner.os == 'macOS'");
    expect(install.id).toBe('macos_browser');
    expect(install.env.CHROME_HEADLESS_VERSION).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    expect(install.run).toContain('set -euo pipefail');
    expect(install.run).toContain('curl --fail');
    expect(install.run).toContain('case "$(uname -m)" in');
    expect(install.run).toContain('arm64) browser_platform=mac-arm64');
    expect(install.run).toContain('x86_64) browser_platform=mac-x64');
    expect(install.run).toContain('https://storage.googleapis.com/chrome-for-testing-public/${CHROME_HEADLESS_VERSION}/${browser_platform}/chrome-headless-shell-${browser_platform}.zip');
    expect(install.run).toContain('"$browser_bin" --version');
    expect(install.run).toContain('>> "$GITHUB_OUTPUT"');
    expect(steps.indexOf(install)).toBeLessThan(steps.indexOf(browser));
    expect(browser.if).toBe("runner.os == 'macOS'");
    expect(browser.env.OPENYIDA_BROWSER_BIN).toBe('${{ steps.macos_browser.outputs.path }}');
    expect(browser.run.split(/\s+/)).toContain('--runInBand');
    const browserSuites = browser.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const processSuites = processes.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const serialSuites = [...browserSuites, ...processSuites];
    const excludedSuites = remaining.run.split('--testPathIgnorePatterns ')[1].trim().split(/\s+/);
    expect(browserSuites).toEqual(['tests/analysis-theme-browser.test.js']);
    expect(processes.run.split(/\s+/)).toContain('--runInBand');
    expect(processes.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    expect(processSuites).toEqual(expect.arrayContaining(['tests/qwenwork-cloud-login.test.js', 'tests/qwenwork-desktop-login.test.js', 'tests/agent-command.test.js', 'tests/create-form-draft-cli.test.js', 'tests/designer-draft.test.js']));
    expect(new Set(serialSuites).size).toBe(serialSuites.length);
    expect(excludedSuites).toEqual(serialSuites);
    expect(steps.indexOf(browser)).toBeLessThan(steps.indexOf(processes));
    expect(steps.indexOf(processes)).toBeLessThan(steps.indexOf(remaining));
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    for (const step of [install, browser, processes, remaining]) {expect(step).not.toHaveProperty('continue-on-error');}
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
    expect(serialSuites).toContain('tests/agent-command.test.js');
    expect(serialSuites).toContain('tests/postinstall-codex.test.js');
    expect(serialSuites).toContain('tests/analysis-theme-browser.test.js');
    expect(serialSuites).toContain('tests/create-form-draft-cli.test.js');
    expect(serialSuites).toContain('tests/designer-draft.test.js');
    expect(new Set(serialSuites).size).toBe(serialSuites.length);
    expect(excludedSuites.slice().sort()).toEqual(serialSuites.slice().sort());
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'Windows'");
  });
});
