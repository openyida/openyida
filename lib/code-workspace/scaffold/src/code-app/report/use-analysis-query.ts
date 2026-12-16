import { useEffect, useRef, useState } from 'react';
import { useCodeApp } from '../provider';
import { CodeAppError } from '../lifecycle';
import type { ReportCapabilities, ReportConfig, ReportDimension, ReportResult, ReportPending } from '../../report-contract';
import { buildAnalysisDrillQuery, buildAnalysisSelectionFilters, type ReportSelection } from './data';
import { normalizeReportTask } from './client';

/** Source app is part of query identity. Async mode exposes a manual task action, never a background timer. */
export interface AnalysisSource { appType: string; config: ReportConfig; drillDimensions?: ReportDimension[]; mode?: 'sync' | 'async' }
interface QueryState {
  key: string; status: 'loading' | 'success' | 'error' | 'pending'; result?: ReportResult;
  error?: Error; pending?: ReportPending; capabilities?: ReportCapabilities; startedAt?: number;
}
/** Independent card query state, server pagination and complete filter/drill paths; stale results are discarded. */
export function useAnalysisQuery(source: AnalysisSource | undefined) {
  const api = useCodeApp().utils.report;
  const baseKey = JSON.stringify(source);
  const [navigation, setNavigation] = useState({ baseKey, path: [] as ReportSelection[], offset: source?.config.offset || 0, orderBy: source?.config.orderBy });
  const active = navigation.baseKey === baseKey ? navigation : { baseKey, path: [] as ReportSelection[], offset: 0, orderBy: undefined };
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<QueryState>({ key: '', status: 'loading' });
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const bypassCache = useRef(false);
  const dimensions = source?.config?.dimensions?.[0]?.field ? [...source.config.dimensions.slice(0, 1), ...(source.drillDimensions || [])] : [];
  let config: ReportConfig | undefined, configError: Error | undefined;
  try {
    if (source) {
      if (source.config.version !== 2 || !Array.isArray(source.config.dimensions) || !Array.isArray(source.config.metrics) || !source.config.metrics.length)
        throw new CodeAppError('请配置真实数据源、分组和指标', 'CODE_APP_REPORT_CONFIG_INVALID');
      config = buildAnalysisDrillQuery(source.config, dimensions, active.path);
      config = { ...config, offset: active.offset };
      const order = active.orderBy || config.orderBy || [];
      // Group aliases are deterministic tie breakers for server pagination, never a client-side sort.
      config.orderBy = [...order, ...config.dimensions.filter(d => !order.some(o => o.by === d.as)).map(d => ({ by: d.as, direction: 'ASC' as const }))];
    }
  } catch (error) { configError = error instanceof Error ? error : new Error(String(error)); }
  const key = JSON.stringify({ appType: source?.appType, config, mode: source?.mode, error: configError?.message });
  useEffect(() => {
    const id = ++sequence.current;
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    if (!source || !config || configError) {
      setState({ key, status: configError ? 'error' : 'success', error: configError });
      return () => { request.abort(); controller.current?.abort(); sequence.current++; };
    }
    const input = { appType: source.appType, config: bypassCache.current ? { ...config, enabledCache: false } : config, signal: request.signal };
    bypassCache.current = false;
    setState({ key, status: 'loading' });
    const valid = () => id === sequence.current && !request.signal.aborted;
    void (async () => {
      const capabilities = await api.capabilities({ appType: input.appType, signal: input.signal });
      if (!capabilities.supportedVersions?.includes(2)) throw new CodeAppError('源应用未开放 V2 报表查询', 'CODE_APP_REPORT_UNSUPPORTED');
      if (!valid()) return;
      const raw = source.mode === 'async' ? await api.startQuery(input) : await api.queryResult(input);
      const result = normalizeReportTask(raw, input.config);
      if (valid()) setState(result.continuePolling ? { key, status: 'pending', pending: result, capabilities, startedAt: Date.now() } : { key, status: 'success', result, capabilities });
    })().catch(error => { if (valid()) setState({ key, status: 'error', error: error instanceof Error ? error : new Error(String(error)) }); });
    return () => { request.abort(); controller.current?.abort(); sequence.current++; };
  }, [key, revision, api]);
  const visible = state.key === key ? state : { key, status: 'loading' as const };
  const error = configError || visible.error;
  /** Explicit task read. Users may build a requested refresh strategy around this action. */
  async function checkTask() {
    if (!source || !config || !visible.pending || visible.status === 'loading') return;
    const ttl = Math.min(300, visible.capabilities?.nativeQuery?.taskTtlSeconds || 300) * 1000;
    if (Date.now() - (visible.startedAt || 0) >= ttl) {
      setState({ ...visible, status: 'error', pending: undefined, error: new CodeAppError('查询任务已过期，请重新查询', 'CODE_APP_REPORT_TASK_EXPIRED') }); return;
    }
    const id = ++sequence.current; controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setState({ ...visible, status: 'loading', error: undefined });
    try {
      const result = normalizeReportTask(await api.poll({ appType: source.appType, taskId: visible.pending.taskId, signal: request.signal }), config);
      if (id !== sequence.current || request.signal.aborted) return;
      setState(result.continuePolling ? { ...visible, status: 'pending', pending: result, error: undefined } : { key, status: 'success', result, capabilities: visible.capabilities });
    } catch (e) { if (id === sequence.current && !request.signal.aborted) setState({ ...visible, status: 'error', error: e instanceof Error ? e : new Error(String(e)) }); }
  }
  function select(row: Record<string, unknown>) {
    if (!config || visible.status !== 'success' || active.path.length >= dimensions.length - 1) return;
    const selection = { dimension: config.dimensions[0], value: row[config.dimensions[0].as] };
    try {
      buildAnalysisSelectionFilters(selection);
      setNavigation({ baseKey, path: [...active.path, selection], offset: 0, orderBy: undefined });
    } catch (e) { setState({ ...visible, status: 'error', error: e instanceof Error ? e : new Error(String(e)) }); }
  }
  return {
    rows: visible.result?.rows || [], result: visible.result, capabilities: visible.capabilities,
    loading: visible.status === 'loading', status: source ? visible.status : 'disabled' as const,
    error, pending: visible.pending, config, path: active.path,
    canDrill: active.path.length < dimensions.length - 1,
    select, checkTask,
    back: (depth: number) => setNavigation({ baseKey, path: active.path.slice(0, Math.max(0, depth)), offset: 0, orderBy: undefined }),
    setPage: (page: number) => { if (Number.isSafeInteger(page) && page >= 1) setNavigation({ ...active, baseKey, offset: (page - 1) * (config?.limit || 20) }); },
    sort: (orderBy: ReportConfig['orderBy']) => setNavigation({ ...active, baseKey, orderBy, offset: 0 }),
    refresh: () => { bypassCache.current = true; setRevision(v => v + 1); },
  };
}
export type AnalysisQuery = ReturnType<typeof useAnalysisQuery>;
