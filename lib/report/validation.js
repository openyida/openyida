'use strict';

const { t } = require('../core/i18n');
const { zeroValueConfigIssues } = require('./zero-values');
const { buildAnalysisPresentation } = require('./analysis-presentation');
const { GRID_COLUMNS } = require('./layout');

const {
  getReportChartCapability,
  listReportChartTypes,
  normalizeReportChartType,
} = require('./capability-registry');
const {
  isValidTimeGranularityType,
  normalizeCubeCode: normalizeValidCubeCode,
  normalizeFieldCode,
} = require('./field-utils');

// Validation must report malformed bindings before normalization or remote writes.
function normalizeCubeCode(code) {
  return typeof code === 'string' ? normalizeValidCubeCode(code) : '';
}

function issue(code, path, message, details = {}) {
  return { code, path, message, ...details };
}

function valueCount(value) {
  if (Array.isArray(value)) {return value.filter(Boolean).length;}
  return value ? 1 : 0;
}

function fieldValues(chart, keys) {
  return keys.flatMap((key) => {
    const value = chart[key];
    if (!value) {return [];}
    return Array.isArray(value) ? value : [value];
  });
}

function validateChartConfigDetailed(chart, chartIndex = 0) {
  const path = `charts[${chartIndex}]`;
  const issues = [];
  if (!chart || typeof chart !== 'object' || Array.isArray(chart)) {
    return [issue('REPORT_CHART_INVALID', path, t('report_runtime.chart_object'))];
  }

  const chartType = normalizeReportChartType(chart.type);
  if (!chartType) {
    issues.push(issue('REPORT_CHART_TYPE_REQUIRED', `${path}.type`, t('report_runtime.chart_type_required')));
    return issues;
  }
  const capability = getReportChartCapability(chartType);
  if (!capability) {
    issues.push(issue(
      'REPORT_CHART_TYPE_UNSUPPORTED',
      `${path}.type`,
      t('report_runtime.chart_type_unsupported', chartType),
      { supportedTypes: listReportChartTypes() }
    ));
    return issues;
  }

  issues.push(...zeroValueConfigIssues(chart, path));

  if (chartType === 'analysis') {
    try {
      buildAnalysisPresentation(chart);
    } catch (error) {
      issues.push(issue(error.code || 'REPORT_ANALYSIS_CONFIG_INVALID', path, error.message));
    }
  }

  if (!chart.cubeCode || typeof chart.cubeCode !== 'string') {
    issues.push(issue('REPORT_CHART_CUBE_REQUIRED', `${path}.cubeCode`, t('report_runtime.chart_cube_required')));
  }

  for (const role of capability.roles) {
    const count = role.anyOf.reduce((sum, key) => sum + valueCount(chart[key]), 0);
    if (count < role.min) {
      issues.push(issue(
        'REPORT_CHART_ROLE_REQUIRED',
        path,
        t('report_runtime.chart_role_required', chartType, role.code),
        { role: role.code, anyOf: [...role.anyOf], min: role.min }
      ));
    }
  }

  const normalizedChartCube = normalizeCubeCode(chart.cubeCode || '');
  const seen = new Set();
  for (const [fieldIndex, field] of fieldValues(chart, capability.fieldKeys).entries()) {
    if (typeof field === 'string') {
      if (!field.trim()) {
        issues.push(issue('REPORT_CHART_FIELD_REQUIRED', `${path}.fields[${fieldIndex}]`, t('report_runtime.chart_field_required')));
      }
      continue;
    }
    if (!field || typeof field !== 'object' || !field.fieldCode || typeof field.fieldCode !== 'string') {
      issues.push(issue('REPORT_CHART_FIELD_REQUIRED', `${path}.fields[${fieldIndex}]`, t('report_runtime.chart_field_required')));
      continue;
    }
    const fieldIdentity = `${field.fieldCode}\u0000${field.aggregateType || ''}`;
    if (seen.has(fieldIdentity)) {
      issues.push(issue('REPORT_CHART_FIELD_DUPLICATE', `${path}.fields[${fieldIndex}]`, t('report_runtime.chart_field_duplicate'), { fieldCode: field.fieldCode }));
    }
    seen.add(fieldIdentity);
    if (field.cubeCode && normalizeCubeCode(field.cubeCode) !== normalizedChartCube) {
      issues.push(issue('REPORT_CHART_FIELD_CUBE_MISMATCH', `${path}.fields[${fieldIndex}].cubeCode`, t('report_runtime.chart_field_cube_mismatch'), {
        chartCubeCode: normalizedChartCube,
        fieldCubeCode: normalizeCubeCode(field.cubeCode),
      }));
    }
    if (!isValidTimeGranularityType(field.timeGranularityType)) {
      issues.push(issue('REPORT_CHART_TIME_GRANULARITY_INVALID', `${path}.fields[${fieldIndex}].timeGranularityType`, t('report_runtime.chart_time_granularity')));
    }
  }

  if (chart.w !== undefined && (!Number.isInteger(chart.w) || chart.w <= 0 || chart.w > GRID_COLUMNS)) {
    issues.push(issue('REPORT_LAYOUT_INVALID', `${path}.w`, t('report_runtime.chart_width'), { minimum: 1, maximum: GRID_COLUMNS, actual: chart.w }));
  }
  if (chart.h !== undefined && (!Number.isInteger(chart.h) || chart.h <= 0)) {
    issues.push(issue('REPORT_LAYOUT_INVALID', `${path}.h`, t('report_runtime.chart_height')));
  }

  const hint = chart.layoutHint;
  if (hint !== undefined && (!hint || typeof hint !== 'object' || Array.isArray(hint)
    || (hint.kind !== undefined && (chartType !== 'analysis' || !['bar', 'line', 'pie', 'funnel', 'horizontalBar'].includes(hint.kind)))
    || [['padding', 64], ['headerHeight', 160]].some(([key, max]) =>
      hint[key] !== undefined && (!Number.isFinite(hint[key]) || hint[key] < 0 || hint[key] > max)))) {
    issues.push(issue('REPORT_LAYOUT_INVALID', `${path}.layoutHint`, t('report_runtime.layout_hint')));
  }

  return issues;
}

