'use strict';

const querystring = require('querystring');

jest.mock('../lib/core/utils', () => ({
  httpGet: jest.fn(),
  httpPost: jest.fn(),
  requestWithAutoLogin: jest.fn((requestFn, authRef) => requestFn(authRef)),
}));

jest.mock('../lib/core/yida-client', () => ({
  createAuthRef: jest.fn(),
}));

const utils = require('../lib/core/utils');
const { createAuthRef } = require('../lib/core/yida-client');
const {
  buildRequestPath,
  createDraft,
  listVersions,
  rollbackDraft,
  publishDraft,
  normalizeVersion,
  parseArgs,
  run,
} = require('../lib/app/app-version');

const AUTH_REF = {
  baseUrl: 'https://www.aliwork.com',
  csrfToken: 'csrf-value',
  authMode: 'token',
  authSource: 'token',
};

beforeEach(() => {
  jest.clearAllMocks();
  createAuthRef.mockReturnValue(AUTH_REF);
});

describe('app version requests', () => {
  test('list unwraps the nested result array returned by the version service', async () => {
    utils.httpGet.mockResolvedValue({ success: true, content: { success: true, result: [{ version: 'v2' }] } });
    await expect(listVersions(parseArgs('list', ['APP_1']))).resolves.toMatchObject({ versions: [{ version: 'v2' }] });
    utils.httpGet.mockResolvedValue({ success: true, content: { unexpected: true } });
    await expect(listVersions(parseArgs('list', ['APP_1']))).rejects.toMatchObject({ code: 'APP_VERSION_INVALID_RESPONSE' });
  });
  test('createDraft builds createAgentDraftVersion URL and body', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: 'v1.2.3' });

    const output = await createDraft(parseArgs('create', ['APP_1', '--description', 'checkpoint']));
    const [baseUrl, requestPath, rawBody] = utils.httpPost.mock.calls[0];

    expect(baseUrl).toBe('https://www.aliwork.com');
    expect(requestPath).toBe('/dingtalk/web/APP_1/query/yidaAppVersion/createAgentDraftVersion.json');
    expect(querystring.parse(rawBody)).toEqual({
      _csrf_token: 'csrf-value',
      description: 'checkpoint',
    });
    expect(output).toMatchObject({
      success: true,
      action: 'create',
      appType: 'APP_1',
      version: 'v1.2.3',
    });
  });

  test('createDraft extracts version from nested result object', async () => {
    utils.httpPost.mockResolvedValue({
      success: true,
      content: {
        success: true,
        errorCode: '',
        errorMsg: '',
        result: '0.2',
      },
    });

    const output = await createDraft(parseArgs('create', ['APP_1']));
    expect(output).toMatchObject({
      success: true,
      action: 'create',
      appType: 'APP_1',
      version: '0.2',
    });
  });

  test('listVersions builds listAgentAppVersions URL', async () => {
    utils.httpGet.mockResolvedValue({
      success: true,
      content: [
        { id: '1', version: 'v1', status: 'ACTIVE', description: 'first', gmtCreate: '2026-08-01' },
      ],
    });

    const output = await listVersions(parseArgs('list', ['APP_2']));
    const [baseUrl, requestPath, queryParams] = utils.httpGet.mock.calls[0];

    expect(baseUrl).toBe('https://www.aliwork.com');
    expect(requestPath).toBe('/dingtalk/web/APP_2/query/yidaAppVersion/listAgentAppVersions.json');
    expect(queryParams).toBeNull();
    expect(output).toMatchObject({
      success: true,
      action: 'list',
      appType: 'APP_2',
      versions: [{ version: 'v1' }],
    });
  });

  test('listVersions extracts versions from result field when content is null', async () => {
    utils.httpGet.mockResolvedValue({
      success: true,
      content: null,
      errorCode: '',
      errorMsg: '',
      result: [
        { id: '2', version: 'v2', status: 'ONLINE', description: 'second', gmtCreate: '2026-08-02' },
      ],
    });

    const output = await listVersions(parseArgs('list', ['APP_2']));
    expect(output).toMatchObject({
      success: true,
      action: 'list',
      appType: 'APP_2',
      versions: [{ version: 'v2', status: 'ONLINE' }],
    });
  });

  test('rollbackDraft builds rollbackAppVersionResources URL and body', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: true });

    const output = await rollbackDraft(parseArgs('rollback', ['APP_3', 'v2']));
    const [baseUrl, requestPath, rawBody] = utils.httpPost.mock.calls[0];

    expect(baseUrl).toBe('https://www.aliwork.com');
    expect(requestPath).toBe('/dingtalk/web/APP_3/query/yidaAppVersion/rollbackAppVersionResources.json');
    expect(querystring.parse(rawBody)).toEqual({
      _csrf_token: 'csrf-value',
      appVersion: 'v2',
    });
    expect(output).toMatchObject({
      success: true,
      action: 'rollback',
      appType: 'APP_3',
      version: 'v2',
      result: true,
    });
  });

  test('publishDraft builds publishDraft URL and body', async () => {
    utils.httpPost.mockResolvedValue({ success: true, content: true });

    const output = await publishDraft(parseArgs('publish', ['APP_4']));
    const [baseUrl, requestPath, rawBody] = utils.httpPost.mock.calls[0];

    expect(baseUrl).toBe('https://www.aliwork.com');
    expect(requestPath).toBe('/dingtalk/web/APP_4/query/yidaAppVersion/publishDraft.json');
    expect(querystring.parse(rawBody)).toEqual({
      _csrf_token: 'csrf-value',
    });
    expect(output).toMatchObject({
      success: true,
      action: 'publish',
      appType: 'APP_4',
      result: true,
    });
  });

  test('publishDraft extracts ONLINE version from nested result object', async () => {
    utils.httpPost.mockResolvedValue({
      success: true,
      content: {
        success: true,
        errorCode: '',
        errorMsg: '',
        result: '0.3',
      },
    });

    const output = await publishDraft(parseArgs('publish', ['APP_4']));
    expect(output).toMatchObject({
      success: true,
      action: 'publish',
      appType: 'APP_4',
      result: '0.3',
    });
  });

  test('buildRequestPath encodes appType', () => {
    expect(buildRequestPath('create', 'APP/unsafe'))
      .toBe('/dingtalk/web/APP%2Funsafe/query/yidaAppVersion/createAgentDraftVersion.json');
    expect(() => buildRequestPath('delete', 'APP_1')).toThrow('delete');
  });

  test('failed response rejects with a CLI error', async () => {
    utils.httpPost.mockResolvedValue({
      success: false,
      errorCode: 'YIDA_VERSION_014',
      errorMsg: 'targetVersion is blank',
    });

    await expect(createDraft(parseArgs('create', ['APP_1'])))
      .rejects.toMatchObject({
        isCliError: true,
        code: 'APP_VERSION_REQUEST_FAILED',
        message: 'targetVersion is blank',
      });
  });

  test('nested error wrapped in content rejects with a CLI error', async () => {
    utils.httpPost.mockResolvedValue({
      success: true,
      content: {
        success: false,
        errorCode: 'OPENYIDA_VERSION_025',
        errorMsg: 'agent version api is not open',
      },
    });

    await expect(createDraft(parseArgs('create', ['APP_1'])))
      .rejects.toMatchObject({
        isCliError: true,
        code: 'APP_VERSION_REQUEST_FAILED',
        message: 'agent version api is not open',
      });
  });
});

