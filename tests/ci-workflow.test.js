'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const workflow = yaml.load(fs.readFileSync(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8'));

test('release checks both final archives before either upload, including npm retries', () => {
  const publish = yaml.load(fs.readFileSync(path.join(__dirname, '../.github/workflows/publish.yml'), 'utf8'));
  const steps = publish.jobs.publish.steps;
  const check = steps.find(step => step.run?.includes('npm run check:package-security'));
  const npm = steps.find(step => step.run?.startsWith('npm publish '));
  const release = steps.find(step => step.uses?.startsWith('softprops/action-gh-release@'));
  expect(check.run).toContain('npm run check:package-security -- "$RUNNER_TEMP/openyida.tgz" "$RUNNER_TEMP/yida-skills.zip"');
  expect(check).not.toHaveProperty('if');
  expect(check).not.toHaveProperty('continue-on-error');
  expect(check).not.toHaveProperty('env.NODE_AUTH_TOKEN');
  expect(steps.indexOf(check)).toBeLessThan(steps.indexOf(npm));
  expect(steps.indexOf(check)).toBeLessThan(steps.indexOf(release));
  expect(npm.run).toContain('npm publish "$RUNNER_TEMP/openyida.tgz" --ignore-scripts');
  expect(release.with.files).toBe('${{ runner.temp }}/yida-skills.zip');
});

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
    const mac = steps.find(step => step.name === 'Run macOS tests serially');
    expect(mac.if).toBe("runner.os == 'macOS'");
    const args = mac.run.split(/\s+/);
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
