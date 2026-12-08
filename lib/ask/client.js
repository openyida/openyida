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
function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function checkCapability(catalog, operation, payload, gated) {
  const capability = catalog.operations.find(item => item.operation === operation);
  if (!capability) {
    throw fail('ASK_CAPABILITY_UNAVAILABLE', 'capability_unavailable',
      { operation, reason: 'operation_missing', retryable: false });
  }
  const missing = Object.keys(payload || {}).filter(key => !Object.hasOwn(capability.input_schema.properties, key));
  // Only known additive parameters indicate an older server; typos are invalid arguments.
  const invalid = missing.filter(key => !gated.includes(key));
  if (invalid.length) {
    throw fail('INVALID_ARGUMENTS', 'invalid_arguments',
      { operation, unsupported_fields: invalid, retryable: false });
  }
  if (missing.length) {
    throw fail('ASK_CAPABILITY_UNAVAILABLE', 'capability_unavailable',
      { operation, reason: 'parameters_missing', missing_fields: missing, retryable: false });
  }
  if (capability.availability?.status === 'unavailable') {
    throw fail('ASK_DEPENDENCY_UNAVAILABLE', 'request_failed', {
      operation, reason: capability.availability.reason || 'dependency_unavailable', retryable: false,
    });
  }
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
    checkCapability(catalog, operation, payload, gated);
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
      if (status === 404 && result.error?.code === 'ASK_OPERATION_UNSUPPORTED') {
        throw fail('ASK_CAPABILITY_UNAVAILABLE', 'capability_unavailable',
          { operation, reason: 'operation_missing', httpStatus: status, retryable: false });
      }
      const validation = status === 422 && Array.isArray(result.detail) && result.detail.length > 0
        && result.detail.every(item => Array.isArray(item?.loc) && typeof item.type === 'string');
      if (validation || (status === 400 && result.error?.code === 'INVALID_ARGUMENTS')) {
        // Do not echo rejected input values or validator context (which can contain credentials).
        const errors = validation ? result.detail.map(item => ({
          field: (item.loc[0] === 'body' ? item.loc.slice(1) : item.loc).join('.'), type: item.type,
        })) : undefined;
        throw fail('INVALID_ARGUMENTS', 'invalid_arguments', {
          operation, httpStatus: status, retryable: false, ...(errors ? { validation_errors: errors } : {}),
        });
      }
      throw fail('ASK_REQUEST_FAILED', 'request_failed', { httpStatus: status, retryable: false, response: result });
    }
    if (operation === 'capabilities' && (result.contract_version !== '1' || !Array.isArray(result.operations)
      || result.operations.some(item => !isObject(item) || typeof item.operation !== 'string'
        || !isObject(item.input_schema) || !isObject(item.input_schema.properties)))) {
      throw fail('ASK_INVALID_RESPONSE', 'invalid_response');
    }
    return result;
  }
}

module.exports = { invoke, trustedOrigin };
