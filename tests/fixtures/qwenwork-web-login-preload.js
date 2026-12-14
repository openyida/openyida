'use strict';

const https = require('node:https');
const exchange = new URL(process.env.OPENYIDA_TEST_EXCHANGE_ORIGIN);
const fixture = new URL(process.env.OPENYIDA_TEST_SERVICE_URL);
const fetch = globalThis.fetch;
const request = https.request;

// Route the approved logical site to the test-owned TLS fixture.
globalThis.fetch = (input, init) => {
  const url = new URL(input);
  if (url.origin === exchange.origin) {
    return fetch(new URL(url.pathname + url.search, fixture), init);
  }
  if (url.hostname !== fixture.hostname) {
    throw new Error('Unexpected test fetch origin');
  }
  return fetch(input, init);
};

https.request = function(options, callback) {
  if (options.hostname === exchange.hostname) {
    options = { ...options, hostname: fixture.hostname, port: fixture.port };
  }
  if (options.hostname !== fixture.hostname) {
    throw new Error('Unexpected test HTTPS origin');
  }
  return request.call(this, options, callback);
};
