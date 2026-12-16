/// <reference types="vite/client" />

export type UpdateStatus = 'ready' | 'other-windows' | 'reloading';

// Development stays uncached, so HMR and engine rebuilds remain visible.
export async function registerPwa(onUpdate: (status: UpdateStatus) => void, signal: AbortSignal): Promise<void> {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  try {
    const registration = await workers.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' });
    if (signal.aborted) return;

    // Registration may already have a complete download, or one in progress.
    const watch = () => {
      if (registration.waiting && registration.active) onUpdate('ready');
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed' && registration.active) onUpdate('ready');
      }, { signal });
    };
    registration.addEventListener('updatefound', watch, { signal });
    watch();

    const check = () => {
      if (!document.hidden && navigator.onLine) void registration.update().catch(() => {
        // A failed download leaves the current release available offline.
      });
    };
    document.addEventListener('visibilitychange', check, { signal });
    window.addEventListener('online', check, { signal });
    const timer = window.setInterval(check, 60 * 60 * 1000);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  } catch (error) {
    // The online editor still works when offline storage is unavailable.
    console.warn('Offline installation is unavailable.', error);
  }
}

export async function reloadPwa(onUpdate: (status: UpdateStatus) => void) {
  const workers = navigator.serviceWorker;
  const { waiting } = await workers.ready;
  if (!waiting) return window.location.reload();

  onUpdate('reloading');
  const controller = new AbortController();
  const { signal } = controller;
  workers.addEventListener('controllerchange', () => {
    controller.abort();
    window.location.reload();
  }, { signal });
  workers.addEventListener('message', event => {
    if (event.source === waiting && event.data === 'OTHER_WINDOWS') {
      controller.abort();
      onUpdate('other-windows');
    }
  }, { signal });
  waiting.postMessage('APPLY_UPDATE');
}
