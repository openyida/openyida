'use strict';

const { sessionIdentity } = require('./session-identity');
const { buildQwenWorkLoginInvocation, buildQwenWorkLoginRecommendation } = require('../core/qwenwork-login-guidance');

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const TOKEN_FILE_PREFIX = 'auth-token';
const BUSINESS_CONTEXT_FILE_PREFIX = 'auth-token-business-context';
const AUTH_PROFILE_POINTER_FILE_PREFIX = 'auth-profile';
const BUSINESS_CONTEXT_VERSION = 1;
const AUTH_PROFILE_VERSION = 1;
const AUTH_PROFILE_KEY_FIELDS = ['base_url', 'client_id', 'corp_id', 'user_id'];

function sanitizeEnvName(envName) {
  return String(envName || 'public').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function sanitizeProfileName(value) {
  return String(value || '').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function expandHome(value, homedir = os.homedir()) {
  const raw = String(value || '').trim();
  if (!raw) {
    return raw;
  }
  if (raw === '~') {
    return homedir;
  }
  if (raw.startsWith('~/') || raw.startsWith(`~${path.sep}`)) {
    return path.join(homedir, raw.slice(2));
  }
  return raw;
}

function resolveProjectRoot(options = {}) {
  const env = options.env || process.env;
  if (/^[a-f0-9]{64}$/.test(env.QWENWORK_CLIENT_OPENYIDA_IDENTITY || '') &&
      /^[a-f0-9]{64}$/.test(env.QWENWORK_CLIENT_OPENYIDA_PROJECT || '') && env.OPENYIDA_AUTH_DIR &&
      (!options.authDir || path.resolve(options.authDir) === path.resolve(env.OPENYIDA_AUTH_DIR))) {
    return path.resolve(env.OPENYIDA_AUTH_DIR, '..', 'projects', env.QWENWORK_CLIENT_OPENYIDA_PROJECT);
  }
  if (options.projectRoot) {
    return options.projectRoot;
  }
  const { findProjectRoot } = require('../core/utils');
  return findProjectRoot();
}

function resolveEnvName(options = {}) {
  if (options.envName) {
    return sanitizeEnvName(options.envName);
  }
  try {
    const { getCurrentEnvConfig, resolveEnvNameAlias } = require('../core/env-manager');
    const { name } = getCurrentEnvConfig(resolveProjectRoot(options));
    return sanitizeEnvName(resolveEnvNameAlias(name || process.env.OPENYIDA_ENV || 'public'));
  } catch {
    return sanitizeEnvName(process.env.OPENYIDA_ENV || 'public');
  }
}

function getTokenFilePath(options = {}) {
  const root = resolveProjectRoot(options);
  const envName = resolveEnvName(options);
  return path.join(root, '.cache', `${TOKEN_FILE_PREFIX}-${envName}.json`);
}

function getSandboxTokenFilePath(options = {}) {
  const env = options.env || process.env;
  const binding = firstNonEmptyString(env.OPENYIDA_SANDBOX_BINDING_ID);
  if (!binding || !isEnvTokenAuthMode(env)) {return null;}
  const { getCurrentEnvConfig } = require('../core/env-manager');
  const endpoint = options.endpoint || env.OPENYIDA_ENDPOINT || getCurrentEnvConfig(resolveProjectRoot(options)).config.baseUrl;
  const scope = normalizeBaseUrl(endpoint) || resolveEnvName(options);
  const key = crypto.createHash('sha256').update(JSON.stringify([binding, scope])).digest('hex');
  return path.join(resolveUserAuthDir(options), 'sandbox', `${key}.json`);
}

function getAuthProfilePointerFilePath(options = {}) {
  const root = resolveProjectRoot(options);
  const envName = resolveEnvName(options);
  return path.join(
    root,
    '.cache',
    'openyida',
    `${AUTH_PROFILE_POINTER_FILE_PREFIX}-${envName}.json`
  );
}

function getBusinessContextFilePath(options = {}) {
  const root = resolveProjectRoot(options);
  const envName = resolveEnvName(options);
  return path.join(
    root,
    '.cache',
    'openyida',
    `${BUSINESS_CONTEXT_FILE_PREFIX}-${envName}.json`
  );
}

function normalizeBaseUrl(value) {
  if (!value) {
    return undefined;
  }
  try {
    const parsed = new URL(String(value));
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    ) {
      return undefined;
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    const normalized = String(value || '').trim();
    if (normalized) {
      return normalized;
    }
  }
  return undefined;
}

function normalizeCorpName(value = {}) {
  if (!value || typeof value !== 'object') {
    return firstNonEmptyString(value);
  }
  return firstNonEmptyString(value.corp_name, value.corpName, value.name);
}

function resolveUserAuthDir(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const homedir = options.homedir || os.homedir();
  const explicit = options.authDir || env.OPENYIDA_AUTH_DIR;
  if (explicit) {
    return path.resolve(expandHome(explicit, homedir));
  }
  if (platform === 'win32') {
    const baseDir = env.APPDATA || env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Roaming');
    return path.join(baseDir, 'OpenYida', 'auth');
  }
  return path.join(homedir, '.openyida', 'auth');
}

function getUserProfilesDir(options = {}) {
  return path.join(resolveUserAuthDir(options), 'profiles');
}

function getUserProfileFilePath(authProfile, options = {}) {
  if (!authProfile) {
    return null;
  }
  return path.join(getUserProfilesDir(options), `${sanitizeProfileName(authProfile)}.json`);
}

function findNearestExistingParent(targetPath) {
  let current = path.resolve(targetPath);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      return current;
    }
    current = parent;
  }
  return current;
}

