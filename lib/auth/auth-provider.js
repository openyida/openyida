'use strict';

const { validateHeaderName, validateHeaderValue } = require('http');
const fs = require('fs');
const path = require('path');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

let provider;
let context;
let preparation;
const OWN_ERROR = Symbol('providerError');

/** Return a safe provider error without exposing upstream credential material. */
function providerError(code, key = 'auth_provider.unavailable') {
  const error = new CliError(t(key), {
    code,
    details: { retryable: false, nextAction: 'stop_and_request_runtime_auth' },
  });
  error[OWN_ERROR] = true;
  return error;
}

/** Managed task grants cannot be replaced by a process-local user adapter. */
function assertUnmanaged() {
  if (require('../agent/managed-context').readManagedContext()) {
    throw providerError('EXTERNAL_AUTH_MANAGED_CONFLICT', 'auth_provider.owned');
  }
}

/** Parse a service URL without accepting credentials or unsupported transports. */
function serviceUrl(value) {
  try {
    const url = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
      throw new Error('invalid_url');
    }
    return url;
  } catch {
    throw providerError('EXTERNAL_AUTH_INVALID_URL');
  }
}

/** Register one adapter before invoking the CLI; adapters are never loaded from environment paths. */
function registerAuthProvider(value) {
  assertUnmanaged();
  if (provider || !value || typeof value.id !== 'string' || !value.id.trim() ||
      typeof value.prepare !== 'function' || typeof value.getHeaders !== 'function') {
    throw providerError('EXTERNAL_AUTH_INVALID_PROVIDER');
  }
  if (value.cliEntry !== undefined) {
    try {
      if (typeof value.cliEntry !== 'string' || !path.isAbsolute(value.cliEntry) || !fs.statSync(value.cliEntry).isFile()) {
        throw new Error('invalid_entry');
      }
    } catch {
      throw providerError('EXTERNAL_AUTH_INVALID_ENTRY');
    }
  }
  provider = value;
}

/** Report whether the embedding process registered an adapter. */
function hasAuthProvider() {
  return !!provider;
}

/** A wrapper that failed to register in a child must never fall back to local credentials. */
function assertRequiredAuthProvider() {
  if (process.env.OPENYIDA_EXTERNAL_AUTH_REQUIRED === '1' && !provider) {
    throw providerError('EXTERNAL_AUTH_REQUIRED');
  }
}

/** External writes need a verified parent identity to constrain every child. */
function assertPreparedAuthProvider() {
  assertRequiredAuthProvider();
  if (provider && !getAuthContext()) { throw providerError('EXTERNAL_AUTH_REQUIRED'); }
}

/** Preserve the embedding entry when commands execute a child CLI process. */
function resolveCliEntry(defaultEntry) {
  if (!provider) { return defaultEntry; }
  if (!provider.cliEntry) { throw providerError('EXTERNAL_AUTH_CHILD_ENTRY_REQUIRED'); }
  return provider.cliEntry;
}

/** Even an offline parent needs its wrapper in the child. Only pass non-secret constraints. */
function childIdentityConstraints() {
  if (!provider) { return {}; }
  const constraints = { OPENYIDA_EXTERNAL_AUTH_REQUIRED: '1' };
  if (context) {
    constraints.OPENYIDA_AUTH_CORP_ID = context.corp_id;
    constraints.OPENYIDA_AUTH_USER_ID = context.user_id;
    constraints.OPENYIDA_AUTH_BASE_URL = context.base_url;
  }
  return constraints;
}

function assertIdentity(value, options) {
  const { args = [], corpId, userId } = options;
  const expected = { '--corp-id': value.corp_id, '--user-id': value.user_id };
  const mismatch = args.some((arg, index) => {
    const flag = arg.split('=', 1)[0];
    if (!Object.hasOwn(expected, flag)) { return false; }
    return (arg === flag ? args[index + 1] : arg.slice(flag.length + 1)) !== expected[flag];
  });
  const parentBaseUrl = process.env.OPENYIDA_AUTH_BASE_URL;
  if (parentBaseUrl && parentBaseUrl !== value.base_url) {
    throw providerError('EXTERNAL_AUTH_BASE_URL_MISMATCH');
  }
  if (mismatch || [corpId, process.env.OPENYIDA_AUTH_CORP_ID].some(id => id && id !== value.corp_id) ||
      [userId, process.env.OPENYIDA_AUTH_USER_ID].some(id => id && id !== value.user_id)) {
    throw providerError('EXTERNAL_AUTH_IDENTITY_MISMATCH', 'auth_provider.mismatch');
  }
}

/** Return a detached, non-secret context prepared by the embedding adapter. */
function getAuthContext(options = {}) {
  if (!context) { return null; }
  assertIdentity(context, options);
  return { ...context };
}

