import type { MaintenanceSource } from '../maintenance.js';

export interface PostgrestMaintenanceOptions {
  /** Supabase project URL. Without it (and the key) the source reports "no flag" and traffic is served. */
  url?: string | undefined;
  anonKey?: string | undefined;
  timeoutMs?: number | undefined;
  fetch?: typeof fetch | undefined;
}

const DEFAULT_TIMEOUT_MS = 1500;

/**
 * Reads a module's row of `admin.maintenance` (api.md §2.6) through PostgREST with the anon key, so the request path
 * never holds the service-role key. Throws on transport or HTTP errors: `MaintenanceChecker` then keeps the last
 * good value.
 */
export function postgrestMaintenanceSource(options: PostgrestMaintenanceOptions): MaintenanceSource {
  const { url, anonKey } = options;
  if (!url || !anonKey) return () => Promise.resolve(undefined);
  const doFetch = options.fetch ?? fetch;
  const base = url.replace(/\/+$/, '');
  return async (module) => {
    const query = `module=eq.${encodeURIComponent(module)}&select=enabled,until,message_en,message_sv&limit=1`;
    const response = await doFetch(`${base}/rest/v1/maintenance?${query}`, {
      headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, 'accept-profile': 'admin', accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`maintenance lookup failed with HTTP ${response.status}`);
    const rows: unknown = await response.json();
    return Array.isArray(rows) ? rows[0] : undefined;
  };
}
