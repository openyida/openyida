import type { ReactNode } from 'react';
import { CircleAlert, FileSearch, Inbox, LockKeyhole, Unplug } from 'lucide-react';
import { Empty } from './empty';
import { Spinner } from './spinner';
import { useUi } from '@/components/providers/ui-provider';

export type EmptyStateKind = 'empty' | 'no-results' | 'error' | 'forbidden' | 'unavailable' | 'loading';
const labels = {
  empty: ['暂无数据', 'No data yet'], 'no-results': ['没有符合条件的结果', 'No matching results'],
  error: ['加载失败', 'Could not load'], forbidden: ['没有访问权限', 'Access denied'],
  unavailable: ['当前环境暂不支持此能力', 'Capability unavailable'], loading: ['正在加载', 'Loading'],
};
const icons = { empty: Inbox, 'no-results': FileSearch, error: CircleAlert, forbidden: LockKeyhole, unavailable: Unplug };
export function EmptyState({ type = 'empty', title, description, action, compact = false }: {
  type?: EmptyStateKind; title?: ReactNode; description?: ReactNode; action?: ReactNode; compact?: boolean;
}) {
  const zh = useUi().locale.startsWith('zh');
  const Icon = type === 'loading' ? Spinner : icons[type];
  return <Empty role={type === 'error' || type === 'forbidden' ? 'alert' : 'status'}
    aria-busy={type === 'loading'} className={compact ? 'p-4 gap-3' : undefined}
    icon={<Icon className="size-6" />} title={title ?? labels[type][zh ? 0 : 1]}
    description={description} action={action} />;
}