function isPathWritable(targetPath) {
  try {
    const stat = fs.existsSync(targetPath) ? fs.statSync(targetPath) : null;
    if (stat && !stat.isDirectory()) {
      return false;
    }
    const probePath = stat ? targetPath : findNearestExistingParent(targetPath);
    fs.accessSync(probePath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function getUserAuthStoreWritable(options = {}) {
  return isPathWritable(resolveUserAuthDir(options));
}

function writeJsonFileAtomic(filePath, payload) {
  const tempFile = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  // 保留既有文件的属主权限位（例如用户主动 chmod 444 锁住 session），但只允许
  // 收紧、不允许放宽：group / other 权限位一律裁掉，避免历史上被写成 0644 的
  // 凭证文件在每次原子写后把 0644 固化下去，让 access_token / refresh_token
  // 明文对同机其他用户可读。新文件仍默认 0o600。
  // 用 lstat 而非 stat，避免路径被替换成符号链接时改到链接目标的权限。
  let previousMode = null;
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isFile()) {
      previousMode = stat.mode;
    }
  } catch {
    // File does not exist yet; default mode will be used below.
  }
  try {
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(tempFile, filePath);
    try {
      fs.chmodSync(filePath, previousMode === null ? 0o600 : previousMode & 0o700);
    } catch {
      // chmod is best-effort on non-POSIX filesystems.
    }
  } finally {
    try {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    } catch {
      // Cleanup is best-effort.
    }
  }
}

function normalizeBusinessContext(value = {}) {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const corpId = String(value.corp_id || value.corpId || '').trim();
  const corpName = normalizeCorpName(value);
  const baseUrl = normalizeBaseUrl(value.base_url || value.baseUrl);
  if (!corpId || !baseUrl) {
    return null;
  }
  const normalized = {
    version: BUSINESS_CONTEXT_VERSION,
    corp_id: corpId,
    base_url: baseUrl,
    updated_at: value.updated_at || value.updatedAt || new Date().toISOString(),
  };
  if (corpName) {
    normalized.corp_name = corpName;
  }
  return normalized;
}

function saveBusinessContext(value, options = {}) {
  const normalized = normalizeBusinessContext(value);
  if (!normalized) {
    return null;
  }

  writeJsonFileAtomic(getBusinessContextFilePath(options), normalized);
  return normalized;
}

function loadBusinessContext(options = {}) {
  const contextFile = getBusinessContextFilePath(options);
  if (!fs.existsSync(contextFile)) {
    return null;
  }
  try {
    return normalizeBusinessContext(JSON.parse(fs.readFileSync(contextFile, 'utf8')));
  } catch {
    return null;
  }
}

function normalizeExpiresAt(session) {
  if (!session) {
    return undefined;
  }
  if (session.expires_at) {
    const value = typeof session.expires_at === 'number'
      ? session.expires_at
      : Date.parse(session.expires_at);
    return Number.isFinite(value) ? value : undefined;
  }
  if (session.expiresAt) {
    const value = typeof session.expiresAt === 'number'
      ? session.expiresAt
      : Date.parse(session.expiresAt);
    return Number.isFinite(value) ? value : undefined;
  }
  if (session.expires_in || session.expiresIn) {
    const seconds = Number(session.expires_in || session.expiresIn);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Date.now() + seconds * 1000;
    }
  }
  return undefined;
}

function normalizeTokenSession(session = {}) {
  const expiresAt = normalizeExpiresAt(session);
  const baseUrl = normalizeBaseUrl(
    session.base_url ||
    session.baseUrl ||
    session.token_endpoint ||
    session.tokenEndpoint
  );
  const normalized = {
    ...sessionIdentity(session),
    auth_mode: 'token',
    credential_source: session.credential_source,
    token_type: session.token_type || session.tokenType || 'Bearer',
    access_token: session.access_token || session.accessToken,
    refresh_token: session.refresh_token || session.refreshToken,
    expires_at: expiresAt,
    issued_at: session.issued_at || session.issuedAt || new Date().toISOString(),
    base_url: baseUrl,
    client_id: session.client_id || session.clientId,
    corp_id: session.corp_id || session.corpId,
    corp_name: normalizeCorpName(session),
    user_id: session.user_id || session.userId,
    user_name: session.user_name || session.userName,
    open_user_id: session.open_user_id || session.openUserId,
    scope: session.scope,
    last_used_at: session.last_used_at || session.lastUsedAt || session.updated_at || session.updatedAt,
    auth_source: session.auth_source || session.authSource,
    auth_store: session.auth_store || session.authStore,
    auth_profile: session.auth_profile || session.authProfile,
    auth_generation: session.auth_generation,
    persistence_scope: session.persistence_scope || session.persistenceScope,
    runtime_binding_id: firstNonEmptyString(session.runtime_binding_id, session.runtimeBindingId),
    user_auth_store_writable: typeof session.user_auth_store_writable === 'boolean'
      ? session.user_auth_store_writable
      : session.userAuthStoreWritable,
    warning: session.warning,
    raw: session.raw,
  };

  Object.keys(normalized).forEach((key) => {
    if (normalized[key] === undefined || normalized[key] === null || normalized[key] === '') {
      delete normalized[key];
    }
  });
  return normalized;
}

