'use strict';

const { execute } = require('../app/analysis');
const { createYidaClient } = require('../core/yida-client');
const { getReportChartCapability } = require('./capability-registry');
const { normalizeCubeCode, normalizeFieldArray, normalizeFieldCode } = require('./field-utils');
const { GRID_COLUMNS } = require('./layout');

const limit = 32;
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const textWidth = value => Array.from(String(value ?? '')).reduce((sum, c) => sum + (c.charCodeAt(0) > 255 ? 14 : 8), 0);
function fields(chart, dimension) {
  const configured = dimension ? [chart.xField] : [chart.yField, chart.leftYFields, chart.rightYFields];
  const values = configured.flatMap(value => normalizeFieldArray(value, dimension ? 'NONE' : 'COUNT'));
  if (values.length || !Array.isArray(chart.fields)) {return values;}
  return normalizeFieldArray(chart.fields.filter(field => !!field.isDim === dimension), dimension ? 'NONE' : 'COUNT');
}

// Only a bounded aggregate, never detail records or authored JSX. Query aliases
// are internal; neither category names nor values are embedded in the schema.
function sampleConfig(chart) {
  const dims = fields(chart, true);
  const metric = fields(chart, false)[0];
  if (dims.length !== 1 || !dims[0].fieldCode || dims[0].expression || !metric?.fieldCode || metric.expression
    || !['SUM', 'COUNT', 'AVG', 'MIN', 'MAX'].includes(metric.aggregateType)) {return null;}
  const dim = dims[0];
  return {
    version: 2, cubeCode: normalizeCubeCode(chart.cubeCode),
    dimensions: [{ field: normalizeFieldCode(dim.fieldCode), as: 'category',
      ...(dim.timeGranularityType ? { timeGrain: dim.timeGranularityType } : {}) }],
    metrics: [{ field: normalizeFieldCode(metric.fieldCode), aggregation: metric.aggregateType, as: 'amount' }],
    limit, offset: 0,
  };
}

function measure(chart, capability, labels) {
  const hint = chart.layoutHint || {};
  const kind = capability.type === 'analysis' ? hint.kind || 'bar' : capability.type;
  const width = (chart.w ?? capability.layout.w) * 180;
  const padding = Number.isFinite(hint.padding) ? clamp(hint.padding, 0, 64) : 20;
  const available = Math.max(100, width - padding * 2 - 72);
  const lines = clamp(Math.ceil(textWidth(chart.title) / available), 1, 3);
  const header = Number.isFinite(hint.headerHeight) ? clamp(hint.headerHeight, 0, 160) : 40;
  const chrome = 2 * padding + header + (lines - 1) * 22 + 16;
  const count = labels.length;
  const longest = Math.max(0, ...labels.map(textWidth));
  const legend = ['funnel', 'pie'].includes(kind) ? labels : fields(chart, false).map(m => m.aliasName);
  const legendWidth = legend.reduce((sum, name) => sum + textWidth(name) + 32, 0);
  const legendHeight = clamp(Math.ceil(legendWidth / available), 1, 3) * 24;
  let pixels;
  if (kind === 'funnel') {
    pixels = clamp(chrome + legendHeight + 36 * (count || 7), 300, 600);
  } else if (kind === 'pie') {
    pixels = clamp(chrome + Math.max(220, count * 23, Math.min(320, available * 0.58)) + legendHeight, 300, 500);
  } else if (kind === 'horizontalBar') {
    pixels = clamp(chrome + legendHeight + (count || 6) * 34, 280, 640);
  } else {
    const axis = longest * count > available ? clamp(longest * 0.55, 32, 90) : 16;
    pixels = clamp(chrome + legendHeight + axis + clamp(available * 0.4, 164, 244), 300, 480);
  }
  // Include the grid gutter. Excessively tall rows should not expand unrelated cards.
  return Math.ceil((pixels + 12) / 12);
}

async function planReportLayout(authRef, appType, charts) {
  const planned = charts.map(chart => ({ ...chart }));
  const cache = new Map();
  let row = [];
  let used = 0;
  function align() {
    const tallest = Math.max(0, ...row.map(item => item.h));
    for (const item of row) {
      if (tallest - item.h <= 6) {item.h = tallest;}
    }
    used = 0;
    row = [];
  }

  for (const chart of planned) {
    const capability = getReportChartCapability(chart.type);
    const width = chart.w ?? capability.layout.w;
    if (used + width > GRID_COLUMNS) {align();}
    used += width;
    if (!capability.adaptiveHeight || chart.h !== undefined) {continue;}
    const config = sampleConfig(chart);
    const key = JSON.stringify(config);
    if (config && !cache.has(key)) {
      let labels = [];
      try {
        const { result } = await execute({ action: 'query', appType, config }, { client: createYidaClient({ authRef }) });
        labels = (result?.rows || []).slice(0, limit).map(item => item.category);
      } catch (error) {
        // The optional sizing query may not be available on older tenants.
        // Never continue to a write after an identity change.
        if (!['ANALYSIS_API_ERROR', 'ANALYSIS_RESPONSE_INVALID', 'ANALYSIS_TIMEOUT'].includes(error.code)) {
          throw error;
        }
      }
      cache.set(key, labels);
    }
    chart.h = measure(chart, capability, cache.get(key) || []);
    row.push(chart);
  }
  align();
  return planned;
}

module.exports = { planReportLayout };
