import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useBlocker, useLocation } from 'react-router-dom';
import { useCodeApp } from '@/code-app';
import { useUi } from '@/components/providers/ui-provider';
import { Button } from '@/components/ui/button';

/** Store only a scroll offset. Route/filter/page state belongs in an explicit, non-sensitive URL. */
export function viewStateKey(identity: { organization: { id: string }; user: { id: string }; codeAppType: string }, route: string) {
  return 'code-app:view:' + JSON.stringify([identity.organization.id, identity.user.id, identity.codeAppType, route]);
}

/** Call in the stable route layout; ready should become true after the selected view has laid out its data. */
export function useViewRestore({ ready = true, scrollRef }: { ready?: boolean; scrollRef?: RefObject<HTMLElement | null> } = {}) {
  const { context } = useCodeApp(), { container } = useUi(), location = useLocation();
  const key = viewStateKey(context, location.pathname + location.search), restored = useRef('');
  useLayoutEffect(() => {
    const node = scrollRef?.current || container?.querySelector<HTMLElement>('.ca-shell-main');
    const win = node?.ownerDocument.defaultView;
    if (!node || !win) return;
    let frame = 0;
    if (ready && restored.current !== key) {
      let offset = 0;
      try { offset = Number(win.sessionStorage.getItem(key)) || 0; } catch { /* Storage is optional. */ }
      frame = win.requestAnimationFrame(() => { node.scrollTop = Math.max(0, offset); restored.current = key; });
    }
    const save = () => { if (restored.current === key) { try { win.sessionStorage.setItem(key, String(node.scrollTop)); } catch { /* URL restoration still works. */ } } };
    node.addEventListener('scroll', save, { passive: true }); win.addEventListener('pagehide', save);
    // BFCache can retain a previous user's frozen context. Reload the real host before reading again.
    const resume = (event: PageTransitionEvent) => { if (event.persisted) win.location.reload(); };
    win.addEventListener('pageshow', resume);
    return () => { save(); win.cancelAnimationFrame(frame); node.removeEventListener('scroll', save); win.removeEventListener('pagehide', save); win.removeEventListener('pageshow', resume); };
  }, [container, key, ready, scrollRef]);
}

function LeaveActions({ save, discard, cancel }: { save?: () => Promise<void>; discard(): void; cancel(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <div className="flex flex-wrap items-center justify-end gap-2">
    {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
    <Button variant="ghost" disabled={busy} onClick={cancel}>继续编辑</Button>
    <Button variant="outline" disabled={busy} onClick={discard}>放弃并离开</Button>
    {save && <Button disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await save(); } catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试'); setBusy(false); } }}>{busy ? '保存中…' : '保存并离开'}</Button>}
  </div>;
}

/** Use under createHashRouter/RouterProvider. onSave is a real business save, never a synthetic success. */
export function useUnsavedChanges({ dirty, onSave }: { dirty: boolean; onSave?: () => Promise<void> }) {
  const { utils } = useCodeApp(), blocker = useBlocker(dirty);
  const [external, setExternal] = useState<string | null>(null), bypass = useRef(false);
  const current = useRef({ blocker, onSave }); current.current = { blocker, onSave };
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => { if (dirty && !bypass.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [dirty]);
  useEffect(() => {
    if (blocker.state !== 'blocked' && !external) return;
    let settled = false;
    const cancel = () => { if (settled) return; settled = true; setExternal(null); if (current.current.blocker.state === 'blocked') current.current.blocker.reset(); handle.destroy(); };
    const proceed = () => {
      if (settled) return; settled = true; handle.destroy();
      if (external) { bypass.current = true; window.location.assign(external); setExternal(null); }
      else if (current.current.blocker.state === 'blocked') current.current.blocker.proceed();
    };
    const handle = utils.dialog({ title: '离开前处理未保存内容', content: '可以继续编辑，或放弃本次未保存的修改。',
      footer: <LeaveActions cancel={cancel} discard={proceed} save={current.current.onSave ? async () => { await current.current.onSave!(); proceed(); } : undefined} />,
      onClose: cancel, onCancel: cancel });
    return () => { handle.destroy(); };
  }, [blocker.state, external, utils]);
  useEffect(() => { bypass.current = false; }, [dirty]);
  return {
    /** Keep a real anchor href for standard apps; modified/new-tab clicks do not leave this document. */
    onExternalLinkClick(event: MouseEvent<HTMLAnchorElement>) {
      if (!dirty || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        (event.currentTarget.target && event.currentTarget.target !== '_self') || event.currentTarget.hasAttribute('download')) return;
      event.preventDefault(); setExternal(event.currentTarget.href);
    },
  };
}
