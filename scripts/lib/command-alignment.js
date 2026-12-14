'use strict';

const { parseTraceCliArgs } = require('../../lib/core/trace-context');
function validateSkillCommandReferences(index, commands) {
  const ids = new Set(commands.map(command => command.id));
  const errors = [];
  for (const skill of index.skills || []) {
    if (skill.command_ids !== undefined && !Array.isArray(skill.command_ids)) {
      errors.push(`${skill.name}: command_ids must be an array`);
      continue;
    }
    for (const id of skill.command_ids || []) {
      if (!ids.has(id)) {errors.push(`${skill.name}: unknown command_id "${id}"`);}
    }
  }
  return errors;
}

function managedPaths(policy, prefix = []) {
  if (policy.scope !== 'actions') {return [prefix.join(' ')];}
  return Object.entries(policy.actions).flatMap(([action, child]) => managedPaths(child, [...prefix, action]));
}

function validateManagedCommandPaths(entry, supported) {
  if (!entry.managedRun || !supported) {return [];}
  const paths = new Set(supported);
  return managedPaths(entry.managedRun).filter(path => !paths.has(path))
    .map(path => `${entry.id}: managed action "${path}" has no CLI implementation`);
}

function validateDeclaredCommandPaths(entry, supported) {
  const actual = new Set(supported);
  const declared = new Set((entry.invocations || []).map(item => item.path.join(' ')));
  return [...declared].filter(path => !actual.has(path))
    .map(path => `${entry.id}: declared action "${path}" has no CLI implementation`)
    .concat([...actual].filter(path => !declared.has(path))
      .map(path => `${entry.id}: implemented action "${path}" has no parameter declaration`));
}

function resolveParameters(entry, argv) {
  if (!entry.invocations) {return { args: entry.args, constraints: entry.constraints || [], tokens: argv };}
  const candidates = entry.invocations.flatMap(invocation => [invocation.path, ...(invocation.aliases || [])]
    .map(path => ({ ...invocation, matchPath: path }))).sort((a, b) => b.matchPath.length - a.matchPath.length);
  const match = candidates.find(item => item.matchPath.every((part, i) => argv[i] === part));
  return match ? { ...match, tokens: argv.slice(match.matchPath.length) } : null;
}

// Checks argument shape only. It never authenticates, reads inputs or executes a command.
function validateCommandArguments(entry, argv) {
  // Legacy commands expose usage strings without a structured argument contract.
  if (!(entry.args || []).length && !entry.invocations) {return [];}
  if (argv.includes('--help') || argv.includes('-h')) {return [];}
  try {argv = parseTraceCliArgs(argv).args;} catch (error) {return [`${entry.id}: ${error.message}`];}
  const contract = resolveParameters(entry, argv);
  if (!contract) {return [`${entry.id}: unknown subcommand`];}
  const errors = [], provided = new Set(), positionals = [];
  const args = contract.args || [];
  const options = args.filter(arg => arg.source === 'option');
  for (let i = 0; i < contract.tokens.length; i++) {
    const token = contract.tokens[i];
    if (token === '--quiet') {continue;}
    const equal = token.indexOf('=');
    const flag = equal < 0 ? token : token.slice(0, equal);
    if (!token.startsWith('--') && !options.some(option => (option.builder_options || []).includes(flag))) {
      positionals.push(token); continue;
    }
    if (equal >= 0 && contract.optionEquals === false) {errors.push(`${entry.id}: use a separate value for ${flag}`);}
    const arg = options.find(option => (option.builder_options || []).includes(flag)
      || (option.builder_option_pattern && new RegExp(option.builder_option_pattern, 'i').test(flag)));
    if (!arg) {errors.push(`${entry.id}: unknown option ${flag}`); continue;}
    provided.add(arg.name);
    if (arg.type !== 'boolean') {
      const value = equal < 0 ? contract.tokens[++i] : token.slice(equal + 1);
      if (value === undefined || value.startsWith('--')) {errors.push(`${entry.id}: missing value for ${flag}`);}
    }
  }
  for (const arg of args) {
    if (arg.source === 'positional' && positionals[arg.position] !== undefined) {provided.add(arg.name);}
    if (arg.required && !provided.has(arg.name)) {errors.push(`${entry.id}: missing ${arg.name}`);}
  }
  const positionalArgs = args.filter(arg => arg.source === 'positional');
  if (contract.args && !positionalArgs.some(arg => arg.repeatable || arg.variadic)) {
    const count = Math.max(-1, ...positionalArgs.map(arg => arg.position)) + 1;
    if (positionals.length > count) {errors.push(`${entry.id}: unexpected positional argument ${positionals[count]}`);}
  }
  for (const constraint of contract.constraints || []) {
    const count = constraint.args.filter(name => provided.has(name)).length;
    if ((constraint.required && count === 0) || (constraint.kind === 'exactly_one' && count > 1)) {
      errors.push(`${entry.id}: ${constraint.kind} of ${constraint.args.join(', ')}`);
    }
  }
  return errors;
}

