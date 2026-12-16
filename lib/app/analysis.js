'use strict';

const fs = require('fs');
const path = require('path');
const { parseArgs: parseOptions } = require('util');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createYidaClient, buildCommonParams } = require('../core/yida-client');

const ACTIONS = ['capabilities', 'sources', 'fields', 'validate', 'query', 'start', 'poll', 'export'];
const CONFIG_ACTIONS = ['validate', 'query', 'start', 'export'];
const CONFIG_KEYS = ['version', 'requestId', 'cubeCode', 'dimensions', 'metrics', 'filters', 'orderBy', 'limit', 'offset', 'enabledCache'];
const TASK_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(code, reason, details = {}) {
  throw new CliError(t('analysis_cli.failed', reason), { code, details });
}

function parseArgs(argv = []) {
  if (argv.includes('--help') || argv.includes('-h')) {return { help: true, action: ACTIONS.includes(argv[0]) ? argv[0] : undefined };}
  let parsed;
  try {
    parsed = parseOptions({ args: argv, allowPositionals: true, tokens: true, options: {
      json: { type: 'boolean' }, wait: { type: 'boolean' }, config: { type: 'string' },
      'cube-code': { type: 'string' }, search: { type: 'string' }, page: { type: 'string' },
      size: { type: 'string' }, timeout: { type: 'string' }, output: { type: 'string' },
    } });
  } catch (error) {fail('ANALYSIS_ARGUMENT_INVALID', error.message);}
  const options = parsed.values;
  const names = parsed.tokens.filter(token => token.kind === 'option').map(token => token.name);
  const [action, appType, taskId] = parsed.positionals;
  const allowed = ['json', ...(CONFIG_ACTIONS.includes(action) ? ['config'] : []),
    ...(action === 'sources' ? ['search', 'page', 'size'] : []), ...(action === 'fields' ? ['cube-code'] : []),
    ...(['start', 'poll'].includes(action) ? ['wait', 'timeout'] : []), ...(action === 'export' ? ['output'] : [])];
  if (new Set(names).size !== names.length || names.some(name => !allowed.includes(name))
    || !ACTIONS.includes(action) || !/^APP_[A-Za-z0-9_-]+$/.test(appType || '')
    || parsed.positionals.length !== (action === 'poll' ? 3 : 2)
    || (action === 'poll' && !TASK_ID.test(taskId || ''))
    || (CONFIG_ACTIONS.includes(action) && !options.config)
    || (action === 'fields' && (!options['cube-code'] || /[,\s]/.test(options['cube-code'])))
    || (action === 'export' && !options.output) || (options.timeout !== undefined && !options.wait)) {
    fail('ANALYSIS_ARGUMENT_INVALID', t('analysis_cli.arguments'));
  }
  const integer = (name, fallback, max) => {
    const value = options[name] ?? String(fallback);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max) {
      fail('ANALYSIS_ARGUMENT_INVALID', `--${name}: 1..${max}`);
    }
    return Number(value);
  };
  return { action, appType, taskId, configFile: options.config, cubeCode: options['cube-code'],
    search: options.search || '', page: integer('page', 1, 1000000), size: integer('size', 50, 100),
    wait: options.wait === true, timeout: integer('timeout', 60, 300) * 1000,
    output: options.output ? path.resolve(options.output) : undefined };
}

function readConfig(file) {
  try {
    if (fs.statSync(file).size > 524288) {throw new Error('config: 128 Ki characters maximum');}
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!object(config) || config.version !== 2 || typeof config.cubeCode !== 'string' || !config.cubeCode.trim()
      || !Array.isArray(config.dimensions) || !Array.isArray(config.metrics) || !config.metrics.length
      || Object.keys(config).some(key => !CONFIG_KEYS.includes(key)) || JSON.stringify(config).length > 131072) {
      throw new Error('config: version=2, cubeCode, dimensions[], metrics[]');
    }
    return config;
  } catch (error) {fail('ANALYSIS_CONFIG_INVALID', error.message, { file });}
}

