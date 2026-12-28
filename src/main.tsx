import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PwaUpdateNotice } from './components/PwaUpdateNotice.tsx';
import { initNativeBridge } from './services/nativeBridge.ts';
import './index.css';

if (Capacitor.isNativePlatform()) {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      .catch(() => undefined);
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    window.caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('workbox-')).map((key) => window.caches.delete(key))))
      .catch(() => undefined);
  }

  void initNativeBridge();
} else {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    {!Capacitor.isNativePlatform() && <PwaUpdateNotice />}
    <App />
  </ErrorBoundary>,
);