function buildAuthProfileIdentity(session = {}) {
  const normalized = normalizeTokenSession(session);
  const identity = {
    base_url: normalized.base_url,
    client_id: normalized.client_id,
    corp_id: normalized.corp_id,
    user_id: normalized.user_id,
  };
  if (AUTH_PROFILE_KEY_FIELDS.some((key) => !identity[key])) {
    return null;
  }
  return identity;
}

function buildAuthProfileKey(identity) {
  const payload = AUTH_PROFILE_KEY_FIELDS.reduce((result, key) => {
    result[key] = identity[key];
    return result;
  }, {});
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 32);
}

function attachAuthStoreMetadata(session, metadata = {}) {
  return normalizeTokenSession({
    ...session,
    ...metadata,
  });
}

function toAuthProfileCandidate(session = {}) {
  const normalized = normalizeTokenSession(session);
  const candidate = {
    auth_profile: normalized.auth_profile,
    corp_id: normalized.corp_id,
    corp_name: normalized.corp_name,
    user_id: normalized.user_id,
    user_name: normalized.user_name,
    base_url: normalized.base_url,
    client_id: normalized.client_id,
    auth_source: normalized.auth_source,
    auth_store: normalized.auth_store,
    persistence_scope: normalized.persistence_scope,
    last_used_at: normalized.last_used_at,
  };
  Object.keys(candidate).forEach((key) => {
    if (candidate[key] === undefined || candidate[key] === null || candidate[key] === '') {
      delete candidate[key];
    }
  });
  return candidate;
}

function buildAuthProfileNextStep(status) {
  if (status === 'profile_required') {
    return {
      next_step: 'Multiple auth profiles are available. Run openyida auth profiles, then run openyida auth profile switch <auth_profile> with the exact profile id. The switch updates the current project auth pointer.',
      next_step_commands: [
        'openyida auth profiles',
        'openyida auth profile switch <auth_profile>',
      ],
    };
  }
  if (status === 'profile_not_found') {
    return {
      next_step: 'No matching auth profile was found. Run openyida auth profiles to inspect existing profiles, or run openyida login to add a new profile.',
      next_step_commands: [
        'openyida auth profiles',
        'openyida login',
      ],
    };
  }
  return {
    next_step: 'Run openyida login to add an auth profile.',
    next_step_commands: [
      'openyida login',
    ],
  };
}

function getAuthProfileSelector(options = {}) {
  const env = options.env || process.env;
  const envTokenMode = isEnvTokenAuthMode(env);
  return {
    authProfile: sanitizeProfileName(
      options.authProfile ||
      options.profile ||
      env.OPENYIDA_AUTH_PROFILE ||
      ''
    ),
    corpId: String(
      options.corpId ||
      env.OPENYIDA_AUTH_CORP_ID ||
      (envTokenMode ? env.OPENYIDA_TOKEN_CORP_ID : '') ||
      ''
    ).trim(),
    userId: String(
      options.userId ||
      env.OPENYIDA_AUTH_USER_ID ||
      (envTokenMode ? env.OPENYIDA_TOKEN_USER_ID : '') ||
      ''
    ).trim(),
  };
}

function sessionMatchesSelector(session, selector, options = {}) {
  if (!session) {
    return false;
  }
  const allowMissingIdentity = options.allowMissingIdentity === true;
  const expectedCorpId = selector && selector.corpId;
  const expectedUserId = selector && selector.userId;
  if (expectedCorpId) {
    if (!session.corp_id) {
      return allowMissingIdentity;
    }
    if (session.corp_id !== expectedCorpId) {
      return false;
    }
  }
  if (expectedUserId) {
    if (!session.user_id) {
      return allowMissingIdentity;
    }
    if (session.user_id !== expectedUserId) {
      return false;
    }
  }
  return true;
}

function getAuthSelectionRevision(options = {}) {
  return crypto.createHash('sha256').update(JSON.stringify(loadAuthProfilePointer(options))).digest('hex');
}

function withAuthSelection(options, operation) {
  if (options.selectionLocked) { return operation(options); }
  const { acquireProfileLockSync } = require('./profile-lock');
  const release = acquireProfileLockSync(`selection:${getAuthProfilePointerFilePath(options)}`, options);
  try {
    if (options.selectionRevision && options.selectionRevision !== getAuthSelectionRevision(options)) {
      const error = new Error('auth_selection_changed');
      error.code = 'AUTH_SELECTION_CHANGED';
      throw error;
    }
    return operation({ ...options, selectionLocked: true });
  } finally {
    release();
  }
}

function saveAuthProfilePointer(session, options = {}) {
  return withAuthSelection(options, locked => writeAuthProfilePointer(session, locked));
}

