import { useEffect, useRef, useState } from 'react';
import { useCodeApp } from '@/code-app';
import type { ReportDetailsRequest, ReportDetailsResult } from '@/report-contract';
import { Button } from '../ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { EmptyState } from '../ui/empty-state';
import { reportErrorKind } from '@/code-app/report/errors';
/** Real detail rows, full drill/filter conditions and server pagination; never infer business field labels. */
export function AnalysisDetails({ source, columns = [{ key: 'title', title: '记录' }], onClose }: {
  source: Omit<ReportDetailsRequest, 'signal' | 'page'>; columns?: Array<{ key: string; title: string }>; onClose(): void;
}) {
  const api = useCodeApp().utils.report, key = JSON.stringify(source);
  const [cursor, setCursor] = useState({ key, page: 1 }), page = cursor.key === key ? cursor.page : 1;
  const [revision, retry] = useState(0), sequence = useRef(0);
  const requestKey = JSON.stringify({ key, page, revision });
  const [state, setState] = useState<{ key: string; result?: ReportDetailsResult; error?: Error }>({ key: '' });
  useEffect(() => {
    const id = ++sequence.current, controller = new AbortController(); setState({ key: '' });
    void api.queryDetails({ ...source, page, signal: controller.signal }).then(result => {
      if (!Array.isArray(result?.values)) throw new Error('明细返回格式无效');
      if (id === sequence.current) setState({ key: requestKey, result });
    }).catch(e => { if (id === sequence.current) setState({ key: requestKey, error: e instanceof Error ? e : new Error(String(e)) }); });
    return () => { controller.abort(); sequence.current++; };
  }, [requestKey, api]);
  const loading = state.key !== requestKey, error = state.error, result = state.result;
  const rows = result?.values || [], size = source.limit || 20, total = result?.totalCount ?? result?.total;
  const hasNext = result?.hasMore ?? (typeof total === 'number' ? page * size < total : rows.length === size);
  function display(row: Record<string, unknown>, key: string) {
    let values: Record<string, unknown> = row;
    if (typeof row.instValue === 'string') { try { const parsed = JSON.parse(row.instValue); if (parsed && typeof parsed === 'object') values = { ...row, ...parsed }; } catch { /* retain the source row */ } }
    const value = values[key] ?? (key === 'title' ? row.formInstanceId : undefined);
    return value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  return <section className="ca-analysis-details" aria-label="报表明细" aria-busy={loading}>
    <div className="ca-analysis-toolbar"><strong>明细</strong><Button variant="ghost" onClick={onClose}>关闭明细</Button></div>
    {loading || error || !rows.length ? <EmptyState type={loading ? 'loading' : error ? reportErrorKind(error) : 'no-results'} description={error && reportErrorKind(error) === 'unavailable' ? '当前环境尚未开放报表明细，请联系应用管理员。' : error?.message}
      action={error ? <Button variant="outline" onClick={() => retry(v => v + 1)}>重试明细</Button> : undefined} /> :
      <Table><TableHeader><TableRow>{columns.map(c => <TableHead key={c.key}>{c.title}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{rows.map((row, i) => <TableRow key={String(row.formInstanceId || page + ':' + i)}>
          {columns.map(c => <TableCell key={c.key}>{display(row, c.key)}</TableCell>)}
        </TableRow>)}</TableBody></Table>}
    <div className="ca-analysis-toolbar"><span>第 {page} 页{typeof total === 'number' ? ` · 共 ${total} 条` : ''}</span>
      <Button variant="outline" disabled={loading || page === 1} onClick={() => setCursor({ key, page: page - 1 })}>上一页</Button>
      <Button variant="outline" disabled={loading || !!error || !hasNext} onClick={() => setCursor({ key, page: page + 1 })}>下一页</Button>
    </div>
  </section>;
}
