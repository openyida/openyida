'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalize, nativeUrl, storageUrl, download } = require('../lib/app/comment-attachments');
const target = { appType: 'APP_X', formUuid: 'FORM-X', formInstId: 'FINST-1', commentId: '1' };
const ref = { baseUrl: 'https://fixture.invalid' };
const source = '/fileHandle?appType=APP_X&instId=FINST-1&fileName=synthetic';

test('normalizes strings, arrays and corrupt metadata without exposing addresses', () => {
  for (const value of [null, undefined, '', 'oops', '{}', 7]) { expect(normalize(value, 'file')).toEqual([]); }
  expect(normalize(JSON.stringify([null, { fileName: 'a.txt', downloadUrl: source, secret: 'hidden' }]), 'file'))
    .toEqual([{ attachment: 'file-2', kind: 'file', fileName: 'a.txt', downloadAvailable: true }]);
});

test('rejects untrusted origins, duplicate targets and mismatched instances', () => {
  expect(nativeUrl(source, ref, target).pathname).toBe('/fileHandle');
  for (const value of ['https://evil.invalid/fileHandle', source + '&appType=APP_Y',
    source.replace('FINST-1', 'FINST-2'), '/other?appType=APP_X']) {
    expect(() => nativeUrl(value, ref, target)).toThrow();
  }
  for (const value of ['http://bucket.oss-cn-hangzhou.aliyuncs.com/a', 'https://evil.aliyuncs.com/a',
    'https://bucket.oss-cn-hangzhou.aliyuncs.com.evil.invalid/a']) { expect(() => storageUrl(value)).toThrow(); }
});

test('downloads bytes without overwriting, and strips credentials on storage redirect', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'comment-attachment-')));
  const output = path.join(dir, 'a.txt');
  const item = normalize([{ downloadUrl: source }], 'file')[0];
  const fetchImpl = jest.fn().mockResolvedValueOnce(new Response(null, {
    status: 302, headers: { location: 'https://synthetic.oss-cn-hangzhou.aliyuncs.com/a' },
  })).mockResolvedValueOnce(new Response('synthetic attachment', { headers: { 'content-type': 'text/plain' } }));
  const options = { fetchImpl, authHeaders: async () => ({ headers: { Authorization: 'Bearer fixture' } }) };
  try {
    const result = await download(item, target, ref, output, options);
    expect(result.bytes).toBe(20);
    expect(fs.readFileSync(output, 'utf8')).toBe('synthetic attachment');
    expect(fetchImpl.mock.calls[1][1].headers).toBeUndefined();
    expect(fetchImpl.mock.calls[1][1].redirect).toBe('error');
    await expect(download(item, target, ref, output, options)).rejects.toThrow('OUTPUT_EXISTS_OR_UNSAFE');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fs.readdirSync(dir)).toEqual(['a.txt']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test.each([
  new Response('denied', { status: 403 }),
  new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }),
  new Response('x', { headers: { 'content-length': String(101 * 1024 * 1024) } }),
  new Response(null, { status: 302, headers: { location: 'https://attacker.invalid/a' } }),
])('rejects failed, login, oversized and untrusted redirect responses without files', async response => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'comment-reject-')));
  try {
    const item = normalize([{ downloadUrl: source }], 'file')[0];
    await expect(download(item, target, ref, path.join(dir, 'a'), {
      fetchImpl: jest.fn().mockResolvedValue(response), authHeaders: async () => ({ headers: {} }),
    })).rejects.toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
