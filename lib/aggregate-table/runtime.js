'use strict';

const { isDeepStrictEqual } = require('node:util');
const { projectAggregateDesignConfig } = require('./contract');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createYidaClient } = require('../core/yida-client');
const { resolveLocalizedText } = require('../app/form-navigation');

async function getVirtualViewConfig(authRef, appType, formUuid) {
  return createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/virtualview/get.json`,
    { formUuid }
  );
}

async function queryBuildState(authRef, appType, formUuid) {
  return createYidaClient({ authRef }).get(
    `/alibaba/web/${appType}/query/virtualview/queryBuildState.json`,
    { formUuid }
  );
}

function blocked(code, details) {
  throw new CliError(t('aggregate_table.runtime_error', code), { code: 'AGGREGATE_' + code, details });
}

function validTarget(appType, formUuid) {
  if (typeof appType !== 'string' || typeof formUuid !== 'string'
    || !/^APP_[\w-]+$/.test(appType) || !/^FORM[-_][\w-]+$/.test(formUuid)) { blocked('INVALID_TARGET'); }
}

function unwrap(result) {
  if (result?.success !== true || result.__needLogin) { blocked('READ_FAILED', { causeCode: result?.errorCode }); }
  return result.content ?? result;
}

// The design API exposes the draft instead of the published configuration while a stash exists.
async function publishedConfig(authRef, appType, formUuid) {
  validTarget(appType, formUuid);
  const config = unwrap(await getVirtualViewConfig(authRef, appType, formUuid));
  if (config.appType !== appType || config.formUuid !== formUuid || config.isDeleted !== 'n'
    || config.isStashConfig !== 'n' || config.status !== 'ENABLE' || !Number.isSafeInteger(config.gmtModified) || config.gmtModified <= 0
    || !Array.isArray(config.aggregatedFields) || !Array.isArray(config.auxFields)
    || !Array.isArray(config.formulaFields) || !config.formulaFields.length) {
    blocked('LIVE_CONFIG_REQUIRED');
  }
  const state = unwrap(await queryBuildState(authRef, appType, formUuid));
  if (state.status !== 'SUCCESS') { blocked('BUILD_NOT_READY', { status: state.status }); }
  return config;
}

// The platform may return the same timestamp for edits within one second.
function assertSameRevision(before, after) {
  if (before.gmtModified !== after.gmtModified ||
      !isDeepStrictEqual(projectAggregateDesignConfig(before), projectAggregateDesignConfig(after))) {
    blocked('REVISION_CHANGED');
  }
}

function columns(config) {
  const fields = [];
  const used = new Set();
  function add(field, role, id, componentName) {
    if (typeof id !== 'string' || !id || used.has(id)) { blocked('INVALID_COLUMN'); }
    used.add(id);
    fields.push({ fieldId: id, label: resolveLocalizedText(field.name, id), componentName, role });
  }
  for (const f of config.aggregatedFields) { add(f, 'key', f.id, f.componentName); }
  for (const f of config.auxFields) { add(f, 'aux', f.targetFieldId, f.componentName); }
  for (const f of config.formulaFields) { add(f, 'metric', f.id, 'NumberField'); }
  return fields;
}

function parseQuery(args) {
  const [appType, formUuid, ...options] = args;
  validTarget(appType, formUuid);
  const params = { page: 1, size: 100 };
  const seen = new Set();
  for (let i = 0; i < options.length; i++) {
    const name = options[i];
    if (seen.has(name)) { blocked('INVALID_ARGUMENT'); }
    seen.add(name);
    if (name === '--json') { continue; }
    const value = options[++i];
    if (!['--page', '--size'].includes(name) || !/^[1-9]\d*$/.test(value)
      || !Number.isSafeInteger(Number(value)) || (name === '--size' && Number(value) > 100)) {
      blocked('INVALID_ARGUMENT');
    }
    params[name.slice(2)] = Number(value);
  }
  if (!Number.isSafeInteger((params.page - 1) * params.size)) { blocked('INVALID_ARGUMENT'); }
  return { appType, formUuid, ...params };
}

async function queryPublished(authRef, { appType, formUuid, page, size }) {
  const config = await publishedConfig(authRef, appType, formUuid);
  const fields = columns(config);
  const result = unwrap(await createYidaClient({ authRef }).get(
    `/dingtalk/web/${appType}/v1/form/searchFormDatas.json`,
    { appType, formUuid, currentPage: String(page), pageSize: String(size) }
  ));
  const records = result.data ?? result.dataList;
  const { totalCount, currentPage } = result;
  const offset = (page - 1) * size;
  if (!Array.isArray(records) || !Number.isSafeInteger(totalCount) || totalCount < 0 || currentPage !== page
    || records.length !== Math.min(size, Math.max(0, totalCount - offset))) {
    blocked('INVALID_PAGE');
  }
  const ids = new Set();
  const rows = records.map(record => {
    const data = record?.formData;
    if (record?.formUuid !== formUuid || typeof record.formInstId !== 'string' || !record.formInstId || ids.has(record.formInstId)
      || !data || typeof data !== 'object' || Array.isArray(data)) { blocked('INVALID_ROW'); }
    ids.add(record.formInstId);
    // Do not expose internal accumulator columns, creator metadata or omitted fields as invented zeros.
    const values = Object.fromEntries(fields.filter(f => Object.hasOwn(data, f.fieldId)).map(f => [f.fieldId, data[f.fieldId]]));
    if (!Object.keys(values).length) { blocked('INVALID_ROW'); }
    return { formInstId: record.formInstId, values };
  });
  const after = await publishedConfig(authRef, appType, formUuid);
  assertSameRevision(config, after);
  return { success: true, appType, formUuid, revision: config.gmtModified, source: 'published',
    fields, rows, currentPage, pageSize: size, totalCount, hasMore: offset + rows.length < totalCount };
}

module.exports = { getVirtualViewConfig, queryBuildState, publishedConfig, assertSameRevision, parseQuery, queryPublished, blocked };
