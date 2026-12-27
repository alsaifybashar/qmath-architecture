import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { DrainLogEntry } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createAdaptiveConsumer } from './consumer.js';
import type { ReadTopicLinks } from '../engine/topic-links.js';
import type { Learner } from './handlers.js';

const learner: Learner = {
  applyExerciseAttempt: async () => undefined,
  applyExamGraded: async () => undefined,
  applyLessonCompleted: async () => undefined,
  applyStreak: async () => undefined,
  refreshRecommendations: async () => undefined,
};

const SECRET = 'current-secret-for-tests-0123456789';
const PREVIOUS = 'previous-secret-for-tests-012345678';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const NOW_SEC = NOW_MS / 1000;

const SOURCES: Partial<Record<keyof typeof eventFixtures, string>> = {
  'config.deployed': 'qmath.admin',
  'subscription.changed': 'qmath.billing',
};

function message(detailType: keyof typeof SOURCES & keyof typeof eventFixtures, n: number, data?: object) {
  const fixture = eventFixtures[detailType];
  return {
    msg_id: String(n),
    read_ct: 1,
    headers: null,
    message: {
      source: SOURCES[detailType],
      'detail-type': detailType,
      meta: { ...fixture.meta, eventId: `01JF9B${String(n).padStart(2, '0')}K5M7Q9R2T4V6X8Y0A1` },
      data: data ?? fixture.data,
    },
  };
}

function setup(
  batches: object[][],
  opts: { processed?: Set<string>; tombstoned?: Set<string>; step?: number; topicLinks?: ReadTopicLinks; onError?: (error: unknown) => void } = {},
) {
  const queue = [...batches];
  const processed = opts.processed ?? new Set<string>();
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('read_events(')) return queue.shift() ?? [];
    if (text.includes('processed_events')) {
      const id = String(values[0]);
      if (processed.has(id)) return [];
      processed.add(id);
      return [{ event_id: id }];
    }
    if (text.includes('.tombstones') && text.startsWith('select')) return opts.tombstoned?.has(String(values[0])) ? [{ x: 1 }] : [];
    return [];
  });
  const log: DrainLogEntry[] = [];
  let clock = NOW_MS;
  const consumer = createAdaptiveConsumer({
    db,
    secrets: () => ({ current: SECRET, previous: PREVIOUS }),
    writeExportPart: async () => undefined,
    learner,
    topicLinks: opts.topicLinks ?? (async () => new Map()),
    onError: opts.onError ?? (() => undefined),
    log: (e) => log.push(e),
    now: () => (clock += opts.step ?? 0),
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/adaptive', {
      method: 'POST',
      ...(authorization === null ? {} : { headers: { authorization } }),
    });
  return { consumer, request, calls, log };
}

const bearer = (secret = SECRET, module = 'adaptive', at = NOW_SEC) => `Bearer ${signConsumerToken(module, secret, at)}`;

