'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// The test owns the temporary directory. Only the public certificate is written
// there for NODE_EXTRA_CA_CERTS. Without -keyout, the key goes to stdout.
function createLoopbackTls(directory) {
  const certPath = path.join(directory, 'loopback.crt');
  const result = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-days', '1', '-config', path.join(__dirname, '../fixtures/loopback.cnf'),
    '-out', certPath,
  ], { cwd: directory, windowsHide: true });
  if (result.error) { throw result.error; }
  if (result.status !== 0) { throw new Error(`Cannot create loopback certificate: ${result.stderr}`); }
  return { certPath, options: { key: result.stdout, cert: fs.readFileSync(certPath) } };
}

module.exports = { createLoopbackTls };