function unwrap(response, metadata = false) {
  if (response && response.success !== false && !response.__needLogin && !response.__csrfExpired) {
    if (response.success === true && response.content !== undefined) {return response.content;}
    // DatasetRpc returns a list or PageDto on hosts without the response envelope.
    if (metadata && !response.errorCode && (Array.isArray(response) || Array.isArray(response.data))) {return response;}
  }
  fail('ANALYSIS_API_ERROR', response?.errorMsg || response?.message || t('analysis_cli.response'), {
    platformErrorCode: response?.errorCode, retryable: false,
  });
}

function queryResult(result) {
  if (!object(result) || !Array.isArray(result.rows) || !Array.isArray(result.columns)
    || !Number.isInteger(result.offset) || result.offset < 0 || !Number.isInteger(result.limit) || result.limit < 1
    || (result.totalCount !== undefined && result.totalCount !== null
      && (typeof result.totalCount !== 'number' || !Number.isFinite(result.totalCount)))) {
    fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
  }
  return { ...result, totalCount: result.totalCount ?? null };
}

function taskResult(result) {
  if (!object(result) || typeof result.continuePolling !== 'boolean') {fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));}
  return result;
}

function fieldsFromTree(tree, cubeCode) {
  const fields = [];
  let count = 0;
  const walk = (node, depth = 0) => {
    if (++count > 50000 || depth > 64) {fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));}
    if (Array.isArray(node)) {node.forEach(item => walk(item, depth + 1)); return;}
    if (!object(node) || node.isDimension === true || node.isDimension === 'true'
      || (node.cubeCode && node.cubeCode !== cubeCode)) {return;}
    if (typeof node.fieldCode === 'string' && node.fieldCode) {
      const field = { ...node };
      delete field.children;
      fields.push(field);
    }
    if (node.children !== undefined) {walk(node.children, depth + 1);}
  };
  walk(tree);
  return fields;
}

function ensureNewFile(file) {
  try {fs.lstatSync(file); fail('ANALYSIS_OUTPUT_EXISTS', t('analysis_cli.output_exists'), { output: file });}
  catch (error) {if (error.code !== 'ENOENT') {throw error;}}
}

