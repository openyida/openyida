'use strict';

const { createAuthRef } = require('../core/yida-client');
const { getAccessToken, tokenRefresh } = require('../auth/token-auth');
const { readManagedContext } = require('../agent/managed-context');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { operations, readActions, discoveryParameters } = require('./contract');

function fail(code, key, details) {
  return new CliError(t('ask.' + key), { code, details });
}
function trustedOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error();
    }
    return url.origin;
  } catch { throw fail('ASK_INVALID_SESSION', 'invalid_session'); }
}
function identityChanged(before, after) {
  return ['corpId', 'userId'].some(key => before[key] && before[key] !== after[key]);
}

// Only Tianshu receives the CLI credential. Redirects and automatic business replay are disabled.
async function requestJson(url, token, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 270000);
  try {
    const response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    return { status: response.status, stage: response.headers.get('x-openyida-ask-stage'), payload };
  } finally { clearTimeout(timer); }
}

async function invoke(operation, payload) {
  if (operation !== 'capabilities' && !Object.hasOwn(operations, operation)) {
    throw fail('INVALID_ARGUMENTS', 'invalid_arguments');
  }
  if (readManagedContext(process.env)) { throw fail('ASK_MANAGED_SESSION_UNSUPPORTED', 'managed_unsupported'); }
  const before = createAuthRef();
  const gated = discoveryParameters[operation] || [];
  if (gated.includes('*') || gated.some(key => Object.hasOwn(payload || {}, key))) {
    const catalog = await invoke('capabilities');
    const capability = catalog.operations.find(item => item.operation === operation);
    const properties = capability?.input_schema?.properties;
    const unsupported = !capability || !properties || capability.availability?.status === 'unavailable'
      || Object.keys(payload || {}).some(key => !Object.hasOwn(properties, key));
    if (unsupported) {
      throw fail('ASK_CAPABILITY_UNAVAILABLE', 'capability_unavailable', { operation, retryable: false });
    }
  }
  let token = await getAccessToken();
  let current = createAuthRef();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (identityChanged(before, current)) { throw fail('AUTH_IDENTITY_CHANGED', 'invalid_session'); }
    const origin = trustedOrigin(current.baseUrl);
    let response;
    try {
      response = await requestJson(origin + '/openapi/cli/v1/ask/' + operation, token,
        operation === 'capabilities' ? undefined : payload);
    } catch {
      const unknown = !readActions.includes(operation);
      throw fail(unknown ? 'ASK_RESULT_UNKNOWN' : 'ASK_REQUEST_FAILED',
        unknown ? 'result_unknown' : 'request_failed',
        { operation, status: unknown ? 'unknown' : 'failed', retryable: !unknown, retrySafe: !unknown });
    }
    const { status, stage, payload: result } = response;
    const rejectedBeforeDispatch = status === 401 && (stage === 'preflight'
      || (stage !== 'dispatched' && result?.status === 'invalid_access_token'));
    if (rejectedBeforeDispatch && attempt === 0) {
      let refreshed;
      try { refreshed = await tokenRefresh(); } catch { throw fail('ASK_AUTH_REQUIRED', 'auth_required'); }
      if (!refreshed || refreshed.ok === false || !refreshed.access_token) {
        throw fail('ASK_AUTH_REQUIRED', 'auth_required');
      }
      token = refreshed.access_token;
      current = createAuthRef();
      continue;
    }
    if (status === 401) { throw fail('ASK_AUTH_REQUIRED', 'auth_required', { retryable: false }); }
    if (status === 403) {
      throw fail('ASK_PERMISSION_DENIED', 'forbidden', { retryable: false, response: result });
    }
    if (!result || typeof result !== 'object' || Array.isArray(result) || (status >= 300 && status < 400)) {
      const unknown = stage !== 'preflight' && !readActions.includes(operation);
      throw fail(unknown ? 'ASK_RESULT_UNKNOWN' : 'ASK_INVALID_RESPONSE',
        unknown ? 'result_unknown' : 'invalid_response', { retryable: false, status: unknown ? 'unknown' : 'failed' });
    }
    if (status >= 400) {
      // Preserve an explicit unknown business outcome instead of replacing it with a transport failure.
      if (result.status === 'unknown' && result.outcome === 'UNKNOWN') { return result; }
      throw fail('ASK_REQUEST_FAILED', 'request_failed', { httpStatus: status, retryable: false, response: result });
    }
    if (operation === 'capabilities' && (result.contract_version !== '1' || !Array.isArray(result.operations))) {
      throw fail('ASK_INVALID_RESPONSE', 'invalid_response');
    }
    return result;
  }
}

module.exports = { invoke, trustedOrigin };
