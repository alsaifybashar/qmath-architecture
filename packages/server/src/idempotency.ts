import { createHash } from 'node:crypto';
import type { HttpResult } from './http.js';
import { ULID_PATTERN } from './ulid.js';
import { problems } from './problem.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const DEFAULT_IDEMPOTENCY_TTL_SEC = 24 * 60 * 60;
/** Stripe operations keep keys for 30 days (api.md §2.5). */
export const STRIPE_IDEMPOTENCY_TTL_SEC = 30 * 24 * 60 * 60;
/**
 * How long an in-progress claim holds its key: longer than the longest route `maxDuration` (300 s), so a running request
 * keeps it, while one that died without releasing it (timeout, crash, failed release) frees it for a same-key retry.
 */
export const IDEMPOTENCY_LEASE_MS = 10 * 60 * 1000;

const MAX_KEY_LENGTH = 64;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads and validates `Idempotency-Key` (UUID or ULID, at most 64 chars). */
export function readIdempotencyKey(headers: Record<string, string>, required: boolean): string | undefined {
  const key = headers[IDEMPOTENCY_HEADER];
  if (key === undefined) {
    if (required) {
      throw problems.validationFailed([{ path: 'Idempotency-Key', message: 'Header is required on this route' }]);
    }
    return undefined;
  }
  if (key.length > MAX_KEY_LENGTH || !(UUID_PATTERN.test(key) || ULID_PATTERN.test(key))) {
    throw problems.validationFailed([{ path: 'Idempotency-Key', message: 'Must be a UUID or ULID of at most 64 characters' }]);
  }
  return key;
}

/** SHA-256 of the raw request body, used to detect a reused key with a different body. */
export function hashBody(raw: string | null | undefined): string {
  return createHash('sha256')
    .update(raw ?? '')
    .digest('hex');
}

export interface IdempotencyRecord {
  status: 'in_progress' | 'completed';
  bodyHash: string;
  /** Epoch milliseconds after which the record is ignored and may be replaced. */
  expiresAt: number;
  result?: HttpResult;
}

/**
 * Storage for idempotency records, for example a Postgres table keyed on `scoped_key` that the module owns.
 * `claim` must be atomic (`INSERT ... ON CONFLICT DO NOTHING`, or replace only an expired row).
 */
export interface IdempotencyStore {
  /** Inserts `record` unless an unexpired record exists. Returns the existing record, or `undefined` when inserted. */
  claim(scopedKey: string, record: IdempotencyRecord, nowMs: number): Promise<IdempotencyRecord | undefined>;
  complete(scopedKey: string, result: HttpResult, expiresAt: number): Promise<void>;
  /** Deletes an in-progress record after a failure, so the client can retry with the same key. */
  release(scopedKey: string): Promise<void>;
}

export interface IdempotencyRunnerOptions {
  store: IdempotencyStore;
  expiresAfterSeconds?: number;
  now?: () => number;
}

export interface IdempotentCall {
  /** Caller-scoped identity so two users sending the same key never share a record. */
  scope: string;
  key: string;
  bodyHash: string;
}

export type IdempotencyRunner = (call: IdempotentCall, fn: () => Promise<HttpResult>) => Promise<HttpResult>;

/**
 * Wraps a handler body. A replay with the same key and body returns the stored result until the TTL ends; the same key
 * with a different body is `409 IDEMPOTENCY_KEY_REUSED`; a concurrent duplicate is `409 CONFLICT` for up to the lease.
 * Failed attempts are not stored.
 */
export function createIdempotencyRunner(options: IdempotencyRunnerOptions): IdempotencyRunner {
  const ttlMs = (options.expiresAfterSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SEC) * 1000;
  const now = options.now ?? Date.now;

  return async (call, fn) => {
    const scopedKey = `${call.scope}#${call.key}`;
    const started = now();
    const existing = await options.store.claim(
      scopedKey,
      { status: 'in_progress', bodyHash: call.bodyHash, expiresAt: started + Math.min(ttlMs, IDEMPOTENCY_LEASE_MS) },
      started,
    );
    if (existing) {
      if (existing.bodyHash !== call.bodyHash) throw problems.idempotencyKeyReused();
      if (existing.status === 'completed' && existing.result) return existing.result;
      throw problems.conflict({ detail: 'A request with this Idempotency-Key is already in progress' });
    }
    let result: HttpResult;
    try {
      result = await fn();
    } catch (error) {
      await options.store.release(scopedKey);
      throw error;
    }
    await options.store.complete(scopedKey, result, now() + ttlMs);
    return result;
  };
}
