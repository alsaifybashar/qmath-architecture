'use client';

import type { ModuleKey } from '@qmath/modules';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CLIENT_CONFIG_URL, isAvailable, isOff, parseClientConfig, type ModuleStatuses } from './client-config';

/** `settled`: the config answered, failed or timed out. Outside a provider nothing is gated. */
export const ModuleStatusContext = createContext<{ statuses: ModuleStatuses; settled: boolean }>({ statuses: {}, settled: true });

const CONFIG_TIMEOUT_MS = 5_000;

/**
 * Fetches the client config once per page load, after hydration, so nothing in the shell waits on it: pages render
 * with every backend down and only learn of maintenance when the config answers. A failed or slow fetch keeps every
 * module available. Entry points to a module wait for `settled`, so a module flagged off never flashes. The response
 * is cached 60 s by the CDN (api.md §2.8).
 */
export function ModuleStatusProvider({ children, initial = {} }: { children: ReactNode; initial?: ModuleStatuses }) {
  const [state, setState] = useState({ statuses: initial, settled: false });
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS);
    fetch(CLIENT_CONFIG_URL, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((body: unknown) => setState((s) => ({ statuses: body === undefined ? s.statuses : parseClientConfig(body), settled: true })))
      .catch(() => setState((s) => ({ ...s, settled: true })))
      .finally(() => clearTimeout(timer));
    return () => controller.abort();
  }, []);
  return <ModuleStatusContext value={state}>{children}</ModuleStatusContext>;
}

export function useModuleStatuses(): ModuleStatuses {
  return useContext(ModuleStatusContext).statuses;
}

export function useConfigSettled(): boolean {
  return useContext(ModuleStatusContext).settled;
}

/** Whether to render an entry point into `module` (a link, a badge, an upsell): only once the config has settled. */
export function useShown(module: ModuleKey): boolean {
  const { statuses, settled } = useContext(ModuleStatusContext);
  return settled && isAvailable(statuses, module);
}

/** Whether the nav lists `module`: hidden until the config settles, then unless it is flagged off. */
export function useListed(): (module: ModuleKey) => boolean {
  const { statuses, settled } = useContext(ModuleStatusContext);
  return (module) => settled && !isOff(statuses, module);
}

/** With billing off (free launch) nothing is for sale: "part of Premium" becomes "not available yet". */
export function useSaleMessages<T extends { premiumRequired: string; unavailable: string }>(m: T): T {
  return useShown('billing') ? m : { ...m, premiumRequired: m.unavailable };
}