describe('app version argument parsing', () => {
  test.each(['--description', '--desc', '-d'])('create accepts the declared alias %s with separate or equal values', flag => {
    expect(parseArgs('create', ['APP_1', flag, 'checkpoint'])).toMatchObject({ description: 'checkpoint' });
    expect(parseArgs('create', ['APP_1', `${flag}=checkpoint`])).toMatchObject({ description: 'checkpoint' });
  });

  test.each(['list', 'rollback', 'publish'])('%s rejects create-only description before authentication', async action => {
    await expect(run(action, ['APP_1', ...(action === 'rollback' ? ['v1'] : []), '--description', 'ignored']))
      .rejects.toMatchObject({ code: 'CLI_INVALID_ARGUMENTS' });
    expect(createAuthRef).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });
  test('create parses description option', () => {
    const params = parseArgs('create', ['APP_1', '--description', 'desc', '-d', 'short']);
    expect(params.appType).toBe('APP_1');
    expect(params.description).toBe('short');
  });

  test('list parses --json flag', () => {
    const params = parseArgs('list', ['APP_1', '--json']);
    expect(params.appType).toBe('APP_1');
    expect(params.json).toBe(true);
  });

  test('rollback parses version positional', () => {
    const params = parseArgs('rollback', ['APP_1', 'v123']);
    expect(params.appType).toBe('APP_1');
    expect(params.version).toBe('v123');
  });

  test('invalid argument throws usage', () => {
    expect(() => parseArgs('create', ['APP_1', '--unknown'])).toThrow();
  });
});

