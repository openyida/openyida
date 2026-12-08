'use strict';

const { conversationCommands } = require('../../lib/ask/contract');
const client = require('../../lib/ask/client');
const auth = require('../../lib/auth/token-auth');
const yida = require('../../lib/core/yida-client');

auth.getAccessToken = async () => 'test-conversation-token';
yida.createAuthRef = () => ({ baseUrl: 'https://example.test' });
client.trustedOrigin = value => value;
client.invoke = async operation => {
  if (operation !== 'capabilities') { throw new Error('Unexpected fixture operation'); }
  return { conversation: { version: '1', commands: conversationCommands } };
};
globalThis.fetch = async url => {
  if (!String(url).startsWith('https://example.test/openapi/cli/v1/ask/conversation/status?')) {
    throw new Error('Unexpected fixture request');
  }
  return {
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => JSON.parse(process.env.OPENYIDA_TEST_ASK_SNAPSHOT),
  };
};
