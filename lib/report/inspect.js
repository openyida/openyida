'use strict';

const { reportComponents } = require('./components');
const { CliError } = require('../core/cli-error');
const { parseYidaI18n } = require('../core/yida-i18n');
const { t } = require('../core/i18n');
const { createAuthRef, isAuthRefReady } = require('../core/yida-client');
const { getReportSchema } = require('./http');
const {
  REPORT_DOMAIN_CODE,
  normalizeReportConfig,
  normalizeReportSchemaContent,
} = require('./contract');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { collectFieldBindings, probeReportSchema } = require('./runtime-probe');
const { buildReportWorkbenchUrl } = require('./url');
const { canConfigureAfterFetch, getZeroValueOptions } = require('./zero-values');

function firstValue(...values) {
  return values.find(value => value !== null && value !== undefined && value !== '') ?? null;
}

function collectValuesByKey(value, targetKey, values = new Set()) {
  if (!value || typeof value !== 'object') {return values;}
  if (Array.isArray(value)) {
    value.forEach(item => collectValuesByKey(item, targetKey, values));
    return values;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === targetKey && typeof child === 'string' && child) {values.add(child);}
    collectValuesByKey(child, targetKey, values);
  }
  return values;
}

// Read design-time relation keys only. Filter values can contain business data.
function linkedFilters(models) {
  const result = [];
  for (const [dataSet, model] of Object.entries(models)) {
    if (!Array.isArray(model?.filterList)) {continue;}
    for (const link of model.filterList) {
      if (link?.filterType !== 'relate' || typeof link.paramId !== 'string') {continue;}
      result.push({ dataSet, paramId: link.paramId, filterKey: link.filterKey,
        fieldCode: link.fieldInfo?.fieldCode, conditionType: link.conditionType });
    }
  }
  return result;
}

function summarizeComponent(node) {
  const props = node.props && typeof node.props === 'object' ? node.props : {};
  const dataSetModelMap = props.dataSetModelMap && typeof props.dataSetModelMap === 'object'
    ? props.dataSetModelMap
    : {};
  return {
    componentName: node.componentName,
    cid: firstValue(props.cid, node.cid, node.id),
    fieldId: firstValue(props.fieldId, node.fieldId),
    dataSetKeys: Object.keys(dataSetModelMap).sort(),
    filterKeys: [...collectValuesByKey(dataSetModelMap, 'filterKey')].sort(),
    linkedFilters: linkedFilters(dataSetModelMap),
    ...(props.enableFilterFunction === true ? { enableFilterFunction: true } : {}),
    ...(node.componentName === 'YoushuTimeFilter' ? { isRange: props.settings?.dataConfig?.isRange === true } : {}),
    cubeCodes: [...collectValuesByKey(dataSetModelMap, 'cubeCode')].sort(),
    fields: collectFieldBindings(dataSetModelMap),
    ...(node.componentName === 'YoushuGroupedBarChart'
      ? (getZeroValueOptions(props.afterFetch) || {
        hideZeroValues: canConfigureAfterFetch(props.afterFetch) ? false : null,
        hideZeroCategories: canConfigureAfterFetch(props.afterFetch) ? false : null,
        hideZeroLegends: canConfigureAfterFetch(props.afterFetch) ? false : null,
      }) : {}),
  };
}

