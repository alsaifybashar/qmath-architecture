import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { REPLAY_HEADER, signConsumerToken } from '@qmath/events';
import type { DrainLogEntry } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createAdminConsumer } from './consumer.js';
import type { AdminSignal, SignalLevel } from './handlers.js';

const SECRET = 'current-secret-for-tests-0123456789';
const PREVIOUS = 'previous-secret-for-tests-012345678';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const NOW_SEC = NOW_MS / 1000;

const SOURCES = {
  'ai.spend.threshold.crossed': 'qmath.tutor',
  'ai.circuit.changed': 'qmath.tutor',
  'user.erasure.finalized': 'qmath.profile',
  'config.deployed': 'qmath.admin',
  'lesson.completed': 'qmath.content',
  'content.published': 'qmath.content',
} as const;
type Consumed = keyof typeof SOURCES;

const eventId = (n: number) => `01JF9B${String(n).padStart(2, '0')}K5M7Q9R2T4V6X8Y0A1`;

function message(detailType: Consumed, n: number, opts: { data?: object; replay?: boolean } = {}) {
  const fixture = eventFixtures[detailType];
  return {
    msg_id: String(n),
    read_ct: 1,
    headers: opts.replay ? { [REPLAY_HEADER]: 'replay-2026-12-12' } : null,
    message: {
      source: SOURCES[detailType],
      'detail-type': detailType,
      meta: { ...fixture.meta, eventId: eventId(n) },
      data: opts.data ?? fixture.data,
    },
  };
}

function setup(batches: object[][], opts: { processed?: Set<string>; step?: number } = {}) {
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
    return [];
  });
  const log: DrainLogEntry[] = [];
  const signals: { level: SignalLevel; signal: AdminSignal; eventId: string }[] = [];
  let clock = NOW_MS;
  const consumer = createAdminConsumer({
    db,
    secrets: () => ({ current: SECRET, previous: PREVIOUS }),
    log: (e) => log.push(e),
    signal: (level, signal, id) => signals.push({ level, signal, eventId: id }),
    now: () => (clock += opts.step ?? 0),
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/admin', {
      method: 'POST',
      ...(authorization === null ? {} : { headers: { authorization } }),
    });
  return { consumer, request, calls, log, signals };
}

const bearer = (secret = SECRET, module = 'admin', at = NOW_SEC) => `Bearer ${signConsumerToken(module, secret, at)}`;

