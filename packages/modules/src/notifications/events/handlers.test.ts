import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { notificationsEventHandlers, type Notification } from './handlers.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

type Type = keyof typeof eventFixtures;
const consumed = <K extends Type>(detailType: K, data?: object) =>
  ({ detailType, source: 'qmath.test', meta: eventFixtures[detailType].meta, data: data ?? eventFixtures[detailType].data }) as unknown as ConsumedEvent<K>;

async function run<K extends Type>(
  detailType: K,
  tx: Sql,
  opts: { over?: Partial<HandlerContext>; data?: object; write?: (key: string, body: string) => Promise<void> } = {},
) {
  const sent: Notification[] = [];
  const handler = notificationsEventHandlers({
    notify: async (_tx, n) => void sent.push(n),
    writeExportPart: opts.write ?? (async () => undefined),
  })[detailType];
  if (!handler) throw new Error(`no handler for ${detailType}`);
  await handler(consumed(detailType, opts.data) as never, { tx, replayName: null, sideEffects: true, ...opts.over });
  return sent;
}

const replay = { sideEffects: false, replayName: 'r1' };

describe('handles exactly the detail-types on notifications_events (events.md §3)', () => {
  it('registers them all and nothing else', () => {
    expect(Object.keys(notificationsEventHandlers({ notify: async () => undefined, writeExportPart: async () => undefined })).sort()).toEqual(
      [
        'user.created', 'user.updated', 'user.consent.changed', 'user.suspended', 'user.deletion.requested', 'user.deletion.cancelled', 'user.export.ready',
        'user.inactivity.warned',
        'planner.reminder.due', 'study.streak.at-risk', 'exam.graded', 'achievement.unlocked', 'city.level.changed',
        'recommendation.updated', 'ai.quota.exceeded', 'ai.spend.threshold.crossed', 'subscription.changed', 'payment.failed',
        'refund.issued', 'user.deleted', 'user.export.requested', 'config.deployed',
      ].sort(),
    );
  });
});

