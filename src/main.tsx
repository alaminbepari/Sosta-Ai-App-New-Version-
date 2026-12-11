import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadingForSwUpdate = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadingForSwUpdate) return;
      try {
        const lastReload = Number(window.sessionStorage.getItem('sostaai_sw_reloaded_at') || '0');
        if (Date.now() - lastReload < 10_000) return;
        window.sessionStorage.setItem('sostaai_sw_reloaded_at', String(Date.now()));
      } catch {
        // ignore sessionStorage restrictions
      }
      reloadingForSwUpdate = true;
      window.location.reload();
    });

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        void updateSW(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        let lastCheckAt = Date.now();
        const checkUpdate = () => {
          const now = Date.now();
          if (now - lastCheckAt < 15_000) return;
          lastCheckAt = now;
          void registration.update().catch(() => {});
        };
        void registration.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkUpdate();
          }
        });
        window.addEventListener('focus', checkUpdate);
        window.setInterval(() => {
          void registration.update().catch(() => {});
        }, 5 * 60 * 1000);
      },
    });
  } else {
    void navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const reg of regs) {
        void reg.unregister();
      }
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
