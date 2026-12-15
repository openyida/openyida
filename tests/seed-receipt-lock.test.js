'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { once } = require('events');
const { acquireSeedReceiptLock } = require('../lib/core/seed-receipt-lock');
const { run } = require('../lib/core/data-seed');
const { buildWriteContract } = require('../lib/app/form-data-contract');

// Windows workers each query the OS boot time before competing for the lock.
if (process.platform === 'win32') {jest.setTimeout(30000);}

describe('seed receipt ownership and crash recovery', () => {
  let root, lock, children;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-lock-'));
    lock = path.join(root, 'receipt.lock');
    children = [];
  });
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) {return;}
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  afterEach(async () => {
    await Promise.all(children.map(stop));
    fs.rmSync(root, { recursive: true, force: true });
  });
  function worker(mode = 'lock', source = lock) {
    const child = fork(path.join(__dirname, 'fixtures/seed-lock-worker.js'), [mode, source], { silent: true });
    children.push(child);
    const result = once(child, 'message').then(([message]) => message);
    return { child, result };
  }
  test('killed real owner is reclaimed; live owner is never stolen, even with old mtime', async () => {
    const held = worker();
    expect(await held.result).toEqual({ status: 'held' });
    const owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
    expect(owner.pid).toBe(held.child.pid);
    expect(owner.scope).toEqual(expect.any(String));
    // Windows exposes a writable flag rather than separate POSIX permission bits.
    if (process.platform === 'win32') {
      expect(() => fs.accessSync(lock, fs.constants.R_OK | fs.constants.W_OK)).not.toThrow();
    } else {
      expect(fs.statSync(lock).mode & 0o777).toBe(0o600);
    }
    fs.utimesSync(lock, new Date(0), new Date(0));
    expect(() => acquireSeedReceiptLock(lock)).toThrow('DATA_SEED_LOCKED');
    expect(JSON.parse(fs.readFileSync(lock, 'utf8'))).toEqual(owner);
    await stop(held.child);
    const release = acquireSeedReceiptLock(lock);
    expect(JSON.parse(fs.readFileSync(lock, 'utf8')).pid).toBe(process.pid);
    release();
    expect(fs.existsSync(lock)).toBe(false);
  });
  test('concurrent real reapers grant exactly one owner', async () => {
    const stale = worker();
    await stale.result;
    await stop(stale.child);
    const contenders = [worker(), worker(), worker()];
    const results = await Promise.all(contenders.map(item => item.result));
    expect(results.filter(item => item.status === 'held')).toHaveLength(1);
    expect(results.filter(item => item.status === 'blocked')).toHaveLength(2);
    const winner = contenders[results.findIndex(item => item.status === 'held')];
    expect(JSON.parse(fs.readFileSync(lock, 'utf8')).pid).toBe(winner.child.pid);
  });
  test.each(['empty', 'malformed', 'unknown-scope', 'foreign-scope', 'live-pid'])('unproven owner remains intact: %s', async mode => {
    const stale = worker();
    await stale.result;
    const owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
    await stop(stale.child);
    let bytes = '';
    if (mode === 'malformed') {bytes = '{';}
    if (mode === 'unknown-scope') {bytes = JSON.stringify({ ...owner, scope: null });}
    if (mode === 'foreign-scope') {bytes = JSON.stringify({ ...owner, scope: 'f'.repeat(64) });}
    if (mode === 'live-pid') {bytes = JSON.stringify({ ...owner, pid: process.pid });}
    fs.writeFileSync(lock, bytes);
    expect(() => acquireSeedReceiptLock(lock)).toThrow('DATA_SEED_LOCKED');
    expect(fs.readFileSync(lock, 'utf8')).toBe(bytes);
  });
  test('symlink and interrupted reaping guard are never removed', () => {
    const target = path.join(root, 'target');
    fs.writeFileSync(target, 'preserve');
    fs.symlinkSync(target, lock);
    expect(() => acquireSeedReceiptLock(lock)).toThrow('DATA_SEED_LOCKED');
    expect(fs.readFileSync(target, 'utf8')).toBe('preserve');
    fs.unlinkSync(lock);
    fs.mkdirSync(`${lock}.reaping`);
    expect(() => acquireSeedReceiptLock(lock)).toThrow('DATA_SEED_LOCKED');
    expect(fs.existsSync(`${lock}.reaping`)).toBe(true);
    expect(fs.existsSync(lock)).toBe(false);
  });
  test('old release cannot remove a replacement owner', () => {
    const oldRelease = acquireSeedReceiptLock(lock);
    fs.renameSync(lock, `${lock}.old`);
    const release = acquireSeedReceiptLock(lock);
    const bytes = fs.readFileSync(lock, 'utf8');
    oldRelease();
    expect(fs.readFileSync(lock, 'utf8')).toBe(bytes);
    release();
  });
  test.each(['unknown', 'known'])('crash keeps verified writes and pending facts: %s', async mode => {
    const source = path.join(root, 'records.json');
    fs.writeFileSync(source, JSON.stringify(['A', 'B', 'C'].map(name => ({ name }))));
    const stopped = worker(mode, source);
    expect(await stopped.result).toEqual({ status: 'paused' });
    await stop(stopped.child);
    const receiptPath = `${source}.seed-receipt.json`;
    const before = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    expect(before.items[0]).toMatchObject({ status: 'verified', formInstId: 'ID-A' });
    expect(before.items[1].status).toBe('pending');
    const contract = buildWriteContract({ content: { pages: [{ componentsTree: [
      { componentName: 'TextField', props: { fieldId: 'name' } },
    ] }] } });
    const write = jest.fn(async record => {
      fs.appendFileSync(`${source}.writes`, record.name + '\n');
      return { idVerified: true, formInstId: `ID-${record.name}` };
    });
    const verify = jest.fn(async () => {});
    const result = run({ appType: 'APP_LOCK', formUuid: 'FORM-LOCK',
      options: { records_file: source, expect_form_name: '锁恢复验收' },
      identity: { baseUrl: 'https://example.test', corpId: 'corp', userId: 'user' },
      prepare: async () => contract, write, verify });
    if (mode === 'unknown') {
      await expect(result).rejects.toMatchObject({ code: 'DATA_SEED_INCOMPLETE',
        details: { causeCode: 'DATA_SEED_WRITE_UNKNOWN', retrySafe: false } });
      expect(write).not.toHaveBeenCalled();
      expect(verify).not.toHaveBeenCalled();
      expect(fs.readFileSync(`${source}.writes`, 'utf8')).toBe('A\nB\n');
    } else {
      await expect(result).resolves.toMatchObject({ success: true, completed: 3 });
      expect(write).toHaveBeenCalledTimes(1);
      expect(verify.mock.calls.map(call => call[0])).toEqual(['ID-B', 'ID-C']);
      expect(fs.readFileSync(`${source}.writes`, 'utf8')).toBe('A\nB\nC\n');
    }
    expect(fs.existsSync(`${receiptPath}.lock`)).toBe(false);
  });
});
