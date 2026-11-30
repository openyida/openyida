import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast as sonner } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import * as Dialog from '@/components/ui/dialog';
import type { DialogOptions, Feedback, ToastOptions } from './types';
import type { Lifetime } from './lifecycle';
import './feedback.css';

interface DialogEntry {
  id: number;
  options: DialogOptions;
  afterClose?: () => void;
  opener?: Element | null;
  mounted?: boolean;
  closed?: boolean;
}
let nextFeedbackInstance = 0;

export function createFeedback(prefix: string, lifetime: Lifetime, container: () => HTMLElement | null) {
  const id = prefix + '-' + ++nextFeedbackInstance;
  let dialogs: DialogEntry[] = [];
  let sequence = 0;
  const listeners = new Set<() => void>();
  const toasts = new Map<string | number, () => void>();
  const emit = () => listeners.forEach(listener => listener());
  function afterDialogRemoved(entry: DialogEntry) {
    if (!entry.closed) return;
    entry.closed = false;
    (entry.afterClose || entry.options.afterClose)?.();
  }
  function closeDialog(entry: DialogEntry, confirmed: boolean) {
    if (!dialogs.includes(entry)) return;
    dialogs = dialogs.filter(item => item !== entry);
    entry.closed = true;
    emit();
    try { entry.options.callback?.(confirmed); }
    finally {
      try { entry.options.onClose?.(); }
      finally { if (!entry.mounted) afterDialogRemoved(entry); }
    }
  }
  const api: Feedback = {
    toast(option, afterClose) {
      lifetime.assertActive();
      const options: ToastOptions = typeof option === 'string' ? { title: option } : { ...option };
      const type = options.type || 'notice';
      const duration = type === 'loading' || options.duration === 0 ? Infinity
        : options.duration ?? (type === 'error' || type === 'warning' ? 3000 : 1500);
      let toastId: string | number;
      const finish = () => {
        const callback = toasts.get(toastId);
        if (!callback) return;
        toasts.delete(toastId);
        sonner.dismiss(toastId);
        callback();
      };
      const show = type === 'loading' ? sonner.loading : type === 'error' ? sonner.error
        : type === 'success' ? sonner.success : type === 'warning' ? sonner.warning : sonner;
      toastId = show(options.title, { description: options.content, duration, toasterId: id,
        className: 'ca-toast ca-toast-' + type, onDismiss: finish, onAutoClose: finish });
      toasts.set(toastId, afterClose || options.afterClose || (() => {}));
      return finish;
    },
    dialog(options = {}, afterClose) {
      lifetime.assertActive();
      const entry = { id: ++sequence, options: { ...options }, afterClose,
        opener: container()?.ownerDocument.activeElement };
      dialogs = [...dialogs, entry];
      emit();
      const close = () => closeDialog(entry, false);
      return { hide: close, destroy: close };
    },
  };
  return {
    id, api,
    snapshot: () => dialogs,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    closeDialog,
    mounted(entry: DialogEntry) {
      entry.mounted = true;
      return () => { entry.mounted = false; afterDialogRemoved(entry); };
    },
    dispose() {
      // Clear ownership before dismissing, so unmount never invokes business callbacks.
      const ids = [...toasts.keys()];
      toasts.clear();
      ids.forEach(toastId => sonner.dismiss(toastId));
      dialogs = [];
      emit();
    },
  };
}
type FeedbackController = ReturnType<typeof createFeedback>;

function FeedbackDialog({ entry, controller, container, english }: {
  entry: DialogEntry; controller: FeedbackController; container: HTMLElement; english: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const options = entry.options;
  useEffect(() => controller.mounted(entry), [controller, entry]);
  const confirm = (options.type || options.method) === 'confirm';
  async function act(accepted: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await (accepted ? options.onOk?.() : options.onCancel?.());
      if (result !== false) controller.closeDialog(entry, accepted);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { pending.current = false; setBusy(false); }
  }
  return <Dialog.Dialog open onOpenChange={open => { if (!open) void act(false); }}>
    <Dialog.DialogContent container={container} showCloseButton={false}
        overlayClassName="ca-dialog-overlay" className="ca-dialog" aria-busy={busy}
        onEscapeKeyDown={event => { event.preventDefault(); if (options.closeOnEsc !== false) void act(false); }}
        onPointerDownOutside={event => { event.preventDefault(); if (options.closeOnMaskClick) void act(false); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const opener = entry.opener as HTMLElement | undefined;
          if (!controller.snapshot().length && opener?.isConnected && typeof opener.focus === 'function') opener.focus();
        }}>
        <Dialog.DialogTitle className="ca-dialog-title">{options.title || (english ? 'Message' : '提示')}</Dialog.DialogTitle>
        <Dialog.DialogDescription asChild><div className="ca-dialog-content">{options.content}</div></Dialog.DialogDescription>
        {options.closeable !== false && <button type="button" className="ca-dialog-close"
          aria-label={english ? 'Close' : '关闭'} disabled={busy} onClick={() => { void act(false); }}>×</button>}
        {error && <p role="alert" className="ca-feedback-error">{error}</p>}
        <div className="ca-dialog-footer">{options.footer !== undefined ? options.footer : <>
          {confirm && <Button variant="outline" disabled={busy || options.cancelProps?.disabled}
            onClick={() => { void act(false); }}>{options.cancelProps?.children || (english ? 'Cancel' : '取消')}</Button>}
          <Button disabled={busy || options.okProps?.disabled}
            onClick={() => { void act(true); }}>{options.okProps?.children || (english ? 'OK' : '确定')}</Button>
        </>}</div>
      </Dialog.DialogContent>
  </Dialog.Dialog>;
}

export function FeedbackLayer({ controller, container, locale }: {
  controller: FeedbackController; container: HTMLElement | null; locale: string;
}) {
  const dialogs = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const english = !locale.toLowerCase().startsWith('zh');
  return <>
    <Toaster id={controller.id} position="bottom-right" closeButton
      containerAriaLabel={english ? 'Notifications' : '通知'} />
    {container && dialogs[0] && <FeedbackDialog key={dialogs[0].id} entry={dialogs[0]} controller={controller}
      container={container} english={english} />}
  </>;
}