function writeAuthProfilePointer(session, options = {}) {
  const normalized = normalizeTokenSession(session);
  if (!normalized.auth_profile) {
    return null;
  }
  const pointer = {
    version: AUTH_PROFILE_VERSION,
    auth_profile: normalized.auth_profile,
    auth_store: 'user',
    selection_source: options.selectionSource || normalized.credential_source || 'explicit_profile',
    base_url: normalized.base_url,
    client_id: normalized.client_id,
    corp_id: normalized.corp_id,
    corp_name: normalized.corp_name,
    user_id: normalized.user_id,
    user_name: normalized.user_name,
    open_user_id: normalized.open_user_id,
    updated_at: new Date().toISOString(),
  };
  Object.keys(pointer).forEach((key) => {
    if (pointer[key] === undefined || pointer[key] === null || pointer[key] === '') {
      delete pointer[key];
    }
  });
  writeJsonFileAtomic(getAuthProfilePointerFilePath(options), pointer);
  return pointer;
}

function getWorkspaceAuthProfilePointerFilePath(options = {}) {
  const root = path.resolve(resolveProjectRoot(options));
  const workspace = path.dirname(root);
  if (isEnvTokenAuthMode(options.env || process.env) || path.basename(root) !== 'project' ||
      fs.existsSync(path.join(workspace, 'config.json'))) {
    return null;
  }
  try {
    // Only bridge the conventional workspace -> workspace/project transition.
    // A symlinked project belongs to its own workspace, not its lexical parent.
    if (fs.realpathSync(root) !== path.join(fs.realpathSync(workspace), 'project')) {return null;}
    return getAuthProfilePointerFilePath({ ...options, projectRoot: workspace, envName: resolveEnvName(options) });
  } catch {return null;}
}

function loadAuthProfilePointer(options = {}) {
  const readPointer = (file) => {
    const pointer = JSON.parse(fs.readFileSync(file, 'utf8'));
    return pointer && typeof pointer === 'object' && pointer.auth_profile ? pointer : null;
  };
  try {
    let pointerFile = getAuthProfilePointerFilePath(options);
    // An explicit child selection (including an unbound/corrupt pointer) wins.
    // Reading inherited metadata never copies credentials or writes a pointer.
    if (options.onAuthStoreReadError) {
      try { return readPointer(pointerFile); }
      catch (error) {
        if (error.code !== 'ENOENT') {
          reportStoreReadError({ ...options, selectedAuthStoreRead: true }, error, 'project_pointer');
          return null;
        }
      }
    } else if (fs.existsSync(pointerFile)) {
      return readPointer(pointerFile);
    }
    if (fs.existsSync(getTokenFilePath(options))) {return null;}
    pointerFile = getWorkspaceAuthProfilePointerFilePath(options);
    if (!pointerFile || (!options.onAuthStoreReadError && !fs.existsSync(pointerFile))) {return null;}
    return readPointer(pointerFile);
  } catch (error) {
    reportStoreReadError({ ...options, selectedAuthStoreRead: true }, error, 'project_pointer');
    return null;
  }
}

function clearAuthProfilePointer(options = {}) {
  try {
    const pointerFile = getAuthProfilePointerFilePath(options);
    const workspacePointerFile = getWorkspaceAuthProfilePointerFilePath(options);
    if (workspacePointerFile && fs.existsSync(workspacePointerFile)) {
      // Detaching this project must not revive its inherited workspace choice
      // on the next command, or clear another project's workspace selection.
      writeJsonFileAtomic(pointerFile, { version: AUTH_PROFILE_VERSION, detached: true });
      return;
    }
    if (fs.existsSync(pointerFile)) {
      fs.unlinkSync(pointerFile);
    }
  } catch {
    // Pointer cleanup should remain idempotent.
  }
}

function deleteUserAuthProfile(authProfile, options = {}) {
  const normalizedAuthProfile = sanitizeProfileName(authProfile);
  if (!normalizedAuthProfile) {
    return false;
  }

  let deleted = false;
  // Persist invalidation before removal so an in-flight refresh cannot
  // resurrect a deleted profile, including a later login with the same ID.
  writeJsonFileAtomic(path.join(resolveUserAuthDir(options), 'revocations', `${normalizedAuthProfile}.json`), {
    generation: crypto.randomBytes(16).toString('hex'),
    revoked_at: new Date().toISOString(),
  });
  try {
    const profileFile = getUserProfileFilePath(normalizedAuthProfile, options);
    if (profileFile && fs.existsSync(profileFile)) {
      fs.unlinkSync(profileFile);
      deleted = true;
    }
  } catch {
    // Logout should remain idempotent.
  }

  const pointer = loadAuthProfilePointer(options);
  if (pointer && pointer.auth_profile === normalizedAuthProfile) {
    clearAuthProfilePointer(options);
  }
  return deleted;
}

function clearAllUserAuthProfiles(options = {}) {
  const profiles = listUserAuthProfiles(options);
  profiles.forEach((profile) => {
    deleteUserAuthProfile(profile.auth_profile, options);
  });
  clearAuthProfilePointer(options);
  return profiles;
}

