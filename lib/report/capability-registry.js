'use strict';

function capability(type, componentName, dataSetKey, layout, roles, options = {}) {
  return Object.freeze({
    type,
    componentName,
    dataSetKey,
    layout: Object.freeze({ w: layout.w, h: layout.h }),
    adaptiveHeight: layout.adaptiveHeight === true,
    roles: Object.freeze(roles.map(role => Object.freeze({
      ...role,
      anyOf: Object.freeze([...role.anyOf]),
    }))),
    fieldKeys: Object.freeze([...(options.fieldKeys || roles.flatMap(role => role.anyOf))]),
    isHeightAuto: options.isHeightAuto === true,
    showFieldSelectIcon: options.showFieldSelectIcon === true,
  });
}

// Native report grids use integer rows. Leave room for headings, legends and
// theme padding without making full-width charts as tall as they are wide.
function chartLayout(w) {
  return { w, adaptiveHeight: true, h: Math.max(28, Math.min(36, 24 + 2 * w)) };
}

const REPORT_CHART_CAPABILITIES = Object.freeze({
  analysis: capability('analysis', 'YoushuAnalysisCard', 'chartData', chartLayout(3), [
    { code: 'xField', anyOf: ['xField'], min: 1 },
    { code: 'yField', anyOf: ['yField'], min: 1 },
  ]),
  bar: capability('bar', 'YoushuGroupedBarChart', 'chartData', chartLayout(3), [
    { code: 'xField', anyOf: ['xField', 'fields'], min: 1 },
    { code: 'yField', anyOf: ['yField', 'fields'], min: 1 },
  ], { fieldKeys: ['xField', 'yField', 'groupField', 'fields'] }),
  combo: capability('combo', 'YoushuComboChart', 'dataSetName', chartLayout(6), [
    { code: 'xField', anyOf: ['xField'], min: 1 },
    { code: 'yAxisField', anyOf: ['leftYFields', 'rightYFields'], min: 1 },
  ]),
  funnel: capability('funnel', 'YoushuFunnelChart', 'chartData', chartLayout(3), [
    { code: 'xField', anyOf: ['xField', 'fields'], min: 1 },
    { code: 'yField', anyOf: ['yField', 'fields'], min: 1 },
  ], { fieldKeys: ['xField', 'yField', 'fields'] }),
  gauge: capability('gauge', 'YoushuGauge', 'chartData', { w: 2, h: 18 }, [
    { code: 'valueField', anyOf: ['valueField', 'yField'], min: 1 },
  ], { fieldKeys: ['valueField', 'yField', 'assitValueField'] }),
  indicator: capability('indicator', 'YoushuSimpleIndicatorCard', 'youshuData', { w: 6, h: 6 }, [
    { code: 'kpi', anyOf: ['kpi', 'kpiField', 'yField', 'fields'], min: 1 },
  ], {
    fieldKeys: ['kpi', 'kpiField', 'yField', 'fields', 'helpKpi'],
    isHeightAuto: true,
    showFieldSelectIcon: true,
  }),
  line: capability('line', 'YoushuLineChart', 'chartData', chartLayout(3), [
    { code: 'xField', anyOf: ['xField', 'fields'], min: 1 },
    { code: 'yField', anyOf: ['yField', 'fields'], min: 1 },
  ], { fieldKeys: ['xField', 'yField', 'groupField', 'fields'] }),
  calendarheatmap: capability('calendarheatmap', 'YoushuCalendarHeatmap', 'chartData', { w: 3, h: 22 }, [
    { code: 'dateField', anyOf: ['xField'], min: 1 },
    { code: 'valueField', anyOf: ['yField'], min: 1 },
  ]),
  map: capability('map', 'YoushuMap', 'chartData', { w: 3, h: 24 }, [
    { code: 'locationField', anyOf: ['locationFields', 'xField'], min: 1 },
    { code: 'valueField', anyOf: ['valueField', 'yField'], min: 1 },
  ], { fieldKeys: ['locationFields', 'xField', 'valueField', 'yField'] }),
  pie: capability('pie', 'YoushuPieChart', 'chartData', chartLayout(3), [
    { code: 'xField', anyOf: ['xField', 'fields'], min: 1 },
    { code: 'yField', anyOf: ['yField', 'fields'], min: 1 },
  ], { fieldKeys: ['xField', 'yField', 'fields'] }),
  pivot: capability('pivot', 'YoushuCrossPivotTable', 'dataSetName', { w: 6, h: 30 }, [
    { code: 'columnList', anyOf: ['columnList', 'columns'], min: 1 },
  ], { isHeightAuto: true }),
  table: capability('table', 'YoushuTable', 'table', { w: 6, h: 38 }, [
    { code: 'columnFields', anyOf: ['columnFields', 'columns', 'fields'], min: 1 },
  ], { isHeightAuto: true, showFieldSelectIcon: true }),
});

function resolveChartLayout(capability, chart) {
  const w = chart.w ?? capability.layout.w;
  const h = chart.h ?? (capability.adaptiveHeight ? chartLayout(w).h : capability.layout.h);
  if (!capability.adaptiveHeight) {
    return { w, h };
  }
  // Estimate the numeric fallback from the native 12px row pitch. At 22 rows
  // the host gives a titled plot 164px, but an authored card owns all 248px
  // including its padding and header. The measured grid wins on desktop.
  const card = capability.type === 'analysis';
  const containerHeight = card ? Math.max(180, h * 12 - 16) : Math.max(120, h * 12 - 100);
  return { w, h, containerHeight };
}

const REPORT_BASE_COMPONENTS = Object.freeze(['YoushuPageHeader']);

function normalizeReportChartType(value) {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : '';
}

function getReportChartCapability(type) {
  const normalized = normalizeReportChartType(type);
  return normalized && Object.prototype.hasOwnProperty.call(REPORT_CHART_CAPABILITIES, normalized)
    ? REPORT_CHART_CAPABILITIES[normalized]
    : null;
}

function listReportChartTypes() {
  return Object.keys(REPORT_CHART_CAPABILITIES).sort();
}

module.exports = Object.freeze({
  REPORT_BASE_COMPONENTS,
  REPORT_CHART_CAPABILITIES,
  resolveChartLayout,
  getReportChartCapability,
  listReportChartTypes,
  normalizeReportChartType,
});
