import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerSW } from 'virtual:pwa-register';

// Register PWA service worker with auto-update
if ('serviceWorker' in navigator) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      // Automatically activate new service worker and reload assets
      updateSW(true);
    },
    onRegisteredSW(_swScriptUrl, registration) {
      if (registration) {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {});
          }
        });
        setInterval(() => {
          registration.update().catch(() => {});
        }, 15 * 60 * 1000);
      }
    },
  });
}

const CHUNK_RELOAD_KEY = 'faisaa:chunk-reload';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

// Recover gracefully if a stale index.html requests a hashed chunk removed by a new deployment
window.addEventListener('vite:preloadError', (event) => {
  try {
    const now = Date.now();
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (now - lastReload < CHUNK_RELOAD_COOLDOWN_MS) {
      return;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    event.preventDefault();
    window.location.reload();
  } catch {
    // Fallback if sessionStorage is unavailable (e.g., restricted privacy contexts)
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
