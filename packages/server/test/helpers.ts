import type { HttpResult } from '../src/http.js';
import type { IdempotencyRecord, IdempotencyStore } from '../src/idempotency.js';

/** In-memory idempotency store with the same atomic-claim semantics a Postgres table gives. */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  readonly records = new Map<string, IdempotencyRecord>();

  claim(scopedKey: string, record: IdempotencyRecord, nowMs: number): Promise<IdempotencyRecord | undefined> {
    const existing = this.records.get(scopedKey);
    if (existing && existing.expiresAt > nowMs) return Promise.resolve(existing);
    this.records.set(scopedKey, record);
    return Promise.resolve(undefined);
  }

  complete(scopedKey: string, result: HttpResult, expiresAt: number): Promise<void> {
    const existing = this.records.get(scopedKey);
    this.records.set(scopedKey, { status: 'completed', bodyHash: existing?.bodyHash ?? '', expiresAt, result });
    return Promise.resolve();
  }

  release(scopedKey: string): Promise<void> {
    this.records.delete(scopedKey);
    return Promise.resolve();
  }
}
