import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createNotificationsConsumer } from './consumer.js';

const SECRET = 'current-secret-for-tests-0123456789';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);
const NOW_SEC = NOW_MS / 1000;
const USER = eventFixtures['user.deletion.requested'].data.userId;

function message(n: number, data: object = eventFixtures['user.deletion.requested'].data) {
  return {
    msg_id: String(n),
    read_ct: 1,
    headers: null,
    message: {
      source: 'qmath.profile',
      'detail-type': 'user.deletion.requested',
      meta: { ...eventFixtures['user.deletion.requested'].meta, eventId: `01JF9B${String(n).padStart(2, '0')}K5M7Q9R2T4V6X8Y0A1` },
      data,
    },
  };
}

function setup(batch: object[], opts: { processed?: boolean; tombstoned?: boolean; dispatcherDown?: boolean } = {}) {
  const notified: string[] = [];
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('read_events(')) return batch;
    if (text.includes('insert into notifications.erasure_events')) return [{}];
    if (text.includes('processed_events')) return opts.processed ? [] : [{ event_id: values[0] }];
    if (text.includes('.tombstones') && text.startsWith('select')) return opts.tombstoned ? [{ x: 1 }] : [];
    return [];
  });
  const consumer = createNotificationsConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: async () => undefined,
    notify: async (_tx, n) => {
      if (opts.dispatcherDown) throw new Error('Resend down');
      notified.push(n.detailType);
    },
    now: () => NOW_MS,
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/notifications', { method: 'POST', ...(authorization === null ? {} : { headers: { authorization } }) });
  return { consume: () => consumer(request(`Bearer ${signConsumerToken('notifications', SECRET, NOW_SEC)}`)), consumer, request, calls, notified };
}

describe('createNotificationsConsumer', () => {
  it.each([
    ['no header', null],
    ['token for another module', `Bearer ${signConsumerToken('tutor', SECRET, NOW_SEC)}`],
    ['stale token', `Bearer ${signConsumerToken('notifications', SECRET, NOW_SEC - 3600)}`],
  ])('rejects %s with 401 and touches nothing', async (_name, header) => {
    const { consumer, request, calls } = setup([]);
    const err = await consumer(request(header)).catch((e: unknown) => e);
    expect((err as ProblemError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });

  it('drains notifications_events as the system actor and archives handled messages', async () => {
    const { consume, calls, notified } = setup([message(1)]);
    expect((await consume()).body).toMatchObject({ read: 1, handled: 1, failed: 0 });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'notifications_events']);
    expect(notified).toEqual(['user.deletion.requested']);
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(true);
  });

  it('is idempotent on meta.eventId: a redelivery notifies no more', async () => {
    const { consume, notified } = setup([message(1)], { processed: true });
    expect((await consume()).body).toMatchObject({ duplicate: 1, handled: 0 });
    expect(notified).toEqual([]);
  });

  it('drops events for tombstoned users', async () => {
    const { consume, notified } = setup([message(1)], { tombstoned: true });
    expect((await consume()).body).toMatchObject({ tombstoned: 1 });
    expect(notified).toEqual([]);
  });

  it('leaves a GDPR notification on the queue while no dispatcher works, so read_events dead-letters it after 5 reads', async () => {
    const { consume, calls } = setup([message(1)], { dispatcherDown: true });
    expect((await consume()).body).toMatchObject({ failed: 1, handled: 0 });
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
    expect(calls.find((c) => c.text.includes('read_events('))?.values[2]).toBe(5);
  });

  it('still applies state events without a dispatcher', async () => {
    const consent = {
      ...message(2),
      message: {
        source: 'qmath.profile',
        'detail-type': 'user.consent.changed',
        meta: { ...eventFixtures['user.consent.changed'].meta, eventId: '01JF9B02K5M7Q9R2T4V6X8Y0A1' },
        data: eventFixtures['user.consent.changed'].data,
      },
    };
    const { consume, calls } = setup([consent], { dispatcherDown: true });
    expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
    expect(calls.some((c) => c.text.includes('notifications.preferences'))).toBe(true);
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(true);
  });

  it('moves a message that breaks the contract to notifications_events_dlq at once', async () => {
    const { consume, calls } = setup([message(1, { userId: USER, name: 'Anna' })]);
    expect((await consume()).body).toMatchObject({ 'dead-lettered': 1 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('notifications_events_dlq');
  });
});