describe('createAdminConsumer: authentication', () => {
  it.each([
    ['no header', null],
    ['not a consumer token', 'Bearer nope'],
    ['wrong secret', bearer('x'.repeat(40))],
    ['token for another module', bearer(SECRET, 'content')],
    ['stale token', bearer(SECRET, 'admin', NOW_SEC - 3600)],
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

describe('createAdminConsumer: draining', () => {
  it('handles every detail-type admin consumes, as the system actor, and signals each', async () => {
    const { consumer, request, calls, log, signals } = setup([
      [message('ai.spend.threshold.crossed', 1), message('ai.circuit.changed', 2), message('user.erasure.finalized', 3), message('config.deployed', 4)],
    ]);
    const result = await consumer(request(bearer()));
    expect(result).toMatchObject({ status: 200, body: { read: 4, handled: 4, failed: 0 } });
    expect(result.headers?.['cache-control']).toBe('no-store');
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'admin_events']);
    expect(log.map((e) => e.outcome)).toEqual(['handled', 'handled', 'handled', 'handled']);
    expect(signals).toEqual([
      { level: 'warn', eventId: eventId(1), signal: { signal: 'ai-spend-threshold', month: '2026-12', pool: 'free', thresholdPct: 85, spendUsd: 170, capUsd: 200 } },
      { level: 'warn', eventId: eventId(2), signal: { signal: 'ai-circuit', profileId: 'eu.anthropic.claude-haiku-5-5-v1:0', state: 'OPEN', reason: 'THROTTLING_RATE_EXCEEDED' } },
      { level: 'info', eventId: eventId(3), signal: { signal: 'erasure-finalized', erasureRequestId: 'ers_01JF9A0001', finalizedAt: eventFixtures['user.erasure.finalized'].data.finalizedAt } },
      { level: 'info', eventId: eventId(4), signal: { signal: 'config-deployed', profile: 'maintenance', version: '17', modulesInMaintenance: 'billing' } },
    ]);
  });

  it('never puts the userId of user.erasure.finalized into a signal', async () => {
    const { consumer, request, signals } = setup([[message('user.erasure.finalized', 1)]]);
    await consumer(request(bearer()));
    expect(JSON.stringify(signals)).not.toContain(eventFixtures['user.erasure.finalized'].data.userId);
  });

  it.each([
    [100, 'error'],
    [95, 'error'],
    [70, 'warn'],
  ])('signals a %i%% spend threshold at level %s', async (thresholdPct, level) => {
    const data = { ...eventFixtures['ai.spend.threshold.crossed'].data, thresholdPct };
    const { consumer, request, signals } = setup([[message('ai.spend.threshold.crossed', 1, { data })]]);
    await consumer(request(bearer()));
    expect(signals[0]?.level).toBe(level);
  });

  it('signals a closed circuit as info', async () => {
    const data = { ...eventFixtures['ai.circuit.changed'].data, state: 'CLOSED' };
    const { consumer, request, signals } = setup([[message('ai.circuit.changed', 1, { data })]]);
    await consumer(request(bearer()));
    expect(signals[0]?.level).toBe('info');
  });

  it('acknowledges a replayed event without an operator signal', async () => {
    const { consumer, request, signals } = setup([[message('ai.spend.threshold.crossed', 1, { replay: true })]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 1 });
    expect(signals).toEqual([]);
  });

  it('is idempotent on meta.eventId: a redelivered message signals nothing', async () => {
    const { consumer, request, signals } = setup([[message('ai.circuit.changed', 1)]], { processed: new Set([eventId(1)]) });
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 0, duplicate: 1 });
    expect(signals).toEqual([]);
  });

  it.each([false, true])('completes the CMS publish job on content.published, also on a replay (%s), without a signal', async (replay) => {
    const { consumer, request, calls, signals } = setup([[message('content.published', 1, { replay })]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ handled: 1, failed: 0 });
    expect(calls.find((c) => c.text.includes('complete_publish_job'))?.values).toEqual(['les_01JF9A0003', 12]);
    expect(signals).toEqual([]);
  });

  it('archives a detail-type admin does not consume as ignored', async () => {
    const { consumer, request, signals } = setup([[message('lesson.completed', 1)]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ read: 1, ignored: 1, handled: 0 });
    expect(signals).toEqual([]);
  });

  it('moves a message that breaks the contract to admin_events_dlq at once', async () => {
    const data = { ...eventFixtures['ai.circuit.changed'].data, state: 'MELTED' };
    const { consumer, request, calls, signals } = setup([[message('ai.circuit.changed', 1, { data })]]);
    expect((await consumer(request(bearer()))).body).toMatchObject({ read: 1, 'dead-lettered': 1, handled: 0 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('admin_events_dlq');
    expect(signals).toEqual([]);
  });

  it('asks admin.read_events to dead-letter messages read more than 5 times', async () => {
    const { consumer, request, calls } = setup([[message('config.deployed', 1)]]);
    await consumer(request(bearer()));
    const read = calls.find((c) => c.text.includes('read_events('));
    expect(read?.text).toContain('"admin".read_events');
    expect(read?.values).toContain(5);
  });

  it('stops starting batches once the time budget is spent', async () => {
    const full = () => Array.from({ length: 10 }, (_, i) => message('config.deployed', i + 1));
    const { consumer, request, calls } = setup([full(), full()], { step: 20_000 });
    const result = await consumer(request(bearer(SECRET, 'admin', NOW_SEC + 20)));
    expect(result.body).toMatchObject({ read: 10 });
    expect(calls.filter((c) => c.text.includes('read_events('))).toHaveLength(1);
  });
});
