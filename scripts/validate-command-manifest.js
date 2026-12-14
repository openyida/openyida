#!/usr/bin/env node

'use strict';

const fs = require('fs');
const path = require('path');
const {
  COMMAND_GROUPS,
  flattenCommandManifest,
  listCommandPermissionIds,
  listCommandSideEffectIds,
} = require('../lib/core/command-manifest');

const { validateManagedPolicy } = require('../lib/core/managed-policy');
const { getSupportedDataCommandPaths } = require('../lib/core/query-data');
const { ACTIONS: WORKSPACE_ACTIONS } = require('../lib/code-workspace/cli-contract');
const { validateManagedCommandPaths, validateDeclaredCommandPaths, validateParameterDeclarations, validateDeclaredUsages,
  validateSkillCommandExamples } = require('./lib/command-alignment');

const ROOT = path.resolve(__dirname, '..');
const ROUTER_FILE = path.join(ROOT, 'bin/yida.js');
const README_FILES = [
  path.join(ROOT, 'README.md'),
  path.join(ROOT, 'README_zhCN.md'),
];

const errors = [];

function toRelative(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function commandRoot(value) {
  return String(value || '').trim().split(/\s+/)[0];
}

function collectRouterCases() {
  const text = fs.readFileSync(ROUTER_FILE, 'utf8');
  const cases = new Set();
  const pattern = /case '([^']+)'\s*:/g;
  let match = pattern.exec(text);
  while (match) {
    cases.add(match[1]);
    match = pattern.exec(text);
  }
  return cases;
}

function collectManifestRoots(commands) {
  const roots = new Set();
  for (const entry of commands) {
    roots.add(entry.path[0]);
    for (const alias of entry.aliases || []) {
      roots.add(commandRoot(alias));
    }
  }
  return roots;
}

function validateUniqueIds(commands) {
  const seen = new Set();
  for (const entry of commands) {
    if (seen.has(entry.id)) {
      errors.push(`Duplicate command manifest id: ${entry.id}`);
    }
    seen.add(entry.id);
  }
}

function commandPathKey(entry) {
  return (entry.path || []).join(' ');
}

function validateUniquePaths(commands) {
  const seen = new Map();
  for (const entry of commands) {
    const key = commandPathKey(entry);
    if (seen.has(key)) {
      errors.push(`Duplicate command manifest path "${key}" for ids "${seen.get(key)}" and "${entry.id}"`);
    } else {
      seen.set(key, entry.id);
    }
  }
}

function validateRouterCoverage(commands) {
  const routerCases = collectRouterCases();
  const manifestRoots = collectManifestRoots(commands);

  for (const routerCase of [...routerCases].sort()) {
    if (!manifestRoots.has(routerCase)) {
      errors.push(`${toRelative(ROUTER_FILE)}: route case "${routerCase}" is missing from command manifest roots or aliases`);
    }
  }

  for (const root of [...manifestRoots].sort()) {
    if (!routerCases.has(root)) {
      errors.push(`${toRelative(ROUTER_FILE)}: command manifest root/alias "${root}" has no route case`);
    }
  }
}

function validateReadmeCoverage(commands) {
  const visibleRoots = new Set(commands.filter(entry => !entry.hidden).map(entry => entry.path[0]));

  for (const readmeFile of README_FILES) {
    const readme = fs.readFileSync(readmeFile, 'utf8');
    const parameterIds = commands.filter(entry => entry.invocations || (entry.args || []).length).map(entry => entry.id);
    errors.push(...validateSkillCommandExamples(readme, commands, parameterIds)
      .map(error => `${toRelative(readmeFile)}: ${error}`));
    for (const root of [...visibleRoots].sort()) {
      const pattern = new RegExp(`openyida\\s+${escapeRegExp(root)}(\\s|\`|$)`);
      if (!pattern.test(readme)) {
        errors.push(`${toRelative(readmeFile)}: visible command root "${root}" is missing from CLI reference`);
      }
    }
  }
}

function validateGroupReferences() {
  const commands = new Set(flattenCommandManifest().map(entry => entry.id));
  for (const group of COMMAND_GROUPS) {
    for (const commandId of group.commands.map(entry => entry.id)) {
      if (!commands.has(commandId)) {
        errors.push(`Command group "${group.id}" references unknown command id "${commandId}"`);
      }
    }
  }
}

