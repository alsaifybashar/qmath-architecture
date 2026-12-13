import { describe, expect, it } from 'vitest';
import type { RawEvent } from '../domain/ingest.js';
import { createRateLimiter } from './rate-limit.js';

const row = (i: number): RawEvent => ({
  event_id: `01JF9B00000000000000000${String(i).padStart(3, '0')}`,
  category: 'essential',
  name: 'lesson.viewed',
  session_id: 's1',
  course_id: null,
  lesson_id: null,
  props: {},
  device: null,
  occurred_at: '2026-12-12T10:00:00Z',
});
const batch = (n: number, dropped = {}) => ({ rows: Array.from({ length: n }, (_, i) => row(i)), dropped });

describe('createRateLimiter', () => {
  it('passes a batch within the budget unchanged', () => {
    const limit = createRateLimiter({ events: 10, windowMs: 1000 }, () => 0);
    const input = batch(10, { no_consent: 1 });
    expect(limit('u1', input)).toBe(input);
  });

  it('trims the batch that crosses the budget and drops the rest as rate_limited, keeping other drop counts', () => {
    const limit = createRateLimiter({ events: 10, windowMs: 1000 }, () => 0);
    limit('u1', batch(6));
    const out = limit('u1', batch(6, { no_consent: 2 }));
    expect(out.rows).toHaveLength(4);
    expect(out.dropped).toEqual({ no_consent: 2, rate_limited: 2 });
    expect(limit('u1', batch(3)).dropped).toEqual({ rate_limited: 3 });
  });

  it('counts retries against the budget and resets when the window ends', () => {
    let t = 0;
    const limit = createRateLimiter({ events: 5, windowMs: 1000 }, () => t);
    limit('u1', batch(5));
    expect(limit('u1', batch(5)).rows).toHaveLength(0);
    t = 1000;
    expect(limit('u1', batch(5)).rows).toHaveLength(5);
  });

  it('keeps one budget per key, so one flooding user does not limit another', () => {
    const limit = createRateLimiter({ events: 5, windowMs: 1000 }, () => 0);
    limit('u1', batch(5));
    expect(limit('u1', batch(1)).rows).toHaveLength(0);
    expect(limit('u2', batch(5)).rows).toHaveLength(5);
  });

  it('stays bounded when every key is live, evicting the oldest key', () => {
    const limit = createRateLimiter({ events: 1, windowMs: 1000 }, () => 0);
    for (let i = 0; i <= 10_000; i++) limit(`u${i}`, batch(1));
    expect(limit('u0', batch(1)).rows).toHaveLength(1);
    expect(limit('u10000', batch(1)).rows).toHaveLength(0);
  });

  it('frees expired keys before evicting a live one', () => {
    let t = 0;
    const limit = createRateLimiter({ events: 1, windowMs: 1000 }, () => t);
    for (let i = 0; i < 10_000; i++) limit(`u${i}`, batch(1));
    t = 1000;
    limit('fresh', batch(1));
    t = 1500;
    expect(limit('fresh', batch(1)).rows).toHaveLength(0);
  });
});
