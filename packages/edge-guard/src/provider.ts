import type { OriginSecrets } from './compare.js';

export const DEFAULT_SECRET_TTL_MS = 60_000;
export const DEFAULT_REFRESH_COOLDOWN_MS = 10_000;
/** A shorter secret cannot be a random 256-bit token, so it is treated as misconfiguration. */
export const MIN_SECRET_LENGTH = 32;

type SecretVersionStage = 'AWSCURRENT' | 'AWSPREVIOUS';

export type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

export interface OriginSecretProviderOptions {
  /** Secrets Manager secret holding the raw origin secret (`edge/origin-verify`, README §14.2). Defaults to `QMATH_ORIGIN_SECRET_ID`. */
  secretId?: string | undefined;
  ttlMs?: number;
  /** Minimum gap between forced refreshes, which bounds the cost of a flood of wrong secrets. */
  refreshCooldownMs?: number;
  timeoutMs?: number;
  fetchFn?: FetchFn;
  now?: () => number;
}

/**
 * Reads the origin secret through the Parameters and Secrets Lambda extension: `AWSCURRENT` and `AWSPREVIOUS` give the
 * dual-value accept window of the 90-day rotation (ADR-0003). Results are cached in process.
 */
export class OriginSecretProvider {
  private cached: OriginSecrets | undefined;
  private loadedAt = Number.NEGATIVE_INFINITY;
  private inflight: Promise<OriginSecrets> | undefined;
  private readonly options: OriginSecretProviderOptions;

  constructor(options: OriginSecretProviderOptions = {}) {
    this.options = options;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Cached secrets, refreshed after the TTL. Throws when nothing valid can be loaded: callers must fail closed. */
  async get(): Promise<OriginSecrets> {
    if (this.cached && this.now() - this.loadedAt < (this.options.ttlMs ?? DEFAULT_SECRET_TTL_MS)) return this.cached;
    return this.load();
  }

  /**
   * Called after a mismatch: a rotation may have replaced the secrets since the last load. Reloads at most once per
   * cooldown, otherwise returns the cached value.
   */
  async refreshIfStale(): Promise<OriginSecrets> {
    const cooldown = this.options.refreshCooldownMs ?? DEFAULT_REFRESH_COOLDOWN_MS;
    if (this.cached && this.now() - this.loadedAt < cooldown) return this.cached;
    return this.load();
  }

  private load(): Promise<OriginSecrets> {
    this.inflight ??= this.fetchSecrets()
      .then((secrets) => {
        this.cached = secrets;
        this.loadedAt = this.now();
        return secrets;
      })
      .finally(() => {
        this.inflight = undefined;
      });
    return this.inflight;
  }

  private async fetchSecrets(): Promise<OriginSecrets> {
    const secretId = this.options.secretId ?? process.env['QMATH_ORIGIN_SECRET_ID'];
    if (!secretId) throw new Error('Origin secret id is not configured');
    const [current, previous] = await Promise.all([
      this.fetchStage(secretId, 'AWSCURRENT').then((value) => {
        if (value === undefined) throw new Error('Origin secret has no current value');
        return value;
      }),
      this.fetchStage(secretId, 'AWSPREVIOUS').catch(() => undefined),
    ]);
    return previous === undefined ? { current } : { current, previous };
  }

  private async fetchStage(secretId: string, stage: SecretVersionStage): Promise<string | undefined> {
    const port = process.env['PARAMETERS_SECRETS_EXTENSION_HTTP_PORT'] ?? '2773';
    const url =
      `http://localhost:${port}/secretsmanager/get?secretId=${encodeURIComponent(secretId)}` +
      `&versionStage=${stage}`;
    const fetchFn = this.options.fetchFn ?? (fetch as unknown as FetchFn);
    const response = await fetchFn(url, {
      headers: { 'X-Aws-Parameters-Secrets-Token': process.env['AWS_SESSION_TOKEN'] ?? '' },
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 1000),
    });
    if (!response.ok) throw new Error(`Secrets extension returned a non-2xx status for ${stage}`);
    const body = (await response.json()) as { SecretString?: unknown };
    const value = body.SecretString;
    if (typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) {
      throw new Error(`Origin secret (${stage}) is missing or too short`);
    }
    return value;
  }
}