function validateSideEffects(commands) {
  const allowedKinds = new Set(['local_read', 'local_write', 'remote_read', 'remote_write', 'mixed']);
  const commandIds = new Set(commands.map(entry => entry.id));

  for (const sideEffectId of listCommandSideEffectIds()) {
    if (!commandIds.has(sideEffectId)) {
      errors.push(`Side effect metadata references unknown command id: ${sideEffectId}`);
    }
  }

  for (const entry of commands) {
    const sideEffect = entry.sideEffect;
    if (!sideEffect || typeof sideEffect !== 'object') {
      errors.push(`Command manifest id "${entry.id}" is missing sideEffect metadata`);
      continue;
    }
    if (!allowedKinds.has(sideEffect.kind)) {
      errors.push(`Command manifest id "${entry.id}" has invalid sideEffect.kind "${sideEffect.kind}"`);
    }
    if (typeof sideEffect.mutates_yida !== 'boolean') {
      errors.push(`Command manifest id "${entry.id}" sideEffect.mutates_yida must be boolean`);
    }
    if (typeof sideEffect.mutates_local !== 'boolean') {
      errors.push(`Command manifest id "${entry.id}" sideEffect.mutates_local must be boolean`);
    }
    if (sideEffect.kind === 'mixed') {
      if (sideEffect.action_dependent !== true) {
        errors.push(`Command manifest id "${entry.id}" mixed sideEffect.action_dependent must be true`);
      }
      if (!Array.isArray(sideEffect.read_actions)) {
        errors.push(`Command manifest id "${entry.id}" mixed sideEffect.read_actions must be an array`);
      }
      if (!Array.isArray(sideEffect.mutating_actions)) {
        errors.push(`Command manifest id "${entry.id}" mixed sideEffect.mutating_actions must be an array`);
      }
    }
  }
}