function summarizeReportSchema(value, context = {}) {
  const schema = normalizeReportSchemaContent(value);
  const revision = requireSchemaServerRevision(schema);
  const config = normalizeReportConfig(schema.config);
  const pages = Array.isArray(schema.pages) ? schema.pages : [];
  const firstPage = pages[0] || {};
  const components = [];
  let layout = [];
  const reportId = context.reportId || schema.id || null;
  const workbenchUrl = buildReportWorkbenchUrl(context.baseUrl, context.appType, reportId);
  for (const { node, parent, page, fieldId } of reportComponents(schema)) {
    if (page === firstPage && node.componentName === 'RootContent' && node.props && Array.isArray(node.props.layout)) {
      layout = node.props.layout.map(item => ({
        i: item.i,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        moved: item.moved === true,
        static: item.static === true,
      }));
    }
    if (typeof node.componentName === 'string' && node.componentName.startsWith('Youshu')) {
      const slots = parent?.props?.layout;
      const slot = Array.isArray(slots) && slots.find(item => item.i === fieldId);
      components.push({
        ...summarizeComponent(node),
        pageId: page.pageId || page.id || null,
        containerId: parent?.id || null,
        title: node.props?.componentTitle ?? null,
        showComponentTitle: node.props?.showComponentTitle ?? null,
        layout: slot ? { x: slot.x, y: slot.y, w: slot.w, h: slot.h } : null,
      });
    }
  }

  return {
    success: true,
    operation: 'report.inspect',
    appType: context.appType || null,
    reportId,
    url: workbenchUrl,
    workbenchUrl,
    schemaVersion: 'V5',
    domainCode: REPORT_DOMAIN_CODE,
    revision,
    prdId: firstValue(schema.prdId, config.prdId, firstPage.prdId, firstPage.props && firstPage.props.prdId),
    pageId: firstValue(schema.pageId, config.pageId, firstPage.pageId, firstPage.id),
    componentCount: components.length,
    components,
    layout,
  };
}

function ensureSession() {
  const authRef = createAuthRef();
  if (!isAuthRefReady(authRef)) {
    throw new CliError(t('report_runtime.inspect_login_required'), { code: 'NEED_LOGIN' });
  }
  return authRef;
}

async function run(args = []) {
  const configOnly = args.includes('--config-only');
  const filteredArgs = args.filter(arg => arg !== '--json' && arg !== '--config-only');
  // Reject misspelled flags before a configuration request can turn into a data query.
  if (filteredArgs.length !== 2 || filteredArgs.some(arg => !arg || arg.startsWith('-'))) {
    throw new CliError(t('report_runtime.inspect_usage'), {
      code: 'REPORT_INSPECT_INVALID_ARGUMENTS',
    });
  }
  const [appType, reportId] = filteredArgs;
  const authRef = ensureSession();
  const result = await getReportSchema(authRef, appType, reportId);
  if (!result || result.success === false) {
    throw new CliError(!configOnly && result?.errorMsg ? result.errorMsg : t('report_runtime.inspect_read_failed'), {
      code: 'REPORT_INSPECT_READ_FAILED',
      details: !configOnly && result ? result : { success: false, reportId },
    });
  }
  const summary = summarizeReportSchema(result, { appType, reportId, baseUrl: authRef.baseUrl });
  if (configOnly) {
    // Existing pages may have expression-backed titles. Keep only the display text.
    for (const component of summary.components) {
      const title = parseYidaI18n(component.title, null, { parseJson: false });
      component.title = typeof title === 'string' ? title : null;
      if (typeof component.showComponentTitle !== 'boolean') {component.showComponentTitle = null;}
    }
    const output = { ...summary, configOnly: true, runtimeQueryVerified: false };
    console.log(JSON.stringify(output));
    return output;
  }
  const runtime = await probeReportSchema(authRef, appType, reportId, result);
  if (!summary.prdId) {
    const resolvedPrdId = runtime.probes.find(probe => probe.prdId);
    summary.prdId = resolvedPrdId ? resolvedPrdId.prdId : null;
  }
  const probesByCid = new Map(runtime.probes.map(probe => [probe.cid, probe]));
  summary.components = summary.components.map(component => {
    const probe = probesByCid.get(component.cid);
    return {
      ...component,
      queryProbe: probe
        ? {
          status: probe.status,
          success: probe.success,
          errorCode: probe.errorCode,
          errorMsg: probe.errorMsg,
        }
        : { status: 'NOT_QUERYABLE', success: false, errorCode: 'REPORT_RUNTIME_BINDING_INCOMPLETE', errorMsg: null },
    };
  });
  summary.runtimeQueryVerified = runtime.runtimeQueryVerified;
  console.log(JSON.stringify(summary));
  return summary;
}

module.exports = Object.freeze({
  run,
  summarizeReportSchema,
});
