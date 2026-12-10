'use strict';

const {
  initTraceContext,
  getSessionId,
  getTraceHeaders,
  filterTraceCliArgs,
  resetTraceContext,
} = require('../lib/core/trace-context');

const VERSION_PATH = '/dingtalk/web/APP_1/query/yidaAppVersion/createAgentDraftVersion.json';

describe('trace-context', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetTraceContext();
    delete process.env.OPENYIDA_SESSION_ID;
    delete process.env.CODEX_THREAD_ID;
    delete process.env.CLAUDE_SESSION_ID;
    delete process.env.CLAUDE_CODE_SESSION_ID;
    delete process.env.QODER_SESSION_ID;
    delete process.env.OPENCODE_SESSION_ID;
    delete process.env.QWENWORK_CHAT_ID;
    delete process.env.QODERWORK_SOURCE_CHAT_ID;
  });

  afterEach(() => {
    resetTraceContext();
    Object.keys(process.env).forEach((key) => {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    });
    Object.assign(process.env, originalEnv);
  });

  test('无 trace 信息时返回空 headers', () => {
    expect(getTraceHeaders()).toEqual({});
    expect(getSessionId()).toBe('');
  });

  test('an explicit env snapshot is isolated from the parent host and supports the native Claude variable', () => {
    process.env.OPENYIDA_SESSION_ID = 'parent-session';
    initTraceContext({ env: {}, args: [] });
    expect(getSessionId()).toBe('');
    initTraceContext({ env: { CLAUDE_CODE_SESSION_ID: 'claude-native' }, args: [] });
    expect(getSessionId()).toBe('claude-native');
  });

  test('session flags support prefix, suffix, equals and last-value precedence without leaking into command args', () => {
    const args = ['--session-id', 'first', 'app-version', 'list', 'APP_1', '--session-id=last', '--json'];
    initTraceContext({ env: { OPENYIDA_SESSION_ID: 'environment' }, args });
    expect(getSessionId()).toBe('last');
    expect(filterTraceCliArgs(args)).toEqual(['app-version', 'list', 'APP_1', '--json']);
    expect(filterTraceCliArgs(['app-version', '--', '--session-id', 'literal']))
      .toEqual(['app-version', '--', '--session-id', 'literal']);
  });

  test.each([['--session-id'], ['--session-id', '-h'], ['--session-id='], ['--session-id', 'bad\r\nheader']])('invalid explicit session arguments fail before a request: %j', (...args) => {
    expect(() => initTraceContext({ env: {}, args })).toThrow(expect.objectContaining({ code: 'CLI_INVALID_ARGUMENTS' }));
  });

  test('读取 OPENYIDA_SESSION_ID', () => {
    process.env.OPENYIDA_SESSION_ID = 'sess-123';
    expect(getTraceHeaders(VERSION_PATH)).toEqual({
      'openyida-x-sessionId': 'sess-123',
    });
  });

  test('通用变量优先级高于厂家 fallback', () => {
    process.env.OPENYIDA_SESSION_ID = 'explicit-session';
    process.env.CODEX_THREAD_ID = 'codex-thread';
    process.env.QODERWORK_SOURCE_CHAT_ID = 'qoderwork-source-chat';
    expect(getSessionId()).toBe('explicit-session');
  });

  test('Codex fallback: CODEX_THREAD_ID', () => {
    process.env.CODEX_THREAD_ID = 'codex-thread-abc';
    expect(getTraceHeaders(VERSION_PATH)).toEqual({
      'openyida-x-sessionId': 'codex-thread-abc',
    });
  });

  test('Claude Code fallback: CLAUDE_SESSION_ID', () => {
    process.env.CLAUDE_SESSION_ID = 'claude-session-xyz';
    expect(getTraceHeaders(VERSION_PATH)).toEqual({
      'openyida-x-sessionId': 'claude-session-xyz',
    });
  });

  test('千问办公 fallback: QODERWORK_SOURCE_CHAT_ID 优先于旧变量名', () => {
    process.env.QODERWORK_SOURCE_CHAT_ID = 'qoderwork-source-chat-789';
    process.env.QWENWORK_CHAT_ID = 'legacy-qwenwork-chat';
    expect(getTraceHeaders(VERSION_PATH)).toEqual({
      'openyida-x-sessionId': 'qoderwork-source-chat-789',
    });
  });

  test('千问办公旧变量名兼容: QWENWORK_CHAT_ID', () => {
    delete process.env.QODERWORK_SOURCE_CHAT_ID;
    process.env.QWENWORK_CHAT_ID = 'qwenwork-chat-789';
    expect(getTraceHeaders(VERSION_PATH)).toEqual({
      'openyida-x-sessionId': 'qwenwork-chat-789',
    });
  });

  test('CLI flag 可以覆盖环境变量', () => {
    process.env.OPENYIDA_SESSION_ID = 'env-session';
    initTraceContext({
      args: ['--session-id', 'cli-session'],
      skipCliParsing: false,
    });
    expect(getSessionId()).toBe('cli-session');
  });

  test.each([
    'OPENYIDA_SESSION_ID', 'CODEX_THREAD_ID', 'CLAUDE_CODE_SESSION_ID',
    'CLAUDE_SESSION_ID', 'QODER_SESSION_ID', 'OPENCODE_SESSION_ID',
    'QODERWORK_SOURCE_CHAT_ID', 'QWENWORK_CHAT_ID',
  ])('宿主 %s 的会话不改变普通资源保存模式', key => {
    initTraceContext({ env: { [key]: 'host-session' }, args: [] });
    expect(getSessionId()).toBe('host-session');
    expect(getTraceHeaders()).toEqual({});
    expect(getTraceHeaders('/alibaba/web/APP_1/_view/query/formdesign/saveFormSchema.json')).toEqual({});
    expect(getTraceHeaders('/alibaba/web/APP_1/_view/query/formdesign/getFormSchema.json')).toEqual({});
    expect(getTraceHeaders('/alibaba/web/APP_1/query/codeBundle/save.json')).toEqual({});
  });

  test('显式 session 参数也不能开启普通保存的测试编辑态', () => {
    initTraceContext({ env: {}, args: ['--session-id=explicit', 'create-form'] });
    expect(getTraceHeaders(new URL('https://www.aliwork.com/alibaba/web/APP_1/_view/query/formdesign/saveFormSchema.json'))).toEqual({});
  });

  test.each(['createAgentDraftVersion', 'listAgentAppVersions', 'rollbackAppVersionResources', 'publishDraft'])(
    '显式版本动作 %s 保留会话协议', action => {
      initTraceContext({ env: { CODEX_THREAD_ID: 'version-session' }, args: [] });
      expect(getTraceHeaders(`/dingtalk/web/APP_1/query/yidaAppVersion/${action}.json?_stamp=1`))
        .toEqual({ 'openyida-x-sessionId': 'version-session' });
    }
  );

  test.each([
    '/dingtalk/web/APP_1/query/yidaAppVersion/createAgentDraftVersion.json/extra',
    '/dingtalk/web/APP_1/query/yidaAppVersion/unknown.json',
    '/alibaba/web/APP_1/_view/query/formdesign/saveFormSchema.json?next=/query/yidaAppVersion/publishDraft.json',
  ])('相似路径不扩大版本动作会话范围: %s', target => {
    initTraceContext({ env: { CODEX_THREAD_ID: 'host-session' }, args: [] });
    expect(getTraceHeaders(target)).toEqual({});
  });

  test('CLI flag 位置灵活，值紧跟 flag', () => {
    initTraceContext({
      args: ['create-page', '--session-id', 's1', '--json'],
      skipCliParsing: false,
    });
    expect(getSessionId()).toBe('s1');
  });

  test('filterTraceCliArgs 移除 --session-id 及其值', () => {
    expect(
      filterTraceCliArgs(['--session-id', 's1', 'create-page'])
    ).toEqual(['create-page']);

    expect(
      filterTraceCliArgs(['create-page', '--session-id', 's1'])
    ).toEqual(['create-page']);

    expect(
      filterTraceCliArgs(['--session-id', 's1'])
    ).toEqual([]);
  });

  test('filterTraceCliArgs 无值 flag 只移除 flag 本身，后续值按正常参数保留', () => {
    expect(filterTraceCliArgs(['--session-id', '--json', 'other-arg'])).toEqual(['--json', 'other-arg']);
  });
});
