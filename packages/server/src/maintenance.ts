import { problems } from './problem.js';
import type { BilingualMessage, ProblemError } from './problem.js';

export interface MaintenanceState {
  enabled: boolean;
  until: string | null;
  message?: Partial<BilingualMessage>;
}

/** Bundled default used when the flag was never readable: the module serves traffic. */
export const DEFAULT_MAINTENANCE: MaintenanceState = { enabled: false, until: null };

export const MAINTENANCE_TTL_MS = 30_000;
const DEFAULT_RETRY_AFTER_SEC = 60;
const MAX_RETRY_AFTER_SEC = 3600;
const MAX_MESSAGE_CHARS = 500;

/**
 * Loads the raw maintenance flag for a module, for example the JSON value of the module's row in `admin.flags`.
 * Returns `undefined` when no flag is stored. May return a JSON string or an already-parsed object.
 */
export type MaintenanceSource = (module: string) => Promise<unknown>;

export interface MaintenanceCheckerOptions {
  module: string;
  load: MaintenanceSource;
  ttlMs?: number;
  now?: () => number;
  /** Called when a refresh fails; the last good value (or the default) keeps being served. */
  onError?: (error: unknown) => void;
}

/** Parses `{enabled, until, message_en, message_sv}`, given as a JSON string or an object. */
export function parseMaintenanceValue(raw: unknown): MaintenanceState {
  const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Maintenance flag is not an object');
  const record = value as Record<string, unknown>;
  if (typeof record['enabled'] !== 'boolean') throw new Error('Maintenance flag has no boolean "enabled"');
  const until = typeof record['until'] === 'string' && !Number.isNaN(Date.parse(record['until'])) ? record['until'] : null;
  const message: Partial<BilingualMessage> = {};
  for (const lang of ['en', 'sv'] as const) {
    const text = record[`message_${lang}`];
    if (typeof text === 'string' && text.trim() !== '') message[lang] = text.slice(0, MAX_MESSAGE_CHARS);
  }
  return { enabled: record['enabled'], until, message };
}

/**
 * Reads the server-side maintenance flag with a 30 s in-process cache, so the flag works without a redeploy. On any
 * failure it keeps serving the last good value, else the bundled default.
 */
export class MaintenanceChecker {
  private state: MaintenanceState = DEFAULT_MAINTENANCE;
  private fetchedAt = Number.NEGATIVE_INFINITY;
  private inflight: Promise<void> | undefined;
  private readonly options: MaintenanceCheckerOptions;

  constructor(options: MaintenanceCheckerOptions) {
    this.options = options;
  }

  async get(): Promise<MaintenanceState> {
    const now = (this.options.now ?? Date.now)();
    if (now - this.fetchedAt >= (this.options.ttlMs ?? MAINTENANCE_TTL_MS)) {
      this.inflight ??= this.refresh(now).finally(() => {
        this.inflight = undefined;
      });
      await this.inflight;
    }
    return this.state;
  }

  private async refresh(now: number): Promise<void> {
    // Stamp first so an outage costs one attempt per TTL, not one per request.
    this.fetchedAt = now;
    try {
      const raw = await this.options.load(this.options.module);
      this.state = raw === undefined || raw === null ? DEFAULT_MAINTENANCE : parseMaintenanceValue(raw);
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

/** `GET /v1/health` and the admin plane stay up during maintenance (api.md §2.6). */
export function isMaintenanceExempt(method: string, path: string): boolean {
  const normalised = path.replace(/^\/api(?=\/)/, '');
  if (method.toUpperCase() === 'GET' && /(^|\/)v1\/health\/?$/.test(normalised)) return true;
  return normalised === '/admin' || normalised.startsWith('/admin/');
}

export function retryAfterFromUntil(until: string | null, nowMs: number): number {
  if (until === null) return DEFAULT_RETRY_AFTER_SEC;
  const seconds = Math.ceil((Date.parse(until) - nowMs) / 1000);
  if (!Number.isFinite(seconds) || seconds < 1) return DEFAULT_RETRY_AFTER_SEC;
  return Math.min(seconds, MAX_RETRY_AFTER_SEC);
}

/** Returns the 503 MAINTENANCE problem when the module is in maintenance and the route is not exempt. */
export async function checkMaintenance(
  checker: MaintenanceChecker,
  module: string,
  method: string,
  path: string,
  nowMs: number = Date.now(),
): Promise<ProblemError | undefined> {
  if (isMaintenanceExempt(method, path)) return undefined;
  const state = await checker.get();
  if (!state.enabled) return undefined;
  const defaults = problems.maintenance({ module }).bilingual;
  return problems.maintenance(
    { module, until: state.until, retryAfterSec: retryAfterFromUntil(state.until, nowMs) },
    { message: { en: state.message?.en ?? defaults.en, sv: state.message?.sv ?? defaults.sv } },
  );
}