function resolveFilterTargetIndexes(filter, charts) {
  const explicitTargets = filter.linkTo;
  if (explicitTargets !== undefined) {
    if (!Array.isArray(explicitTargets) || explicitTargets.length === 0) {return [];}
    const indexes = [];
    for (const target of explicitTargets) {
      if (Number.isInteger(target)) {
        if (target < 0 || target >= charts.length) {return [];}
        indexes.push(target);
        continue;
      }
      if (typeof target !== 'string' || !target) {return [];}
      const matches = charts
        .map((chart, index) => chart?.title === target ? index : -1)
        .filter(index => index >= 0);
      if (matches.length !== 1) {return [];}
      indexes.push(matches[0]);
    }
    return [...new Set(indexes)];
  }
  const filterCube = normalizeCubeCode(filter.cubeCode || '');
  return charts
    .map((chart, index) => normalizeCubeCode(chart?.cubeCode || '') === filterCube ? index : -1)
    .filter(index => index >= 0);
}

function validateFilterConfigDetailed(filter, filterIndex, charts) {
  const path = `filters[${filterIndex}]`;
  const issues = [];
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return [issue('REPORT_FILTER_INVALID', path, t('report_runtime.filter_object'))];
  }
  if (!filter.cubeCode || typeof filter.cubeCode !== 'string') {
    return [issue('REPORT_FILTER_CUBE_REQUIRED', `${path}.cubeCode`, t('report_runtime.filter_cube_required'))];
  }
  const valueField = filter.valueField;
  if (filter.type !== undefined && !['select', 'dateRange'].includes(filter.type)) {
    issues.push(issue('REPORT_FILTER_TYPE_INVALID', path + '.type', t('report_runtime.filter_type_invalid')));
  }
  if (filter.type === 'dateRange' && ((valueField?.dataType && valueField.dataType !== 'DATE')
    || (filter.fieldCode && filter.fieldCode !== valueField?.fieldCode)
    || (filter.dataType !== undefined && filter.dataType !== 'DATE')
    || (filter.labelField && filter.labelField.fieldCode !== valueField?.fieldCode)
    || filter.defaultValue !== undefined)) {
    issues.push(issue('REPORT_FILTER_DATE_INVALID', path, t('report_runtime.filter_date_invalid')));
  }
  if (typeof valueField?.fieldCode !== 'string' || !valueField.fieldCode.trim()) {
    issues.push(issue('REPORT_FILTER_FIELD_REQUIRED', `${path}.valueField.fieldCode`, t('report_runtime.filter_value_required')));
  }
  if (filter.labelField && (!filter.labelField.fieldCode || typeof filter.labelField.fieldCode !== 'string')) {
    issues.push(issue('REPORT_FILTER_FIELD_REQUIRED', `${path}.labelField.fieldCode`, t('report_runtime.filter_label_invalid')));
  }
  if (filter.filterFieldCode !== undefined && (typeof filter.filterFieldCode !== 'string'
    || typeof valueField?.fieldCode !== 'string'
    || normalizeFieldCode(filter.filterFieldCode) !== normalizeFieldCode(valueField.fieldCode))) {
    issues.push(issue('REPORT_FILTER_FIELD_MISMATCH', `${path}.filterFieldCode`, t('report_runtime.filter_field_mismatch')));
  }
  const filterCube = normalizeCubeCode(filter.cubeCode || '');
  for (const fieldKey of ['valueField', 'labelField']) {
    const field = filter[fieldKey];
    if (field && field.cubeCode && normalizeCubeCode(field.cubeCode) !== filterCube) {
      issues.push(issue('REPORT_FILTER_FIELD_CUBE_MISMATCH', `${path}.${fieldKey}.cubeCode`, t('report_runtime.filter_field_cube_mismatch')));
    }
  }

  const targetIndexes = resolveFilterTargetIndexes(filter, charts);
  if (targetIndexes.length === 0) {
    issues.push(issue('REPORT_FILTER_LINK_TARGET_INVALID', `${path}.linkTo`, t('report_runtime.filter_link_invalid')));
  } else {
    for (const targetIndex of targetIndexes) {
      const chartCube = normalizeCubeCode(charts[targetIndex]?.cubeCode || '');
      if (filterCube !== chartCube) {
        issues.push(issue('REPORT_FILTER_LINK_CUBE_MISMATCH', `${path}.linkTo`, t('report_runtime.filter_link_cube_mismatch'), {
          targetIndex,
          filterCubeCode: filterCube,
          chartCubeCode: chartCube,
        }));
      }
    }
  }
  return issues;
}

