import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CodeApp, CodeAppHostRuntime } from './types';
import { createCodeApp } from './utils';
import { createLifetime } from './lifecycle';
import { createFeedback, FeedbackLayer } from './feedback';

const Context = createContext<CodeApp | null>(null);

export function CodeAppProvider({ runtime, children, className = '' }: {
  runtime: CodeAppHostRuntime; children: ReactNode; className?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const bindRoot = useCallback((element: HTMLDivElement | null) => { root.current = element; setContainer(element); }, []);
  const instance = useMemo(() => {
    const lifetime = createLifetime();
    const feedback = createFeedback(id, lifetime, () => root.current);
    return { lifetime, feedback, codeApp: createCodeApp(runtime, feedback.api, lifetime) };
  }, [runtime, id]);
  useLayoutEffect(() => {
    instance.lifetime.activate();
    return () => { instance.lifetime.deactivate(); instance.feedback.dispose(); };
  }, [instance]);
  return <Context.Provider key={instance.feedback.id} value={instance.codeApp}>
    <div className={'code-app-root ' + className} ref={bindRoot}>
      {children}
      <FeedbackLayer controller={instance.feedback} container={container} locale={instance.codeApp.context.locale} />
    </div>
  </Context.Provider>;
}

export function useCodeApp(): CodeApp {
  const codeApp = useContext(Context);
  if (!codeApp) throw new Error('useCodeApp 须在 CodeAppProvider 内使用');
  return codeApp;
}