function validatePermissions(commands) {
  const allowedModes = new Set(['allow', 'ask', 'deny']);
  const allowedEffects = new Set(['read', 'write', 'external', 'destructive', 'unknown']);
  const allowedUnknownActionModes = new Set(['ask']);
  const allowedPatternTypes = new Set([
    'argv_contains_any',
    'option_value_excludes_any',
  ]);
  const commandIds = new Set(commands.map(entry => entry.id));

  for (const permissionId of listCommandPermissionIds()) {
    if (!commandIds.has(permissionId)) {
      errors.push(`Permission metadata references unknown command id: ${permissionId}`);
    }
  }

  for (const entry of commands) {
    const permission = entry.permission;
    if (!permission || typeof permission !== 'object') {
      errors.push(`Command manifest id "${entry.id}" is missing permission metadata`);
      continue;
    }
    if (!allowedModes.has(permission.mode)) {
      errors.push(`Command manifest id "${entry.id}" has invalid permission.mode "${permission.mode}"`);
    }
    if (!allowedEffects.has(permission.effect)) {
      errors.push(`Command manifest id "${entry.id}" has invalid permission.effect "${permission.effect}"`);
    }
    if (permission.mode === 'ask' && !['destructive', 'write'].includes(permission.effect)) {
      errors.push(`Command manifest id "${entry.id}" permission.mode ask must use permission.effect destructive or write`);
    }
    if (permission.effect === 'destructive' && permission.mode !== 'ask') {
      errors.push(`Command manifest id "${entry.id}" permission.effect destructive must use permission.mode ask`);
    }
    if (permission.mode === 'allow' && permission.effect === 'unknown' && permission.action_dependent !== true) {
      errors.push(`Command manifest id "${entry.id}" permission.mode allow with unknown effect must be action-dependent`);
    }
    if (entry.sideEffect && entry.sideEffect.kind === 'mixed') {
      if (permission.action_dependent !== true) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.action_dependent must be true`);
      }
      if (!Array.isArray(permission.read_actions)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.read_actions must be an array`);
      }
      if (!Array.isArray(permission.preauthorized_actions)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.preauthorized_actions must be an array`);
      }
      if (!Array.isArray(permission.preauthorized_patterns)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.preauthorized_patterns must be an array`);
      }
      if (!Array.isArray(permission.ask_actions)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.ask_actions must be an array`);
      }
      if (!Array.isArray(permission.ask_patterns)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.ask_patterns must be an array`);
      }
      if (!allowedUnknownActionModes.has(permission.unknown_action_mode)) {
        errors.push(`Command manifest id "${entry.id}" mixed permission.unknown_action_mode must be ask`);
      }
      if (Array.isArray(permission.preauthorized_actions) && Array.isArray(permission.ask_actions)) {
        const coveredActions = new Set([
          ...permission.preauthorized_actions,
          ...permission.ask_actions,
          ...collectPatternCovers(permission.preauthorized_patterns),
          ...collectPatternCovers(permission.ask_patterns),
        ]);
        for (const action of entry.sideEffect.mutating_actions || []) {
          if (typeof action === 'string' && action.startsWith('depends on ')) {
            continue;
          }
          if (!coveredActions.has(action)) {
            errors.push(`Command manifest id "${entry.id}" mutating action "${action}" must appear in permission.preauthorized_actions or permission.ask_actions`);
          }
          if (/\\b(delete|remove)\\b/i.test(action) && !permission.ask_actions.includes(action)) {
            errors.push(`Command manifest id "${entry.id}" delete/remove action "${action}" must appear in permission.ask_actions`);
          }
        }
      }
    }
    if (Array.isArray(permission.preauthorized_actions)) {
      for (const action of permission.preauthorized_actions) {
        if (typeof action !== 'string' || !action.trim()) {
          errors.push(`Command manifest id "${entry.id}" permission.preauthorized_actions entries must be non-empty strings`);
        }
      }
    }
    validatePatternList(entry.id, 'preauthorized_patterns', permission.preauthorized_patterns, allowedPatternTypes);
    if (Array.isArray(permission.ask_actions)) {
      for (const action of permission.ask_actions) {
        if (typeof action !== 'string' || !action.trim()) {
          errors.push(`Command manifest id "${entry.id}" permission.ask_actions entries must be non-empty strings`);
        }
      }
    }
    validatePatternList(entry.id, 'ask_patterns', permission.ask_patterns, allowedPatternTypes);
  }
}

function validateForbiddenAliases() {
  const manifest = require('../lib/core/command-manifest').buildCommandManifest();
  const commandIds = new Set(flattenCommandManifest().map(entry => entry.id));
  const allowedMatcherTypes = new Set([
    'argv_prefix',
    'command_has_option',
  ]);
  const seenPatterns = new Set();

  if (!manifest.forbidden_alias_schema || manifest.forbidden_alias_schema.version !== 1) {
    errors.push('Command manifest is missing forbidden_alias_schema.version 1');
  }
  if (!Array.isArray(manifest.forbidden_aliases)) {
    errors.push('Command manifest forbidden_aliases must be an array');
    return;
  }

  for (const entry of manifest.forbidden_aliases) {
    if (!entry || typeof entry !== 'object') {
      errors.push('Forbidden alias entries must be objects');
      continue;
    }
    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      errors.push('Forbidden alias entry is missing id');
    }
    if (typeof entry.pattern !== 'string' || !entry.pattern.trim()) {
      errors.push(`Forbidden alias "${entry.id || '(missing id)'}" is missing pattern`);
    } else if (seenPatterns.has(entry.pattern)) {
      errors.push(`Duplicate forbidden alias pattern: ${entry.pattern}`);
    } else {
      seenPatterns.add(entry.pattern);
    }
    if (!entry.matcher || typeof entry.matcher !== 'object' || Array.isArray(entry.matcher)) {
      errors.push(`Forbidden alias "${entry.id}" matcher must be an object`);
    } else if (!allowedMatcherTypes.has(entry.matcher.type)) {
      errors.push(`Forbidden alias "${entry.id}" has invalid matcher type "${entry.matcher.type}"`);
    } else if (entry.matcher.type === 'argv_prefix') {
      if (!Array.isArray(entry.matcher.tokens) || entry.matcher.tokens.length === 0) {
        errors.push(`Forbidden alias "${entry.id}" argv_prefix matcher.tokens must be a non-empty array`);
      }
    } else if (entry.matcher.type === 'command_has_option') {
      if (typeof entry.matcher.command !== 'string' || !entry.matcher.command.trim()) {
        errors.push(`Forbidden alias "${entry.id}" command_has_option matcher.command must be a non-empty string`);
      }
      if (typeof entry.matcher.option !== 'string' || !entry.matcher.option.startsWith('--')) {
        errors.push(`Forbidden alias "${entry.id}" command_has_option matcher.option must be a --option string`);
      }
    }
    if (!commandIds.has(entry.suggested_command_id)) {
      errors.push(`Forbidden alias "${entry.id}" references unknown suggested_command_id "${entry.suggested_command_id}"`);
    }
    if (typeof entry.suggested_usage !== 'string' || !entry.suggested_usage.startsWith('openyida ')) {
      errors.push(`Forbidden alias "${entry.id}" suggested_usage must start with "openyida "`);
    }
    if (typeof entry.message_key !== 'string' || !entry.message_key.trim()) {
      errors.push(`Forbidden alias "${entry.id}" message_key must be a non-empty string`);
    }
    if (entry.message_args !== undefined && !Array.isArray(entry.message_args)) {
      errors.push(`Forbidden alias "${entry.id}" message_args must be an array when present`);
    }
    if (entry.message !== undefined && (typeof entry.message !== 'string' || !entry.message.trim())) {
      errors.push(`Forbidden alias "${entry.id}" message must be a non-empty string when present`);
    }
    for (const commandId of entry.alternative_command_ids || []) {
      if (!commandIds.has(commandId)) {
        errors.push(`Forbidden alias "${entry.id}" references unknown alternative_command_id "${commandId}"`);
      }
    }
  }
}

