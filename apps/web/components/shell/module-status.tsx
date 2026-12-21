'use client';

import type { ModuleKey } from '@qmath/modules';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLIENT_CONFIG_URL, isAvailable, isOff, parseClientConfig, type ModuleStatuses } from './client-config';

/** `settled`: the config answered, failed or timed out. Outside a provider nothing is gated. */
export const ModuleStatusContext = createContext<{ statuses: ModuleStatuses; settled: boolean }>({ statuses: {}, settled: true });

export const CONFIG_TIMEOUT_MS = 5_000;

/** Flagged off for the free launch: only these wait for the config, everything else renders at once. */
export const LAUNCH_SWITCHED = new Set<ModuleKey>(['tutor', 'billing']);

/**
 * Fetches client.json and calls `settle` once: with the parsed statuses, or undefined when it failed or took longer
 * than CONFIG_TIMEOUT_MS (fail-open). Returns the cleanup; after it (an unmount, StrictMode's double effect) nothing
 * settles.
 */
export function watchClientConfig(fetchImpl: typeof fetch, settle: (statuses: ModuleStatuses | undefined) => void): () => void {
  let live = true;
  const controller = new AbortController();
  const finish = (statuses: ModuleStatuses | undefined) => {
    if (live) settle(statuses);
    live = false;
  };
  const timer = setTimeout(() => (finish(undefined), controller.abort()), CONFIG_TIMEOUT_MS);
  fetchImpl(CLIENT_CONFIG_URL, { signal: controller.signal })
    .then((response) => (response.ok ? response.json() : undefined))
    .then((body: unknown) => (body === undefined ? undefined : parseClientConfig(body)))
    .catch(() => undefined)
    .then(finish)
    .finally(() => clearTimeout(timer));
  return () => {
    live = false;
    clearTimeout(timer);
    controller.abort();
  };
}

/**
 * Fetches the client config once per page load, after hydration, so nothing in the shell waits on it: pages render
 * with every backend down and only learn of maintenance when the config answers. A failed or slow fetch keeps every
 * module available. Entry points to a module wait for `settled`, so a module flagged off never flashes. The response
 * is cached 60 s by the CDN (api.md §2.8).
 */
export function ModuleStatusProvider({ children, initial = {} }: { children: ReactNode; initial?: ModuleStatuses }) {
  const [state, setState] = useState({ statuses: initial, settled: false });
  useEffect(() => watchClientConfig(fetch, (statuses) => setState((s) => ({ statuses: statuses ?? s.statuses, settled: true }))), []);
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

/** Whether the nav lists `module`: not when flagged off, and a launch-switched module only once the config settles. */
export function useListed(): (module: ModuleKey) => boolean {
  const { statuses, settled } = useContext(ModuleStatusContext);
  return (module) => !isOff(statuses, module) && (settled || !LAUNCH_SWITCHED.has(module));
}

/** With billing off (free launch) nothing is for sale: "part of Premium" becomes "not available yet". */
export function useSaleMessages<T extends { premiumRequired: string; unavailable: string }>(m: T): T {
  const billing = useShown('billing');
  return useMemo(() => (billing ? m : { ...m, premiumRequired: m.unavailable }), [billing, m]);
}
