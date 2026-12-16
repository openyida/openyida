'use strict';

const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const readThemeChecks = require('./helpers/theme-browser');

const checks = Array.from({ length: 21 }, (_, index) => ({ name: `theme check ${index}` }));
const output = `<output>${Buffer.from(JSON.stringify(checks)).toString('base64')}</output>`;

function browserProcess(ignoreTerminate = false) {
  const child = new EventEmitter();
  Object.assign(child, { pid: 123, exitCode: null, signalCode: null,
    stdout: new PassThrough(), stderr: new PassThrough() });
  // This is an in-memory process double; no operating-system PID is signalled.
  child.kill = jest.fn(signal => {
    if (ignoreTerminate && signal === 'SIGTERM') { return true; }
    child.signalCode = signal;
    child.emit('exit', null, signal);
    return true;
  });
  return child;
}

afterEach(() => jest.useRealTimers());

test('reads a split result then stops a Chrome process that remains alive', async () => {
  const child = browserProcess();
  const result = readThemeChecks('fixture-chrome', [], { launch: () => child });
  child.stdout.write(output.slice(0, 40));
  await Promise.resolve();
  expect(child.kill).not.toHaveBeenCalled();
  child.stdout.write(output.slice(40));
  await expect(result).resolves.toEqual(checks);
  expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  expect(child.stdout.destroyed).toBe(true);
  expect(child.stderr.destroyed).toBe(true);
});

test('does not wait for inherited pipes after Chrome has exited with a complete result', async () => {
  const child = browserProcess();
  child.exitCode = 0;
  const result = readThemeChecks('fixture-chrome', [], { launch: () => child });
  child.stdout.write(output);
  await expect(result).resolves.toEqual(checks);
  expect(child.kill).not.toHaveBeenCalled();
  expect(child.stdout.destroyed).toBe(true);
  expect(child.stderr.destroyed).toBe(true);
});

test('rejects an early Chrome failure with its stderr and exit status', async () => {
  const child = browserProcess();
  const result = readThemeChecks('fixture-chrome', [], { launch: () => child });
  child.stderr.write('renderer failed to start');
  child.exitCode = 3;
  child.emit('close', 3, null);
  await expect(result).rejects.toMatchObject({
    message: expect.stringContaining('renderer failed to start'),
    cause: expect.objectContaining({ message: expect.stringContaining('status 3') }),
  });
});

test('reports a launch error without trying to terminate a process that never started', async () => {
  const child = browserProcess();
  child.pid = undefined;
  const result = readThemeChecks('missing-chrome', [], { launch: () => child });
  child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
  await expect(result).rejects.toMatchObject({ cause: { code: 'ENOENT' } });
  expect(child.kill).not.toHaveBeenCalled();
});

test('times out without a complete result, preserves diagnostics and cleans up', async () => {
  jest.useFakeTimers();
  const child = browserProcess();
  const result = readThemeChecks('fixture-chrome', [], { launch: () => child, timeoutMs: 30 });
  const failure = result.catch(error => error);
  child.stdout.write('<output>partial');
  child.stderr.write('renderer still starting');
  await jest.advanceTimersByTimeAsync(30);
  const error = await failure;
  expect(error.message).toContain('timed out after 30ms');
  expect(error.message).toContain('renderer still starting');
  expect(error.message).toContain('<output>partial');
  expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  expect(jest.getTimerCount()).toBe(0);
});

test('force-stops only the launched process when it ignores graceful termination', async () => {
  jest.useFakeTimers();
  const child = browserProcess(true);
  const result = readThemeChecks('fixture-chrome', [], { launch: () => child });
  child.stdout.write(output);
  await Promise.resolve();
  expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  await jest.advanceTimersByTimeAsync(1000);
  await expect(result).resolves.toEqual(checks);
  expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']]);
  expect(jest.getTimerCount()).toBe(0);
});
