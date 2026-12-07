'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { parseArgs, execute } = require('../lib/app/chart-colors');
const { createYidaClient } = require('../lib/core/yida-client');
const { assertManagedInvocation } = require('../lib/agent/managed-run');
const { classifyManagedMutation } = require('../lib/agent/managed-command-map');
const { buildCommandManifest } = require('../lib/core/command-manifest');

const colors = ['#0066FF', '#BCCBFF', '#18AAEB', '#E0D1FF', '#78BDFF', '#AEA2FF'];
const args = (...extra) => parseArgs(['APP_TEST', '--primary-color', '#0066FF', ...extra]);
const response = (mode = 'analogous') => ({ success: true, content: { colors, count: 6, mode, algorithmVersion: '1' } });
let dir;
beforeEach(() => {dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-chart-colors-'));});
afterEach(() => {jest.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true });});

test('defaults match the published API and help needs no login', () => {
  expect(args()).toEqual({ appType: 'APP_TEST', request: { primaryColor: '#0066FF', backgroundColor: '#FFFFFF', mode: 'analogous', count: 6 }, output: undefined });
  const text = execFileSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'chart-colors', '--help'],
    { encoding: 'utf8', env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1' } });
  expect(text).toContain('chart-colors'); expect(text).toContain('--primary-color');
});

test.each(['#abc', '#abcd', '#AABBCC', '#AABBCCDD', 'rgb(0, 255, 2.5)', 'rgba(0, 2, 3, .5)'])('accepts server color syntax %s', primary => {
  expect(parseArgs(['APP_TEST', '--primary-color', primary]).request.primaryColor).toBe(primary);
});

test.each([
  [], ['APP_TEST'], ['APP_TEST', 'extra', '--primary-color', '#abc'],
  ['APP_TEST/other', '--primary-color', '#abc'],
  ...['var(--brand)', 'red', 'hsl(0, 50%, 50%)', 'rgb(10%, 0%, 0%)', 'rgb(0, 0, 256)', 'rgba(1, 2, 3, 2)', 'rgb(1, 2, 3, .5)', '#abcde'].map(c => ['APP_TEST', '--primary-color', c]),
  ...['0', '13', '1.2', 'NaN', '-1'].map(c => ['APP_TEST', '--primary-color', '#abc', '--count', c]),
  ['APP_TEST', '--primary-color', '#abc', '--background-color', '#fff0'],
  ['APP_TEST', '--primary-color', '#abc', '--mode', 'random'],
  ['APP_TEST', '--primary-color', '#abc', '--future'],
  ['APP_TEST', '--primary-color', '#abc', '--count', '6', '--count', '6'],
  ['APP_TEST', '--primary-color', '#abc', '--output'],
].map(argv => [argv]))('rejects invalid arguments before any request: %j', argv => {
  expect(() => parseArgs(argv)).toThrow(expect.objectContaining({ code: 'CHART_COLORS_ARGUMENT_INVALID' }));
});

test.each(['analogous', 'contrast', 'sequential'])('calls the stateless API once and returns correct %s bindings', async mode => {
  const client = { postForm: jest.fn().mockResolvedValue(response(mode)) };
  const result = await execute(args('--mode', mode), client);
  expect(client.postForm).toHaveBeenCalledTimes(1);
  const [endpoint, params] = client.postForm.mock.calls[0];
  expect(endpoint).toBe('/alibaba/web/APP_TEST/query/chartColor/generate.json');
  expect(params({ csrfToken: 'fixture' })).toMatchObject({ primaryColor: '#0066FF', mode, count: 6, backgroundColor: '#FFFFFF', _csrf_token: 'fixture' });
  expect(result).toMatchObject({ colors, algorithmVersion: '1', remoteMutationPerformed: false });
  expect(result.themeTokens).toEqual({ [mode === 'sequential' ? '--pod-chart-sequential-colors' : '--pod-chart-colors']: colors.join(', ') });
  expect(result.recipe).toEqual(mode === 'sequential' ? { sequentialColors: colors } : { colors });
  expect(result.echarts).toEqual(mode === 'sequential' ? { visualMap: { inRange: { color: colors } } } : { color: colors });
});

