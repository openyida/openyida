'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');
const { TextDecoder } = require('util');
const { parseReference, referenceHash, styleError } = require('./reference');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const RECEIPT = 'style-receipt.json';
const denied = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) {denied.addSubnet(address, prefix, 'ipv4');}
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) {
  denied.addSubnet(address, prefix, 'ipv6');
}
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** Only globally routable addresses may be used for public catalog attachment downloads. */
function publicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {return !denied.check(address, 'ipv4');}
  return family === 6 && globalV6.check(address, 'ipv6') && !denied.check(address, 'ipv6');
}

/** Validate and pin DNS results to this socket; a second lookup cannot rebind to an internal host. */
function publicLookup(host, options, callback) {
  dns.lookup(host, { all: true, verbatim: true }, (error, addresses) => {
    if (error || !addresses?.length || addresses.some(item => !publicAddress(item.address))) {
      callback(styleError('STYLE_ATTACHMENT_UNAVAILABLE', 'download_failed'));
      return;
    }
    if (options?.all) {callback(null, addresses);}
    else {callback(null, addresses[0].address, addresses[0].family);}
  });
}

/** Bounded direct HTTPS read. No redirects, cookies, YiDA credentials or provider diagnostics. */
function download(file) {
  const url = new URL(file.url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? !publicAddress(host) :
    host.toLowerCase() === 'localhost' || /\.(?:localhost|local|internal)$/i.test(host)) {
    return Promise.reject(styleError('STYLE_ATTACHMENT_UNAVAILABLE', 'download_failed'));
  }
  return new Promise((resolve, reject) => {
    const fail = () => reject(styleError('STYLE_ATTACHMENT_UNAVAILABLE', 'download_failed'));
    const request = https.get(url, { lookup: publicLookup, headers: { Accept: 'text/plain, text/css, application/json' } }, response => {
      if (response.statusCode !== 200 || Number(response.headers['content-length']) > MAX_FILE_BYTES) {
        response.destroy(); fail(); return;
      }
      const chunks = []; let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_FILE_BYTES) { response.destroy(); fail(); }
        else {chunks.push(Buffer.from(chunk));}
      });
      response.on('error', fail);
      response.on('aborted', fail);
      response.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const timer = setTimeout(() => { request.destroy(); fail(); }, 30000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', fail);
  });
}

function sha256(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }

/** Templates are text data. Verify JSON layout syntax without executing or applying any content. */
function validateContent(name, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_FILE_BYTES) {
    throw styleError('STYLE_ATTACHMENT_INVALID', 'file_invalid');
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { throw styleError('STYLE_ATTACHMENT_INVALID', 'file_invalid'); }
  if (!text.trim() || text.includes('\0') || /^\s*(?:<!doctype\s+html|<html\b)/i.test(text)) {
    throw styleError('STYLE_ATTACHMENT_INVALID', 'file_invalid');
  }
  if (name === 'form-layout.json') {
    try {
      const layout = JSON.parse(text);
      if (!layout || typeof layout !== 'object') {throw new Error();}
    } catch { throw styleError('STYLE_ATTACHMENT_INVALID', 'file_invalid'); }
  }
}

/** Reuse only our complete receipt and unmodified regular files for the exact selected reference. */
function readPrepared(directory, reference) {
  try {
    const dir = fs.lstatSync(directory);
    if (!dir.isDirectory() || dir.isSymbolicLink()) {throw new Error();}
    const receiptPath = path.join(directory, RECEIPT);
    if (!fs.lstatSync(receiptPath).isFile() || fs.lstatSync(receiptPath).isSymbolicLink() ||
        fs.statSync(receiptPath).size > 16384) {throw new Error();}
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    const names = reference.attachments.map(file => file.name);
    if (receipt.schema !== 'openyida.selected-style@1' || receipt.id !== reference.id ||
        receipt.referenceSha256 !== referenceHash(reference) || !Array.isArray(receipt.files) ||
        receipt.files.length !== names.length || fs.readdirSync(directory).length !== names.length + 1) {throw new Error();}
    for (const name of names) {
      const file = receipt.files.find(item => item.name === name);
      const target = path.join(directory, name);
      const stat = fs.lstatSync(target);
      if (!file || !stat.isFile() || stat.isSymbolicLink() || stat.size !== file.size || stat.size > MAX_FILE_BYTES ||
          sha256(fs.readFileSync(target)) !== file.sha256) {throw new Error();}
    }
    return result(directory, receipt, true);
  } catch { throw styleError('STYLE_DESTINATION_CONFLICT', 'destination_conflict'); }
}

function result(directory, receipt, reused) {
  return {
    ...receipt, directory, reused, applied: false,
    files: receipt.files.map(file => ({ ...file, path: path.join(directory, file.name) })),
    receipt: path.join(directory, RECEIPT),
  };
}

/** Prepare one explicit selection without changing apps or overwriting user files. */
async function prepareStyle(source, outputDir, options = {}) {
  const reference = parseReference(source);
  const directory = path.resolve(outputDir);
  if (fs.existsSync(directory)) {return readPrepared(directory, reference);}
  const files = [];
  for (const file of reference.attachments) {
    let buffer;
    try { buffer = await (options.download || download)(file); }
    catch { throw styleError('STYLE_ATTACHMENT_UNAVAILABLE', 'download_failed'); }
    validateContent(file.name, buffer);
    files.push({ name: file.name, buffer, size: buffer.length, sha256: sha256(buffer) });
  }
  const receipt = {
    schema: 'openyida.selected-style@1', id: reference.id, summary: reference.summary,
    referenceSha256: referenceHash(reference),
    files: files.map(({ name, size, sha256: hash }) => ({ name, size, sha256: hash })),
  };
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  try { fs.mkdirSync(directory); }
  catch { throw styleError('STYLE_DESTINATION_CONFLICT', 'destination_conflict'); }
  const written = [];
  try {
    for (const file of files) {
      const target = path.join(directory, file.name);
      fs.writeFileSync(target, file.buffer, { flag: 'wx' }); written.push(target);
    }
    const target = path.join(directory, RECEIPT);
    fs.writeFileSync(target, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' }); written.push(target);
  } catch {
    for (const target of written) {fs.unlinkSync(target);}
    try { fs.rmdirSync(directory); } catch { /* Preserve any concurrent user files. */ }
    throw styleError('STYLE_DESTINATION_CONFLICT', 'destination_conflict');
  }
  return result(directory, receipt, false);
}

module.exports = { prepareStyle, publicAddress, publicLookup, download, validateContent, MAX_FILE_BYTES };
