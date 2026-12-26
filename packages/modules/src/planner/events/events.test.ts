import { describe, expect, it } from 'vitest';
import { eventFixtures, eventSourcesOf } from '@qmath/contracts/events';
import type { DetailType } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import type { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createPlannerConsumer } from './consumer.js';
import { plannerEventHandlers } from './handlers.js';
import { plannerPrivacy } from './privacy.js';

const SECRET = 'current-secret-for-tests-0123456789';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  const outbox = () => calls.filter((c) => c.text.includes('"planner".outbox')).map((c) => JSON.parse(String(c.values[3])));
  return { tx, calls, outbox };
}

const consumed = <K extends DetailType>(detailType: K, data: object = {}) =>
  ({ detailType, source: 'x', meta: eventFixtures[detailType].meta, data: { ...eventFixtures[detailType].data, userId: USER, ...data } }) as unknown as ConsumedEvent<K>;

async function run<K extends DetailType>(detailType: K, tx: Sql, opts: { data?: object; over?: Partial<HandlerContext>; written?: string[] } = {}) {
  const handler = plannerEventHandlers({ writeExportPart: async (key) => void opts.written?.push(key) })[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType, opts.data) as never, { tx, replayName: null, sideEffects: true, ...opts.over });
}

describe('planner handlers (events.md §3, §5)', () => {
  it('registers exactly the planner subscriptions', () => {
    expect(Object.keys(plannerEventHandlers({ writeExportPart: async () => undefined })).sort()).toEqual(
      [
        'lesson.completed', 'exercise.attempted', 'exam.graded', 'user.updated', 'profile.mastery.updated', 'user.deletion.requested',
        'user.deletion.cancelled', 'user.deleted', 'user.export.requested', 'config.deployed',
      ].sort(),
    );
  });

  it.each(['lesson.completed', 'exercise.attempted', 'exam.graded'] as const)('%s records a habit day for the student', async (type) => {
    const { tx, calls } = recorder();
    await run(type, tx);
    expect(calls.find((c) => c.text.includes('insert into planner.habit_days'))?.values[0]).toBe(USER);
  });

  it('lesson.completed uses completedAt for the Stockholm day', async () => {
    const { tx, calls } = recorder();
    await run('lesson.completed', tx, { data: { completedAt: '2026-12-12T23:30:00Z' } });
    expect(calls.find((c) => c.text.includes('insert into planner.habit_days'))?.values[2]).toBe('2026-12-13');
  });

  // Which event wins is decided in SQL: test/integration/planner/events.test.ts runs every order.
  it('a request pauses and a cancellation is stored and resumes only its own request, both under the lock of the student', async () => {
    const at = eventFixtures['user.deletion.requested'].meta.occurredAt;
    const paused = recorder();
    await run('user.deletion.requested', paused.tx, { data: { erasureRequestId: 'er_2' } });
    expect(paused.calls.map((c) => c.values)).toEqual([[USER], [USER, 'b2c', 'er_2', at]]);
    expect(paused.calls[0]?.text).toContain('pg_advisory_xact_lock');
    expect(paused.calls[1]?.text).toContain('insert into planner.reminder_pauses');

    const resumed = recorder();
    await run('user.deletion.cancelled', resumed.tx, { data: { erasureRequestId: 'er_1' } });
    expect(resumed.calls.map((c) => c.values)).toEqual([[USER], [USER, 'b2c', 'er_1', eventFixtures['user.deletion.cancelled'].meta.occurredAt], [USER, 'er_1']]);
    expect(resumed.calls[0]?.text).toContain('pg_advisory_xact_lock');
    expect(resumed.calls[1]?.text).toContain('insert into planner.erasure_cancellations');
    expect(resumed.calls[2]?.text).toContain('delete from planner.reminder_pauses');
  });

  it('user.updated and profile.mastery.updated change nothing', async () => {
    for (const type of ['user.updated', 'profile.mastery.updated'] as const) {
      const { tx, calls } = recorder();
      await run(type, tx);
      expect(calls).toEqual([]);
    }
  });

  it('user.deleted erases every planner row, the outbox rows and writes the tombstone, then gdpr.erasure.completed', async () => {
    const { tx, calls, outbox } = recorder((text) => (text.includes('erase_outbox') ? [{ n: 2 }] : text.includes('count(*)') ? [{ n: 1 }] : []));
    await run('user.deleted', tx);
    for (const table of ['reminders', 'items', 'habit_days', 'streaks', 'ical_tokens', 'reminder_pauses', 'erasure_cancellations', 'idempotency_keys']) {
      expect(calls.some((c) => new RegExp(`delete from "?planner"?\\.${table} where user_id = \\$1`).test(c.text)), table).toBe(true);
    }
    expect(calls.some((c) => c.text.includes('tombstones'))).toBe(true);
    const [event] = outbox();
    expect(event).toMatchObject({ source: 'qmath.planner', 'detail-type': 'gdpr.erasure.completed', data: { module: 'planner', userId: USER } });
    expect(event.data.deletedCounts).toMatchObject({ items: 1, outbox: 2 });
    expect(eventSourcesOf('gdpr.erasure.completed')).toContain('qmath.planner');
  });

  it('user.export.requested writes the part and emits gdpr.export.part.ready, but not on a replay', async () => {
    const written: string[] = [];
    const { tx, outbox } = recorder();
    await run('user.export.requested', tx, { written });
    expect(written).toEqual([`staging/${eventFixtures['user.export.requested'].data.exportRequestId}/planner.json`]);
    expect(outbox()[0]).toMatchObject({ 'detail-type': 'gdpr.export.part.ready', data: { module: 'planner', s3Key: written[0] } });

    const replay = recorder();
    const none: string[] = [];
    await run('user.export.requested', replay.tx, { written: none, over: { sideEffects: false, replayName: 'r1' } });
    expect(none).toEqual([]);
    expect(replay.calls).toEqual([]);
  });

  it('the export leaves out the feed token hash', async () => {
    const { tx, calls } = recorder();
    await plannerPrivacy.export(tx, USER);
    const ical = calls.find((c) => c.text.includes('planner.ical_tokens'))?.text ?? '';
    expect(ical).not.toContain('token_sha256');
  });

  it('config.deployed stores the maintenance copy', async () => {
    const { tx, calls } = recorder();
    await run('config.deployed', tx);
    expect(calls[0]?.text).toContain('"planner".maintenance_state');
  });
});