function clearProjectLegacyTokenSession(options = {}) {
  const tokenFile = getTokenFilePath(options);
  try {
    if (fs.existsSync(tokenFile)) {
      fs.unlinkSync(tokenFile);
    }
  } catch {
    // Logout should remain idempotent.
  }
}

function saveProjectLegacyTokenSession(session, options = {}) {
  const tokenFile = getTokenFilePath(options);
  const normalized = normalizeTokenSession(session);
  writeJsonFileAtomic(tokenFile, normalized);
  return attachAuthStoreMetadata(normalized, {
    auth_source: 'project_legacy',
    auth_store: 'project_cache',
    persistence_scope: 'project',
    user_auth_store_writable: getUserAuthStoreWritable(options),
  });
}

function saveUserTokenSession(session, options = {}) {
  return withAuthSelection(options, locked => writeUserTokenSession(session, locked));
}

function writeUserTokenSession(session, options = {}) {
  const normalized = normalizeTokenSession(session);
  const identity = buildAuthProfileIdentity(normalized);
  if (!identity) {
    const error = new Error('auth_profile_identity_incomplete');
    error.code = 'AUTH_PROFILE_IDENTITY_INCOMPLETE';
    throw error;
  }

  const authProfile = buildAuthProfileKey(identity);
  const profileSession = normalizeTokenSession({
    ...normalized,
    auth_profile: authProfile,
    auth_generation: crypto.randomBytes(16).toString('hex'),
    auth_source: 'user_profile',
    auth_store: 'user',
    persistence_scope: 'user',
    user_auth_store_writable: true,
  });
  const payload = {
    version: AUTH_PROFILE_VERSION,
    profile_key_fields: identity,
    updated_at: new Date().toISOString(),
    ...profileSession,
  };
  writeJsonFileAtomic(getUserProfileFilePath(authProfile, options), payload);
  let pointerWarning;
  try {
    if (options.persistProfilePointer !== false) {saveAuthProfilePointer(profileSession, options);}
  } catch (error) {
    pointerWarning = `project_auth_pointer_unavailable: ${error.message}`;
  }
  if (options.persistProfilePointer !== false) {clearProjectLegacyTokenSession(options);}
  if (pointerWarning) {
    return attachAuthStoreMetadata(profileSession, {
      warning: pointerWarning,
    });
  }
  return profileSession;
}

function saveTokenSession(session, options = {}) {
  const env = options.env || process.env;
  const normalized = normalizeTokenSession(session);
  if (isEnvTokenAuthMode(env) && normalized.auth_source === 'env') {
    const file = getSandboxTokenFilePath(options);
    if (file) {
      const bound = { ...normalized, runtime_binding_id: firstNonEmptyString(env.OPENYIDA_SANDBOX_BINDING_ID) };
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writeJsonFileAtomic(file, bound);
      return attachAuthStoreMetadata(bound, { auth_source: 'env', auth_store: 'sandbox_cache', persistence_scope: 'sandbox' });
    }
    return saveProjectLegacyTokenSession({
      ...normalized,
      runtime_binding_id: env.OPENYIDA_SANDBOX_BINDING_ID,
    }, options);
  }

  try {
    return saveUserTokenSession(normalized, options);
  } catch (userStoreError) {
    if (['AUTH_SELECTION_CHANGED', 'AUTH_PROFILE_LOCKED'].includes(userStoreError.code)) { throw userStoreError; }
    const warning = userStoreError && userStoreError.code === 'AUTH_PROFILE_IDENTITY_INCOMPLETE'
      ? 'auth_profile_identity_incomplete_project_legacy_fallback'
      : `user_auth_store_unavailable_project_legacy_fallback: ${userStoreError.message}`;
    try {
      return attachAuthStoreMetadata(saveProjectLegacyTokenSession(normalized, options), {
        warning,
      });
    } catch (legacyError) {
      const processSession = attachAuthStoreMetadata(normalized, {
        auth_source: 'process',
        auth_store: 'process',
        persistence_scope: 'process',
        user_auth_store_writable: getUserAuthStoreWritable(options),
        warning: `${warning}; project_legacy_store_unavailable: ${legacyError.message}`,
      });
      if (options.requirePersistence) {
        processSession.storage_errors = [
          { store: 'user', operation: 'write', code: userStoreError.code || 'UNKNOWN', syscall: userStoreError.syscall || null },
          { store: 'project_cache', operation: 'write', code: legacyError.code || 'UNKNOWN', syscall: legacyError.syscall || null },
        ];
      }
      return processSession;
    }
  }
}

function isEnvTokenAuthMode(env = process.env) {
  return String(env.OPENYIDA_AUTH_MODE || '').trim().toLowerCase() === 'token';
}

function hasEnvTokenCredential(env = process.env) {
  return !!(
    String(env.OPENYIDA_ACCESS_TOKEN || '').trim() ||
    String(env.OPENYIDA_REFRESH_TOKEN || '').trim()
  );
}

