'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');
const https = require('https');
const { EventEmitter } = require('events');
const { spawnSync } = require('child_process');
const { parseReference } = require('../lib/style-template/reference');
const { prepareStyle, download, publicAddress, publicLookup, MAX_FILE_BYTES } = require('../lib/style-template/prepare');
const { parseArgs } = require('../lib/style-template/style-template');
const { buildCommandManifest } = require('../lib/core/command-manifest');

const reference = (extra = {}) => ({
  id: 'app-wire', summary: '精密线框',
  attachments: ['design.md', 'app_theme.css'].map(name => ({ name, url: `https://assets.example/${name}?signed=private-value` })),
  ...extra,
});
const input = value => JSON.stringify(value || reference());
const body = file => Buffer.from(file.name === 'form-layout.json' ? '{"columns":2}' : file.name === 'design.md' ? '# Design\nUse a clear hierarchy.' : 'body { color: green; }');

afterEach(() => jest.restoreAllMocks());

describe('existing homepage wire contract', () => {
  test('accepts complete task text and projects only the existing public reference', () => {
    const ref = reference({ privateField: 'not-for-receipt', name: 'display' });
    ref.attachments[0].privateField = 'ignored';
    const parsed = parseReference(`搭建采购系统\n\n风格模板引用：\n${input(ref)}`);
    expect(parsed).toEqual(reference());
    expect(parseReference(input())).toEqual(reference());
    expect(parseReference(`{"需求":"采购系统"}\n\n风格模板引用：\n${input()}`)).toEqual(reference());
  });
  test.each([
    null, [], {}, reference({ id: '../escape' }), reference({ summary: '' }),
    reference({ summary: 'a'.repeat(1001) }), reference({ attachments: [] }),
    reference({ attachments: [reference().attachments[0]] }),
    reference({ attachments: [...reference().attachments, reference().attachments[0]] }),
    reference({ attachments: [...reference().attachments, { name: 'other.css', url: 'https://assets.example/x' }] }),
  ])('rejects incomplete or ambiguous references: %j', ref => {
    expect(() => parseReference(JSON.stringify(ref))).toThrow(expect.objectContaining({ code: 'STYLE_REFERENCE_INVALID' }));
  });
  test.each(['http://assets.example/x', 'file:///etc/passwd', 'https://user:secret@assets.example/x', 'https://assets.example:444/x', 'https://assets.example/x#fragment'])('rejects URL %s', url => {
    const ref = reference(); ref.attachments[0].url = url;
    expect(() => parseReference(input(ref))).toThrow();
  });
  test('rejects multiple markers rather than silently selecting a different choice', () => {
    expect(() => parseReference(`风格模板引用：\n${input()}\n风格模板引用：\n${input()}`)).toThrow();
    expect(() => parseReference('x'.repeat(65537))).toThrow();
  });
});

describe('bounded, credential-free public transport', () => {
  test.each(['127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.169.254', '192.168.0.2', '0.0.0.0', '224.0.0.1', '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1', '2002:7f00:1::'])('blocks non-public address %s', address => {
    expect(publicAddress(address)).toBe(false);
  });
  test.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows public address %s', address => {
    expect(publicAddress(address)).toBe(true);
  });
  test('rejects mixed public/private DNS results and pins valid results for the socket', done => {
    const lookup = jest.spyOn(dns, 'lookup');
    lookup.mockImplementationOnce((_host, _options, callback) => callback(null, [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]));
    publicLookup('assets.example', {}, error => {
      expect(error.code).toBe('STYLE_ATTACHMENT_UNAVAILABLE');
      lookup.mockImplementationOnce((_host, _options, callback) => callback(null, [{ address: '8.8.8.8', family: 4 }]));
      publicLookup('assets.example', { all: true }, (nextError, addresses) => {
        expect(nextError).toBeNull(); expect(addresses).toEqual([{ address: '8.8.8.8', family: 4 }]); done();
      });
    });
  });
  test.each(['https://127.1/design.md', 'https://localhost/design.md', 'https://host.internal/design.md'])('does not contact %s', async url => {
    const get = jest.spyOn(https, 'get');
    await expect(download({ url })).rejects.toMatchObject({ code: 'STYLE_ATTACHMENT_UNAVAILABLE' });
    expect(get).not.toHaveBeenCalled();
  });
  function response(status, content, headers = {}) {
    let options;
    jest.spyOn(https, 'get').mockImplementation((_url, opts, callback) => {
      options = opts;
      const request = new EventEmitter(); request.destroy = () => request.emit('close');
      process.nextTick(() => {
        const res = new EventEmitter(); res.statusCode = status; res.headers = headers;
        res.destroy = () => request.emit('close');
        callback(res); res.emit('data', content); res.emit('end'); request.emit('close');
      });
      return request;
    });
    return () => options;
  }
  test('uses audited DNS and sends no login credentials', async () => {
    const options = response(200, Buffer.from('design'));
    await expect(download({ url: 'https://assets.example/design.md' })).resolves.toEqual(Buffer.from('design'));
    expect(options().lookup).toBe(publicLookup);
    expect(Object.keys(options().headers)).toEqual(['Accept']);
  });
  test.each([302, 403, 404, 503])('rejects HTTP %s instead of following or falling back', async status => {
    response(status, Buffer.from('unavailable'), { location: 'https://other.example/' });
    await expect(download({ url: 'https://assets.example/design.md' })).rejects.toMatchObject({ code: 'STYLE_ATTACHMENT_UNAVAILABLE' });
  });
  test('enforces a streaming limit without content-length', async () => {
    response(200, Buffer.alloc(MAX_FILE_BYTES + 1));
    await expect(download({ url: 'https://assets.example/design.md' })).rejects.toThrow();
  });
});

