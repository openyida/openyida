'use strict';

// Test-only Windows host simulation; no production environment override exists.
const fs = require('fs');
require('path');
Object.defineProperty(process, 'platform', { value: 'win32' });
require('../../lib/auth/oauth-loopback').runDingtalkLoopback = async () => ({ code: 'fixture', state: 'fixture', redirectUri: 'http://127.0.0.1/callback' });
const mkdir = fs.mkdirSync;
fs.mkdirSync = (target, ...args) => {
  const normalize = value => String(value).replace(/^\/private(?=\/var)/, '');
  if ([process.env.OPENYIDA_AUTH_DIR, process.env.OPENYIDA_TEST_DENY_CACHE].filter(Boolean).some(root => normalize(target).startsWith(normalize(root)))) {
    throw Object.assign(new Error('fixture write denied'), { code: 'EPERM', syscall: 'mkdir' });
  }
  return mkdir(target, ...args);
};