function collectPatternCovers(patterns) {
  if (!Array.isArray(patterns)) {
    return [];
  }
  return patterns.flatMap(pattern => {
    if (!pattern || typeof pattern !== 'object') {
      return [];
    }
    if (Array.isArray(pattern.covers)) {
      return pattern.covers;
    }
    return pattern.covers ? [pattern.covers] : [];
  });
}

function validatePatternList(commandId, fieldName, patterns, allowedPatternTypes) {
  if (!Array.isArray(patterns)) {
    return;
  }
  for (const pattern of patterns) {
    if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) {
      errors.push(`Command manifest id "${commandId}" permission.${fieldName} entries must be objects`);
      continue;
    }
    if (!allowedPatternTypes.has(pattern.type)) {
      errors.push(`Command manifest id "${commandId}" permission.${fieldName} has invalid pattern type "${pattern.type}"`);
    }
    if (typeof pattern.description !== 'string' || !pattern.description.trim()) {
      errors.push(`Command manifest id "${commandId}" permission.${fieldName} entries must include description`);
    }
    if (pattern.type === 'argv_contains_any') {
      if (!Array.isArray(pattern.values) || pattern.values.length === 0) {
        errors.push(`Command manifest id "${commandId}" permission.${fieldName} argv_contains_any.values must be a non-empty array`);
      }
    }
    if (pattern.type === 'option_value_excludes_any') {
      if (typeof pattern.option !== 'string' || !pattern.option.trim()) {
        errors.push(`Command manifest id "${commandId}" permission.${fieldName} option_value_excludes_any.option must be a non-empty string`);
      }
      if (!Array.isArray(pattern.values) || pattern.values.length === 0) {
        errors.push(`Command manifest id "${commandId}" permission.${fieldName} option_value_excludes_any.values must be a non-empty array`);
      }
    }
  }
}

