import { createContext, forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useState, type HTMLAttributes, type CSSProperties } from 'react';
import { useContainerLayout } from '@/hooks/use-container-layout';
import { toHslChannels, type UiColorTokens } from '@/lib/theme';

export type UiTheme = 'light' | 'dark' | 'system';
export type UiDensity = 'compact' | 'comfortable' | 'spacious';
export interface UiProviderProps extends HTMLAttributes<HTMLDivElement> {
  theme?: UiTheme;
  density?: UiDensity;
  locale?: string;
  tokens?: UiColorTokens;
}
const Context = createContext<{ container: HTMLElement | null; theme: 'light' | 'dark'; locale: string } | null>(null);

export const UiProvider = forwardRef<HTMLDivElement, UiProviderProps>(function UiProvider({
  children, theme = 'light', density = 'comfortable', locale = 'zh_CN', tokens, style, className = '', ...props
}, ref) {
  const { rootRef, width, layout } = useContainerLayout();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  const bind = useCallback((element: HTMLDivElement | null) => {
    rootRef.current = element;
    setContainer(element);
  }, [rootRef]);
  // React owns forwarded-ref attachment and React 19 callback-ref cleanup.
  useImperativeHandle(ref, () => rootRef.current!, [rootRef]);
  useEffect(() => {
    if (theme !== 'system' || !container?.ownerDocument.defaultView?.matchMedia) return;
    const media = container.ownerDocument.defaultView.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [theme, container]);
  const resolved = theme === 'system' ? systemDark ? 'dark' : 'light' : theme;
  const colors = useMemo(() => Object.fromEntries(Object.entries(tokens || {}).map(([name, value]) => ['--' + name, toHslChannels(value)])), [tokens]);
  const context = useMemo(() => ({ container, theme: resolved, locale }), [container, resolved, locale]);
  return <Context.Provider value={context}>
    <div {...props} ref={bind} className={'code-app-root ' + className}
      data-code-app-theme={resolved} data-density={density === 'spacious' && layout === 'compact' ? 'comfortable' : density}
      data-layout={layout} data-container-width={width || undefined} style={{ ...colors, ...style } as CSSProperties}>{children}</div>
  </Context.Provider>;
});

export function useUi() {
  const context = useContext(Context);
  if (!context) throw new Error('UI 组件须位于 CodeAppProvider 或 UiProvider 内');
  return context;
}