function loadEnvTokenSession(env = process.env) {
  const accessToken = String(env.OPENYIDA_ACCESS_TOKEN || '').trim();
  const refreshToken = String(env.OPENYIDA_REFRESH_TOKEN || '').trim();
  if (!accessToken && !refreshToken) {
    return null;
  }
  return normalizeTokenSession({
    access_token: accessToken,
    refresh_token: refreshToken,
    base_url: env.OPENYIDA_ENDPOINT,
    client_id: env.OPENYIDA_TOKEN_CLIENT_ID,
    corp_id: env.OPENYIDA_TOKEN_CORP_ID,
    corp_name: env.OPENYIDA_TOKEN_CORP_NAME,
    user_id: env.OPENYIDA_TOKEN_USER_ID,
    token_type: env.OPENYIDA_TOKEN_TYPE,
    expires_at: env.OPENYIDA_ACCESS_TOKEN_EXPIRES_AT,
    expires_in: env.OPENYIDA_ACCESS_TOKEN_EXPIRES_IN,
    runtime_binding_id: env.OPENYIDA_SANDBOX_BINDING_ID,
    auth_source: 'env',
  });
}

function loadLocalTokenSession(options = {}) {
  return readTokenFile(getTokenFilePath(options), options);
}

function loadSandboxTokenSession(options = {}) {
  const file = getSandboxTokenFilePath(options);
  return file && readTokenFile(file, options, {
    auth_source: 'env', auth_store: 'sandbox_cache', persistence_scope: 'sandbox',
  });
}

function readTokenFile(tokenFile, options, metadata = {}) {
  if (!options.onAuthStoreReadError && !fs.existsSync(tokenFile)) {
    return null;
  }
  try {
    return attachAuthStoreMetadata(JSON.parse(fs.readFileSync(tokenFile, 'utf8')), {
      auth_source: 'project_legacy',
      auth_store: 'project_cache',
      persistence_scope: 'project',
      user_auth_store_writable: getUserAuthStoreWritable(options),
      ...metadata,
    });
  } catch (error) {
    reportStoreReadError(options, error, 'project_cache');
    return null;
  }
}

function loadUserProfileFile(authProfile, options = {}) {
  const profileFile = getUserProfileFilePath(authProfile, options);
  if (!profileFile || (!options.onAuthStoreReadError && !fs.existsSync(profileFile))) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
    return attachAuthStoreMetadata(parsed, {
      auth_profile: parsed.auth_profile || authProfile,
      auth_source: 'user_profile',
      auth_store: 'user',
      persistence_scope: 'user',
      user_auth_store_writable: getUserAuthStoreWritable(options),
    });
  } catch (error) {
    reportStoreReadError(options, error, 'user');
    return null;
  }
}

function listUserAuthProfiles(options = {}) {
  const profilesDir = getUserProfilesDir(options);
  if (!options.onAuthStoreReadError && !fs.existsSync(profilesDir)) {
    return [];
  }
  try {
    return fs.readdirSync(profilesDir)
      .filter((entry) => entry.endsWith('.json'))
      .map((entry) => loadUserProfileFile(path.basename(entry, '.json'), options))
      .filter(Boolean);
  } catch (error) {
    reportStoreReadError(options, error, 'user');
    return [];
  }
}

function selectUserProfileSession(options = {}, selection = {}) {
  const selector = getAuthProfileSelector(options);
  const allowAutoSingleProfile = selection.allowAutoSingleProfile !== false;
  if (selector.authProfile) {
    const session = loadUserProfileFile(selector.authProfile, { ...options, selectedAuthStoreRead: true });
    return session && sessionMatchesSelector(session, selector)
      ? { session, source: 'explicit_profile' }
      : {
        session: null,
        status: 'profile_not_found',
        auth_profile: selector.authProfile,
        ...buildAuthProfileNextStep('profile_not_found'),
      };
  }

  const pointer = loadAuthProfilePointer(options);
  if (pointer && pointer.auth_profile) {
    const session = loadUserProfileFile(pointer.auth_profile, { ...options, selectedAuthStoreRead: true });
    if (session && sessionMatchesSelector(session, selector)) {
      return { session, source: 'project_pointer' };
    }
  }

  let candidates = listUserAuthProfiles(options);
  if (selector.corpId) {
    candidates = candidates.filter((candidate) => candidate.corp_id === selector.corpId);
  }
  if (selector.userId) {
    candidates = candidates.filter((candidate) => candidate.user_id === selector.userId);
  }
  if (candidates.length === 1) {
    if (selector.corpId || selector.userId || allowAutoSingleProfile) {
      return {
        session: candidates[0],
        source: selector.corpId || selector.userId ? 'explicit_context' : 'single_profile',
      };
    }
    return {
      session: null,
      status: 'not_found',
      ...buildAuthProfileNextStep('not_found'),
    };
  }
  if (candidates.length > 1) {
    return {
      session: null,
      status: 'profile_required',
      candidate_count: candidates.length,
      candidates: candidates.map(toAuthProfileCandidate),
      message: 'multiple auth profiles found; switch the current project auth pointer with openyida auth profile switch <auth_profile>',
      ...buildAuthProfileNextStep('profile_required'),
    };
  }
  const status = selector.corpId || selector.userId ? 'profile_not_found' : 'not_found';
  return {
    session: null,
    status,
    ...buildAuthProfileNextStep(status),
  };
}