function validateInvocationCoverage(commands) {
  for (const entry of commands) {
    errors.push(...validateSkillCommandExamples('```bash\n' + (entry.examples || []).join('\n') + '\n```', commands));
    if (entry.args?.length) {
      const declared = new Set(entry.args.flatMap(arg => arg.builder_options || []));
      const prefix = `openyida ${entry.path.join(' ')}`;
      // Builder examples invoke commands build, not the target CLI parser.
      const examples = (entry.examples || []).filter(example => example.startsWith(`${prefix} `));
      for (const text of [entry.usage, ...(entry.usageVariants || []), ...examples]) {
        for (const option of new Set(text.match(/--[a-zA-Z][a-zA-Z0-9-]*/g) || [])) {
          if (option !== '--help' && !declared.has(option)) {
            errors.push(`Command manifest id "${entry.id}" uses undeclared option "${option}"`);
          }
        }
      }
    }
    if (entry.sideEffect.kind === 'mixed') {
      const actionGroup = entry.usage.match(/^[a-z][a-z0-9-]* <([^>]*\|[^>]*)>/);
      const actions = new Set(actionGroup ? actionGroup[1].split('|') : []);
      const prefix = `openyida ${entry.path.join(' ')} `;
      for (const usage of entry.usageVariants || []) {
        const action = usage.startsWith(prefix)
          ? usage.slice(prefix.length).match(/^([a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*)/)?.[1] : undefined;
        if (action) {actions.add(action);}
      }
      const declared = [...entry.sideEffect.read_actions, ...entry.sideEffect.mutating_actions];
      for (const action of actions) {
        if (!declared.some(value => value === action || value.startsWith(`${action} `) || action.startsWith(`${value} `))) {
          errors.push(`Command manifest id "${entry.id}" uses action "${action}" without side-effect metadata`);
        }
      }
    }
  }
}

/** Validate executable README and guide examples against the same command declarations. */
function validateDocumentationExamples(commands) {
  const files = [...README_FILES];
  const directories = [path.join(ROOT, 'docs')];
  while (directories.length) {
    const directory = directories.pop();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {directories.push(file);}
      else if (entry.name.endsWith('.md')) {files.push(file);}
    }
  }
  const ids = commands.map(command => command.id);
  for (const file of files) {
    errors.push(...validateSkillCommandExamples(fs.readFileSync(file, 'utf8'), commands, ids)
      .map(error => toRelative(file) + ': ' + error));
  }
}

function run() {
  const commands = flattenCommandManifest();

  validateUniqueIds(commands);
  validateUniquePaths(commands);
  validateGroupReferences();
  validateRouterCoverage(commands);
  validateReadmeCoverage(commands);
  validateDocumentationExamples(commands);
  validateSideEffects(commands);
  validatePermissions(commands);
  validateInvocationCoverage(commands);
  validateDocumentationExamples(commands);
  for (const entry of commands) {
    errors.push(...validateParameterDeclarations(entry), ...validateDeclaredUsages(entry));
  }
  const dataCommand = commands.find(entry => entry.id === 'data');
  errors.push(...validateManagedCommandPaths(dataCommand, getSupportedDataCommandPaths()),
    ...validateDeclaredCommandPaths(dataCommand, getSupportedDataCommandPaths()));
  const workspaceCommand = commands.find(entry => entry.id === 'code-workspace');
  errors.push(...validateManagedCommandPaths(workspaceCommand, WORKSPACE_ACTIONS),
    ...validateDeclaredCommandPaths(workspaceCommand, WORKSPACE_ACTIONS));
  const versionActions = Object.keys(require('../lib/app/app-version').ACTIONS);
  errors.push(...validateDeclaredCommandPaths(commands.find(entry => entry.id === 'app-version'), versionActions));
  for (const entry of commands) {
    try {validateManagedPolicy(entry.managedRun, entry.id);} catch (error) {errors.push(error.message);}
    if (entry.managedRun?.scope === 'app' && entry.sideEffect.kind === 'remote_write' && !entry.managedRun.mutation) {
      errors.push(`Command manifest id "${entry.id}" requires mutation receipt metadata for remote writes`);
    }
    if (entry.managedRun?.scope === 'local' && entry.sideEffect.mutates_yida) {
      errors.push(`Command manifest id "${entry.id}" cannot declare remote effects as local managed scope`);
    }
  }
  validateForbiddenAliases();

  if (errors.length > 0) {
    console.error('Command manifest validation failed:');
    for (const error of errors) {
      console.error('  error ' + error);
    }
    process.exit(1);
  }

  console.log(`Command manifest OK: ${commands.length} entries aligned with router and README`);
}

run();
