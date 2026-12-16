// Adapted from dingtalk-ai-app: shared Card, real loading state, accessible Radix tabs; no hover-action dependency.
import { forwardRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Card, CardContent, CardFooter, CardHeader, CardTitle, CardDescription } from './card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { Skeleton } from './skeleton';
import { useUi } from '@/components/providers/ui-provider';
export type DashboardCardTab = { key: string; label: ReactNode };
interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; footer?: ReactNode;
  tabs?: DashboardCardTab[]; activeTabKey?: string; defaultActiveTabKey?: string; onTabChange?: (key: string) => void;
  loading?: boolean; bodyClassName?: string; headerClassName?: string; footerClassName?: string;
}
export const DashboardCard = forwardRef<HTMLDivElement, Props>(function DashboardCard({ title, subtitle, actions, footer,
  tabs, activeTabKey, defaultActiveTabKey, onTabChange, loading = false, children,
  className, bodyClassName, headerClassName, footerClassName, ...props }, ref) {
  const [innerTab, setInnerTab] = useState(defaultActiveTabKey ?? tabs?.[0]?.key);
  const zh = useUi().locale.startsWith('zh');
  const currentTab = activeTabKey ?? innerTab ?? tabs?.[0]?.key ?? '';
  const content = <CardContent className={cn('min-w-0 flex-1', bodyClassName)}>
    {loading ? <div role="status" aria-label={zh ? '正在加载' : 'Loading'} className="space-y-3"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-1/2" /></div> : children}
  </CardContent>;
  const card = <Card {...props} ref={ref} aria-busy={loading} className={cn('min-w-0 flex flex-col', className)}>
    {(title || subtitle || actions || tabs?.length) ? <CardHeader className={headerClassName}>
      <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">{title && <CardTitle className="break-words">{title}</CardTitle>}
          {subtitle && <CardDescription className="mt-1 break-words">{subtitle}</CardDescription>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {tabs?.length ? <TabsList className="max-w-full overflow-x-auto justify-start" aria-label={typeof title === 'string' ? title : undefined}>
        {tabs.map(tab => <TabsTrigger key={tab.key} value={tab.key}>{tab.label}</TabsTrigger>)}
      </TabsList> : null}
    </CardHeader> : null}
    {tabs?.length ? <TabsContent value={currentTab} className="mt-0 flex-1" asChild>{content}</TabsContent> : content}
    {footer && <CardFooter className={footerClassName}>{footer}</CardFooter>}
  </Card>;
  return tabs?.length ? <Tabs asChild value={currentTab} onValueChange={key => {
    if (activeTabKey === undefined) setInnerTab(key); onTabChange?.(key);
  }}>{card}</Tabs> : card;
});