function validateClickTargets(charts) {
  const issues = [];
  charts.forEach((chart, index) => {
    if (chart?.clickLinkTo === undefined) {return;}
    const path = 'charts[' + index + '].clickLinkTo';
    const type = normalizeReportChartType(chart.type);
    const targets = resolveFilterTargetIndexes({ linkTo: chart.clickLinkTo }, charts);
    const x = Array.isArray(chart.xField) ? chart.xField : [chart.xField];
    if (!['pie', 'analysis'].includes(type) || (type === 'analysis' && !chart.renderCard)
      || x.length !== 1 || typeof x[0]?.fieldCode !== 'string' || !x[0].fieldCode.trim()
      || x[0].expression || (x[0].dataType && x[0].dataType !== 'STRING')
      || (x[0].aggregateType && x[0].aggregateType !== 'NONE')) {
      issues.push(issue('REPORT_CLICK_SOURCE_INVALID', path, t('report_runtime.click_source_invalid')));
    }
    if (!targets.length || targets.some(i => !charts[i] || charts[i].clickLinkTo !== undefined)) {
      issues.push(issue('REPORT_CLICK_TARGET_INVALID', path, t('report_runtime.click_target_invalid')));
    } else if (targets.some(i => normalizeCubeCode(charts[i].cubeCode) !== normalizeCubeCode(chart.cubeCode))) {
      issues.push(issue('REPORT_FILTER_LINK_CUBE_MISMATCH', path, t('report_runtime.filter_link_cube_mismatch')));
    }
  });
  return issues;
}

function validateReportConfig(charts, filters = []) {
  const safeCharts = Array.isArray(charts) ? charts : [];
  const safeFilters = Array.isArray(filters) ? filters : [];
  const chartIssues = safeCharts.flatMap(validateChartConfigDetailed);
  const filterIssues = safeFilters.flatMap((filter, index) => validateFilterConfigDetailed(filter, index, safeCharts));
  const issues = [
    ...(safeCharts.length === 0 ? [issue('REPORT_CHARTS_REQUIRED', 'charts', t('report_runtime.charts_required'))] : []),
    ...chartIssues,
    ...validateClickTargets(safeCharts),
    ...filterIssues,
  ];
  return {
    ok: issues.length === 0,
    issues,
  };
}

module.exports = Object.freeze({
  resolveFilterTargetIndexes,
  validateChartConfigDetailed,
  validateFilterConfigDetailed,
  validateReportConfig,
});
