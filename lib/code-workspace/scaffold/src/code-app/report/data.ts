/** Adapted from yida-ui@464d09: retain field aliases, full filters and drill semantics. */
import type { ReportConfig, ReportDimension, ReportFilter, ReportFilterNode } from '../../report-contract';
export interface ReportSelection { dimension: ReportDimension; value: unknown }
// 查询结果与下钻条件转换
const datePeriods = {
  YEAR: ['YYYY', 'year'],
  MONTH: ['YYYYMM', 'month'],
  DAY: ['YYYYMMDD', 'day'],
  HOUR: ['YYYYMMDD HH', 'hour'],
  MINUTE: ['YYYYMMDD HH:mm', 'minute'],
  SECOND: ['YYYYMMDD HH:mm:ss', 'second'],
} as const;

/**
 * @desc 将选中的分组原值转换为原始字段筛选；日期分组转换为左闭右开的时间区间。
 * @author 叶研
 * @param {ReportSelection} selection 分组维度及选中的原始值，保留 0、false 和 null
 * @return {ReportFilter[]} 用于下钻或明细查询的筛选条件
 * @throws {Error} 分组值无效或日期粒度无法转换时抛出异常
 */
export function buildAnalysisSelectionFilters({ dimension, value }: ReportSelection): ReportFilter[] {
  const field = dimension.field;
  if (value === null) return [{ field, op: 'isNull', values: [] }];
  if (
    !['string', 'number', 'boolean'].includes(typeof value) ||
    (typeof value === 'number' && !Number.isFinite(value))
  ) {
    throw new Error('分组值必须是有效的单值');
  }
  if (dimension.timeGrain) {
    const period = datePeriods[dimension.timeGrain as keyof typeof datePeriods];
    if (!period) throw new Error('此日期粒度需要显式传入起止筛选条件');
    const [format, unit] = period;
    const { start, end } = utcPeriod(String(value), format.length - (format.includes(' ') ? 1 : 0) - (format.match(/:/g)?.length || 0), unit);
    return [
      { field, op: 'gte', values: [start] },
      { field, op: 'lt', values: [end] },
    ];
  }
  return [{ field, op: 'eq', values: [value as string | number | boolean] }];
}

/**
 * @desc 生成下一层下钻查询，保留原查询筛选和完整下钻路径，并移除失效排序。
 * @author 叶研
 * @param {ReportConfig} query 基础查询配置
 * @param {ReportDimension[]} dimensions 从首层到末层的下钻维度
 * @param {ReportSelection[]} path 已选中的分组路径
 * @return {ReportConfig} 当前层查询配置，下钻后重置分页偏移
 * @throws {Error} 下钻深度或分组值无效时抛出异常
 */
export function buildAnalysisDrillQuery(
  query: ReportConfig,
  dimensions: ReportDimension[],
  path: ReportSelection[],
): ReportConfig {
  if (path.length > dimensions.length) throw new Error('Invalid drill depth');
  const filters = path.flatMap(buildAnalysisSelectionFilters);
  const next = dimensions[path.length];
  const current = path.length ? dimensions[path.length - 1] : query.dimensions[0];
  const active = next || current;
  const groupFields = path.length ? [...(active ? [active] : []), ...query.dimensions.slice(1)] : query.dimensions;
  const aliases = new Set([...query.metrics.map((metric) => metric.as), ...groupFields.map((item) => item.as)]);
  return {
    ...query,
    ...(path.length && query.offset !== undefined ? { offset: 0 } : {}),
    dimensions: groupFields,
    filters: [...(query.filters || []), ...filters],
    orderBy: (query.orderBy || []).filter((order) => aliases.has(order.by)),
  };
}

/**
 * @desc 将服务端数组行或对象行转换为按输出别名访问的数据行，拒绝不匹配的数据结构。
 * @author 叶研
 * @param {*} dataset 服务端数据集或数据行数组
 * @param {string[]} aliases 按查询列顺序排列的输出别名
 * @return {Object[]} 可按输出别名访问的数据行
 * @throws {Error} 数据集、行结构或输出别名不匹配时抛出异常
 */
export function normalizeAnalysisRows(dataset: any, aliases: string[]): Record<string, any>[] {
  const rows = Array.isArray(dataset) ? dataset : dataset?.rows ?? dataset?.data ?? dataset?.dataRecordList;
  if (!Array.isArray(rows)) throw new Error('Invalid analysis dataset');
  return rows.map((row) => {
    if (Array.isArray(row)) {
      if (row.length !== aliases.length) throw new Error('Analysis column count does not match');
      return Object.fromEntries(aliases.map((alias, index) => [alias, row[index]]));
    }
    if (!row || typeof row !== 'object') throw new Error('Invalid analysis row');
    if (!aliases.every((alias) => Object.prototype.hasOwnProperty.call(row, alias)))
      throw new Error('Analysis output alias is missing');
    return row;
  });
}


/** Moment UTC-equivalent period boundaries without bringing its runtime into every app. */
export function utcPeriod(value: string, length: number, unit: string) {
  const compact = value.replace(/[- :]/g, '');
  if (!/^\d+$/.test(compact) || compact.length !== length) throw new Error('日期分组值格式无效');
  const date = compact.slice(0, 4) + (length >= 6 ? compact.slice(4, 6) : '') + (length >= 8 ? compact.slice(6, 8) : '');
  const time = length >= 10 ? ' ' + compact.slice(8, 10) + (length >= 12 ? ':' + compact.slice(10, 12) : '') + (length >= 14 ? ':' + compact.slice(12, 14) : '') : '';
  const separated = compact.slice(0, 4) + (length >= 6 ? '-' + compact.slice(4, 6) : '') + (length >= 8 ? '-' + compact.slice(6, 8) : '');
  if (value !== date + time && value !== separated + time) throw new Error('日期分组值格式无效');
  const part = (from: number, size: number, fallback: number) => compact.length >= from + size ? Number(compact.slice(from, from + size)) : fallback;
  const year = part(0, 4, 0), month = part(4, 2, 1), day = part(6, 2, 1);
  const hour = part(8, 2, 0), minute = part(10, 2, 0), second = part(12, 2, 0);
  const instant = new Date(0); instant.setUTCFullYear(year, month - 1, day); instant.setUTCHours(hour, minute, second, 0);
  if (year < 1 || instant.getUTCFullYear() !== year || instant.getUTCMonth() !== month - 1 || instant.getUTCDate() !== day ||
    instant.getUTCHours() !== hour || instant.getUTCMinutes() !== minute || instant.getUTCSeconds() !== second)
    throw new Error('日期分组值格式无效');
  const text = (v: Date) => v.toISOString().slice(0, 19).replace('T', ' ');
  const start = text(instant);
  if (unit === 'year') instant.setUTCFullYear(year + 1);
  else if (unit === 'month') instant.setUTCMonth(month);
  else if (unit === 'day') instant.setUTCDate(day + 1);
  else if (unit === 'hour') instant.setUTCHours(hour + 1);
  else if (unit === 'minute') instant.setUTCMinutes(minute + 1);
  else instant.setUTCSeconds(second + 1);
  return { start, end: text(instant) };
}
