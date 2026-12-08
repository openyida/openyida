'use strict';

const {
  initTraceContext,
  getSessionId,
  getTraceHeaders,
  filterTraceCliArgs,
  resetTraceContext,
} = require('../lib/core/trace-context');

describe('trace-context', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetTraceContext();
    delete process.env.OPENYIDA_SESSION_ID;
    delete process.env.CODEX_THREAD_ID;
    delete process.env.CLAUDE_SESSION_ID;
    delete process.env.QODER_SESSION_ID;
    delete process.env.OPENCODE_SESSION_ID;
    delete process.env.QWENWORK_CHAT_ID;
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

  test('读取 OPENYIDA_SESSION_ID', () => {
    process.env.OPENYIDA_SESSION_ID = 'sess-123';
    expect(getTraceHeaders()).toEqual({
      'openyida-x-sessionId': 'sess-123',
    });
  });

  test('通用变量优先级高于厂家 fallback', () => {
    process.env.OPENYIDA_SESSION_ID = 'explicit-session';
    process.env.CODEX_THREAD_ID = 'codex-thread';
    process.env.QWENWORK_CHAT_ID = 'qwenwork-chat';
    expect(getSessionId()).toBe('explicit-session');
  });

  test('Codex fallback: CODEX_THREAD_ID', () => {
    process.env.CODEX_THREAD_ID = 'codex-thread-abc';
    expect(getTraceHeaders()).toEqual({
      'openyida-x-sessionId': 'codex-thread-abc',
    });
  });

  test('Claude Code fallback: CLAUDE_SESSION_ID', () => {
    process.env.CLAUDE_SESSION_ID = 'claude-session-xyz';
    expect(getTraceHeaders()).toEqual({
      'openyida-x-sessionId': 'claude-session-xyz',
    });
  });

  test('千问办公 fallback: QWENWORK_CHAT_ID', () => {
    process.env.QWENWORK_CHAT_ID = 'qwenwork-chat-789';
    expect(getTraceHeaders()).toEqual({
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
