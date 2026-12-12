import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { DrainLogEntry } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createProfileConsumer } from './consumer.js';

const SECRET = 'current-secret-for-tests-0123456789';
const PREVIOUS = 'previous-secret-for-tests-012345678';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const NOW_SEC = NOW_MS / 1000;

const SOURCES = {
  'subscription.changed': 'qmath.billing',
  'gdpr.erasure.completed': 'qmath.exams',
  'config.deployed': 'qmath.admin',
} as const;

function message(detailType: keyof typeof SOURCES, n: number, data?: object) {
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

function setup(batches: object[][], opts: { processed?: Set<string>; tombstoned?: Set<string> } = {}) {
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
    if (text.includes('.tombstones')) return opts.tombstoned?.has(String(values[0])) ? [{ x: 1 }] : [];
    return [];
  });
  const log: DrainLogEntry[] = [];
  const consumer = createProfileConsumer({
    db,
    secrets: () => ({ current: SECRET, previous: PREVIOUS }),
    log: (e) => log.push(e),
    now: () => NOW_MS,
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/profile', {
      method: 'POST',
      ...(authorization === null ? {} : { headers: { authorization } }),
    });
  return { consumer, request, calls, log };
}

const bearer = (secret = SECRET, module = 'profile', at = NOW_SEC) => `Bearer ${signConsumerToken(module, secret, at)}`;

describe('createProfileConsumer: authentication', () => {
  it.each([
    ['no header', null],
    ['wrong secret', bearer('x'.repeat(40))],
    ['token for another module', bearer(SECRET, 'content')],
    ['stale token', bearer(SECRET, 'profile', NOW_SEC - 3600)],
  ])('rejects %s with 401 UNAUTHENTICATED and touches nothing', async (_name, header) => {
    const { consumer, request, calls } = setup([]);
    const err = await consumer(request(header)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemError);
    expect((err as ProblemError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });

  it('accepts the previous secret during rotation', async () => {
    const { consumer, request } = setup([]);
    expect((await consumer(request(bearer(PREVIOUS)))).status).toBe(200);
  });
});

describe('createProfileConsumer: draining', () => {
  it('drains profile_events as the system actor, with the 5-read dead-letter limit, and archives handled messages', async () => {
    const { consumer, request, calls, log } = setup([[message('subscription.changed', 1), message('config.deployed', 2)]]);
    const result = await consumer(request(bearer()));
    expect(result).toMatchObject({ status: 200, body: { read: 2, handled: 2, failed: 0 }, headers: { 'cache-control': 'no-store' } });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    const read = calls.find((c) => c.text.includes('read_events('));
    expect(read?.text).toContain('"profile".read_events');
    expect(read?.values).toEqual([10, 60, 5, 'profile_events']);
    expect(calls.filter((c) => c.text.includes('pgmq.archive'))).toHaveLength(2);
    expect(log.map((e) => e.outcome)).toEqual(['handled', 'handled']);
  });

  it('is idempotent on meta.eventId: a redelivered message changes no state', async () => {
    const { consumer, request, calls } = setup([[message('subscription.changed', 1)]], { processed: new Set(['01JF9B01K5M7Q9R2T4V6X8Y0A1']) });
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 0, duplicate: 1 });
    expect(calls.some((c) => c.text.includes('profile.users'))).toBe(false);
  });

  it('drops events for tombstoned users', async () => {
    const tombstoned = new Set([eventFixtures['gdpr.erasure.completed'].data.userId]);
    const { consumer, request, calls } = setup([[message('gdpr.erasure.completed', 1)]], { tombstoned });
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 0, tombstoned: 1 });
    expect(calls.some((c) => c.text.includes('profile.dsr'))).toBe(false);
  });

  it('moves a message that breaks the contract to profile_events_dlq at once', async () => {
    const bad = message('subscription.changed', 1, { ...eventFixtures['subscription.changed'].data, tier: 'platinum' });
    const { consumer, request, calls } = setup([[bad]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ 'dead-lettered': 1, handled: 0 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('profile_events_dlq');
  });

  it('counts a failing handler as failed and leaves the message unarchived for retry', async () => {
    const { db, calls } = fakeDb((text) => {
      if (text.includes('read_events(')) return [message('subscription.changed', 1)];
      if (text.includes('processed_events')) return [{ event_id: 'x' }];
      if (text.includes('profile.users')) return new Error('boom');
      return [];
    });
    const consumer = createProfileConsumer({ db, secrets: () => ({ current: SECRET }), now: () => NOW_MS });
    const request = new Request('https://example.test/', { method: 'POST', headers: { authorization: bearer() } });
    expect((await consumer(request)).body).toMatchObject({ read: 1, failed: 1, handled: 0 });
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
  });

  it('keeps draining full batches and stops at the first short one', async () => {
    const full = Array.from({ length: 10 }, (_, i) => message('config.deployed', i + 1));
    const { consumer, request, calls } = setup([full, [message('config.deployed', 11)], [message('config.deployed', 12)]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ read: 11, handled: 11 });
    expect(calls.filter((c) => c.text.includes('read_events('))).toHaveLength(2);
  });
});
