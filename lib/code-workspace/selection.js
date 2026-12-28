'use strict';

const fs = require('fs');
const { collectFiles, readState, safePath, sha256, fail } = require('./files');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

function reject(reason, details = {}) {
  throw new CliError(t('code_workspace.selection_conflict'), { code: 'CODE_WORKSPACE_SELECTION_CONFLICT', details: { reason, ...details } });
}
function offset(text, line, column) {
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) { return -1; }
  const lines = text.split('\n');
  if (line > lines.length || column > lines[line - 1].replace(/\r$/, '').length + 1) { return -1; }
  return lines.slice(0, line - 1).reduce((sum, value) => sum + value.length + 1, 0) + column - 1;
}
function position(text, index) {
  const prefix = text.slice(0, index).split('\n');
  return { line: prefix.length, column: prefix[prefix.length - 1].length + 1 };
}

/** Validate a client reference as context, using the authenticated app's current receipt as authority. */
async function resolveSelection(options, api) {
  const input = JSON.parse(fs.readFileSync(options['reference-file'], 'utf8'));
  const code = input.code;
  if (input.kind !== 'code' || input.source?.appType !== options.appType || !code ||
      typeof code.text !== 'string' || !code.text || Buffer.byteLength(code.text) > 64 * 1024 ||
      typeof input.text !== 'string' || !input.text.trim() || !Number.isSafeInteger(code.revision) || code.revision < 0 ||
      typeof code.sourceSnapshotId !== 'string' || !code.sourceSnapshotId) {
    fail('Invalid code selection reference');
  }
  safePath(code.path);
  const state = readState(options.directory, options.appType);
  const head = await api.get('current');
  if (!state || !head || state.workspaceId !== code.workspaceId || head.workspaceId !== state.workspaceId ||
      head.sourceSnapshotId !== state.sourceSnapshotId || head.revision !== state.revision) {
    reject('Prepare or sync the current workspace before resolving the selection');
  }
  const files = collectFiles(options.directory);
  if (!files[code.path]) { reject('The referenced file is missing', { path: code.path }); }
  const bytes = files[code.path], text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) { reject('The referenced file is not UTF-8'); }
  const start = offset(text, code.startLine, code.startColumn), end = offset(text, code.endLine, code.endColumn);
  const sameSnapshot = code.sourceSnapshotId === state.sourceSnapshotId && code.revision === state.revision;
  let located = start >= 0 && end > start && text.slice(start, end) === code.text ? start : -1;
  const fileMatches = typeof code.fileSha256 === 'string' && code.fileSha256 === sha256(bytes);
  // Old coordinates are authoritative only for the same file bytes or matching source generation.
  const cleanFile = sha256(bytes) === head.files?.[code.path]?.sha256;
  if (located < 0 || (!fileMatches && (!sameSnapshot || !cleanFile))) {
    located = text.indexOf(code.text);
    if (located < 0) { reject('Selected source differs from the current file; provide the full draft or select again', { path: code.path }); }
    if (text.indexOf(code.text, located + 1) >= 0) { reject('Selected source matches more than one location; select again', { path: code.path }); }
  }
  const latest = await api.get('current');
  if (latest?.sourceSnapshotId !== head.sourceSnapshotId || latest?.revision !== head.revision ||
      JSON.stringify(readState(options.directory, options.appType)) !== JSON.stringify(state) ||
      sha256(collectFiles(options.directory)[code.path] || Buffer.alloc(0)) !== sha256(bytes)) {
    reject('Source changed while resolving the selection');
  }
  return { appType: options.appType, workspaceId: head.workspaceId, sourceSnapshotId: head.sourceSnapshotId, revision: head.revision,
    path: code.path, fileSha256: sha256(bytes), localModified: sha256(bytes) !== head.files?.[code.path]?.sha256,
    relocated: located !== start || !sameSnapshot, start: position(text, located), end: position(text, located + code.text.length),
    selectedText: code.text, instruction: input.text, remoteWritten: false };
}
module.exports = { resolveSelection };