function isLocalCommand({ command, args = [] }) {
  return command && !['login', 'auth', 'agent-capabilities'].includes(command) &&
    !require('../core/task-concurrency').describeTask([command, ...args]).requiresLogin;
}

/** Prepare authentication once per process, or explicitly refresh it without touching token stores. */
async function prepareAuthProvider(options = {}) {
  if (!provider) { return null; }
  assertUnmanaged();
  // The adapter sees only "create-form" and cannot distinguish a preflight from a write.
  if (options.command === 'create-form' && isLocalCommand(options)) { return null; }
  if (preparation && !options.force) {
    await preparation;
    return getAuthContext(options);
  }
  const previous = context;
  context = undefined;
  preparation = (async () => {
    try {
      // Keep business arguments and identity constraints inside the CLI.
      const value = await Promise.resolve().then(() => provider.prepare({ command: options.command }));
      // Embedding adapters may skip network preparation for local-only commands.
      if ((value === null || value === undefined) && isLocalCommand(options)) {
        return null;
      }
      if (!value || typeof value !== 'object' || !value.user_id || !value.corp_id || !value.base_url) {
        throw providerError('EXTERNAL_AUTH_INVALID_CONTEXT');
      }
      const url = serviceUrl(value.base_url);
      if (url.search || url.hash) { throw providerError('EXTERNAL_AUTH_INVALID_CONTEXT'); }
      const safe = {
        ok: true,
        status: 'ok',
        can_auto_use: true,
        auth_mode: 'external',
        auth_source: provider.id,
        auth_store: 'runtime_memory',
        persistence_scope: 'process',
        user_auth_store_writable: false,
        base_url: url.href.replace(/\/$/, ''),
      };
      for (const key of ['user_id', 'corp_id', 'user_name', 'corp_name', 'identity_type', 'organization_type']) {
        if (value[key] !== undefined) {
          if (typeof value[key] !== 'string') { throw providerError('EXTERNAL_AUTH_INVALID_CONTEXT'); }
          safe[key] = value[key];
        }
      }
      if (!safe.user_id.trim() || !safe.corp_id.trim()) { throw providerError('EXTERNAL_AUTH_INVALID_CONTEXT'); }
      assertIdentity(safe, options);
      if (previous && (previous.base_url !== safe.base_url || previous.user_id !== safe.user_id ||
          previous.corp_id !== safe.corp_id)) {
        throw providerError('EXTERNAL_AUTH_IDENTITY_MISMATCH', 'auth_provider.mismatch');
      }
      context = Object.freeze(safe);
      return getAuthContext();
    } catch (error) {
      preparation = undefined;
      if (error && error[OWN_ERROR]) { throw error; }
      throw providerError('EXTERNAL_AUTH_PREPARE_FAILED');
    }
  })();
  return preparation;
}

/** Produce fresh headers only for the verified service origin and final HTTP method/URL. */
async function getRequestAuthHeaders({ url, method }) {
  assertUnmanaged();
  if (!provider || !context) { throw providerError('EXTERNAL_AUTH_REQUIRED'); }
  const target = serviceUrl(url);
  if (target.origin !== serviceUrl(context.base_url).origin) {
    throw providerError('EXTERNAL_AUTH_ORIGIN_MISMATCH');
  }
  try {
    const values = await provider.getHeaders({ url: String(url), method });
    if (!values || typeof values !== 'object' || Array.isArray(values)) { throw new Error('invalid_headers'); }
    const headers = Object.create(null);
    const names = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'origin', 'referer']);
    for (const [name, value] of Object.entries(values)) {
      validateHeaderName(name);
      const key = name.toLowerCase();
      if (typeof value !== 'string' || !value.trim() || names.has(key)) {
        throw new Error('invalid_headers');
      }
      names.add(key);
      validateHeaderValue(name, value);
      headers[name] = value;
    }
    if (!Object.keys(headers).length) { throw new Error('empty_headers'); }
    return headers;
  } catch {
    throw providerError('EXTERNAL_AUTH_HEADERS_FAILED');
  }
}

/** Explain runtime-owned credential lifecycle instead of modifying another token store. */
function rejectAuthProviderOperation() {
  throw providerError('EXTERNAL_AUTH_PROVIDER_OWNED', 'auth_provider.owned');
}

module.exports = {
  registerAuthProvider,
  hasAuthProvider,
  assertRequiredAuthProvider,
  assertPreparedAuthProvider,
  resolveCliEntry,
  childIdentityConstraints,
  prepareAuthProvider,
  getAuthContext,
  getRequestAuthHeaders,
  rejectAuthProviderOperation,
};