test('the real Yida client form-encodes colors and reuses bearer authentication', async () => {
  const token = jest.spyOn(require('../lib/auth/token-auth'), 'getAccessToken').mockResolvedValue('fixture-color-token');
  let observed;
  const server = http.createServer((request, reply) => {
    let body = '';
    request.on('data', chunk => {body += chunk;});
    request.on('end', () => {
      observed = { method: request.method, url: request.url, headers: request.headers, body };
      reply.writeHead(200, { 'Content-Type': 'application/json' }); reply.end(JSON.stringify(response()));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = createYidaClient({ authRef: { baseUrl: `http://127.0.0.1:${server.address().port}`, authMode: 'token', authData: { auth_mode: 'token' } } });
    const result = await execute(args(), client);
    expect(result.colors).toEqual(colors);
    expect(token).toHaveBeenCalled();
    expect(observed).toMatchObject({ method: 'POST', url: '/alibaba/web/APP_TEST/query/chartColor/generate.json',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Bearer fixture-color-token' } });
    expect(observed.body).toContain('primaryColor=%230066FF');
    expect(new URLSearchParams(observed.body).get('backgroundColor')).toBe('#FFFFFF');
  } finally {await new Promise(resolve => server.close(resolve));}
});

test('only creates a new local palette file and preserves existing output', async () => {
  const output = path.join(dir, 'palette.json');
  const client = { postForm: jest.fn().mockResolvedValue(response()) };
  const result = await execute(args('--output', output), client);
  expect(JSON.parse(fs.readFileSync(output))).toMatchObject({ colors, algorithmVersion: '1', remoteMutationPerformed: false });
  expect(result.output).toBe(output);
  client.postForm.mockClear();
  const original = fs.readFileSync(output);
  await expect(execute(args('--output', output), client)).rejects.toMatchObject({ code: 'CHART_COLORS_OUTPUT_EXISTS' });
  expect(client.postForm).not.toHaveBeenCalled(); expect(fs.readFileSync(output)).toEqual(original);
});

test('a concurrent output file is never overwritten', async () => {
  const output = path.join(dir, 'raced.json');
  const client = { postForm: jest.fn(async () => {fs.writeFileSync(output, 'keep'); return response();}) };
  await expect(execute(args('--output', output), client)).rejects.toMatchObject({ code: 'CHART_COLORS_OUTPUT_EXISTS' });
  expect(fs.readFileSync(output, 'utf8')).toBe('keep');
});

test.each([
  { success: false, errorCode: 'LOGIN_REQUIRED', errorMsg: 'login required' },
  { success: true, __needLogin: true, content: response().content },
  { success: true, content: { ...response().content, count: 5 } },
  { success: true, content: { ...response().content, mode: 'sequential' } },
  { success: true, content: { ...response().content, colors: ['var(--brand)'] } },
  { success: true, content: { ...response().content, algorithmVersion: null } },
  { colors }, null,
])('invalid or failed responses never create an output or fabricate a fallback', async value => {
  const output = path.join(dir, 'missing', 'palette.json');
  const client = { postForm: jest.fn().mockResolvedValue(value) };
  await expect(execute(args('--output', output), client)).rejects.toHaveProperty('isCliError', true);
  expect(fs.existsSync(output)).toBe(false); expect(client.postForm).toHaveBeenCalledTimes(1);
});

test('server results feed ECharts recipes without a new query or rewriting a theme', async () => {
  const { compileCanvasLocal } = require('../lib/app/canvas-compile');
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples/yida-custom-chart-comp/analysis-echarts.canvas.jsx'), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const recipe = new Function('window', runtimeCode + ';return analysisChartOption;')({ React: {}, echarts: {} });
  const palette = await execute(args(), { postForm: jest.fn().mockResolvedValue(response()) });
  expect(recipe('bar', [{ name: 'zero', value: 0 }], palette.recipe)).toMatchObject({ color: colors, series: [{ data: [{ value: 0 }] }] });
});

test('managed tasks stay bound to the selected application and emit no mutation receipt', () => {
  const env = { OPENYIDA_MANAGED_RUN: '1', OPENYIDA_AGENT_APP_TYPE: 'APP_TEST', OPENYIDA_AGENT_CORP_ID: 'corp',
    OPENYIDA_AGENT_USER_ID: 'user', OPENYIDA_AGENT_RUN_ID: 'run', OPENYIDA_AGENT_ATTEMPT_ID: 'attempt',
    OPENYIDA_AGENT_BASE_URL: 'https://platform.example.test', OPENYIDA_AGENT_TASK_GRANT: 'fixture_' + 'g'.repeat(48) };
  expect(assertManagedInvocation('chart-colors', ['APP_TEST', '--primary-color', '#abc'], { env })).toBeTruthy();
  expect(() => assertManagedInvocation('chart-colors', ['APP_OTHER', '--primary-color', '#abc'], { env })).toThrow(expect.objectContaining({ code: 'MANAGED_APP_MISMATCH' }));
  expect(classifyManagedMutation('chart-colors', ['APP_TEST', '--primary-color', '#abc'])).toBeNull();
  expect(buildCommandManifest().commands.find(item => item.id === 'chart-colors')).toMatchObject({ side_effect: { mutates_yida: false, mutates_local: true } });
});