describe('notifications', () => {
  it.each([
    ['study.streak.at-risk', 'reminders'],
    ['achievement.unlocked', 'achievements'],
    ['city.level.changed', 'achievements'],
    ['recommendation.updated', 'digest'],
    ['subscription.changed', 'billing'],
    ['payment.failed', 'billing'],
    ['refund.issued', 'billing'],
    ['user.created', null],
    ['user.suspended', null],
    ['user.export.ready', null],
    ['user.inactivity.warned', null],
    ['ai.quota.exceeded', null],
  ] as const)('%s goes to the dispatcher for the student, gated by %s', async (type, kind) => {
    const { tx, calls } = recorder();
    const sent = await run(type, tx);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId: USER, kind, detailType: type });
    expect(sent[0]?.event.meta.eventId).toBe(eventFixtures[type].meta.eventId);
    expect(calls).toEqual([]);
  });

  it('sends the spend threshold to ops, not to a student', async () => {
    const sent = await run('ai.spend.threshold.crossed', recorder().tx);
    expect(sent[0]).toMatchObject({ userId: null, kind: null });
  });

  it('routes a planner reminder by its kind', async () => {
    const data = eventFixtures['planner.reminder.due'].data;
    expect((await run('planner.reminder.due', recorder().tx, { data: { ...data, kind: 'item' } }))[0]?.kind).toBe('reminders');
    expect((await run('planner.reminder.due', recorder().tx, { data: { ...data, kind: 'digest' } }))[0]?.kind).toBe('digest');
  });

  it('notifies only a final exam result', async () => {
    const data = eventFixtures['exam.graded'].data;
    expect(await run('exam.graded', recorder().tx, { data: { ...data, final: false } })).toEqual([]);
    expect((await run('exam.graded', recorder().tx, { data: { ...data, final: true } }))[0]?.kind).toBe('examResults');
  });

  it('never notifies on a replay', async () => {
    expect(await run('payment.failed', recorder().tx, { over: replay })).toEqual([]);
  });

  it('acknowledges user.updated without state (profile owns locale and timezone)', async () => {
    const { tx, calls } = recorder();
    expect(await run('user.updated', tx)).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('user.deletion.requested and user.deletion.cancelled', () => {
  const TYPES = [['user.deletion.requested', 'requested'], ['user.deletion.cancelled', 'cancelled']] as const;
  const fresh = (t: string) => (t.includes('insert into notifications.erasure_events') ? [{}] : []);

  it.each(TYPES)('%s is kept under the student lock, then goes to the dispatcher as an account message', async (type, kind) => {
    const { tx, calls } = recorder(fresh);
    expect(await run(type, tx)).toMatchObject([{ userId: USER, kind: null, detailType: type }]);
    const { data, meta } = eventFixtures[type];
    expect(calls[0]?.text).toContain('pg_advisory_xact_lock');
    expect(calls[1]?.values).toEqual([USER, meta.tenantId, data.erasureRequestId, kind, meta.occurredAt]);
  });

  it.each(TYPES)('%s is kept but not mailed on a replay, and not mailed when it is already kept', async (type) => {
    const replayed = recorder(fresh);
    expect(await run(type, replayed.tx, { over: replay })).toEqual([]);
    expect(replayed.calls).toHaveLength(2);
    expect(await run(type, recorder().tx)).toEqual([]);
  });
});

describe('user.consent.changed', () => {
  it('stores the marketing consent copy, guarded by the event time, even on a replay', async () => {
    const { tx, calls } = recorder();
    await run('user.consent.changed', tx, { over: replay });
    expect(calls[0]?.text).toContain('where p.marketing_consent_at is null or p.marketing_consent_at < excluded.marketing_consent_at');
    const { userId, marketingEmail } = eventFixtures['user.consent.changed'].data;
    expect(calls[0]?.values).toEqual([userId, marketingEmail, eventFixtures['user.consent.changed'].meta.occurredAt]);
  });
});

describe('user.deleted', () => {
  it('erases inbox and preferences, then traces and tombstone, then writes gdpr.erasure.completed', async () => {
    const { tx, calls } = recorder((t) => (t.includes('erase_outbox') ? [{ n: 2 }] : t.includes('count(*)') ? [{ n: 1 }] : []));
    await run('user.deleted', tx);
    const steps = calls.map((c) => c.text);
    expect(steps[0]).toContain('delete from notifications.inbox');
    expect(steps[1]).toContain('delete from notifications.preferences');
    expect(steps[2]).toContain('delete from notifications.erasure_events');
    expect(steps[3]).toContain('"notifications".idempotency_keys');
    expect(steps[4]).toContain('delete from pgmq.q_notifications_email ');
    expect(steps[5]).toContain('delete from pgmq.q_notifications_email_dlq');
    expect(steps[6]).toContain('delete from pgmq.a_notifications_email');
    expect(steps[7]).toContain('erase_outbox');
    expect(steps[8]).toContain('"notifications".tombstones');
    expect(steps.some((s) => s.includes('suppressions'))).toBe(false);
    const envelope = JSON.parse(String(calls[9]?.values[3])) as { data: unknown };
    expect(envelope.data).toEqual({
      erasureRequestId: 'ers_01JF9A0001',
      userId: USER,
      module: 'notifications',
      deletedCounts: { inbox: 1, preferences: 1, erasure_events: 1, idempotency_keys: 1, email_jobs: 3, outbox: 2 },
    });
  });

  it('propagates a failure so the transaction rolls back and the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(run('user.deleted', tx)).rejects.toThrow('db down');
  });
});

describe('user.export.requested', () => {
  it('writes the notifications part, then reports it', async () => {
    const written: { key: string; body: string }[] = [];
    const { tx, calls } = recorder((t) => (t.includes('from notifications.inbox') ? [{ notification_id: 'n1' }] : []));
    await run('user.export.requested', tx, { write: async (key, body) => void written.push({ key, body }) });
    expect(written[0]?.key).toBe('staging/exp_01JF9A0002/notifications.json');
    expect(JSON.parse(written[0]?.body ?? '{}')).toEqual({ module: 'notifications', inbox: [{ notification_id: 'n1' }], preferences: null });
    expect(calls.at(-1)?.values[2]).toBe('gdpr.export.part.ready');
  });

  it('skips the Storage write and the event on a replay', async () => {
    let wrote = false;
    const { tx, calls } = recorder();
    await run('user.export.requested', tx, { over: replay, write: async () => void (wrote = true) });
    expect(wrote).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

it('config.deployed stores whether notifications is in maintenance', async () => {
  const { tx, calls } = recorder();
  await run('config.deployed', tx);
  expect(calls[0]?.text).toContain('"notifications".maintenance_state');
});
