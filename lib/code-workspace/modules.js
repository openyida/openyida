'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { safePath } = require('./files');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

function fail(reason, code = 'CODE_WORKSPACE_INVALID_MODULE') {
  throw new CliError(t('code_workspace.invalid_module'), { code, details: { reason } });
}

const FIELDS = ['name', 'entryPath', 'description', 'defaultInstall', 'defaultPosition', 'sortOrder', 'extConfig'];
function canonical(value) {
  if (Array.isArray(value)) { return value.map(canonical); }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  }
  return value;
}
function equalModules(left, right) {
  const sorted = modules => (modules || []).map(canonical).sort((a, b) => String(a.moduleId).localeCompare(String(b.moduleId)));
  return JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
}
function readModuleChanges(file) {
  if (!file) { return []; }
  const bytes = fs.readFileSync(file);
  if (bytes.length > 256 * 1024) { fail('moduleChanges exceeds the server limit', 'CODE_WORKSPACE_INVALID_MODULE'); }
  let changes;
  try { changes = JSON.parse(bytes.toString('utf8')); } catch { fail('Invalid moduleChanges JSON', 'CODE_WORKSPACE_INVALID_MODULE'); }
  if (!Array.isArray(changes) || changes.length > 1000 || changes.some(change => !change || typeof change !== 'object' || Array.isArray(change))) {
    fail('moduleChanges must be an array of module operations', 'CODE_WORKSPACE_INVALID_MODULE');
  }
  return changes;
}
// Same name-based UUID v3 as CodeWorkspaceModuleCatalog.createId; no second CREATE after a lost response.
function createdId(workspaceId, revision, clientRef) {
  const bytes = crypto.createHash('md5').update(`workspace-module:${workspaceId}:${revision}:${clientRef}`).digest();
  bytes[6] = (bytes[6] & 15) | 48;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes.toString('hex');
}
function extension(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { fail('Invalid module extConfig', 'CODE_WORKSPACE_INVALID_MODULE'); }
  const allowed = ['schemaVersion', 'summary', 'export', 'props', 'usageExample', 'tags'];
  if (Object.keys(value).some(key => !allowed.includes(key)) || ((value.schemaVersion !== null && value.schemaVersion !== undefined) && value.schemaVersion !== 1)) {
    fail('Invalid module extConfig field', 'CODE_WORKSPACE_INVALID_MODULE');
  }
  const result = { schemaVersion: 1 };
  const text = (field, maximum) => {
    if (field !== null && field !== undefined && (typeof field !== 'string' || field.length > maximum)) {
      fail('Invalid module text field');
    }
  };
  text(value.summary, 240); text(value.usageExample, 1600);
  for (const key of ['summary', 'usageExample', 'tags']) { if ((value[key] !== null && value[key] !== undefined)) { result[key] = value[key]; } }
  if ((value.export !== null && value.export !== undefined)) {
    if (typeof value.export !== 'object' || Array.isArray(value.export) ||
      Object.keys(value.export).some(key => !['kind', 'name'].includes(key)) || !['default', 'named'].includes(value.export.kind) ||
      (value.export.kind === 'named' && (typeof value.export.name !== 'string' || value.export.name.length > 128 || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value.export.name)))) {
      fail('Invalid module export');
    }
    result.export = value.export.kind === 'named' ? { kind: 'named', name: value.export.name } : { kind: value.export.kind };
  }
  if ((value.props !== null && value.props !== undefined)) {
    if (!Array.isArray(value.props) || value.props.length > 30) { fail('Invalid module props', 'CODE_WORKSPACE_INVALID_MODULE'); }
    const names = new Set();
    for (const prop of value.props) {
      if (!prop || typeof prop !== 'object' || Array.isArray(prop) ||
        Object.keys(prop).some(key => !['name', 'type', 'required', 'description'].includes(key)) ||
        typeof prop.name !== 'string' || !prop.name.trim() || prop.name.length > 128 || names.has(prop.name) ||
        (prop.required !== null && prop.required !== undefined && typeof prop.required !== 'boolean')) { fail('Invalid module prop'); }
      names.add(prop.name); text(prop.type, 240); text(prop.description, 400);
    }
    result.props = value.props.map(prop => Object.fromEntries(['name', 'type', 'required', 'description']
      .filter(key => (prop[key] !== null && prop[key] !== undefined)).map(key => [key, prop[key]])));
  }
  if (value.tags !== null && value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 16 ||
    value.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 48))) { fail('Invalid module tags'); }
  return result;
}
function applyModuleChanges(previous, changes, workspaceId, revision, files) {
  const modules = new Map((previous || []).map(module => [module.moduleId, { ...module }]));
  const touched = new Set();
  const createdModuleIds = Object.create(null);
  for (const change of changes) {
    const create = change.op === 'CREATE';
    const remove = change.op === 'DELETE';
    if (!create && !remove && change.op !== 'UPDATE') { fail('Invalid module operation', 'CODE_WORKSPACE_INVALID_MODULE'); }
    const target = create ? 'clientRef' : 'moduleId';
    if (Object.keys(change).some(key => !['op', target, ...(remove ? [] : FIELDS)].includes(key))) {
      fail('Unknown module change field', 'CODE_WORKSPACE_INVALID_MODULE');
    }
    if (create ? typeof change.clientRef !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(change.clientRef) :
      typeof change.moduleId !== 'string' || !/^[a-f0-9]{32}$/.test(change.moduleId)) {
      fail('Invalid module identity', 'CODE_WORKSPACE_INVALID_MODULE');
    }
    const id = create ? createdId(workspaceId, revision, change.clientRef) : change.moduleId;
    if (touched.has(id) || (create ? modules.has(id) : !modules.has(id))) { fail('Duplicate or unknown module', 'CODE_WORKSPACE_INVALID_MODULE'); }
    touched.add(id);
    if (remove) { modules.delete(id); continue; }
    const value = { ...(create ? {} : modules.get(id)), ...Object.fromEntries(FIELDS.filter(key => Object.hasOwn(change, key)).map(key => [key, change[key]])), moduleId: id };
    if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 128) { fail('Invalid module name', 'CODE_WORKSPACE_INVALID_MODULE'); }
    if (value.description !== null && value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 4096)) { fail('Invalid module description'); }
    safePath(value.entryPath);
    if (!Object.hasOwn(files, value.entryPath)) { fail('Module entry is missing from the source tree', 'CODE_WORKSPACE_INVALID_MODULE'); }
    if ((value.defaultInstall !== null && value.defaultInstall !== undefined) && typeof value.defaultInstall !== 'boolean') { fail('Invalid defaultInstall', 'CODE_WORKSPACE_INVALID_MODULE'); }
    if ((value.defaultPosition !== null && value.defaultPosition !== undefined) && !['TOP', 'BOTTOM'].includes(value.defaultPosition)) { fail('Invalid defaultPosition', 'CODE_WORKSPACE_INVALID_MODULE'); }
    if ((value.sortOrder !== null && value.sortOrder !== undefined) && (!Number.isInteger(value.sortOrder) || value.sortOrder < -2147483648 || value.sortOrder > 2147483647)) { fail('Invalid sortOrder', 'CODE_WORKSPACE_INVALID_MODULE'); }
    value.defaultInstall = value.defaultInstall === true;
    value.sortOrder = value.sortOrder ?? 0;
    if (value.description === null) { delete value.description; }
    if (value.defaultPosition === null) { delete value.defaultPosition; }
    if (value.extConfig === null) { delete value.extConfig; }
    else if (value.extConfig !== undefined) { value.extConfig = extension(value.extConfig); }
    modules.set(id, value);
    if (create) { createdModuleIds[change.clientRef] = id; }
  }
  if (modules.size > 1000) { fail('Too many registered modules', 'CODE_WORKSPACE_INVALID_MODULE'); }
  const entries = new Set();
  for (const value of modules.values()) {
    if (!Object.hasOwn(files, value.entryPath) || entries.has(value.entryPath)) { fail('Missing or duplicate module entry', 'CODE_WORKSPACE_INVALID_MODULE'); }
    entries.add(value.entryPath);
  }
  return { modules: [...modules.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId)), createdModuleIds };
}
module.exports = { readModuleChanges, applyModuleChanges, equalModules, createdId, canonical, moduleFailure: fail };
