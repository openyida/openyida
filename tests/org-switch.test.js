'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { switchOrganization } = require('../lib/auth/org');
const {
  getTokenFilePath,
  getUserProfileFilePath,
  loadTokenSession,
  saveProjectLegacyTokenSession,
  saveTokenSession,
} = require('../lib/auth/token-store');

function makeSession(corpId, userId, accessToken) {
  return {
    access_token: accessToken,
    refresh_token: `${accessToken}-refresh`,
    base_url: 'https://www.aliwork.com',
    client_id: 'openyida-cli',
    corp_id: corpId,
    corp_name: `组织 ${corpId}`,
    user_id: userId,
    user_name: `用户 ${userId}`,
  };
}

async function withProcessEnv(values, callback) {
  const previous = {};
  Object.keys(values).forEach((key) => {
    previous[key] = process.env[key];
    if (values[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = values[key];
    }
  });
  try {
    return await callback();
  } finally {
    Object.keys(values).forEach((key) => {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    });
  }
}

describe('org switch auth profile behavior', () => {
  let rootDir;
  let projectRoot;
  let otherProjectRoot;
  let authDir;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-org-switch-'));
    projectRoot = path.join(rootDir, 'project-a');
    otherProjectRoot = path.join(rootDir, 'project-b');
    authDir = path.join(rootDir, 'user-auth');
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(otherProjectRoot, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('Web uncached organization requests Device Code authorization without starting a loopback listener', async () => {
    const env = { QWENWORK_SANDBOX_ID: 'fixture-sandbox', QWENWORK_AGENT_TOKEN: 'fixture-agent', QWENWORK_GATEWAY_URL: 'https://gateway.example.test' };
    saveTokenSession(makeSession('host-corp', 'host-user', 'host-token'), { projectRoot, authDir, env });
    const tokenLogin = jest.fn();
    await expect(switchOrganization('target-corp', { projectRoot, authDir, env, tokenLogin, endpoint: 'https://yida.example.test' }))
      .rejects.toMatchObject({ code: 'ORG_SWITCH_DEVICE_LOGIN_REQUIRED', details: {
        targetCorpId: 'target-corp', mode: 'device_code', browser_owner: 'user',
        request_command: 'openyida login --device --request-only --endpoint https://yida.example.test --client-id openyida-cli --corp-id target-corp --json',
        poll_command: 'openyida login --device --poll --endpoint https://yida.example.test --client-id openyida-cli --corp-id target-corp --json',
      } });
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir, env }).corp_id).toBe('host-corp');
  });
  test('Web authorization guidance preserves explicit environment, client and user selectors', async () => {
    const env = { QWENWORK_SANDBOX_ID: 'fixture-sandbox', QWENWORK_AGENT_TOKEN: 'fixture-agent', QWENWORK_GATEWAY_URL: 'https://gateway.example.test', OPENYIDA_ENDPOINT: 'https://pre.example.test' };
    try {
      await switchOrganization('target-corp', { projectRoot, authDir, env, clientId: 'selected-client', userId: 'selected-user', envHint: 'pre' });
      throw new Error('expected device authorization guidance');
    } catch (error) {
      expect(error.code).toBe('ORG_SWITCH_DEVICE_LOGIN_REQUIRED');
      for (const command of [error.details.request_command, error.details.poll_command]) {
        expect(command).toContain('--endpoint https://pre.example.test --client-id selected-client --env-hint pre --corp-id target-corp --user-id selected-user');
      }
    }
  });

  test('switches to an existing user profile without deleting the previous shared profile', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const target = saveTokenSession(makeSession('corp-b', 'user-b', 'access-b'), {
      projectRoot: otherProjectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async () => {
      throw new Error('tokenLogin should not run when target profile already exists');
    });

    const result = await switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    });

    expect(result).toMatchObject({
      ok: true,
      status: 'switched',
      switch_source: 'existing_profile',
      previous_corp_id: 'corp-a',
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir })).toMatchObject({
      auth_profile: target.auth_profile,
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
    expect(fs.existsSync(getUserProfileFilePath(target.auth_profile, { authDir }))).toBe(true);
  });

  test('refreshes an expired target profile before selecting it, without OAuth or host exchange', async () => {
    saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), { projectRoot, authDir });
    const target = saveTokenSession(makeSession('corp-b', 'user-b', 'expired-b'), { projectRoot: otherProjectRoot, authDir });
    const verifyTokenSession = jest.fn(async session => {
      expect(loadTokenSession({ projectRoot, authDir }).corp_id).toBe('corp-a');
      return session.access_token !== 'expired-b';
    });
    const tokenRefresh = jest.fn(async options => {
      expect(options).toMatchObject({ authProfile: target.auth_profile, persistProfilePointer: false });
      return saveTokenSession({ ...target, access_token: 'refreshed-b' }, { projectRoot, authDir, persistProfilePointer: false });
    });
    const tokenLogin = jest.fn();
    const result = await switchOrganization('corp-b', { projectRoot, authDir, verifySession: true,
      verifyTokenSession, tokenRefresh, tokenLogin });
    expect(result).toMatchObject({ corp_id: 'corp-b', switch_source: 'existing_profile' });
    expect(verifyTokenSession).toHaveBeenCalledTimes(2);
    expect(tokenRefresh).toHaveBeenCalledTimes(1);
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir }).access_token).toBe('refreshed-b');
  });

  test('keeps the current organization when target refresh fails and user cancels OAuth', async () => {
    saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), { projectRoot, authDir });
    saveTokenSession(makeSession('corp-b', 'user-b', 'revoked-b'), { projectRoot: otherProjectRoot, authDir });
    const tokenLogin = jest.fn(async options => {
      expect(options.corpId).toBe('corp-b');
      expect(loadTokenSession({ projectRoot, authDir }).corp_id).toBe('corp-a');
      throw new Error('user_cancelled');
    });
    await expect(switchOrganization('corp-b', { projectRoot, authDir, verifySession: true,
      verifyTokenSession: async () => false,
      tokenRefresh: async () => { throw Object.assign(new Error('invalid_grant'), { statusCode: 401 }); }, tokenLogin,
    })).rejects.toThrow('user_cancelled');
    expect(tokenLogin).toHaveBeenCalledTimes(1);
    expect(loadTokenSession({ projectRoot, authDir }).corp_id).toBe('corp-a');
  });

  test('does not open OAuth or change selection after a target verification network failure', async () => {
    saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), { projectRoot, authDir });
    saveTokenSession(makeSession('corp-b', 'user-b', 'access-b'), { projectRoot: otherProjectRoot, authDir });
    const tokenLogin = jest.fn(), tokenRefresh = jest.fn();
    await expect(switchOrganization('corp-b', { projectRoot, authDir, verifySession: true,
      verifyTokenSession: async () => { throw new Error('network_unavailable'); }, tokenLogin, tokenRefresh,
    })).rejects.toThrow('network_unavailable');
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(tokenRefresh).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir }).corp_id).toBe('corp-a');
  });

  test('switches to an explicit target profile and updates the current project pointer', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const target = saveTokenSession(makeSession('corp-b', 'user-b', 'access-b'), {
      projectRoot: otherProjectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async () => {
      throw new Error('tokenLogin should not run when explicit target profile exists');
    });

    const result = await switchOrganization('corp-b', {
      projectRoot,
      authDir,
      authProfile: target.auth_profile,
      tokenLogin,
    });

    expect(result).toMatchObject({
      ok: true,
      status: 'switched',
      switch_source: 'existing_profile',
      previous_corp_id: 'corp-a',
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir })).toMatchObject({
      auth_profile: target.auth_profile,
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
    expect(fs.existsSync(getUserProfileFilePath(target.auth_profile, { authDir }))).toBe(true);
  });

  test('ignores process env auth profile selector when reading current project state', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const target = saveTokenSession(makeSession('corp-b', 'user-b', 'access-b'), {
      projectRoot: otherProjectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async () => {
      throw new Error('tokenLogin should not run when env target profile exists');
    });

    const result = await withProcessEnv({
      OPENYIDA_AUTH_PROFILE: target.auth_profile,
      OPENYIDA_AUTH_CORP_ID: undefined,
      OPENYIDA_AUTH_USER_ID: undefined,
    }, () => switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    }));

    expect(result).toMatchObject({
      ok: true,
      status: 'switched',
      switch_source: 'existing_profile',
      previous_corp_id: 'corp-a',
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir, env: {} })).toMatchObject({
      auth_profile: target.auth_profile,
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
  });

  test('ignores process env auth corp selector when reading current project state', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const target = saveTokenSession(makeSession('corp-b', 'user-b', 'access-b'), {
      projectRoot: otherProjectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async () => {
      throw new Error('tokenLogin should not run when env target corp exists');
    });

    const result = await withProcessEnv({
      OPENYIDA_AUTH_PROFILE: undefined,
      OPENYIDA_AUTH_CORP_ID: 'corp-b',
      OPENYIDA_AUTH_USER_ID: undefined,
    }, () => switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    }));

    expect(result).toMatchObject({
      ok: true,
      status: 'switched',
      switch_source: 'existing_profile',
      previous_corp_id: 'corp-a',
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir, env: {} })).toMatchObject({
      auth_profile: target.auth_profile,
      corp_id: 'corp-b',
      user_id: 'user-b',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
  });

  test('restores the original project pointer when OAuth login returns a different organization', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async (loginOptions) => {
      return saveTokenSession(makeSession('corp-c', 'user-c', 'access-c'), loginOptions);
    });

    await expect(switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    })).rejects.toMatchObject({
      code: 'ORG_SWITCH_CORP_MISMATCH',
      targetCorpId: 'corp-b',
      actualCorpId: 'corp-c',
    });

    expect(tokenLogin).toHaveBeenCalledTimes(1);
    expect(tokenLogin.mock.calls[0][0].showAuthUrl).toBe(true);
    expect(loadTokenSession({ projectRoot, authDir })).toMatchObject({
      auth_profile: previous.auth_profile,
      corp_id: 'corp-a',
      user_id: 'user-a',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
  });

  test('restores the original project legacy token when OAuth login returns a different organization', async () => {
    saveProjectLegacyTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    const tokenLogin = jest.fn(async (loginOptions) => {
      return saveTokenSession(makeSession('corp-c', 'user-c', 'access-c'), loginOptions);
    });

    await expect(switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    })).rejects.toMatchObject({
      code: 'ORG_SWITCH_CORP_MISMATCH',
      targetCorpId: 'corp-b',
      actualCorpId: 'corp-c',
    });

    expect(tokenLogin).toHaveBeenCalledTimes(1);
    expect(tokenLogin.mock.calls[0][0].showAuthUrl).toBe(true);
    expect(tokenLogin.mock.calls[0][0].projectRoot).not.toBe(projectRoot);
    expect(tokenLogin.mock.calls[0][0].authDir).not.toBe(authDir);
    expect(fs.existsSync(getTokenFilePath({ projectRoot, authDir }))).toBe(true);
    expect(loadTokenSession({ projectRoot, authDir })).toMatchObject({
      access_token: 'access-a',
      auth_source: 'project_legacy',
      auth_store: 'project_cache',
      corp_id: 'corp-a',
      user_id: 'user-a',
    });
  });

  test('does not run OAuth or write local store in env token mode mismatch', async () => {
    const env = {
      OPENYIDA_AUTH_MODE: 'token',
      OPENYIDA_ACCESS_TOKEN: 'env-a',
      OPENYIDA_REFRESH_TOKEN: 'env-a-refresh',
      OPENYIDA_ENDPOINT: 'https://www.aliwork.com',
      OPENYIDA_TOKEN_CLIENT_ID: 'openyida-cli',
      OPENYIDA_TOKEN_CORP_ID: 'corp-a',
      OPENYIDA_TOKEN_USER_ID: 'user-a',
    };
    const tokenLogin = jest.fn(async (loginOptions) => {
      return saveTokenSession(makeSession('corp-b', 'user-b', 'oauth-b'), loginOptions);
    });

    await expect(switchOrganization('corp-b', {
      projectRoot,
      authDir,
      env,
      tokenLogin,
    })).rejects.toMatchObject({
      code: 'ORG_SWITCH_ENV_TOKEN_MISMATCH',
      status: 'env_token_mismatch',
      targetCorpId: 'corp-b',
      actualCorpId: 'corp-a',
      auth_store: 'env',
    });

    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir, env })).toMatchObject({
      access_token: 'env-a',
      auth_source: 'env',
      auth_store: 'env',
      corp_id: 'corp-a',
    });
    expect(loadTokenSession({ projectRoot, authDir, env: {} })).toBe(null);
    expect(fs.existsSync(getTokenFilePath({ projectRoot, authDir }))).toBe(false);
    expect(fs.existsSync(path.join(authDir, 'profiles'))).toBe(false);
  });

  test('does not guess when multiple target profiles exist for the requested organization', async () => {
    const previous = saveTokenSession(makeSession('corp-a', 'user-a', 'access-a'), {
      projectRoot,
      authDir,
    });
    saveTokenSession(makeSession('corp-b', 'user-b1', 'access-b1'), {
      projectRoot: path.join(rootDir, 'project-b1'),
      authDir,
    });
    saveTokenSession(makeSession('corp-b', 'user-b2', 'access-b2'), {
      projectRoot: path.join(rootDir, 'project-b2'),
      authDir,
    });
    const tokenLogin = jest.fn(async () => {
      throw new Error('tokenLogin should not run for ambiguous target profiles');
    });

    await expect(switchOrganization('corp-b', {
      projectRoot,
      authDir,
      tokenLogin,
    })).rejects.toMatchObject({
      code: 'ORG_SWITCH_PROFILE_REQUIRED',
      targetCorpId: 'corp-b',
      candidateCount: 2,
    });

    expect(tokenLogin).not.toHaveBeenCalled();
    expect(loadTokenSession({ projectRoot, authDir })).toMatchObject({
      auth_profile: previous.auth_profile,
      corp_id: 'corp-a',
    });
    expect(fs.existsSync(getUserProfileFilePath(previous.auth_profile, { authDir }))).toBe(true);
  });
});
