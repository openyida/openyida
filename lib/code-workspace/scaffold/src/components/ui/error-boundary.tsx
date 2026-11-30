// Adapted from dingtalk-ai-app: explicit resetKeys instead of window pathname; no implicit home URL.
import type { ErrorInfo, ReactNode } from 'react';
import { ErrorBoundary as ReactErrorBoundary, useErrorBoundary } from 'react-error-boundary';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { useUi } from '@/components/providers/ui-provider';
export interface FallbackProps { error: Error; reset: () => void }
interface Props {
  children: ReactNode; fallback?: (props: FallbackProps) => ReactNode;
  resetKeys?: unknown[]; onReset?: () => void; onError?: (error: Error, info: ErrorInfo) => void;
  onHome?: () => void; className?: string;
}
export function ErrorBoundary({ children, fallback, resetKeys, onReset, onError, onHome, className }: Props) {
  const zh = useUi().locale.startsWith('zh');
  const normalize = (error: unknown) => error instanceof Error ? error : new Error(String(error));
  return <ReactErrorBoundary resetKeys={resetKeys} onReset={onReset}
    onError={(error, info) => onError?.(normalize(error), info)}
    fallbackRender={({ error, resetErrorBoundary }) => <div className={className}>
      {fallback ? fallback({ error: normalize(error), reset: resetErrorBoundary }) : <EmptyState type="error"
        title={zh ? '页面渲染出错' : 'Could not render this view'}
        description={zh ? '请重试，或联系应用维护者。' : 'Retry or contact the app maintainer.'}
        action={<div className="flex flex-wrap gap-2">
          {onHome && <Button variant="outline" onClick={onHome}>{zh ? '返回首页' : 'Home'}</Button>}
          <Button onClick={resetErrorBoundary}>{zh ? '重试' : 'Retry'}</Button>
        </div>} />}
    </div>}>{children}</ReactErrorBoundary>;
}
export function SectionErrorBoundary({ name, minHeight, ...props }: Omit<Props, 'className'> & { name: string; minHeight?: number }) {
  const zh = useUi().locale.startsWith('zh');
  return <ErrorBoundary {...props} fallback={props.fallback || (({ reset }) => <div style={{ minHeight }}>
    <EmptyState type="error" compact title={zh ? name + '渲染失败' : 'Could not render ' + name}
      action={<Button variant="outline" onClick={reset}>{zh ? '重试' : 'Retry'}</Button>} />
  </div>)} />;
}
export { useErrorBoundary };
