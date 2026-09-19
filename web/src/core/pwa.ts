/// <reference types="vite/client" />

// Development stays uncached, so HMR and engine rebuilds remain visible.
export async function registerPwa(): Promise<void> {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' });
  } catch (error) {
    // The online editor still works when offline storage is unavailable.
    console.warn('Offline installation is unavailable.', error);
  }
}
