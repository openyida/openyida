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
    expect(matrix.include).toBeUndefined();
    expect(job['runs-on']).toBe('${{ matrix.os }}');
    expect(job.name).toBe('Test (Node ${{ matrix.node-version }}, ${{ matrix.os }})');
    expect(job.strategy['fail-fast']).toBe(false);
  });

  test('keeps full Linux tests and the native runtime checks required', () => {
    const steps = workflow.jobs.test.steps;
    const tests = steps.find(step => step.name === 'Run tests');
    expect(tests.if).toBe("(success() || failure()) && runner.os == 'Linux'");
    expect(tests.run).toBe('npm run test:unit -- --testPathIgnorePatterns tests/analysis-theme-browser.test.js');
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
    const serialSuites = browser.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const excludedSuites = remaining.run.split('--testPathIgnorePatterns ')[1].trim().split(/\s+/);
    expect(serialSuites).toEqual(['tests/analysis-theme-browser.test.js']);
    const probes = steps.find(step => step.name === 'Run macOS process probes');
    expect(probes.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    expect(probes.run).toContain('--runInBand');
    const processSuites = probes.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    expect(processSuites).toContain('tests/agent-parent-watch.test.js');
    expect(processSuites).toContain('tests/qwenwork-cloud-login.test.js');
    expect(excludedSuites.slice().sort()).toEqual([...serialSuites, ...processSuites].sort());
    expect(new Set(excludedSuites).size).toBe(excludedSuites.length);
    expect(steps.indexOf(browser)).toBeLessThan(steps.indexOf(probes));
    expect(steps.indexOf(probes)).toBeLessThan(steps.indexOf(remaining));
    expect(steps.indexOf(browser)).toBeLessThan(steps.indexOf(remaining));
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    for (const step of [install, browser, remaining]) {expect(step).not.toHaveProperty('continue-on-error');}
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
    expect(new Set(serialSuites).size).toBe(serialSuites.length);
    expect(excludedSuites.slice().sort()).toEqual(serialSuites.slice().sort());
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'Windows'");
  });

  test('runs the complete macOS suite serially without weakening deadlines or coverage', () => {
    const steps = workflow.jobs.test.steps;
    const mac = steps.find(step => step.name === 'Run remaining macOS tests');
    expect(mac.if).toBe("(success() || failure()) && runner.os == 'macOS'");
    const args = mac.run.split(' --testPathIgnorePatterns ')[0].split(/\s+/);
    for (const step of steps.filter(step => step.name.startsWith('Run macOS'))) {
      expect(step.run.split(/\s+/)).toContain('--runInBand');
    }
    expect(args).toEqual(['node', '--expose-gc', 'node_modules/jest/bin/jest.js', '--runInBand', '--logHeapUsage']);
    const native = steps.find(step => step.name === 'Verify native Local Agent processes and runtime');
    expect(native.if).toBe("(success() || failure()) && (runner.os == 'Windows' || runner.os == 'macOS')");
    expect(native.run).toBe('node scripts/local-agent-native-smoke.js');
  });

  test('isolates the Linux Chrome probe and keeps every suite in exactly one partition', () => {
    const steps = workflow.jobs.test.steps;
    const probe = steps.find(step => step.name === 'Run Linux browser probe');
    const remaining = steps.find(step => step.name === 'Run tests');
    expect(probe.if).toBe("runner.os == 'Linux'");
    expect(probe.run.split(/\s+/)).toContain('--runInBand');
    const serialSuites = probe.run.split('--runTestsByPath ')[1].trim().split(/\s+/);
    const excludedSuites = remaining.run.split('--testPathIgnorePatterns ')[1].trim().split(/\s+/);
    expect(serialSuites).toEqual(['tests/analysis-theme-browser.test.js']);
    expect(new Set(serialSuites).size).toBe(serialSuites.length);
    expect(excludedSuites.slice().sort()).toEqual(serialSuites.slice().sort());
    expect(serialSuites.every(suite => fs.existsSync(path.join(__dirname, '..', suite)))).toBe(true);
    expect(remaining.if).toBe("(success() || failure()) && runner.os == 'Linux'");
    expect(steps.indexOf(probe)).toBeLessThan(steps.indexOf(remaining));
  });
});
