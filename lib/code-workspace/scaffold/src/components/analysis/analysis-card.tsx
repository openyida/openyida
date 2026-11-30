import { useEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react';
import { RefreshCw, Download } from 'lucide-react';
import { useCodeApp } from '@/code-app';
import { useAnalysisQuery, type AnalysisSource, type AnalysisQuery } from '@/code-app/report/use-analysis-query';
import { buildAnalysisSelectionFilters } from '@/code-app/report/data';
import { currentResultCsv, downloadReport } from '@/code-app/report/export';
import type { ReportFilterNode, ReportResult, ReportConfig } from '@/report-contract';
import { Card, CardContent, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { SectionErrorBoundary } from '../ui/error-boundary';
import { reportErrorKind } from '@/code-app/report/errors';
export { reportErrorKind } from '@/code-app/report/errors';
import { DataTable } from '../ui/data-table';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../ui/table';
import { AnalysisChart } from './analysis-chart';
import { AnalysisDetails } from './analysis-details';

/** Default recipe only. Any chart option or authored content can replace it without a platform preset. */
export function reportChartOption(result: ReportResult, config: ReportConfig, columnTitles: Record<string, string> = {}) {
  const dimension = config.dimensions[0];
  return { tooltip: { trigger: 'axis', confine: true, renderMode: 'richText' }, legend: { bottom: 0 },
    grid: { left: '4%', right: '4%', top: '8%', bottom: '20%', containLabel: true },
    xAxis: { type: 'category', data: result.rows.map(row => dimension ? row[dimension.as] ?? '未填写' : '合计') },
    yAxis: { type: 'value' }, series: config.metrics.map(metric => ({ name: columnTitles[metric.as] || metric.as, type: 'bar',
      data: result.rows.map(row => ({ value: row[metric.as] == null ? null : row[metric.as], raw: row })) })) };
}
/** One independent card: real query/actions, replaceable content and explicit detail-source binding. */
function AnalysisCardBody({ title, source, children, option, detailSource, onSelect, columnTitles = {}, className = '' }: {
  title: ReactNode; source?: AnalysisSource; columnTitles?: Record<string, string>; children?: (query: AnalysisQuery) => ReactNode;
  option?: (result: ReportResult, config: ReportConfig) => Record<string, unknown>;
  detailSource?: { formUuid: string; viewUuid?: string; columns?: Array<{ key: string; title: string }> };
  onSelect?: (row: Record<string, unknown>, query: AnalysisQuery) => void; className?: string;
}) {
  const query = useAnalysisQuery(source), api = useCodeApp().utils.report, key = JSON.stringify({ source, config: query.config });
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [detail, setDetail] = useState<{ key: string; filters: ReportFilterNode[] } | null>(null);
  const [action, setAction] = useState({ key, busy: false, error: '' }), actionController = useRef<AbortController | null>(null);
  useEffect(() => () => { actionController.current?.abort(); }, [key]);
  const config = query.config, result = query.result;
  async function exportRows(filtered: boolean) {
    if (!source || !config || !result || (action.key === key && action.busy)) return;
    const controller = new AbortController(); actionController.current = controller;
    setAction({ key, busy: true, error: '' });
    try {
      const file = filtered ? await api.export({ appType: source.appType, config, signal: controller.signal }) : currentResultCsv(result, config);
      if (!controller.signal.aborted) { downloadReport(file); setAction({ key, busy: false, error: '' }); }
    } catch (e) { if (!controller.signal.aborted) setAction({ key, busy: false, error: e instanceof Error ? e.message : String(e) }); }
  }
  const select = (row: Record<string, unknown>) => { onSelect?.(row, query); query.select(row); };
  const details = (row: Record<string, unknown>) => {
    if (!config || !detailSource || !query.capabilities?.details?.queryPath) return;
    try { setDetail({ key, filters: [...(config.filters || []), ...config.dimensions.flatMap(d => buildAnalysisSelectionFilters({ dimension: d, value: row[d.as] }))] }); }
    catch (e) { setAction({ key, busy: false, error: e instanceof Error ? e.message : String(e) }); }
  };
  const columns = config ? [...config.dimensions, ...config.metrics].map(field => ({ accessorKey: field.as, header: columnTitles[field.as] || field.as })) : [];
  const tableColumns = [...columns, ...(query.canDrill || onSelect ? [{ id: 'select', header: '分析',
    cell: ({ row }: { row: { original: Record<string, unknown> } }) => <Button variant="ghost" onClick={() => select(row.original)}>{query.canDrill ? '下钻' : '选择'}</Button> }] : []), ...(detailSource && query.capabilities?.details?.queryPath ? [{ id: 'details', header: '明细',
    cell: ({ row }: { row: { original: Record<string, unknown> } }) => <Button variant="ghost" onClick={() => details(row.original)}>查看明细</Button> }] : [])];
  const pageSize = result?.limit || config?.limit || 20, currentPage = Math.floor((result?.offset || 0) / pageSize) + 1;
  return <Card className={'ca-analysis-card ' + className}>
    <CardHeader><div className="ca-analysis-toolbar"><strong>{title}</strong>
      <Button variant="ghost" size="icon" aria-label="刷新卡片" disabled={!source || query.loading} onClick={query.refresh}><RefreshCw className="size-4" /></Button>
      <Button variant="ghost" size="icon" aria-label="导出当前页结果" disabled={!result || query.loading || (action.key === key && action.busy)} onClick={() => { void exportRows(false); }}><Download className="size-4" /></Button>
      {query.capabilities?.export?.path ? <Button variant="outline" disabled={!result || query.loading || (action.key === key && action.busy)} onClick={() => { void exportRows(true); }}>导出筛选范围汇总</Button> : null}
    </div></CardHeader>
    <CardContent>
      {action.key === key && action.error ? <p role="alert">{action.error}</p> : null}
      {query.path.length ? <div className="ca-analysis-toolbar"><Button variant="ghost" onClick={() => query.back(0)}>返回首层</Button>
        {query.path.map((p, i) => <Button key={i} variant="ghost" onClick={() => query.back(i + 1)}>{columnTitles[p.dimension.as] || p.dimension.as}: {p.value === null ? '未填写' : String(p.value)}</Button>)}
      </div> : null}
      {!source ? <EmptyState type="unavailable" description="请先配置真实源应用与数据集" /> : query.loading ? <EmptyState type="loading" /> : query.error ?
        <EmptyState type={reportErrorKind(query.error)} description={query.error.message} action={<><Button variant="outline" onClick={query.refresh}>重新查询</Button>{query.pending ? <Button variant="outline" onClick={() => { void query.checkTask(); }}>重试任务状态</Button> : null}</>} /> : query.pending ?
        <EmptyState type="loading" title="报表正在计算" description="查询任务尚未完成，可手动读取状态。" action={<Button onClick={() => { void query.checkTask(); }}>查询任务状态</Button>} /> : !result?.rows.length || !config ? <EmptyState type="no-results" /> : children ? children(query) : <>
        <div className="ca-analysis-toolbar"><Button variant={view === 'chart' ? 'secondary' : 'ghost'} onClick={() => setView('chart')}>图表</Button>
          <Button variant={view === 'table' ? 'secondary' : 'ghost'} onClick={() => setView('table')}>数据</Button>
          <span>本页 {result.rows.length} 条{result.totalCount != null ? ` · 共 ${result.totalCount} 组` : ''}</span></div>
        {view === 'chart' ? <><AnalysisChart label={typeof title === 'string' ? title : '分析图表'} option={option ? option(result, config) : reportChartOption(result, config, columnTitles)} onSelect={select} />
          <div className="ca-analysis-toolbar"><Button variant="outline" disabled={currentPage === 1} onClick={() => query.setPage(currentPage - 1)}>上一页</Button>
            <span>第 {currentPage} 页</span><Button variant="outline" disabled={result.totalCount != null ? result.offset + result.limit >= result.totalCount : result.rows.length < result.limit} onClick={() => query.setPage(currentPage + 1)}>下一页</Button></div></> :
          result.totalCount != null ? <DataTable data={result.rows} columns={tableColumns} getRowId={row => JSON.stringify(config.dimensions.map(d => row[d.as]))}
            currentPage={currentPage} pageSize={pageSize} totalCount={result.totalCount}
            onPageChange={query.setPage} sorting={(config.orderBy || []).map(o => ({ id: o.by, desc: o.direction === 'DESC' }))}
            onSortingChange={sorting => query.sort(sorting.map(o => ({ by: o.id, direction: o.desc ? 'DESC' : 'ASC' })))} /> : <>
            <Table><TableHeader><TableRow>{columns.map(c => <TableHead key={c.accessorKey}><Button variant="ghost" onClick={() => query.sort([{ by: c.accessorKey, direction: config.orderBy?.[0]?.by === c.accessorKey && config.orderBy[0].direction === 'ASC' ? 'DESC' : 'ASC' }])}>{c.header}</Button></TableHead>)}{query.canDrill || onSelect ? <TableHead>分析</TableHead> : null}{detailSource && query.capabilities?.details?.queryPath ? <TableHead>明细</TableHead> : null}</TableRow></TableHeader>
              <TableBody>{result.rows.map((row, i) => <TableRow key={i}>{columns.map(c => <TableCell key={c.accessorKey}>{row[c.accessorKey] == null ? '—' : String(row[c.accessorKey])}</TableCell>)}{query.canDrill || onSelect ? <TableCell><Button variant="ghost" onClick={() => select(row)}>{query.canDrill ? '下钻' : '选择'}</Button></TableCell> : null}{detailSource && query.capabilities?.details?.queryPath ? <TableCell><Button variant="ghost" onClick={() => details(row)}>查看明细</Button></TableCell> : null}</TableRow>)}</TableBody></Table>
            <div className="ca-analysis-toolbar"><Button variant="outline" disabled={currentPage === 1} onClick={() => query.setPage(currentPage - 1)}>上一页</Button><span>第 {currentPage} 页 · 总数未提供</span><Button variant="outline" disabled={result.rows.length < result.limit} onClick={() => query.setPage(currentPage + 1)}>下一页</Button></div>
          </>}
      </>}
      {source && detailSource && detail?.key === key ? <AnalysisDetails source={{ appType: source.appType, formUuid: detailSource.formUuid, viewUuid: detailSource.viewUuid, filters: detail.filters }} columns={detailSource.columns} onClose={() => setDetail(null)} /> : null}
    </CardContent>
  </Card>;
}

/** A faulty authored card content cannot clear sibling cards or the application shell. */
export function AnalysisCard(props: ComponentProps<typeof AnalysisCardBody>) {
  return <SectionErrorBoundary name={typeof props.title === 'string' ? props.title : '分析卡片'} resetKeys={[JSON.stringify(props.source)]}>
    <AnalysisCardBody {...props} />
  </SectionErrorBoundary>;
}
