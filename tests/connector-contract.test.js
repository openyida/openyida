'use strict';

const {
  AUTH_TYPE_CODES,
  HTTP_CONNECTOR_MODE,
  buildConnectorTestPayload,
  canonicalizeConnectorTestResponse,
  connectorRequiresAuth,
} = require('../lib/connector/contract');
const { setLanguage } = require('../lib/core/i18n');

describe('connector shared contract', () => {
  test('centralizes the frontend HTTP mode and auth type codes', () => {
    expect(HTTP_CONNECTOR_MODE).toBe(5);
    expect(AUTH_TYPE_CODES).toMatchObject({
      NONE: 0,
      BasicAuth: 2,
      ApiKeyAuth: 3,
      DingAuth: 5,
      AliyunApiGateway: 6,
      DingTrustGW: 7,
    });
  });

  test('detects whether security schemes require an owned connection', () => {
    expect(connectorRequiresAuth('{}')).toBe(false);
    expect(connectorRequiresAuth(JSON.stringify({ NONE: {} }))).toBe(false);
    expect(connectorRequiresAuth(JSON.stringify({ ApiKeyAuth: { name: 'X-API-Key' } }))).toBe(true);
    expect(() => connectorRequiresAuth('{broken')).toThrow(expect.objectContaining({
      code: 'CONNECTOR_CONTRACT_JSON_INVALID',
    }));
  });

  test('builds the frontend request and uses the shared HTTP mode', () => {
    expect(buildConnectorTestPayload({
      connector: { scheme: 'https', host: 'echo.example.com', baseUrl: '/v1' },
      operation: { method: 'post', url: 'echo/{id}' },
      path: { id: '42' },
      query: { trace: 'owned' },
      header: { 'X-E2E': 'owned' },
      body: { ok: true },
      authId: '7',
    })).toEqual({
      url: 'https://echo.example.com/v1/echo/{id}',
      connection: '7',
      method: 'post',
      path: { id: '42' },
      query: { trace: 'owned' },
      header: { 'X-E2E': 'owned' },
      connectorMode: 5,
      body: '{"ok":true}',
    });
  });

  test('pre-serializes the test body as JSON for body-bearing methods', () => {
    expect(buildConnectorTestPayload({
      connector: { scheme: 'https', host: 'echo.example.com' },
      operation: { method: 'post', url: 'echo' },
      body: { list: ['a', 'b'], nested: { ok: 1 } },
    }).body).toBe('{"list":["a","b"],"nested":{"ok":1}}');

    expect(buildConnectorTestPayload({
      connector: { scheme: 'https', host: 'echo.example.com' },
      operation: { method: 'put', url: 'echo' },
      body: undefined,
    }).body).toBe('{}');

    expect(buildConnectorTestPayload({
      connector: { scheme: 'https', host: 'echo.example.com' },
      operation: { method: 'post', url: 'echo' },
      body: '{"already":"serialized"}',
    }).body).toBe('{"already":"serialized"}');
  });

  test('omits the body field for GET and DELETE test requests', () => {
    for (const method of ['get', 'delete']) {
      const payload = buildConnectorTestPayload({
        connector: { scheme: 'https', host: 'echo.example.com' },
        operation: { method, url: 'echo' },
        body: { ignored: true },
      });
      expect(payload).not.toHaveProperty('body');
    }
  });

  test('accepts canonical frontend responses and proven success envelopes', () => {
    const canonical = {
      statusLine: 'HTTP/1.1 204 No Content',
      responseHeaders: { 'x-owned': 'yes' },
      content: '',
    };
    expect(canonicalizeConnectorTestResponse(canonical)).toEqual(canonical);
    expect(canonicalizeConnectorTestResponse({ success: true, content: canonical })).toEqual(canonical);
  });

  test.each([
    [404, {}],
    ['404', { statusLine: 'HTTP/1.1 200 OK', responseHeaders: {}, content: '{"ok":true}' }],
  ])('reports platform error %p before interpreting the test result %j', (errorCode, content) => {
    expect(() => canonicalizeConnectorTestResponse({
      success: true, errorCode, errorMsg: 'No handler found, token=private-value', content,
    })).toThrow(expect.objectContaining({
      code: 'CONNECTOR_TEST_ENVELOPE_FAILED',
      message: 'No handler found, token=***',
      details: expect.objectContaining({
        platformErrorCode: '404', retrySafe: false, sideEffectState: 'unknown',
      }),
    }));
  });

  test.each([null, '', 0, '0'])('accepts a successful envelope with empty or zero errorCode %p', errorCode => {
    const result = { statusLine: 'HTTP/1.1 200 OK', responseHeaders: {}, content: { errorCode: 404 } };
    expect(canonicalizeConnectorTestResponse({ success: true, errorCode, content: result })).toEqual(result);
  });

  test('fails closed for unknown envelopes and non-2xx status lines', () => {
    try {
      canonicalizeConnectorTestResponse({
        statusCode: 200,
        headers: {},
        body: '{"ok":true}',
      });
      throw new Error('expected invalid envelope');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'CONNECTOR_TEST_RESPONSE_INVALID',
        details: {
          responseShape: 'object',
          topLevelKeys: ['body', 'headers', 'statusCode'],
          contentShape: 'undefined',
          contentKeys: [],
          retrySafe: false,
          sideEffectState: 'unknown',
        },
      });
    }
    expect(() => canonicalizeConnectorTestResponse({
      success: false,
      content: {
        statusLine: 'HTTP/1.1 200 OK',
        responseHeaders: {},
        content: '{"ok":true}',
      },
    })).toThrow(expect.objectContaining({ code: 'CONNECTOR_TEST_ENVELOPE_FAILED' }));
    expect(() => canonicalizeConnectorTestResponse({
      statusLine: 'HTTP/1.1 401 Unauthorized',
      responseHeaders: {},
      content: '{"message":"denied"}',
    })).toThrow(expect.objectContaining({ code: 'CONNECTOR_TEST_HTTP_FAILED' }));
  });

  test('preserves safe HTTP failure diagnostics and does not expose response headers or arbitrary body values', () => {
    try {
      canonicalizeConnectorTestResponse({ statusLine: 'HTTP/1.1 403 Forbidden',
        responseHeaders: { Authorization: 'Bearer must-not-leak' },
        content: JSON.stringify({ code: 'Forbidden.AccessDenied', message: 'token=must-not-leak',
          extra: 'business-private-value' }) });
      throw new Error('Expected HTTP failure');
    } catch (error) {
      expect(error).toMatchObject({ code: 'CONNECTOR_TEST_HTTP_FAILED', details: {
        statusCode: 403, businessErrorCode: 'Forbidden.AccessDenied', businessErrorMessage: 'token=***',
        retrySafe: false, sideEffectState: 'unknown',
      } });
      expect(JSON.stringify(error.details)).not.toMatch(/must-not-leak|business-private-value/);
    }
  });

  test('treats DingTalk errcode responses as business failures without exposing arbitrary values', () => {
    expect(() => canonicalizeConnectorTestResponse({
      statusLine: 'HTTP/1.1 200 OK',
      responseHeaders: {},
      content: JSON.stringify({ errcode: 40035, errmsg: 'invalid secret-value', requestId: 'req-1' }),
    })).toThrow(expect.objectContaining({
      code: 'CONNECTOR_TEST_BUSINESS_FAILED',
      details: expect.objectContaining({
        businessErrorCode: '40035',
        businessErrorMessage: expect.any(String),
        contentKeys: ['errcode', 'errmsg', 'requestId'],
        retrySafe: false,
        sideEffectState: 'unknown',
      }),
    }));

    expect(canonicalizeConnectorTestResponse({
      statusLine: 'HTTP/1.1 200 OK', responseHeaders: {}, content: { errcode: 0, result: { unionid: 'u1' } },
    })).toMatchObject({ content: { errcode: 0, result: { unionid: 'u1' } } });
  });

  test.each([
    { success: false, code: 'REJECTED', message: 'business failure' },
    { hasError: true, errorCode: 'AUTH_FAILED' },
    { code: 'AuthenticationFailed.MissingParameter', message: 'missing token' },
  ])('rejects explicit failure inside an HTTP 200 response: %j', content => {
    expect(() => canonicalizeConnectorTestResponse({ success: true, content: {
      statusLine: 'HTTP/1.1 200 OK', responseHeaders: {}, content: JSON.stringify(content),
    } })).toThrow(expect.objectContaining({ code: 'CONNECTOR_TEST_BUSINESS_FAILED',
      details: expect.objectContaining({ retrySafe: false, sideEffectState: 'unknown' }) }));
  });

  test.each([{ code: 200, message: 'OK' }, { code: 'OK' }, { success: true }, { success: 'false' }])(
    'does not guess failure from an application-specific code: %j', content => {
      expect(canonicalizeConnectorTestResponse({
        statusLine: 'HTTP/1.1 200 OK', responseHeaders: {}, content,
      }).content).toEqual(content);
    });

  test('localizes contract errors outside zh', () => {
    setLanguage('en');
    try {
      expect(() => canonicalizeConnectorTestResponse({ statusCode: 200 }))
        .toThrow('Connector test returned an unrecognized response contract.');
    } finally {
      setLanguage('zh');
    }
    expect(() => canonicalizeConnectorTestResponse({ statusCode: 200 }))
      .toThrow('连接器测试返回了无法识别的响应契约。');
  });

  test('normalizes nested Object Body childList and children paths for connector actions', () => {
    const { normalizeOperations } = require('../lib/connector/operation-normalizer');
    const operations = normalizeOperations([{
      operationId: 'syncNested',
      url: 'sync',
      inputs: [
        {
          name: 'Body',
          paramLocation: 'body',
          componentName: 'ObjectField',
          children: [
            {
              name: 'topCalculateApproveDurationParam',
              componentName: 'ObjectField',
              children: [
                {
                  name: 'bizType',
                  componentName: 'NumberField',
                  required: true,
                },
              ],
            },
          ],
        },
      ],
    }]);
    const input = operations[0].inputs[0];
    expect(input.childList).toHaveLength(1);
    expect(input.childList[0].name).toBe('topCalculateApproveDurationParam');
    expect(input.childList[0].childList).toHaveLength(1);
    expect(input.childList[0].childList[0].name).toBe('bizType');
    expect(input.children).toHaveLength(1);
    expect(input.children[0].children).toHaveLength(1);
  });
});