function applyBusinessContextToEnvSession(envSession, options = {}) {
  if (!envSession || !envSession.corp_id) {
    return envSession;
  }
  const businessContext = loadBusinessContext(options);
  if (!businessContext || businessContext.corp_id !== envSession.corp_id) {
    return envSession;
  }
  return normalizeTokenSession({
    ...envSession,
    base_url: businessContext.base_url,
    corp_name: envSession.corp_name || businessContext.corp_name,
  });
}

function reportStoreReadError(options, error, store) {
  if (typeof options.onAuthStoreReadError === 'function' && ['EACCES', 'EPERM'].includes(error.code)) {
    options.onAuthStoreReadError({ store, operation: 'read', code: error.code, syscall: error.syscall || 'read',
      ...(options.selectedAuthStoreRead ? { selected: true } : {}) });
  }
}

function resolveTokenSession(options = {}) {
  const external = require('./auth-provider');
  if (external.hasAuthProvider()) { external.rejectAuthProviderOperation(); }
  if (!options.captureStoreErrors) { return resolveTokenSessionInternal(options); }
  const errors = [];
  const resolution = resolveTokenSessionInternal({ ...options, onAuthStoreReadError: error => errors.push(error) });
  const selectedStoreDenied = errors.some(error => error.selected);
  if (selectedStoreDenied || (!resolution.session && ['not_found', 'profile_not_found'].includes(resolution.status) && errors.length)) {
    const { storageFailure } = require('./codex-windows');
    return { ...resolution, ...storageFailure('auth_store_access_denied', resolution, errors), session: null };
  }
  return resolution;
}

function resolveTokenSessionInternal(options = {}) {
  const env = options.env || process.env;
  const selector = getAuthProfileSelector(options);
  const envSession = applyBusinessContextToEnvSession(loadEnvTokenSession(env), options);
  if (isEnvTokenAuthMode(env)) {
    const runtimeBindingId = String(env.OPENYIDA_SANDBOX_BINDING_ID || '').trim();
    // Read older project caches until the next rotation publishes the shared session.
    const localSession = loadSandboxTokenSession(options) || loadLocalTokenSession(options);
    if (localSession && (!runtimeBindingId || localSession.runtime_binding_id === runtimeBindingId) &&
      (localSession.access_token || localSession.refresh_token) && sessionMatchesSelector(localSession, selector)) {
      return {
        session: localSession,
        status: 'ok',
      };
    }
    if (
      hasEnvTokenCredential(env) &&
      envSession &&
      (envSession.access_token || envSession.refresh_token) &&
      sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
    ) {
      return {
        session: attachAuthStoreMetadata(envSession, {
          auth_source: 'env',
          auth_store: 'env',
          persistence_scope: 'process',
          user_auth_store_writable: null,
        }),
        status: 'ok',
      };
    }
    return {
      session: null,
      status: 'env_token_missing',
      auth_source: 'env',
      auth_store: 'env',
      persistence_scope: 'process',
      user_auth_store_writable: null,
    };
  }
  if (
    envSession &&
    envSession.access_token &&
    sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
  ) {
    return {
      session: attachAuthStoreMetadata(envSession, {
        auth_source: 'env',
        auth_store: 'env',
        persistence_scope: 'process',
        user_auth_store_writable: getUserAuthStoreWritable(options),
      }),
      status: 'ok',
    };
  }

  const userProfile = selectUserProfileSession(options, { allowAutoSingleProfile: false });
  if (userProfile.session) {
    if (
      !userProfile.session.refresh_token &&
      envSession &&
      envSession.refresh_token &&
      sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
    ) {
      return {
        session: attachAuthStoreMetadata(userProfile.session, {
          refresh_token: envSession.refresh_token,
          auth_source: 'mixed',
        }),
        status: 'ok',
        profile_resolution: userProfile.source,
      };
    }
    return {
      session: userProfile.session,
      status: 'ok',
      profile_resolution: userProfile.source,
    };
  }

  const localSession = loadLocalTokenSession(options);
  if (
    localSession &&
    (localSession.access_token || localSession.refresh_token) &&
    sessionMatchesSelector(localSession, selector)
  ) {
    if (
      !localSession.refresh_token &&
      envSession &&
      envSession.refresh_token &&
      sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
    ) {
      return {
        session: attachAuthStoreMetadata(localSession, {
          refresh_token: envSession.refresh_token,
          auth_source: 'mixed',
        }),
        status: 'ok',
      };
    }
    return {
      session: localSession,
      status: 'ok',
    };
  }
  const { detectRuntimeCapabilities } = require('../core/utils');
  const runtime = typeof detectRuntimeCapabilities === 'function' ? detectRuntimeCapabilities({ env }) : null;
  const qwenwork = runtime?.tool === 'qwenwork';
  const fallbackUserProfile = selectUserProfileSession(options, { allowAutoSingleProfile: !qwenwork });
  if (fallbackUserProfile.session) {
    if (
      !fallbackUserProfile.session.refresh_token &&
      envSession &&
      envSession.refresh_token &&
      sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
    ) {
      return {
        session: attachAuthStoreMetadata(fallbackUserProfile.session, {
          refresh_token: envSession.refresh_token,
          auth_source: 'mixed',
        }),
        status: 'ok',
        profile_resolution: fallbackUserProfile.source,
      };
    }
    return {
      session: fallbackUserProfile.session,
      status: 'ok',
      profile_resolution: fallbackUserProfile.source,
    };
  }
  if (
    envSession &&
    envSession.refresh_token &&
    sessionMatchesSelector(envSession, selector, { allowMissingIdentity: true })
  ) {
    return {
      session: attachAuthStoreMetadata(envSession, {
        auth_source: 'env',
        auth_store: 'env',
        persistence_scope: 'process',
        user_auth_store_writable: getUserAuthStoreWritable(options),
      }),
      status: 'ok',
    };
  }

  const explicitSelection = selector.authProfile || selector.corpId || selector.userId;
  const pointer = qwenwork && !explicitSelection ? loadAuthProfilePointer(options) : null;
  const preserveSelection = qwenwork && (explicitSelection || pointer || resolveEnvName(options) !== 'public');
  const useHostLogin = qwenwork && !preserveSelection && !fs.existsSync(getAuthProfilePointerFilePath(options));
  const profileStatus = fallbackUserProfile.status || userProfile.status || 'not_found';
  const guidance = useHostLogin
    ? buildQwenWorkLoginRecommendation(buildQwenWorkLoginInvocation({
      subtype: runtime.subtype,
      endpoint: options.endpoint || env.OPENYIDA_ENDPOINT,
      projectRoot: options.projectRoot,
    }))
    : preserveSelection ? {
      next_step: 'Resolve the selected YiDA organization before continuing. List available profiles or authorize the same organization using its supported login flow.',
      next_step_commands: ['openyida auth profiles --json'],
    } : {
      next_step: fallbackUserProfile.next_step || userProfile.next_step,
      next_step_commands: fallbackUserProfile.next_step_commands || userProfile.next_step_commands,
    };
  return {
    session: null,
    status: pointer && profileStatus === 'not_found' ? 'profile_not_found' : profileStatus,
    auth_source: fallbackUserProfile.status === 'profile_required' ? 'user_profile' : undefined,
    auth_store: fallbackUserProfile.status === 'profile_required' ? 'user' : undefined,
    persistence_scope: fallbackUserProfile.status === 'profile_required' ? 'user' : undefined,
    user_auth_store_writable: getUserAuthStoreWritable(options),
    candidate_count: fallbackUserProfile.candidate_count,
    candidates: fallbackUserProfile.candidates || userProfile.candidates,
    message: fallbackUserProfile.message,
    auth_profile: fallbackUserProfile.auth_profile || userProfile.auth_profile || pointer?.auth_profile,
    ...guidance,
  };
}