async function execute(options, dependencies = {}) {
  const { action, appType, taskId, output } = options;
  const config = options.configFile ? readConfig(options.configFile) : options.config;
  if (output) {ensureNewFile(output);}
  const client = dependencies.client || createYidaClient();
  const now = dependencies.now || Date.now;
  const sleep = dependencies.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + options.timeout;
  let identity;
  let currentTask = taskId;
  const assertIdentity = auth => {
    const values = [auth?.baseUrl, auth?.corpId, auth?.userId];
    if (values.some(value => typeof value !== 'string' || !value)
      || (identity && values.some((value, index) => value !== identity[index]))) {
      fail('ANALYSIS_IDENTITY_CHANGED', t('analysis_cli.identity'));
    }
    identity ||= values;
  };
  const request = async (endpoint, params = {}, get = false, metadata = false) => {
    const remaining = options.wait ? deadline - now() : 30000;
    if (remaining <= 0) {fail('ANALYSIS_TIMEOUT', t('analysis_cli.timeout'), { appType, taskId: currentTask, continuePolling: true });}
    const body = auth => {
      assertIdentity(auth);
      return buildCommonParams(auth, { ...params, ...(action === 'fields' ? { cubeTenantId: auth.corpId } : {}) });
    };
    try {
      const response = await client[get ? 'get' : 'postForm'](endpoint, body, { timeout: Math.min(30000, remaining), silentStatus: true });
      if (client.getAuthRef) {assertIdentity(client.getAuthRef());}
      return unwrap(response, metadata);
    }
    catch (error) {
      if (error.isCliError) {
        error.details = { ...error.details, appType, ...(currentTask ? { taskId: currentTask } : {}) };
        throw error;
      }
      fail('ANALYSIS_API_ERROR', error.message, { appType, taskId: currentTask, retryable: false });
    }
  };
  const base = `/${appType}/query/programmableDataCard/`;
  let result;
  if (action === 'sources') {
    result = await request(`/alibaba/web/${appType}/visual/datasetRpc/searchCubeList.json`, {
      cubeSource: 'YIDA_FORM', keywords: options.search, pageIndex: options.page, pageSize: options.size,
    }, true, true);
    if (!object(result) || !Array.isArray(result.data)
      || result.data.some(source => !object(source) || typeof source.code !== 'string' || !source.code)) {
      fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
    }
  } else if (action === 'fields') {
    result = await request(`/alibaba/web/${appType}/visual/datasetRpc/getSimpleCubeModelList.json`, {
      cubeCodes: options.cubeCode, combinedMode: false,
    }, true, true);
    if (!Array.isArray(result)) {fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));}
  } else {
    const endpoint = action === 'start' ? 'queryAsync' : action;
    result = await request(base + endpoint + '.json', action === 'poll' ? { taskId } : config ? { config: JSON.stringify(config) } : {}, action === 'capabilities');
    if (['start', 'poll'].includes(action)) {
      result = taskResult(result);
      while (result.continuePolling) {
        if (!TASK_ID.test(result.taskId || '') || (currentTask && result.taskId !== currentTask)
          || !Number.isFinite(result.retryAfterMs) || result.retryAfterMs < 1 || result.retryAfterMs > 300000) {
          fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
        }
        currentTask = result.taskId;
        if (!options.wait) {break;}
        await sleep(Math.min(result.retryAfterMs, Math.max(0, deadline - now())));
        result = taskResult(await request(base + 'poll.json', { taskId: currentTask }));
      }
      if (!result.continuePolling) {result = queryResult(result);}
    } else if (action === 'query') {result = queryResult(result);}
    else if (action === 'capabilities' && (!object(result) || !Array.isArray(result.supportedVersions))) {
      fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
    } else if (action === 'validate' && (!object(result) || result.version !== 2 || !Array.isArray(result.columns))) {
      fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
    }
  }
  if (action === 'export') {
    if (!object(result) || result.scope !== 'filtered-result' || typeof result.content !== 'string'
      || result.content.length > 2097152 || !Number.isInteger(result.rowCount) || result.rowCount < 0 || result.rowCount > 10000
      || typeof result.fileName !== 'string' || !result.fileName
      || typeof result.mimeType !== 'string' || !result.mimeType.startsWith('text/csv')) {
      fail('ANALYSIS_RESPONSE_INVALID', t('analysis_cli.response'));
    }
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {fs.writeFileSync(output, result.content, { flag: 'wx', mode: 0o600 });}
    catch (error) {fail(error.code === 'EEXIST' ? 'ANALYSIS_OUTPUT_EXISTS' : 'ANALYSIS_OUTPUT_FAILED', error.message, { output });}
    return { success: true, appType, action, fileName: result.fileName, mimeType: result.mimeType,
      rowCount: result.rowCount, scope: result.scope, output, bytes: Buffer.byteLength(result.content) };
  }
  return { success: true, appType, action, result,
    ...(action === 'sources' ? { sources: result.data.map(source => ({ cubeCode: source.code, name: source.name, cubeSource: source.cubeSource })) } : {}),
    ...(action === 'fields' ? { cubeCode: options.cubeCode, fields: fieldsFromTree(result, options.cubeCode) } : {}) };
}

async function run(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    const entries = require('../core/command-manifest').flattenCommandManifest()
      .filter(entry => entry.path[0] === 'analysis' && (!options.action || entry.path[1] === options.action));
    for (const entry of entries) {console.log(`openyida ${entry.usage}\n${t(entry.descriptionKey)}`);}
    return;
  }
  console.log(JSON.stringify(await execute(options), null, 2));
}

module.exports = { parseArgs, readConfig, execute, run };
