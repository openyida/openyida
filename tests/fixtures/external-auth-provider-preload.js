'use strict';

require('../../lib/auth/auth-provider').registerAuthProvider({
  id: 'test-runtime',
  cliEntry: require('path').join(__dirname, 'external-auth-provider-cli.js'),
  async prepare() {
    if (process.env.TEST_EXTERNAL_AUTH_FAIL === '1') { throw new Error('upstream-secret'); }
    const changed = process.env.TEST_EXTERNAL_AUTH_CHANGE_CHILD === '1' && process.env.OPENYIDA_AUTH_USER_ID;
    return { base_url: process.env.OPENYIDA_ENDPOINT, user_id: changed ? 'other' : 'user-1', corp_id: 'corp-1' };
  },
  async getHeaders() { return { 'X-Test-Proof': 'proof' }; },
});
