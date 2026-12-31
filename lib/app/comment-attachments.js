'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');
const { CliError } = require('../core/cli-error');
const { resolveBearerAuthHeaders } = require('../core/utils');
const sources = new WeakMap();
const LIMIT = 100 * 1024 * 1024;

function check(ok, code) {
  if (!ok) { throw new CliError('COMMENT_' + code, { code: 'COMMENT_' + code }); }
}

// Do not return temporary signatures or arbitrary metadata properties to callers.
function normalize(value, kind) {
  if (value === null || value === undefined || value === '') { return []; }
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(value)) { return []; }
  return value.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return []; }
    const item = { attachment: `${kind}-${index + 1}`, kind };
    for (const key of ['fileName', 'extName', 'type', 'width', 'height', 'size']) {
      if ((typeof raw[key] === 'string' && raw[key].length <= 1024) ||
          (typeof raw[key] === 'number' && Number.isFinite(raw[key]) && raw[key] >= 0)) {
        item[key] = raw[key];
      }
    }
    const source = kind === 'image' ? raw.imageUrl : raw.downloadUrl;
    if (typeof source === 'string' && source.length <= 16384) { sources.set(item, source); }
    item.downloadAvailable = sources.has(item);
    return [item];
  });
}

function nativeUrl(value, ref, target) {
  let url;
  try { url = new URL(value.replace(/&amp;/g, '&'), ref.baseUrl); } catch { check(false, 'FILE_URL_UNVERIFIED'); }
  check(url.protocol === 'https:' && url.origin === new URL(ref.baseUrl).origin &&
    !url.username && !url.password && !url.hash && !url.port &&
    ['/fileHandle', '/ossFileHandle', '/ossFileHandle.json'].includes(url.pathname), 'FILE_URL_UNVERIFIED');
  check(url.searchParams.getAll('appType').length === 1 &&
    url.searchParams.get('appType') === target.appType, 'TARGET_MISMATCH');
  for (const key of ['instId', 'formInstId', 'procInstId', 'processInstanceId']) {
    const ids = url.searchParams.getAll(key);
    check(ids.length <= 1 && ids.every(id => !id || id === target.formInstId), 'TARGET_MISMATCH');
  }
  const forms = url.searchParams.getAll('formUuid');
  check(forms.length <= 1 && forms.every(id => id === target.formUuid), 'TARGET_MISMATCH');
  return url;
}

function storageUrl(value) {
  let url;
  try { url = new URL(value); } catch { check(false, 'FILE_URL_UNVERIFIED'); }
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
    /^[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname), 'FILE_URL_UNVERIFIED');
  return url;
}

async function download(item, target, ref, output, dependencies = {}) {
  check(item && sources.has(item), 'ATTACHMENT_NOT_FOUND');
  const url = nativeUrl(sources.get(item), ref, target);
  check(typeof output === 'string' && output.trim() && !output.includes('\0') &&
    !output.split(/[\\/]/).includes('..'), 'INVALID_OUTPUT');
  const destination = path.resolve(output);
  const directory = path.dirname(destination);
  check(fs.realpathSync(directory) === directory && !fs.existsSync(destination), 'OUTPUT_EXISTS_OR_UNSAFE');
  const temp = path.join(directory, '.' + crypto.randomUUID() + '.part');
  const fetchFile = dependencies.fetchImpl || fetch;
  const { headers } = await (dependencies.authHeaders || resolveBearerAuthHeaders)();
  const signal = AbortSignal.timeout(30000);
  let bytes = 0;
  const hash = crypto.createHash('sha256');
  try {
    let response = await fetchFile(url, { headers, redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const redirected = storageUrl(response.headers.get('location'));
      await response.body?.cancel();
      response = await fetchFile(redirected, { redirect: 'error', signal });
    }
    check(response.ok && response.body && !response.redirected, 'DOWNLOAD_FAILED');
    const size = response.headers.get('content-length');
    check(!size || (/^\d+$/.test(size) && Number(size) <= LIMIT), 'FILE_TOO_LARGE');
    check(!/text\/html|application\/json/i.test(response.headers.get('content-type') || ''), 'DOWNLOAD_FAILED');
    await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > LIMIT) { done(new Error('size')); return; }
      hash.update(chunk); done(null, chunk);
    } }), fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    check(bytes > 0, 'DOWNLOAD_FAILED');
    fs.linkSync(temp, destination);
    return { target, attachment: item.attachment, output: destination, bytes, sha256: hash.digest('hex') };
  } catch (error) {
    if (error instanceof CliError) { throw error; }
    check(false, 'DOWNLOAD_FAILED');
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

module.exports = { normalize, nativeUrl, storageUrl, download };
