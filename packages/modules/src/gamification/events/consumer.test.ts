import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { DrainLogEntry } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createCityEngine } from '../engine/index.js';
import { createGamificationConsumer } from './consumer.js';
import type { CityEngine } from './handlers.js';

const engine: CityEngine = { apply: async () => ({ unlocked: [] }) };

const SECRET = 'current-secret-for-tests-0123456789';
const PREVIOUS = 'previous-secret-for-tests-012345678';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const NOW_SEC = NOW_MS / 1000;

const SOURCES: Partial<Record<keyof typeof eventFixtures, string>> = {
  'config.deployed': 'qmath.admin',
  'lesson.completed': 'qmath.content',
  'user.created': 'qmath.profile',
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
  opts: { processed?: Set<string>; tombstoned?: Set<string>; step?: number; engine?: CityEngine } = {},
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
  const consumer = createGamificationConsumer({
    db,
    secrets: () => ({ current: SECRET, previous: PREVIOUS }),
    writeExportPart: async () => undefined,
    engine: opts.engine ?? engine,
    log: (e) => log.push(e),
    now: () => (clock += opts.step ?? 0),
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/gamification', {
      method: 'POST',
      ...(authorization === null ? {} : { headers: { authorization } }),
    });
  return { consumer, request, calls, log };
}

const bearer = (secret = SECRET, module = 'gamification', at = NOW_SEC) => `Bearer ${signConsumerToken(module, secret, at)}`;

describe('createGamificationConsumer: authentication', () => {
  it.each([
    ['no header', null],
    ['not a consumer token', 'Bearer nope'],
    ['wrong secret', bearer('x'.repeat(40))],
    ['token for another module', bearer(SECRET, 'exams')],
    ['stale token', bearer(SECRET, 'gamification', NOW_SEC - 3600)],
    ['future token', bearer(SECRET, 'gamification', NOW_SEC + 3600)],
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

describe('createGamificationConsumer: draining', () => {
  it('reads gamification_events as the system actor and archives handled messages', async () => {
    const { consumer, request, calls, log } = setup([[message('user.created', 1), message('config.deployed', 2)]]);
    const result = await consumer(request(bearer()));
    expect(result).toMatchObject({ status: 200, body: { read: 2, handled: 2, failed: 0, duplicate: 0 } });
    expect(result.headers?.['cache-control']).toBe('no-store');
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'gamification_events']);
    expect(calls.filter((c) => c.text.includes('pgmq.archive'))).toHaveLength(2);
    expect(log.map((e) => e.outcome)).toEqual(['handled', 'handled']);
  });

  it('hands a study event to the city engine, which credits the ledger', async () => {
    const { consumer, request, calls } = setup([[message('lesson.completed', 1)]], { engine: createCityEngine({ now: () => NOW_MS }) });
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ read: 1, handled: 1, failed: 0 });
    expect(calls.find((c) => c.text.includes('insert into gamification.ledger'))?.values).toContain('lesson.completed');
  });

  it('is idempotent on meta.eventId: a redelivered message changes no state', async () => {
    const processed = new Set(['01JF9B01K5M7Q9R2T4V6X8Y0A1']);
    const { consumer, request, calls } = setup([[message('user.created', 1)]], { processed });
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ read: 1, handled: 0, duplicate: 1 });
    expect(calls.some((c) => c.text.includes('gamification.cities'))).toBe(false);
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(true);
  });

  it('drops events for tombstoned users', async () => {
    const tombstoned = new Set([eventFixtures['user.created'].data.userId]);
    const { consumer, request, calls } = setup([[message('user.created', 1)]], { tombstoned });
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ handled: 0, tombstoned: 1 });
    expect(calls.some((c) => c.text.includes('gamification.cities'))).toBe(false);
  });

  it('moves a message that breaks the contract to gamification_events_dlq at once', async () => {
    const bad = message('user.created', 1, { ...eventFixtures['user.created'].data, signUpMethod: 'fax' });
    const { consumer, request, calls } = setup([[bad]]);
    const result = await consumer(request(bearer()));
    expect(result.body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('gamification_events_dlq');
  });

  it('asks gamification.read_events to dead-letter messages read more than 5 times', async () => {
    const { consumer, request, calls } = setup([[message('config.deployed', 1)]]);
    await consumer(request(bearer()));
    const read = calls.find((c) => c.text.includes('read_events('));
    expect(read?.text).toContain('"gamification".read_events');
    expect(read?.values).toContain(5);
  });

  it('counts a failing handler as failed and leaves the message unarchived for retry', async () => {
    const { db, calls } = fakeDb((text) => {
      if (text.includes('read_events(')) return [message('user.created', 1)];
      if (text.includes('processed_events')) return [{ event_id: 'x' }];
      if (text.includes('gamification.cities')) return new Error('boom');
      return [];
    });
    const consumer = createGamificationConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async () => undefined, engine, now: () => NOW_MS });
    const request = new Request('https://example.test/', { method: 'POST', headers: { authorization: bearer() } });
    expect((await consumer(request)).body).toMatchObject({ read: 1, failed: 1, handled: 0 });
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
  });

  it('stops starting batches once the time budget is spent', async () => {
    const full = () => Array.from({ length: 10 }, (_, i) => message('config.deployed', i + 1));
    const { consumer, request, calls } = setup([full(), full(), full()], { step: 20_000 });
    const result = await consumer(request(bearer(SECRET, 'gamification', NOW_SEC + 20)));
    expect(result.body).toMatchObject({ read: 10 });
    expect(calls.filter((c) => c.text.includes('read_events('))).toHaveLength(1);
  });
});
