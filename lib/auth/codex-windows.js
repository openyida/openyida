'use strict';

const { t } = require('../core/i18n');

/**
 * Limit persistence enforcement to personal OAuth in Windows Codex.
 * The shared detector gives QwenWork product markers precedence over inherited
 * CODEX_* variables; a Node installation path does not establish the host.
 * @param {object} [options] Runtime and authentication context.
 * @returns {boolean} Whether the Codex Windows contract applies.
 */
function isCodexWindowsOAuth(options = {}) {
  const env = options.env || process.env;
  if ((options.platform || process.platform) !== 'win32' || env.OPENYIDA_MANAGED_RUN === '1' ||
      String(env.OPENYIDA_AUTH_MODE || '').trim().toLowerCase() === 'token' ||
      String(env.OPENYIDA_ACCESS_TOKEN || '').trim() || String(env.OPENYIDA_REFRESH_TOKEN || '').trim()) {
    return false;
  }
  const runtime = options.runtime || require('../core/utils').detectRuntimeCapabilities(options);
  return runtime.tool === 'codex';
}

/** Build a credential-free failure for CLI and agent consumers. */
function storageFailure(reason, session = {}, errors = []) {
  return {
    ok: false, status: reason, auth_mode: 'token', can_auto_use: false,
    failure_reason: reason, auth_source: session.auth_source, auth_store: session.auth_store,
    persistence_scope: session.persistence_scope, warning: session.warning,
    user_auth_store_writable: errors.some(error => error.store === 'user' && error.operation === 'write' && ['EACCES', 'EPERM'].includes(error.code))
      ? false : session.user_auth_store_writable,
    message: t(reason === 'auth_store_access_denied' ? 'login.storage_access_denied' : 'login.persistence_failed'),
    next_step: 'Run openyida doctor --auth --json in the same execution context. Repair storage access before retrying login.',
    next_step_commands: ['openyida doctor --auth --json'],
    ...(errors.length ? { storage_errors: errors } : {}),
  };
}

/**
 * Read back the exact session saved by a standalone login. Refresh and hosted
 * callers keep their existing memory-session contracts.
 * @param {object} session The result of saveTokenSession.
 * @param {object} [options] Login options including requirePersistence.
 * @returns {object} Saved session or a credential-free storage failure.
 */
function finalizeStandaloneLogin(session, options = {}) {
  if (!options.requirePersistence || options.persist === false || !isCodexWindowsOAuth(options)) { return session; }
  const store = require('./token-store');
  const errors = [...(session.storage_errors || [])];
  const readOptions = { ...options, onAuthStoreReadError: error => errors.push(error) };
  let restored;
  if (session.auth_store === 'user' && session.auth_profile) {
    // Do not resolve a different project pointer or another organization.
    restored = store.loadUserProfileFile(session.auth_profile, readOptions);
  } else if (session.auth_store === 'project_cache') {
    restored = store.loadLocalTokenSession(readOptions);
  }
  const keys = ['access_token', 'refresh_token', 'base_url', 'client_id', 'corp_id', 'user_id'];
  if (!restored || keys.some(key => restored[key] !== session[key])) {
    return storageFailure('auth_persistence_failed', session, errors);
  }
  if (session.warning && session.warning.startsWith('project_auth_pointer_unavailable')) {
    return { ...session, next_step: 'Credentials are saved. Select the saved auth profile before the next command.',
      next_step_commands: [`openyida auth profile switch ${session.auth_profile}`] };
  }
  return session;
}

module.exports = { isCodexWindowsOAuth, storageFailure, finalizeStandaloneLogin };
