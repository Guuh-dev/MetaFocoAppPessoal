import { useEffect, useRef, useState } from 'react';

/** A waiting worker takes over only after every tab controlled by the old worker closes. */
export function PwaUpdateNotice() {
  const [waiting, setWaiting] = useState(false);
  const dismissedWorker = useRef<ServiceWorker | null>(null);
  const waitingWorker = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let cancelled = false;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    const check = () => {
      if (cancelled || !registration) return;
      const candidate = registration.waiting;
      waitingWorker.current = candidate;
      if (candidate !== dismissedWorker.current) dismissedWorker.current = null;
      setWaiting(Boolean(candidate && navigator.serviceWorker.controller && candidate !== dismissedWorker.current));
    };
    const observeInstalling = () => {
      installing?.removeEventListener('statechange', check);
      installing = registration?.installing ?? null;
      installing?.addEventListener('statechange', check);
      check();
    };
    void navigator.serviceWorker.ready.then((ready) => {
      if (cancelled) return;
      registration = ready;
      ready.addEventListener('updatefound', observeInstalling);
      navigator.serviceWorker.addEventListener('controllerchange', check);
      observeInstalling();
    });
    // Covers an update installed by another tab before this tab sees updatefound.
    const interval = window.setInterval(check, 1_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      registration?.removeEventListener('updatefound', observeInstalling);
      navigator.serviceWorker.removeEventListener('controllerchange', check);
      installing?.removeEventListener('statechange', check);
    };
  }, []);

  if (!waiting) return null;
  return (
    <div data-testid="pwa-update-notice" role="status" aria-live="polite" className="fixed left-3 right-3 top-3 z-[1000] mx-auto max-w-xl rounded-2xl border px-4 py-3 shadow-xl" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--accent)', color: 'var(--text-primary)' }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Atualização disponível</p>
          <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Feche todas as abas do META e abra o aplicativo novamente para concluir a atualização. Seus dados locais permanecerão salvos.
          </p>
        </div>
        <button type="button" className="rounded-full px-2 py-1 text-sm" aria-label="Fechar aviso de atualização" onClick={() => { dismissedWorker.current = waitingWorker.current; setWaiting(false); }}>×</button>
      </div>
    </div>
  );
}
