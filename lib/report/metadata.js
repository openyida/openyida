'use strict';

const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { redactString } = require('../core/redact');
const { createAuthRef, isAuthRefReady, createYidaClient, buildCommonParams } = require('../core/yida-client');

function invalidArguments(kind) {
  return new CliError(t(`report_runtime.${kind}_usage`), { code: 'REPORT_METADATA_INVALID_ARGUMENTS' });
}

function parseArgs(kind, args) {
  if (args.includes('--help') || args.includes('-h')) { return { help: true }; }
  const options = { page: 1, pageSize: 50, keyword: '' }, positional = [], seen = new Set();
  const flags = kind === 'datasets' ? ['--page', '--page-size', '--keyword', '--json'] : ['--json'];
  for (let i = 0; i < args.length; i++) {
    const value = args[i];
    if (!value.startsWith('-')) { positional.push(value); continue; }
    if (!flags.includes(value) || seen.has(value)) { throw invalidArguments(kind); }
    seen.add(value);
    if (value === '--json') { continue; }
    const next = args[++i];
    if (next === undefined || next.startsWith('--')) { throw invalidArguments(kind); }
    if (value === '--keyword') { options.keyword = next; }
    else {
      const number = Number(next);
      if (!/^\d+$/.test(next) || !Number.isSafeInteger(number) || number < 1) { throw invalidArguments(kind); }
      options[value === '--page' ? 'page' : 'pageSize'] = number;
    }
  }
  if (positional.length !== (kind === 'datasets' ? 1 : 2)
      || !/^APP_[A-Za-z0-9]+$/.test(positional[0])
      || (kind === 'fields' && (!positional[1].trim() || positional[1].includes(',')))) {
    throw invalidArguments(kind);
  }
  return { ...options, appType: positional[0], cubeCode: positional[1] };
}

function invalidResponse(appType) {
  return new CliError(t('report_runtime.metadata_invalid'), {
    code: 'REPORT_METADATA_RESPONSE_INVALID', details: { appType },
  });
}

async function readMetadata(authRef, appType, endpoint, params) {
  let response;
  try {
    response = await createYidaClient({ authRef }).get(
      `/alibaba/web/${appType}/visual/datasetRpc/${endpoint}.json`,
      auth => buildCommonParams(auth, typeof params === 'function' ? params(auth) : params)
    );
  } catch (error) {
    if (error.isCliError) { throw error; }
    throw new CliError(t('report_runtime.metadata_read_failed'), {
      code: 'REPORT_METADATA_REQUEST_FAILED', details: { appType, remoteCode: error.code || null },
    });
  }
  if (response?.__needLogin || response?.__csrfExpired) {
    throw new CliError(t('report_runtime.inspect_login_required'), { code: 'NEED_LOGIN' });
  }
  if (!response || response.success !== true || response.__httpError) {
    const message = response?.errorMsg || response?.message;
    throw new CliError(message ? redactString(String(message)) : t('report_runtime.metadata_read_failed'), {
      code: 'REPORT_METADATA_READ_FAILED',
      details: { appType, remoteCode: response?.errorCode || null, statusCode: response?.statusCode || null },
    });
  }
  return response.content;
}

async function datasets(options, authRef) {
  const content = await readMetadata(authRef, options.appType, 'searchCubeList', {
    cubeSource: 'YIDA_FORM', keywords: options.keyword, pageIndex: options.page, pageSize: options.pageSize,
  });
  if (!content || !Array.isArray(content.data) || !Number.isSafeInteger(content.totalCount)
      || content.totalCount < 0
      || !Number.isSafeInteger(content.currentPage) || content.currentPage !== options.page) {
    throw invalidResponse(options.appType);
  }
  const data = content.data.map(item => {
    if (!item || typeof item.code !== 'string' || !item.code) { throw invalidResponse(options.appType); }
    return { cubeCode: item.code, name: item.name ?? null, description: item.description ?? null,
      cubeSource: item.cubeSource ?? null, namespaceCode: item.namespaceCode ?? null };
  });
  return { success: true, operation: 'report.datasets', appType: options.appType,
    page: content.currentPage, pageSize: options.pageSize, totalCount: content.totalCount,
    // The catalog endpoint can return hasMore=false even when totalCount spans more pages.
    hasMore: options.page * options.pageSize < content.totalCount, datasets: data };
}

async function fields(options, authRef) {
  const models = await readMetadata(authRef, options.appType, 'getSimpleCubeModelList', auth => ({
    cubeCodes: options.cubeCode, cubeTenantId: auth.corpId, combinedMode: false,
  }));
  if (!Array.isArray(models)) { throw invalidResponse(options.appType); }
  if (models.length === 0) {
    throw new CliError(t('report_runtime.metadata_not_found'), { code: 'REPORT_DATASET_NOT_FOUND' });
  }
  // Model IDs identify datasets; child IDs are UI nodes, not physical field codes.
  if (models.length !== 1 || models[0]?.id !== options.cubeCode) { throw invalidResponse(options.appType); }
  const result = [];
  function visit(nodes, labels, cubeCode) {
    if (!Array.isArray(nodes)) { throw invalidResponse(options.appType); }
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) { throw invalidResponse(options.appType); }
      if (node.isDimension === true || node.isDimension === 'true') { continue; }
      const path = typeof node.text === 'string' ? [...labels, node.text] : labels;
      const owner = node.cubeCode || cubeCode;
      if (owner !== options.cubeCode) { continue; }
      if (typeof node.fieldCode === 'string' && node.fieldCode) {
        result.push({ cubeCode: owner, fieldCode: node.fieldCode, name: node.text ?? null,
          dataType: node.dataType ?? null, classifiedCode: node.classifiedCode ?? null,
          timeGranularityType: node.timeGranularityType ?? null, timeFormat: node.timeFormat ?? null,
          measureType: node.measureType ?? null, isVisible: node.isVisible ?? null, path });
      }
      if (node.children !== null && node.children !== undefined) { visit(node.children, path, owner); }
    }
  }
  visit(models, [], options.cubeCode);
  return { success: true, operation: 'report.fields', appType: options.appType, cubeCode: options.cubeCode,
    name: models[0].text ?? null, fieldCount: result.length, fields: result };
}

async function run(kind, args = []) {
  const options = parseArgs(kind, args);
  if (options.help) { console.log(t(`report_runtime.${kind}_usage`)); return null; }
  const authRef = createAuthRef();
  if (!isAuthRefReady(authRef) || !authRef.corpId) {
    throw new CliError(t('report_runtime.inspect_login_required'), { code: 'NEED_LOGIN' });
  }
  const result = await (kind === 'datasets' ? datasets(options, authRef) : fields(options, authRef));
  console.log(JSON.stringify(result));
  return result;
}

module.exports = { run };
