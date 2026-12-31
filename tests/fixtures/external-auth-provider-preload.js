'use strict';

require('../../lib/auth/auth-provider').registerAuthProvider({
  id: 'test-runtime',
  cliEntry: process.env.TEST_EXTERNAL_AUTH_MISSING_CHILD === '1'
    ? require.resolve('../../bin/yida') : require.resolve('./external-auth-provider-cli'),
  async prepare() {
    if (process.env.TEST_EXTERNAL_AUTH_FAIL === '1') { throw new Error('upstream-secret'); }
    const child = process.env.OPENYIDA_AUTH_USER_ID;
    const changed = child && process.env.TEST_EXTERNAL_AUTH_CHANGE_CHILD === '1';
    const baseUrl = (child && process.env.TEST_EXTERNAL_AUTH_CHILD_URL) || process.env.OPENYIDA_ENDPOINT;
    return { base_url: baseUrl, user_id: changed ? 'other' : 'user-1', corp_id: 'corp-1' };
  },
  async getHeaders() { return { 'X-Test-Proof': 'proof' }; },
});
