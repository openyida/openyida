import { useEffect, useState } from 'react';
import { createHashRouter, RouterProvider, Outlet, Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useCodeApp } from '@/code-app';
import { useUnsavedChanges, useViewRestore } from '@/navigation';
import { SidebarShell } from '@/components/ui/sidebar-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { DataTable } from '@/components/ui/data-table';
import { Textarea } from '@/components/ui/textarea';
import { SectionErrorBoundary } from '@/components/ui/error-boundary';
import { resources } from './resources';

type Row = { formInstId: string; title?: unknown; formData?: Record<string, unknown> };
type Page = { data: Row[]; totalCount: number };
const text = (value: unknown): string => value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
function useRead<T>(key: string, read: () => Promise<T>) {
  const [revision, refresh] = useState(0);
  const [state, update] = useState<{ key: string; value?: T; error?: Error }>({ key: '' });
  useEffect(() => {
    let active = true; update({ key: '' });
    void read().then(value => { if (active) update({ key, value }); }, reason => {
      if (active) update({ key, error: reason instanceof Error ? reason : new Error(String(reason)) });
    });
    return () => { active = false; };
  }, [key, revision]);
  return { value: state.key === key ? state.value : undefined, error: state.key === key ? state.error : undefined, loading: state.key !== key, refresh: () => refresh(value => value + 1) };
}
function Failure({ error, retry }: { error: Error; retry(): void }) {
  const code = String((error as Error & { code?: string }).code || '');
  return <EmptyState type={code.includes('403') ? 'forbidden' : 'error'} description={error.message}
    action={<Button onClick={retry}>重新读取</Button>} />;
}
function BindingMissing() { return <EmptyState type="unavailable" title="尚未连接业务来源" description="连接后即可查看当前账号有权限访问的记录。" />; }
export function BusinessRecords() {
  const { utils } = useCodeApp(), [params, change] = useSearchParams();
  const parsedPage = Number(params.get('page')), page = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1, filter = params.get('filter') || '', source = resources.form, pageSize = source?.pageSize ?? 50;
  const request = useRead<Page>(JSON.stringify({ source, page, pageSize, filter }), async () => {
    if (!source) return { data: [], totalCount: 0 };
    const result = await utils.yida.searchFormDatas<Page>({ appType: source.appType, formUuid: source.formUuid,
      currentPage: page, pageSize, searchFieldJson: filter && source.filterField ? JSON.stringify({ [source.filterField]: filter }) : '' });
    if (!Array.isArray(result?.data) || !Number.isSafeInteger(result.totalCount) || result.totalCount < 0) throw new Error('记录返回格式无效');
    return result;
  });
  useViewRestore({ ready: !request.loading });
  if (!source) return <BindingMissing />;
  return <section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-4"><h1 className="text-2xl font-semibold">业务记录</h1><Button variant="outline" onClick={request.refresh}>刷新记录</Button></div>
    {source.filterField && <label className="flex flex-wrap items-center gap-2">分类筛选<select aria-label="分类筛选" value={filter} className="rounded-md border bg-background p-2"
      onChange={event => change(event.target.value ? { filter: event.target.value, page: '1' } : {})}><option value="">全部分类</option>{source.filterOptions?.map(value => <option key={value}>{value}</option>)}</select></label>}
    {request.error ? <Failure error={request.error} retry={request.refresh} /> : <Card><CardContent className="pt-4"><DataTable<Row> label="业务记录列表" columns={[
      { id: 'title', header: '记录', cell: ({ row }) => text(row.original.formData?.[source.titleField] ?? row.original.title) },
      { id: 'detail', header: '操作', cell: ({ row }) => <Button asChild variant="ghost"><Link to={'/records/' + encodeURIComponent(row.original.formInstId) + '?' + params}>查看详情</Link></Button> },
    ]} data={request.loading ? [] : request.value?.data || []} getRowId={row => row.formInstId} loading={request.loading}
      currentPage={page} pageSize={pageSize} totalCount={request.value?.totalCount || 0} onPageChange={value => change({ ...(filter ? { filter } : {}), page: String(value) })} /></CardContent></Card>}
  </section>;
}
export function BusinessDetail() {
  const { utils } = useCodeApp(), { id } = useParams(), location = useLocation(), source = resources.form;
  const request = useRead<Row>(JSON.stringify({ source, id }), async () => {
    if (!source || !id) throw new Error('记录来源不可用');
    return utils.yida.getFormDataById<Row>({ appType: source.appType, formInstId: id });
  });
  useViewRestore({ ready: !request.loading });
  return <section className="space-y-4"><Button asChild variant="ghost"><Link to={'/records' + location.search}>← 返回记录列表</Link></Button>
    <h1 className="text-2xl font-semibold">记录详情</h1>{!source ? <BindingMissing /> : request.loading ? <EmptyState type="loading" /> : request.error ? <Failure error={request.error} retry={request.refresh} /> :
      <Card><CardContent className="pt-4"><p>{text(request.value?.formData?.[source.titleField] ?? request.value?.title)}</p></CardContent></Card>}</section>;
}
function Draft() {
  const { draft, setDraft } = useOutletContext<{ draft: string; setDraft(value: string): void }>();
  return <section className="max-w-2xl space-y-4"><h1 className="text-2xl font-semibold">临时工作笔记</h1><p className="text-muted-foreground">未保存内容只保留在本页；离开前可继续编辑或放弃。连接实际保存能力后可保存。</p><label htmlFor="work-note">笔记内容</label><Textarea id="work-note" value={draft} onChange={event => setDraft(event.target.value)} /></section>;
}
function Layout() {
  const location = useLocation(), navigate = useNavigate(), [draft, setDraft] = useState('');
  const dirty = location.pathname === '/draft' && Boolean(draft);
  const { onExternalLinkClick } = useUnsavedChanges({ dirty, onSave: resources.saveDraft ? async () => { await resources.saveDraft!(draft); setDraft(''); } : undefined });
  useEffect(() => { if (location.pathname !== '/draft') setDraft(''); }, [location.pathname]);
  return <SidebarShell title={resources.title} activeKey={location.pathname.startsWith('/records') ? '/records' : location.pathname}
    navigation={[{ key: '/records', label: '业务记录', onSelect: () => navigate('/records') }, { key: '/draft', label: '工作笔记', onSelect: () => navigate('/draft') }]}
    actions={resources.applications.map(app => <a key={app.id} href={app.href} onClick={onExternalLinkClick} className="text-sm underline">{app.name}</a>)}>
    <SectionErrorBoundary name="业务模块" resetKeys={[location.pathname, location.search]}><Outlet context={{ draft, setDraft }} /></SectionErrorBoundary></SidebarShell>;
}
function NotFound() { return <EmptyState type="unavailable" title="未找到这个页面" action={<Button asChild><Link to="/records">返回记录列表</Link></Button>} />; }
const routes = ([{ element: <Layout />, children: [{ index: true, element: <BusinessRecords /> }, { path: 'records', element: <BusinessRecords /> }, { path: 'records/:id', element: <BusinessDetail /> }, { path: 'draft', element: <Draft /> }, { path: '*', element: <NotFound /> }] }]);
export default function BusinessApp() {
  const [router, setRouter] = useState<ReturnType<typeof createHashRouter> | null>(null);
  useEffect(() => { const value = createHashRouter(routes); setRouter(value); return () => value.dispose(); }, []);
  return router ? <RouterProvider router={router} /> : <EmptyState type="loading" />;
}
