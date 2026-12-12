import type { ModuleKey } from '@qmath/modules';
import type { Locale } from '../../i18n/config';
import { SECTIONS } from './sections';

export interface ModuleStatus {
  available: boolean;
  /** The admin's bilingual maintenance message, when one was set. */
  message?: Record<Locale, string>;
}

export type ModuleStatuses = Partial<Record<ModuleKey, ModuleStatus>>;

export const CLIENT_CONFIG_URL = '/api/config/client.json';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function bilingual(v: unknown): Record<Locale, string> | undefined {
  return isRecord(v) && typeof v['en'] === 'string' && typeof v['sv'] === 'string' ? { en: v['en'], sv: v['sv'] } : undefined;
}

/**
 * Reads `/api/config/client.json` (README §4.5): `{ modules: { <module>: { enabled?, maintenance?, message? } },
 * tutor?: { available } }`. A module is unavailable when it is flagged off or in maintenance. Anything missing or
 * malformed counts as available: the shell never hides a module because the config could not be read.
 */
export function parseClientConfig(body: unknown): ModuleStatuses {
  const statuses: ModuleStatuses = {};
  const modules = isRecord(body) && isRecord(body['modules']) ? body['modules'] : {};
  // Only the modules the shell gates; a type-only import keeps @qmath/modules (and pg) out of the client bundle.
  for (const { module } of SECTIONS) {
    const entry = modules[module];
    if (!isRecord(entry)) continue;
    const available = entry['enabled'] !== false && entry['maintenance'] !== true;
    const message = bilingual(entry['message']);
    statuses[module] = message === undefined ? { available } : { available, message };
  }
  const tutor = isRecord(body) && isRecord(body['tutor']) ? body['tutor'] : undefined;
  if (tutor?.['available'] === false) statuses.tutor = { ...statuses.tutor, available: false };
  return statuses;
}

export function isAvailable(statuses: ModuleStatuses, module: ModuleKey): boolean {
  return statuses[module]?.available !== false;
}

/** The text a module's maintenance state shows: the admin's message in the page locale, else the shell default. */
export function maintenanceMessage(statuses: ModuleStatuses, module: ModuleKey, locale: Locale, fallback: string): string {
  return statuses[module]?.message?.[locale] ?? fallback;
}