describe('createAdaptiveConsumer: authentication', () => {
  it.each([
    ['no header', null],
    ['not a consumer token', 'Bearer nope'],
    ['wrong secret', bearer('x'.repeat(40))],
    ['token for another module', bearer(SECRET, 'exams')],
    ['stale token', bearer(SECRET, 'adaptive', NOW_SEC - 3600)],
    ['future token', bearer(SECRET, 'adaptive', NOW_SEC + 3600)],
  ])('rejects %s with 401 UNAUTHENTICATED and touches nothing', async (_name, header) => {
    const { consumer, request, calls } = setup([]);
    const err = await consumer(request(header)).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ProblemError);
    expect((err as ProblemError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });
});

describe('createAdaptiveConsumer: draining', () => {
  it('reads adaptive_events as the system actor and archives handled messages', async () => {
    const { consumer, request, calls, log } = setup([[message('subscription.changed', 1), message('config.deployed', 2)]]);
    const result = await consumer(request(bearer()));
    expect(result).toMatchObject({ status: 200, body: { read: 2, handled: 2, failed: 0, duplicate: 0 } });
    expect(result.headers?.['cache-control']).toBe('no-store');
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'adaptive_events']);
    expect(calls.filter((c) => c.text.includes('pgmq.archive'))).toHaveLength(2);
    expect(log.map((e) => e.outcome)).toEqual(['handled', 'handled']);
  });

  it('is idempotent on meta.eventId: a redelivered message changes no state', async () => {
    const processed = new Set(['01JF9B01K5M7Q9R2T4V6X8Y0A1']);
    const { consumer, request, calls } = setup([[message('subscription.changed', 1)]], { processed });
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ read: 1, handled: 0, duplicate: 1 });
    expect(calls.some((c) => c.text.includes('adaptive.tier_projection'))).toBe(false);
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(true);
  });

  it('drops events for tombstoned users', async () => {
    const tombstoned = new Set([eventFixtures['subscription.changed'].data.userId]);
    const { consumer, request, calls } = setup([[message('subscription.changed', 1)]], { tombstoned });
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ handled: 0, tombstoned: 1 });
    expect(calls.some((c) => c.text.includes('adaptive.tier_projection'))).toBe(false);
  });

  it('moves a message that breaks the contract to adaptive_events_dlq at once', async () => {
    const bad = message('subscription.changed', 1, { ...eventFixtures['subscription.changed'].data, tier: 'platinum' });
    const { consumer, request, calls } = setup([[bad]]);
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('adaptive_events_dlq');
  });

  it('asks adaptive.read_events to dead-letter messages read more than 5 times', async () => {
    const { consumer, request, calls } = setup([[message('config.deployed', 1)]]);
    await consumer(request(bearer()));
    const read = calls.find((c) => c.text.includes('read_events('));
    expect(read?.text).toContain('"adaptive".read_events');
    expect(read?.values).toContain(5);
  });

  it('counts a failing handler as failed and leaves the message unarchived for retry', async () => {
    const { db, calls } = fakeDb((text) => {
      if (text.includes('read_events(')) return [message('subscription.changed', 1)];
      if (text.includes('processed_events')) return [{ event_id: 'x' }];
      if (text.includes('adaptive.tier_projection')) return new Error('boom');
      return [];
    });
    const consumer = createAdaptiveConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async () => undefined, learner, topicLinks: async () => new Map(), onError: () => undefined, now: () => NOW_MS });
    const request = new Request('https://example.test/', { method: 'POST', headers: { authorization: bearer() } });
    expect((await consumer(request)).body).toMatchObject({ read: 1, failed: 1, handled: 0 });
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
  });

  it('stops starting batches once the time budget is spent', async () => {
    const full = () => Array.from({ length: 10 }, (_, i) => message('config.deployed', i + 1));
    const { consumer, request, calls } = setup([full(), full(), full()], { step: 20_000 });
    const result = await consumer(request(bearer(SECRET, 'adaptive', NOW_SEC + 20)));
    expect(result.body).toMatchObject({ read: 10 });
    expect(calls.filter((c) => c.text.includes('read_events('))).toHaveLength(1);
  });

  it('reads the topic links once a call, only when there is a message and before its transaction', async () => {
    const at: number[] = [];
    const idle = setup([], { topicLinks: async () => (at.push(0), new Map()) });
    await idle.consumer(idle.request(bearer()));
    expect(at).toEqual([]);
    const { consumer, request, calls } = setup([[message('config.deployed', 1), message('config.deployed', 2)], [message('config.deployed', 3)]], { topicLinks: async () => (at.push(calls.length), new Map()) });
    await consumer(request(bearer()));
    // One query before it: the read of the queue.
    expect(at).toEqual([1]);
    await consumer(request(bearer()));
    expect(at).toHaveLength(2);
  });

  it('handles the messages without links when they cannot be read, and reports it once', async () => {
    const errors: unknown[] = [];
    const down = new Error('content is down');
    const { consumer, request } = setup([[message('config.deployed', 1), message('config.deployed', 2)]], { topicLinks: async () => Promise.reject(down), onError: (e) => errors.push(e) });
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 2, failed: 0 });
    expect(errors).toEqual([down]);
  });
});