function loadTokenSession(options = {}) {
  return resolveTokenSession(options).session;
}

function authProfileRevision(authProfile, options = {}) {
  const session = loadUserProfileFile(authProfile, options);
  if (!session) {return null;}
  let revocation;
  try {
    revocation = fs.readFileSync(path.join(resolveUserAuthDir(options), 'revocations', `${sanitizeProfileName(authProfile)}.json`), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {throw error;}
    revocation = '';
  }
  return crypto.createHash('sha256').update(JSON.stringify([
    session.auth_generation, session.access_token, session.refresh_token, revocation,
  ])).digest('hex');
}

function clearTokenSession(options = {}) {
  clearAuthProfilePointer(options);
  clearProjectLegacyTokenSession(options);
  const sandboxFile = getSandboxTokenFilePath(options);
  if (sandboxFile) {
    try { fs.unlinkSync(sandboxFile); } catch { /* Logout remains idempotent. */ }
  }
}

function isAccessTokenUsable(session, skewMs = 60 * 1000) {
  if (!session || !session.access_token) {
    return false;
  }
  if (!session.expires_at) {
    return true;
  }
  return Number(session.expires_at) > Date.now() + skewMs;
}

function maskToken(token) {
  if (!token) {
    return undefined;
  }
  const value = String(token);
  if (value.length <= 16) {
    return `${value.slice(0, 4)}...`;
  }
  return `${value.slice(0, 8)}...${value.slice(-6)}`;
}

module.exports = {
  getAuthSelectionRevision,
  getTokenFilePath,
  getSandboxTokenFilePath,
  loadSandboxTokenSession,
  authProfileRevision,
  getAuthProfilePointerFilePath,
  getUserProfileFilePath,
  resolveUserAuthDir,
  getUserAuthStoreWritable,
  listUserAuthProfiles,
  getBusinessContextFilePath,
  loadTokenSession,
  resolveTokenSession,
  saveTokenSession,
  loadBusinessContext,
  saveBusinessContext,
  loadAuthProfilePointer,
  saveAuthProfilePointer,
  clearAuthProfilePointer,
  deleteUserAuthProfile,
  clearAllUserAuthProfiles,
  clearTokenSession,
  clearProjectLegacyTokenSession,
  normalizeTokenSession,
  normalizeCorpName,
  loadUserProfileFile,
  loadEnvTokenSession,
  loadLocalTokenSession,
  saveProjectLegacyTokenSession,
  isEnvTokenAuthMode,
  hasEnvTokenCredential,
  isAccessTokenUsable,
  maskToken,
  resolveEnvName,
};
