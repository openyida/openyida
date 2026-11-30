// Layout extraction from dingtalk-ai-app shells. Routing, identity and actions remain explicit business inputs.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Menu } from 'lucide-react';
import { Button } from './button';
import { cn } from '@/lib/utils';
import { useUi } from '@/components/providers/ui-provider';
export type NavItem = { key: string; label: ReactNode; icon?: ReactNode; disabled?: boolean } &
  ({ href: string; onSelect?: never } | { href?: never; onSelect: () => void });
export interface ShellProps {
  title: ReactNode; brand?: ReactNode; actions?: ReactNode; navigation: NavItem[]; activeKey?: string;
  children: ReactNode; breadcrumb?: ReactNode; className?: string; style?: CSSProperties;
}
export function Shell({ mode, title, brand, actions, navigation, activeKey, children, breadcrumb, className, style }: ShellProps & {
  mode: 'top' | 'side' | 'l-shaped';
}) {
  const [expanded, setExpanded] = useState(false);
  const zh = useUi().locale.startsWith('zh');
  return <div className={cn('ca-shell', className)} data-shell={mode} data-expanded={expanded} style={style}>
    <header className="ca-shell-header">
      {mode !== 'top' && <Button className="ca-shell-toggle" variant="ghost" size="icon"
        aria-label={zh ? '展开或收起导航' : 'Toggle navigation'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Menu className="size-4" /></Button>}
      {brand}<div className="min-w-0 flex-1 break-words font-semibold">{title}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
    <nav className="ca-shell-nav" aria-label={zh ? '应用内部导航' : 'App navigation'}>
      {navigation.map(item => item.href !== undefined ? <a key={item.key} href={item.disabled ? undefined : item.href}
        className="ca-shell-item" aria-current={activeKey === item.key ? 'page' : undefined} aria-disabled={item.disabled || undefined}
        tabIndex={item.disabled ? -1 : undefined}>{item.icon}{item.label}</a> : <button key={item.key} type="button"
          className="ca-shell-item" disabled={item.disabled} aria-current={activeKey === item.key ? 'page' : undefined}
          onClick={() => { item.onSelect?.(); setExpanded(false); }}>{item.icon}{item.label}</button>)}
    </nav>
    <main className="ca-shell-main" tabIndex={-1}>{breadcrumb && <div className="mb-4">{breadcrumb}</div>}{children}</main>
  </div>;
}
