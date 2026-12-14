'use strict';

const { spawn } = require('child_process');

async function stopBrowser(child) {
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) { return; }
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => {
      clearTimeout(force);
      reject(new Error('Chrome did not exit after termination'));
    }, 3000);
    child.once('exit', () => {
      clearTimeout(force);
      clearTimeout(limit);
      resolve();
    });
    const force = setTimeout(() => child.kill('SIGKILL'), 1000);
    child.kill('SIGTERM');
  });
}

// Read the completed check results without waiting for Chrome descendants to
// close inherited pipes. Only this invocation's child is ever terminated.
module.exports = async function readThemeChecks(browser, args, { launch = spawn, timeoutMs = 30000 } = {}) {
  const child = launch(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let timer;
  const diagnostic = error => new Error([
    error.message,
    `Browser: ${browser}; status: ${child.exitCode}; signal: ${child.signalCode || 'none'}`,
    stderr && `Chrome stderr:\n${stderr}`,
    stdout && `Chrome stdout:\n${stdout.slice(-2000)}`,
  ].filter(Boolean).join('\n'), { cause: error });
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(diagnostic(new Error(`Chrome checks timed out after ${timeoutMs}ms`))), timeoutMs);
      child.once('error', error => reject(diagnostic(error)));
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-8000); });
      child.stdout.setEncoding('utf8').on('data', chunk => {
        stdout += chunk;
        if (stdout.length > 2 * 1024 * 1024) {
          reject(diagnostic(new Error('Chrome output exceeded 2 MiB')));
          return;
        }
        const output = stdout.match(/<output>([A-Za-z0-9+/=]+)<\/output>/);
        if (output) {
          try { resolve(JSON.parse(Buffer.from(output[1], 'base64').toString('utf8'))); }
          catch (error) { reject(diagnostic(error)); }
        }
      });
      child.once('close', (code, signal) => reject(diagnostic(
        new Error(`Chrome closed before producing theme checks (status ${code}, signal ${signal || 'none'})`)
      )));
    });
  } finally {
    clearTimeout(timer);
    await stopBrowser(child);
  }
};
