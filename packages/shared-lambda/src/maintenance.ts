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

export type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

export interface MaintenanceCheckerOptions {
  module: string;
  /** Deployment environment (`dev`, `prod`, ...). Defaults to `QMATH_ENV`. */
  env?: string | undefined;
  ttlMs?: number;
  timeoutMs?: number;
  fetchFn?: FetchFn;
  now?: () => number;
  /** Called when a refresh fails; the last good value (or the default) keeps being served. */
  onError?: (error: unknown) => void;
}

/** Parses `{enabled, until, message_en, message_sv}` as stored in `/qmath/{env}/maintenance/{module}`. */
export function parseMaintenanceValue(raw: string): MaintenanceState {
  const value: unknown = JSON.parse(raw);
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
 * Reads the server-side maintenance flag through the Parameters and Secrets Lambda extension (README §4.5, ADR-0030)
 * with a 30 s in-process cache. On any failure it keeps serving the last good value, else the bundled default.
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
    const env = this.options.env ?? process.env['QMATH_ENV'];
    if (!env) return;
    try {
      const name = `/qmath/${env}/maintenance/${this.options.module}`;
      const port = process.env['PARAMETERS_SECRETS_EXTENSION_HTTP_PORT'] ?? '2773';
      const url = `http://localhost:${port}/systemsmanager/parameters/get?name=${encodeURIComponent(name)}`;
      const fetchFn = this.options.fetchFn ?? (fetch as unknown as FetchFn);
      const response = await fetchFn(url, {
        headers: { 'X-Aws-Parameters-Secrets-Token': process.env['AWS_SESSION_TOKEN'] ?? '' },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 1000),
      });
      if (!response.ok) throw new Error('Parameters extension returned a non-2xx status');
      const body = (await response.json()) as { Parameter?: { Value?: unknown } };
      const raw = body.Parameter?.Value;
      if (typeof raw !== 'string') throw new Error('Parameters extension response has no Parameter.Value');
      this.state = parseMaintenanceValue(raw);
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

/** `GET /v1/health` and the admin plane stay up during maintenance (api.md §2.6). */
export function isMaintenanceExempt(method: string, path: string): boolean {
  if (method.toUpperCase() === 'GET' && /(^|\/)v1\/health\/?$/.test(path)) return true;
  return path === '/admin' || path.startsWith('/admin/');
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
