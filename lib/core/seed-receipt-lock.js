'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

let windowsBootTime;

function readWindowsBootTime() {
  // A process cannot outlive its boot. Cache successful probes only.
  if (windowsBootTime) {return windowsBootTime;}
  const powershell = path.join(process.env.SystemRoot || process.env.SYSTEMROOT,
    'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = '(Get-CimInstance Win32_OperatingSystem -Property LastBootUpTime -ErrorAction Stop)' +
    ".LastBootUpTime.ToUniversalTime().ToString('yyyyMMddHHmmss', [Globalization.CultureInfo]::InvariantCulture)";
  const value = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', timeout: 10000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  if (!/^\d{14}$/.test(value)) {return null;}
  windowsBootTime = value;
  return value;
}

/** Identify the host boot and PID namespace; unsupported scopes fail closed. */
function processScope() {
  try {
    let boot;
    if (process.platform === 'linux') {
      boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
        + ':' + fs.readlinkSync('/proc/self/ns/pid');
    } else if (process.platform === 'darwin') {
      boot = execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
        encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } else if (process.platform === 'win32') {
      boot = readWindowsBootTime();
    } else {return null;}
    if (!boot) {return null;}
    return crypto.createHash('sha256').update(`${os.hostname()}:${process.platform}:${boot}`).digest('hex');
  } catch {return null;}
}

function blocked(reason) {
  const error = new Error('DATA_SEED_LOCKED');
  error.lockReason = reason;
  return error;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

/** Read a complete owner from the same regular file, never through a symlink. */
function ownerAt(lockPath) {
  let fd;
  try {
    const before = fs.lstatSync(lockPath);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || typeof process.getuid === 'function' && before.uid !== process.getuid()) {return null;}
    fd = fs.openSync(lockPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fd);
    if (!sameFile(before, stat)) {return null;}
    const owner = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (owner.version !== 1 || !Number.isSafeInteger(owner.pid) || owner.pid < 1
      || typeof owner.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(owner.nonce)
      || owner.scope !== null && (typeof owner.scope !== 'string' || !/^[a-f0-9]{64}$/.test(owner.scope))) {return null;}
    return { owner, stat };
  } catch {return null;} finally {if (fd !== undefined) {fs.closeSync(fd);}}
}

/** ESRCH is the only proof of exit; a reused PID or denied probe stays locked. */
function exited(pid) {
  try {process.kill(pid, 0); return false;} catch (error) {return error.code === 'ESRCH';}
}

/** Serialize reapers, re-read ownership, and retire only a proven dead owner. */
function reap(lockPath, scope) {
  const gate = `${lockPath}.reaping`;
  try {fs.mkdirSync(gate, { mode: 0o700 });} catch {throw blocked('recovery_in_progress');}
  try {
    const record = ownerAt(lockPath);
    if (!scope || !record || record.owner.scope !== scope) {throw blocked('owner_unverifiable');}
    if (!exited(record.owner.pid)) {throw blocked('owner_active_or_pid_reused');}
    // All reapers read ownership after taking the gate. New acquisitions cannot
    // replace this existing path before its atomic rename; they use exclusive open.
    const retired = `${lockPath}.retired-${crypto.randomBytes(16).toString('hex')}`;
    fs.renameSync(lockPath, retired);
    fs.unlinkSync(retired);
  } finally {fs.rmdirSync(gate);}
}

/** Acquire once, optionally reclaim once, and release only this exact owner. */
function acquireSeedReceiptLock(lockPath) {
  const scope = processScope();
  if (fs.existsSync(`${lockPath}.reaping`)) {throw blocked('recovery_in_progress');}
  let fd;
  try {
    try {fd = fs.openSync(lockPath, 'wx', 0o600);} catch (error) {
      if (error.code !== 'EEXIST') {throw blocked('lock_io_error');}
      reap(lockPath, scope);
      try {fd = fs.openSync(lockPath, 'wx', 0o600);} catch {throw blocked('lock_busy');}
    }
    const stat = fs.fstatSync(fd);
    const owner = { version: 1, pid: process.pid, nonce: crypto.randomBytes(16).toString('hex'), scope };
    try {
      fs.writeFileSync(fd, JSON.stringify(owner) + '\n');
      fs.fsyncSync(fd);
    } catch (error) {
      // An incomplete new owner must not become a permanent legacy empty lock.
      try {if (sameFile(stat, fs.lstatSync(lockPath))) {fs.unlinkSync(lockPath);}} catch { /* Preserve an unknown replacement. */ }
      throw error;
    }
    return () => {
      const current = ownerAt(lockPath);
      if (current && sameFile(stat, current.stat) && current.owner.nonce === owner.nonce
        && current.owner.pid === owner.pid) {fs.unlinkSync(lockPath);}
    };
  } finally {if (fd !== undefined) {fs.closeSync(fd);}}
}

module.exports = { acquireSeedReceiptLock };
