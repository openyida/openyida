'use strict';

const { createAuthRef } = require('../core/yida-client');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const {
  getAutomationAgentOptions,
  getAutomationAgentModels,
} = require('./integration-api');
const {
  normalizeAutomationCatalog,
  serviceOptions,
  qoderModelOptions,
} = require('./integration-ai-node');

function parseArgs(args) {
  let appType = '';
  let scope = 'all';
  let agentRef = '';
  let json = false;
  let help = false;

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--help' || token === '-h') {
      help = true;
    } else if (token === '--json') {
      json = true;
    } else if (token === '--scope') {
      scope = String(args[++i] || '').trim().toLowerCase();
    } else if (token === '--agent-ref') {
      agentRef = String(args[++i] || '').trim();
    } else if (!token.startsWith('-') && !appType) {
      appType = token;
    } else {
      throw new CliError(`Unknown argument: ${token}`, { code: 'INVALID_ARGUMENTS' });
    }
  }

  return { appType, scope, agentRef, json, help };
}

function formatTextOutput(result) {
  const lines = [];
  lines.push(`AI automation options for ${result.appType} (scope: ${result.scope})`);
  if (result.agents.length) {
    lines.push('');
    lines.push(`Agents (${result.agents.length}):`);
    for (const agent of result.agents) {
      lines.push(`  - ${agent.id} (${agent.name}) [${agent.provider}${agent.supportsMcp ? ', MCP' : ''}]`);
    }
  }
  if (result.models.length) {
    lines.push('');
    lines.push(`Models (${result.models.length}):`);
    for (const model of result.models) {
      lines.push(`  - ${model.label} => ${model.value}`);
    }
  }
  if (result.qoderModels && Object.keys(result.qoderModels).length) {
    lines.push('');
    lines.push('Qoder Models:');
    for (const [ref, list] of Object.entries(result.qoderModels)) {
      lines.push(`  Agent ${ref} (${list.length}):`);
      for (const model of list) {
        lines.push(`    - ${model.label} => ${model.value}`);
      }
    }
  }
  return lines.join('\n');
}

async function run(args = [], deps = {}) {
  const parsed = parseArgs(args);
  if (parsed.help || !parsed.appType) {
    console.log(t('integration_ai_options.usage'));
    if (!parsed.help) {
      process.exitCode = 1;
    }
    return null;
  }

  if (!['all', 'models', 'agents'].includes(parsed.scope)) {
    throw new CliError('Invalid --scope value; expected all, models, or agents', {
      code: 'INVALID_ARGUMENTS',
    });
  }

  const getOptions = deps.getAutomationAgentOptions || getAutomationAgentOptions;
  const getModels = deps.getAutomationAgentModels || getAutomationAgentModels;
  const authRef = deps.authRef || createAuthRef();

  let agents = [];
  let rawModels = [];

  if (parsed.scope === 'all' || parsed.scope === 'agents') {
    const payload = await getOptions(authRef, { appType: parsed.appType, scope: 'agents' });
    agents = normalizeAutomationCatalog(payload).agents;
  }
  if (parsed.scope === 'all' || parsed.scope === 'models') {
    const payload = await getOptions(authRef, { appType: parsed.appType, scope: 'models' });
    rawModels = normalizeAutomationCatalog(payload).models;
  }

  const models = serviceOptions(rawModels);
  const qoderModels = {};
  if (parsed.agentRef) {
    const qoderPayload = await getModels(authRef, { appType: parsed.appType, agentRef: parsed.agentRef });
    qoderModels[parsed.agentRef] = qoderModelOptions(qoderPayload && qoderPayload.items);
  } else if (parsed.scope === 'all') {
    for (const agent of agents.filter((item) => item.provider === 'QODER_CLOUD')) {
      const qoderPayload = await getModels(authRef, { appType: parsed.appType, agentRef: agent.id });
      qoderModels[agent.id] = qoderModelOptions(qoderPayload && qoderPayload.items);
    }
  }

  const result = {
    success: true,
    appType: parsed.appType,
    scope: parsed.scope,
    agents,
    models,
    ...(Object.keys(qoderModels).length ? { qoderModels } : {}),
  };

  if (parsed.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatTextOutput(result));
  }
  return result;
}

module.exports = { run, parseArgs };
