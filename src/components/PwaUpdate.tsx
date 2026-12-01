import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export function usePwaUpdate(canReload: boolean) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [applying, setApplying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadReady, setReloadReady] = useState(false);
  const accepted = useRef<ServiceWorker | null>(null);
  const reloadTimeout = useRef<number>();
  const safeToReload = useRef(false);
  useLayoutEffect(() => {
    safeToReload.current = canReload;
  }, [canReload]);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    const workers = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    let disposed = false;
    let registering = false;

    const sync = () => {
      setWaiting(workers.controller ? registration?.waiting ?? null : null);
    };
    const watchInstall = () => {
      installing?.removeEventListener('statechange', sync);
      installing = registration?.installing ?? null;
      installing?.addEventListener('statechange', sync);
      sync();
    };
    const onControllerChange = () => {
      // 只有按過更新的分頁會重載。另一個分頁正在作答時可以繼續。
      if (accepted.current && workers.controller === accepted.current) {
        accepted.current = null;
        window.clearTimeout(reloadTimeout.current);
        setApplying(false);
        if (safeToReload.current) window.location.reload();
        else setReloadReady(true);
      }
      sync();
    };
    const check = async () => {
      if (document.visibilityState !== 'visible' || registering) return;
      if (registration) {
        await registration.update().catch(() => {});
        return;
      }
      registering = true;
      try {
        const reg = await workers.register('/sw.js', { updateViaCache: 'none' });
        if (disposed) return;
        registration = reg;
        reg.addEventListener('updatefound', watchInstall);
        watchInstall();
        if (reg.active) await reg.update().catch(() => {});
      } catch {
        // 網路恢復或視窗再次顯示時重試。
      } finally {
        registering = false;
      }
    };

    workers.addEventListener('controllerchange', onControllerChange);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    const interval = window.setInterval(check, 60 * 60 * 1000);
    void check();

    return () => {
      disposed = true;
      registration?.removeEventListener('updatefound', watchInstall);
      installing?.removeEventListener('statechange', sync);
      workers.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
      window.clearInterval(interval);
      window.clearTimeout(reloadTimeout.current);
    };
  }, []);

  if (!canReload || (!waiting && !reloadReady)) return null;

  const apply = () => {
    if (reloadReady) {
      window.location.reload();
      return;
    }
    if (!waiting || applying) return;
    accepted.current = waiting;
    setApplying(true);
    setFailed(false);
    reloadTimeout.current = window.setTimeout(() => {
      setApplying(false);
      setFailed(true);
    }, 8000);
    waiting.postMessage({ type: 'SKIP_WAITING' });
  };
  return { applying, failed, apply };
}

export function PwaUpdate({ applying, failed, apply }: NonNullable<ReturnType<typeof usePwaUpdate>>) {
  return (
    <aside className="pwa-update mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-theme-border bg-card p-2 pl-3">
      <span role="status">{applying ? '更新中…' : failed ? '請再試一次' : '有新版本'}</span>
      <button type="button" disabled={applying} onClick={apply}
        className="min-h-[44px] rounded-lg bg-accent px-3 font-bold text-accent-fg">
        立即更新
      </button>
    </aside>
  );
}
