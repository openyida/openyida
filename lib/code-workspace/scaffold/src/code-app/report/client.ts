import type { CodeAppHostRuntime } from '../types';
import type { CodeAppReportAdapter, ReportBase, ReportConfig, ReportRequest, ReportResult, ReportTask } from '../../report-contract';
import { CodeAppError, type Lifetime } from '../lifecycle';
import { normalizeAnalysisRows } from './data';

/** Validate the result contract while retaining pagination and every original server metadata field. */
export function normalizeReportResult(result: ReportResult, config: ReportConfig): ReportResult {
  if (!result || !Number.isSafeInteger(result.offset) || result.offset < 0 || !Number.isSafeInteger(result.limit) || result.limit < 1 ||
    (result.totalCount != null && (!Number.isSafeInteger(result.totalCount) || result.totalCount < 0)))
    throw new CodeAppError('报表返回的分页信息无效', 'CODE_APP_REPORT_INVALID_RESULT');
  return { ...result, rows: normalizeAnalysisRows(result.rows, [...config.dimensions.map(d => d.as), ...config.metrics.map(m => m.as)]) };
}
/** A narrow facade over the optional host capability; never falls back to direct fetch or demo rows. */
export function createReport(runtime: CodeAppHostRuntime, lifetime: Lifetime) {
  function call<T>(method: keyof CodeAppReportAdapter, params: ReportBase): Promise<T> {
    return lifetime.run(() => {
      if (!params?.appType?.startsWith('APP_')) throw new CodeAppError('请显式指定源应用 appType', 'CODE_APP_SOURCE_APP_REQUIRED');
      const adapter = runtime.platform?.report;
      const action = adapter?.[method] as ((params: ReportBase) => Promise<T>) | undefined;
      if (typeof action !== 'function') throw new CodeAppError('当前宿主未提供报表能力：' + method, 'CODE_APP_CAPABILITY_UNAVAILABLE');
      return action.call(adapter, params);
    }, 'report.' + method);
  }
  const api: CodeAppReportAdapter & { query(params: ReportRequest): Promise<Record<string, unknown>[]> } = {
    capabilities: p => call('capabilities', p), validate: p => call('validate', p),
    queryResult: async p => normalizeReportResult(await call('queryResult', p), p.config),
    query: async p => (await api.queryResult(p)).rows,
    startQuery: async p => normalizeReportTask(await call('startQuery', p), p.config), poll: p => call('poll', p),
    export: p => call('export', p), queryDetails: p => call('queryDetails', p),
  };
  return Object.freeze(api);
}
/** The task response has exactly one of a pending task or a normal result. Manual polling is explicit. */
export function normalizeReportTask(task: ReportTask, config: ReportConfig): ReportTask {
  if (task?.continuePolling === true) {
    if (typeof task.taskId !== 'string' || !task.taskId) throw new CodeAppError('报表任务标识缺失', 'CODE_APP_REPORT_INVALID_RESULT');
    return task;
  }
  return normalizeReportResult(task, config);
}
