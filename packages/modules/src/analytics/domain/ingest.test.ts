import { describe, expect, it } from 'vitest';
import { anonymousBatchSchema, eventBatchSchema, filterAnonymous, filterEvents } from './ingest.js';
import type { ClientEvent } from './ingest.js';

const COURSE = '01JF9A00000000000000000003';
let n = 0;
const newId = () => `01JF9B0000000000000000000${n++ % 10}`;
const event = (category: ClientEvent['category'], extra: Partial<ClientEvent> = {}): ClientEvent => ({
  name: 'lesson.viewed',
  ts: '2026-12-12T10:00:00Z',
  category,
  sessionId: 's1',
  props: { step: 1 },
  device: { ua: 'x' },
  ...extra,
});

describe('filterEvents', () => {
  it('keeps essential events without consent and drops the rest as no_consent', () => {
    const out = filterEvents([event('essential'), event('analytics'), event('deviceSignals')], undefined, newId);
    expect(out.rows.map((r) => r.category)).toEqual(['essential']);
    expect(out.rows[0]?.device).toBeNull();
    expect(out.dropped).toEqual({ no_consent: 2 });
  });

  it('applies each consent to its category and keeps device data only with device-signal consent', () => {
    const analyticsOnly = filterEvents([event('analytics'), event('deviceSignals')], { analytics: true, deviceSignals: false }, newId);
    expect(analyticsOnly.rows).toHaveLength(1);
    expect(analyticsOnly.rows[0]?.device).toBeNull();
    const both = filterEvents([event('analytics', { courseId: COURSE }), event('deviceSignals')], { analytics: true, deviceSignals: true }, newId);
    expect(both.rows).toHaveLength(2);
    expect(both.rows[0]).toMatchObject({ course_id: COURSE, lesson_id: null, device: { ua: 'x' }, occurred_at: '2026-12-12T10:00:00Z' });
  });

  it('drops events the table would refuse instead of failing the batch', () => {
    const out = filterEvents(
      [event('essential', { name: 'bad name' }), event('essential', { courseId: 'les_1' }), event('essential', { props: { big: 'x'.repeat(9000) } })],
      undefined,
      newId,
    );
    expect(out.rows).toEqual([]);
    expect(out.dropped).toEqual({ invalid: 2, oversized: 1 });
  });
});

describe('filterAnonymous', () => {
  it('stores essential events without the release, and returns the release for the log', () => {
    const out = filterAnonymous([{ name: 'web.vitals', ts: '2026-12-12T10:00:00Z', props: { lcp: 1200, release: 'abc' } }], newId);
    expect(out.rows[0]).toMatchObject({ category: 'essential', session_id: null, props: { lcp: 1200 } });
    expect(out.releases).toEqual(['abc']);
  });
});

describe('batch schemas', () => {
  it('reject unknown fields, empty or oversize batches and bad timestamps', () => {
    expect(eventBatchSchema.safeParse({ events: [{ ...event('essential'), userId: 'x' }] }).success).toBe(false);
    expect(eventBatchSchema.safeParse({ events: [] }).success).toBe(false);
    expect(eventBatchSchema.safeParse({ events: Array.from({ length: 51 }, () => event('essential')) }).success).toBe(false);
    expect(eventBatchSchema.safeParse({ events: [event('essential', { ts: 'yesterday' })] }).success).toBe(false);
    expect(anonymousBatchSchema.safeParse({ events: [{ name: 'x', ts: '2026-12-12T10:00:00Z', props: {}, sessionId: 's' }] }).success).toBe(false);
  });
});

describe('identifier stripping', () => {
  it('redacts names, emails and free text in props and device before storage', () => {
    const out = filterEvents(
      [event('deviceSignals', { props: { email: 'a@b.se', note: 'mail a@b.se', step: 2 }, device: { name: 'Anna', w: 390 } })],
      { analytics: true, deviceSignals: true },
      newId,
    );
    expect(out.rows[0]?.props).toEqual({ email: '[redacted]', note: 'mail [email]', step: 2 });
    expect(out.rows[0]?.device).toEqual({ name: '[redacted]', w: 390 });
  });
});
