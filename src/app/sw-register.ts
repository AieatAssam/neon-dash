/**
 * Registers the offline service worker (built by the `neon-sw` plugin in
 * vite.config.js from src/app/sw-template.js). Production builds only: the dev
 * server never caches anything.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  const go = () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => { /* offline support is optional */ });
  };
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}