describe('durable local receipt and recovery', () => {
  let root, output;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'selected-style-')); output = path.join(root, 'prepared'); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  test('downloads exact bytes, returns hashes and resumes without network', async () => {
    const fetch = jest.fn(async file => body(file));
    const result = await prepareStyle(input(), output, { download: fetch });
    expect(result.id).toBe('app-wire'); expect(result.applied).toBe(false);
    expect(result.files.map(file => file.name)).toEqual(['design.md', 'app_theme.css']);
    expect(JSON.stringify(result)).not.toContain('private-value');
    for (const file of result.files) {expect(fs.readFileSync(file.path)).toEqual(body(file));}
    expect((await prepareStyle(input(), output, { download: fetch })).reused).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  test('preserves an optional JSON layout as data', async () => {
    const ref = reference(); ref.attachments.push({ name: 'form-layout.json', url: 'https://assets.example/layout' });
    const result = await prepareStyle(input(ref), output, { download: async file => body(file) });
    expect(result.files).toHaveLength(3);
    expect(JSON.parse(fs.readFileSync(path.join(output, 'form-layout.json')))).toEqual({ columns: 2 });
  });
  test.each(['empty', 'html', 'binary', 'large', 'network'])('failure %s leaves no destination', async kind => {
    await expect(prepareStyle(input(), output, { download: async () => {
      if (kind === 'network') {throw new Error('secret URL token');}
      return kind === 'empty' ? Buffer.alloc(0) : kind === 'html' ? Buffer.from('<html>Gateway error</html>') : kind === 'binary' ? Buffer.from([255]) : Buffer.alloc(MAX_FILE_BYTES + 1);
    } })).rejects.toThrow();
    expect(fs.existsSync(output)).toBe(false);
  });
  test('failed second attachment does not leave a half-prepared directory', async () => {
    await expect(prepareStyle(input(), output, { download: async file => {
      if (file.name === 'app_theme.css') {throw new Error('provider secret');}
      return body(file);
    } })).rejects.toMatchObject({ code: 'STYLE_ATTACHMENT_UNAVAILABLE' });
    expect(fs.existsSync(output)).toBe(false);
  });
  test.each(['unrelated', 'modified', 'changed-choice', 'symlink'])('never overwrites %s destination', async kind => {
    if (kind === 'unrelated') {fs.mkdirSync(output);}
    else {
      await prepareStyle(input(), output, { download: async file => body(file) });
      if (kind === 'modified') {fs.writeFileSync(path.join(output, 'design.md'), 'user changes');}
      if (kind === 'symlink') { fs.unlinkSync(path.join(output, 'design.md')); fs.symlinkSync(path.join(output, 'app_theme.css'), path.join(output, 'design.md')); }
    }
    const ref = kind === 'changed-choice' ? reference({ id: 'another-style' }) : reference();
    const fetch = jest.fn();
    await expect(prepareStyle(input(ref), output, { download: fetch })).rejects.toMatchObject({ code: 'STYLE_DESTINATION_CONFLICT' });
    expect(fetch).not.toHaveBeenCalled();
    if (kind === 'modified') {expect(fs.readFileSync(path.join(output, 'design.md'), 'utf8')).toBe('user changes');}
  });
  test('rolls back only created files when a local write fails', async () => {
    const original = fs.writeFileSync;
    jest.spyOn(fs, 'writeFileSync').mockImplementation((target, ...args) => {
      if (path.basename(target) === 'app_theme.css') {throw new Error('disk full');}
      return original(target, ...args);
    });
    await expect(prepareStyle(input(), output, { download: async file => body(file) })).rejects.toThrow();
    expect(fs.existsSync(output)).toBe(false);
  });
});

test('CLI arguments and actual help are usable without login', () => {
  expect(parseArgs(['prepare', '--reference-file', 'reference.json', '--output-dir', 'chosen', '--json'])).toEqual({ reference: 'reference.json', output: 'chosen', json: true });
  for (const args of [['prepare'], ['get', 'app-wire'], ['prepare', '--reference-file', 'x', '--output-dir', 'y', '--unknown']]) {expect(() => parseArgs(args)).toThrow();}
  const result = spawnSync(process.execPath, ['bin/yida.js', 'style-template', '--help'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, OPENYIDA_NO_AUTO_UPDATE: '1', OPENYIDA_LANG: 'en' }, encoding: 'utf8' });
  expect(result.status).toBe(0); expect(result.stdout).toContain('--reference-file');
});

test('public manifest declares read-only network access and local files, never app writes', () => {
  const manifest = buildCommandManifest();
  const command = manifest.commands.find(item => item.id === 'style-template.prepare');
  expect(command.requires_login).toBe(false);
  expect(command.side_effect).toMatchObject({ kind: 'remote_read', mutates_local: true, mutates_yida: false });
  expect(command.managed_run.scope).toBe('local');
});