describe('createPlannerConsumer', () => {
  const message = (eventId: string) => ({
    msg_id: '1',
    read_ct: 1,
    headers: null,
    message: { source: 'qmath.content', 'detail-type': 'lesson.completed', meta: { ...eventFixtures['lesson.completed'].meta, eventId }, data: eventFixtures['lesson.completed'].data },
  });

  function setup(opts: { processed?: boolean; tombstoned?: boolean } = {}) {
    const { db, calls } = fakeDb((text, values) => {
      if (text.includes('read_events(')) return [message('01JF9B01K5M7Q9R2T4V6X8Y0A1')];
      if (text.includes('processed_events')) return opts.processed ? [] : [{ event_id: values[0] }];
      if (text.includes('.tombstones') && text.startsWith('select')) return opts.tombstoned ? [{ x: 1 }] : [];
      return [{}];
    });
    const consumer = createPlannerConsumer({ db, secrets: () => ({ current: SECRET }), writeExportPart: async () => undefined, now: () => NOW_MS });
    const request = (auth: string | null) =>
      new Request('https://example.test/api/internal/consumers/planner', { method: 'POST', ...(auth === null ? {} : { headers: { authorization: auth } }) });
    return { consumer, request, calls, consume: () => consumer(request(`Bearer ${signConsumerToken('planner', SECRET, NOW_MS / 1000)}`)) };
  }

  it('rejects a token for another module with 401 and reads nothing', async () => {
    const { consumer, request, calls } = setup();
    const err = await consumer(request(`Bearer ${signConsumerToken('tutor', SECRET, NOW_MS / 1000)}`)).catch((e: unknown) => e);
    expect((err as ProblemError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });

  it('drains planner_events as the system actor', async () => {
    const { consume, calls } = setup();
    expect((await consume()).body).toMatchObject({ read: 1, handled: 1 });
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'planner_events']);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.some((c) => c.text.includes('insert into planner.habit_days'))).toBe(true);
  });

  it('is idempotent on meta.eventId and drops tombstoned students', async () => {
    expect((await setup({ processed: true }).consume()).body).toMatchObject({ duplicate: 1 });
    const tomb = setup({ tombstoned: true });
    expect((await tomb.consume()).body).toMatchObject({ tombstoned: 1 });
    expect(tomb.calls.some((c) => c.text.includes('habit_days'))).toBe(false);
  });
});