function validateParameterDeclarations(entry) {
  const errors = [];
  for (const declaration of [entry, ...(entry.invocations || [])]) {
    const names = new Set();
    for (const arg of declaration.args || []) {
      if (names.has(arg.name)) {errors.push(`${entry.id}: duplicate argument ${arg.name}`);}
      names.add(arg.name);
      if (arg.source === 'positional' && (!Number.isInteger(arg.position) || arg.position < 0)) {
        errors.push(`${entry.id}: invalid position for ${arg.name}`);
      }
      if (arg.source === 'option' && !(arg.builder_options || []).length && !arg.builder_option_pattern) {
        errors.push(`${entry.id}: missing option name for ${arg.name}`);
      }
    }
    for (const constraint of declaration.constraints || []) {
      for (const name of constraint.args) {
        if (!names.has(name)) {errors.push(`${entry.id}: constraint references unknown argument ${name}`);}
      }
    }
  }
  return errors;
}

function validateDeclaredUsages(entry) {
  if (!(entry.args || []).length) {return [];}
  const { parseCommandLine } = require('../../lib/core/batch');
  const usages = entry.usageVariants || [`openyida ${entry.usage}`];
  return usages.flatMap(usage => {
    // Build a minimal invocation from the documented grammar, not from real input.
    const minimal = commandPart(minimalUsage(usage));
    const tokens = parseCommandLine(minimal).slice(1 + entry.path.length);
    return validateCommandArguments(entry, tokens).map(error => `${error} in usage: ${usage}`);
  });
}

function minimalUsage(usage) {
  // 由内向外移除嵌套可选参数；不移除命令中的 JSON 数组字面量。
  let previous;
  do {
    previous = usage;
    usage = usage.replace(/\[(?:--[^[\]]*|[A-Za-z][A-Za-z0-9]*)\]/g, '');
  } while (usage !== previous);
  return usage.replace(/\((--[^()]+?|<[^>]+>\s*)\|[^()]+\)/g, '$1')
    .replace(/(<[^>]+>)\|--[\w-]+\s+(?:"[^"]*"|'[^']*'|<[^>]+>)/g, '$1')
    .replace(/\.\.\.(?=\s|$)/g, '').replace(/--<locale>/g, '--en-US');
}

/** 只截去引号外的重定向、管道和注释，保留 JSON 与描述字符串中的同名字符。 */
function commandPart(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '\\' && quote !== "'") {i++; continue;}
    if (quote) {if (char === quote) {quote = null;} continue;}
    if (char === "'" || char === '"') {quote = char; continue;}
    const redirectOrControl = /[>|#]/.test(char) || (char === '<' && /[\s<]/.test(line[i + 1] || ''));
    if (redirectOrControl && (i === 0 || /\s/.test(line[i - 1]))) {return line.slice(0, i).trim();}
  }
  return line;
}

function validateSkillCommandExamples(content, commands, commandIds) {
  const { parseCommandLine } = require('../../lib/core/batch');
  const selected = commandIds && new Set(commandIds);
  const paths = commands.flatMap(entry => [entry.path, ...(entry.aliases || []).map(alias => alias.split(' '))]
    .map(path => ({ entry, path }))).sort((a, b) => b.path.length - a.path.length);
  const errors = [];
  for (const block of content.matchAll(/```(?:bash|sh|shell|text)\s*\n([\s\S]*?)```/g)) {
    const lines = block[1].replace(/\\\r?\n\s*/g, ' ').split('\n');
    for (const line of lines) {
      if (!/^\s*(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S+)\s+)*(?:openyida|yida)\s/.test(line) || /(?:^|\s)\.\.\.(?:$|\s)/.test(line)) {continue;}
      let tokens = parseCommandLine(minimalUsage(commandPart(line.trim())));
      while (/^[A-Za-z_]\w*=/.test(tokens[0])) {tokens.shift();}
      tokens = tokens.slice(1);
      try {tokens = parseTraceCliArgs(tokens).args;} catch (error) {errors.push(error.message); continue;}
      if (['--version', '-v', '--help', '-h'].includes(tokens[0])) {continue;}
      const match = paths.find(item => item.path.every((part, i) => tokens[i] === part));
      if (!match) {
        if (/^[a-z][a-z0-9-]*$/.test(tokens[0])) {errors.push(`unknown command ${tokens[0]}`);}
        continue;
      }
      const { entry, path } = match;
      if ((selected && !selected.has(entry.id)) || (!entry.args?.length && !entry.invocations)) {continue;}
      if (entry.invocations && tokens[path.length]?.startsWith('<')) {continue;}
      errors.push(...validateCommandArguments(entry, tokens.slice(path.length)));
    }
  }
  return errors;
}

module.exports = { validateSkillCommandReferences, validateManagedCommandPaths, validateCommandArguments,
  validateParameterDeclarations, validateDeclaredUsages, validateSkillCommandExamples, validateDeclaredCommandPaths };
