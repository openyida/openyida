import { useEffect, useState } from 'react';
import { createHashRouter, RouterProvider, Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { useCodeApp } from '@/code-app';
import { useViewRestore } from '@/navigation';
import { SidebarShell } from '@/components/ui/sidebar-shell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { SectionErrorBoundary } from '@/components/ui/error-boundary';
import { BusinessRecords, BusinessDetail } from './Business';
import { resources } from './resources';

function Home() {
  const { utils } = useCodeApp(); useViewRestore();
  return <div className="space-y-6"><header className="space-y-2"><h1 className="text-3xl font-semibold">{utils.getLoginUserName()}，开始今天的工作</h1><p className="text-muted-foreground">从常用应用进入业务，也可以直接处理本页模块。</p></header>
    <section className="ca-grid"><h2 className="ca-col-12 text-lg font-semibold">我的业务应用</h2>
      {!resources.applications.length ? <EmptyState type="unavailable" title="尚未添加业务应用" /> : resources.applications.map(app => <a key={app.id} href={app.href} className="ca-col-6 rounded-lg border bg-card p-5 text-card-foreground hover:border-primary"><strong>{app.name}</strong><p className="mt-2 text-sm text-muted-foreground">进入原应用，按当前账号权限访问 ↗</p></a>)}
    </section><Card><CardHeader><CardTitle>业务记录</CardTitle></CardHeader><CardContent><p className="mb-4 text-muted-foreground">查看源应用的实际记录，保留筛选、分页与详情返回路径。</p><Button asChild><Link to="/records">查看记录</Link></Button></CardContent></Card>
  </div>;
}
function Layout() {
  const location = useLocation(), navigate = useNavigate();
  return <SidebarShell title={resources.title} activeKey={location.pathname.startsWith('/records') ? '/records' : '/'}
    navigation={[{ key: '/', label: '业务总览', onSelect: () => navigate('/') }, { key: '/records', label: '业务记录', onSelect: () => navigate('/records') }]}><SectionErrorBoundary name="业务模块" resetKeys={[location.pathname, location.search]}><Outlet /></SectionErrorBoundary></SidebarShell>;
}
const routes = ([{ element: <Layout />, children: [{ index: true, element: <Home /> }, { path: 'records', element: <BusinessRecords /> }, { path: 'records/:id', element: <BusinessDetail /> },
  { path: '*', element: <EmptyState type="unavailable" title="未找到这个页面" action={<Button asChild><Link to="/">返回首页</Link></Button>} /> }] }]);
export default function PortalApp() {
  const [router, setRouter] = useState<ReturnType<typeof createHashRouter> | null>(null);
  useEffect(() => { const value = createHashRouter(routes); setRouter(value); return () => value.dispose(); }, []);
  return router ? <RouterProvider router={router} /> : <EmptyState type="loading" />;
}