describe('normalizeVersion', () => {
  test('passes through primitives', () => {
    expect(normalizeVersion('v1')).toBe('v1');
    expect(normalizeVersion(null)).toBeNull();
    expect(normalizeVersion(undefined)).toBeUndefined();
  });

  test('extracts result field', () => {
    expect(normalizeVersion({ result: '0.2', success: true })).toBe('0.2');
  });

  test('prefers result over content and version', () => {
    expect(normalizeVersion({ result: '0.2', content: 'v2', version: 'v3' })).toBe('0.2');
  });

  test('falls back to content then version', () => {
    expect(normalizeVersion({ content: 'v2' })).toBe('v2');
    expect(normalizeVersion({ version: 'v3' })).toBe('v3');
  });

  test('returns original object when no known field exists', () => {
    const raw = { foo: 'bar' };
    expect(normalizeVersion(raw)).toBe(raw);
  });
});

describe('app version run', () => {
  test.each(['create', 'list', 'rollback', 'publish'])('%s exposes parameterized JSON help without login', async action => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await run(action, ['--help', '--json']);
      expect(log).toHaveBeenCalledTimes(1);
      const help = JSON.parse(log.mock.calls[0][0]);
      expect(help).toMatchObject({ success: true, help: true, action });
      expect(help.args.find(arg => arg.name === 'version')?.required).toBe(action === 'rollback' ? true : undefined);
      expect(createAuthRef).not.toHaveBeenCalled();
    } finally {log.mockRestore();}
  });

  test.each([[], ['--json']])('list stdout is one JSON document regardless of human progress mode %j', async (...flags) => {
    utils.httpGet.mockResolvedValue({ success: true, content: [{ version: 'v1' }] });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run('list', ['APP_1', ...flags]);
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ success: true, versions: [{ version: 'v1' }] });
    } finally {log.mockRestore(); error.mockRestore();}
  });
  test('missing appType throws usage', async () => {
    await expect(run('create', [])).rejects.toMatchObject({
      isCliError: true,
      code: 'APP_VERSION_USAGE',
    });
  });

  test('missing version for rollback throws usage', async () => {
    await expect(run('rollback', ['APP_1'])).rejects.toMatchObject({
      isCliError: true,
      code: 'APP_VERSION_USAGE',
    });
  });

  test('--help returns help result without remote request', async () => {
    const output = await run('create', ['--help']);
    expect(output).toMatchObject({ success: true, help: true });
    expect(createAuthRef).not.toHaveBeenCalled();
    expect(utils.httpPost).not.toHaveBeenCalled();
    expect(utils.httpGet).not.toHaveBeenCalled();
  });
});
