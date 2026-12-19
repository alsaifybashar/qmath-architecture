import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_IDEMPOTENCY_TTL_SEC,
  IDEMPOTENCY_LEASE_MS,
  STRIPE_IDEMPOTENCY_TTL_SEC,
  createIdempotencyRunner,
  hashBody,
  readIdempotencyKey,
} from '../src/idempotency.js';
import type { HttpResult } from '../src/http.js';
import { ProblemError } from '../src/problem.js';
import { InMemoryIdempotencyStore } from './helpers.js';

const KEY = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ULID = '01JF0000000000000000000000';

function problemOf(error: unknown): ProblemError {
  if (error instanceof ProblemError) return error;
  throw error;
}

describe('readIdempotencyKey', () => {
  it('accepts a UUID or a ULID', () => {
    expect(readIdempotencyKey({ 'idempotency-key': KEY }, true)).toBe(KEY);
    expect(readIdempotencyKey({ 'idempotency-key': ULID }, true)).toBe(ULID);
  });

  it('returns undefined when optional and absent', () => {
    expect(readIdempotencyKey({}, false)).toBeUndefined();
  });

  it('rejects a missing key on mandatory routes', () => {
    try {
      readIdempotencyKey({}, true);
      expect.unreachable();
    } catch (error) {
      expect(problemOf(error).code).toBe('VALIDATION_FAILED');
    }
  });

  it.each(['short', 'x'.repeat(65), `${KEY}0`, 'not a uuid or ulid at all!!'])('rejects %s', (key) => {
    expect(() => readIdempotencyKey({ 'idempotency-key': key }, false)).toThrow(ProblemError);
  });
});

describe('hashBody', () => {
  it('is stable and body-sensitive', () => {
    const a = hashBody('{"a":1}');
    expect(a).toBe(hashBody('{"a":1}'));
    expect(a).not.toBe(hashBody('{"a":2}'));
    expect(hashBody(undefined)).toBe(hashBody(''));
  });
});

describe('createIdempotencyRunner', () => {
  let store: InMemoryIdempotencyStore;
  const result: HttpResult = { status: 201, body: { id: 'exam-1' } };
  const call = (overrides: Partial<{ scope: string; key: string; bodyHash: string }> = {}) => ({
    scope: 'user-1#POST /exams/v1/exams',
    key: KEY,
    bodyHash: 'h1',
    ...overrides,
  });

  beforeEach(() => {
    store = new InMemoryIdempotencyStore();
  });

  it('runs once and replays the original response for the same key and body', async () => {
    const run = createIdempotencyRunner({ store });
    const fn = vi.fn(() => Promise.resolve(result));
    expect(await run(call(), fn)).toEqual(result);
    expect(await run(call(), fn)).toEqual(result);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('answers 409 IDEMPOTENCY_KEY_REUSED for the same key with a different body', async () => {
    const run = createIdempotencyRunner({ store });
    await run(call(), () => Promise.resolve(result));
    const fn = vi.fn(() => Promise.resolve(result));
    const error = await run(call({ bodyHash: 'h2' }), fn).catch(problemOf);
    expect(error).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', status: 409 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not share records between callers using the same key', async () => {
    const run = createIdempotencyRunner({ store });
    const fn = vi.fn(() => Promise.resolve(result));
    await run(call({ scope: 'user-1#POST /x' }), fn);
    await run(call({ scope: 'user-2#POST /x' }), fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('answers 409 CONFLICT while a request with the same key is still running', async () => {
    const run = createIdempotencyRunner({ store });
    let release: (r: HttpResult) => void = () => undefined;
    const slow = run(call(), () => new Promise<HttpResult>((resolve) => (release = resolve)));
    await vi.waitFor(() => expect(store.records.size).toBe(1));
    const error = await run(call(), () => Promise.resolve(result)).catch(problemOf);
    expect(error).toMatchObject({ code: 'CONFLICT', status: 409 });
    release(result);
    await slow;
  });

  it('does not store a failed attempt, so the client can retry with the same key', async () => {
    const run = createIdempotencyRunner({ store });
    await expect(run(call(), () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    const fn = vi.fn(() => Promise.resolve(result));
    expect(await run(call(), fn)).toEqual(result);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('lets a ProblemError from the handler through unchanged', async () => {
    const run = createIdempotencyRunner({ store });
    const { problems } = await import('../src/problem.js');
    await expect(run(call(), () => Promise.reject(problems.examClosed()))).rejects.toMatchObject({ code: 'EXAM_CLOSED' });
  });

  it('runs again once the stored record has expired', async () => {
    let now = 0;
    const run = createIdempotencyRunner({ store, expiresAfterSeconds: 60, now: () => now });
    const fn = vi.fn(() => Promise.resolve(result));
    await run(call(), fn);
    now += 61_000;
    await run(call({ bodyHash: 'h2' }), fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  describe.each([
    ['default', DEFAULT_IDEMPOTENCY_TTL_SEC],
    ['Stripe', STRIPE_IDEMPOTENCY_TTL_SEC],
  ])('in-progress lease (%s TTL)', (_name, ttlSec) => {
    let now = 0;
    const runner = () => createIdempotencyRunner({ store, expiresAfterSeconds: ttlSec, now: () => now });
    const hang = () => new Promise<HttpResult>(() => undefined);

    beforeEach(() => {
      now = 0;
    });

    it('frees the key of a request that died without releasing it once the lease ends', async () => {
      const run = runner();
      void run(call(), hang);
      await vi.waitFor(() => expect(store.records.size).toBe(1));
      now = IDEMPOTENCY_LEASE_MS + 1;
      const fn = vi.fn(() => Promise.resolve(result));
      expect(await run(call(), fn)).toEqual(result);
      expect(fn).toHaveBeenCalledOnce();
    });

    it('frees the key after the lease when the release itself fails', async () => {
      const failing = { claim: store.claim.bind(store), complete: store.complete.bind(store), release: () => Promise.reject(new Error('db down')) };
      const run = createIdempotencyRunner({ store: failing, expiresAfterSeconds: ttlSec, now: () => now });
      await expect(run(call(), () => Promise.reject(new Error('boom')))).rejects.toThrow('db down');
      now = IDEMPOTENCY_LEASE_MS - 1;
      await expect(run(call(), () => Promise.resolve(result))).rejects.toMatchObject({ code: 'CONFLICT' });
      now = IDEMPOTENCY_LEASE_MS + 1;
      expect(await run(call(), () => Promise.resolve(result))).toEqual(result);
    });

    it('still answers 409 CONFLICT to a same-key retry inside the lease', async () => {
      const run = runner();
      void run(call(), hang);
      await vi.waitFor(() => expect(store.records.size).toBe(1));
      now = IDEMPOTENCY_LEASE_MS - 1;
      const fn = vi.fn(() => Promise.resolve(result));
      const error = await run(call(), fn).catch(problemOf);
      expect(error).toMatchObject({ code: 'CONFLICT', status: 409 });
      expect(fn).not.toHaveBeenCalled();
    });

    it('replays a completed key until the full TTL, long after the lease', async () => {
      const run = runner();
      const fn = vi.fn(() => Promise.resolve(result));
      now = 1_000;
      await run(call(), fn);
      for (const at of [1_000 + IDEMPOTENCY_LEASE_MS + 1, ttlSec * 1000]) {
        now = at;
        expect(await run(call(), fn)).toEqual(result);
      }
      await expect(run(call({ bodyHash: 'h2' }), fn)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
      now = 1_000 + ttlSec * 1000 + 1;
      await run(call(), fn);
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });
});
