'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { getConsent, subscribe } from '../features/consent/consent';
import { collectDeviceSignals } from './device';
import { createTracker, sendBatch } from './tracker';

const FLUSH_MS = 20_000;

function sessionId(): string {
  try {
    const existing = sessionStorage.getItem('qm:sid');
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem('qm:sid', id);
    return id;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/** Mounts the tracker for the page: page views, one device-signal event per session, a flush every 20 s and on hide. */
export function Tracking() {
  const pathname = usePathname();
  const tracker = useRef<ReturnType<typeof createTracker>>(undefined);

  useEffect(() => {
    const t = createTracker({ consent: () => getConsent(), send: (body) => sendBatch(body), sessionId: sessionId() });
    tracker.current = t;
    let deviceSent = false;
    const sendDevice = () => {
      if (deviceSent || getConsent()?.deviceSignals !== true) return;
      deviceSent = true;
      void collectDeviceSignals().then((device) => t.track('device.signals', 'deviceSignals', {}, { device }));
    };
    sendDevice();
    const unsubscribe = subscribe(() => {
      t.applyConsent();
      sendDevice();
    });
    const timer = setInterval(() => void t.flush(), FLUSH_MS);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void t.flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      unsubscribe();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      void t.flush();
    };
  }, []);

  useEffect(() => {
    tracker.current?.track('page.view', 'analytics', { path: pathname });
  }, [pathname]);

  return null;
}
