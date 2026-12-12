'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CLIENT_CONFIG_URL, parseClientConfig, type ModuleStatuses } from './client-config';

const ModuleStatusContext = createContext<ModuleStatuses>({});

/**
 * Fetches the client config once per page load, after hydration, so nothing in the shell waits on it: pages render
 * with every backend down and only learn of maintenance when the config answers. A failed fetch keeps every module
 * available. The response is cached 60 s by the CDN (api.md §2.8).
 */
export function ModuleStatusProvider({ children, initial = {} }: { children: ReactNode; initial?: ModuleStatuses }) {
  const [statuses, setStatuses] = useState(initial);
  useEffect(() => {
    const controller = new AbortController();
    fetch(CLIENT_CONFIG_URL, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((body: unknown) => {
        if (body !== undefined) setStatuses(parseClientConfig(body));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return <ModuleStatusContext value={statuses}>{children}</ModuleStatusContext>;
}

export function useModuleStatuses(): ModuleStatuses {
  return useContext(ModuleStatusContext);
}
