import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createBillingConsumer } from './consumer.js';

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

function setup(batch: object[], opts: { processed?: boolean; tombstoned?: boolean; stripeDown?: boolean } = {}) {
  const cancels: string[] = [];
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('read_events(')) return batch;
    if (text.includes('processed_events')) return opts.processed ? [] : [{ event_id: values[0] }];
    if (text.includes('.tombstones') && text.startsWith('select')) return opts.tombstoned ? [{ x: 1 }] : [];
    if (text.includes('from billing.subscriptions')) return [{ stripe_subscription_id: 'sub_A' }];
    return [];
  });
  const consumer = createBillingConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: async () => undefined,
    stripe: {
      cancelSubscription: async (id) => {
        if (opts.stripeDown) throw new Error('Stripe down');
        cancels.push(id);
      },
      deleteCustomer: async () => undefined,
    },
    now: () => NOW_MS,
  });
  const request = (authorization: string | null) =>
    new Request('https://example.test/api/internal/consumers/billing', { method: 'POST', ...(authorization === null ? {} : { headers: { authorization } }) });
  return { consume: () => consumer(request(`Bearer ${signConsumerToken('billing', SECRET, NOW_SEC)}`)), consumer, request, calls, cancels };
}

describe('createBillingConsumer', () => {
  it.each([
    ['no header', null],
    ['token for another module', `Bearer ${signConsumerToken('tutor', SECRET, NOW_SEC)}`],
    ['stale token', `Bearer ${signConsumerToken('billing', SECRET, NOW_SEC - 3600)}`],
  ])('rejects %s with 401 and touches nothing', async (_name, header) => {
    const { consumer, request, calls } = setup([]);
    const err = await consumer(request(header)).catch((e: unknown) => e);
    expect((err as ProblemError).code).toBe('UNAUTHENTICATED');
    expect(calls).toHaveLength(0);
  });

  it('drains billing_events as the system actor and archives handled messages', async () => {
    const { consume, calls, cancels } = setup([message(1)]);
    expect((await consume()).body).toMatchObject({ read: 1, handled: 1, failed: 0 });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.find((c) => c.text.includes('read_events('))?.values).toEqual([10, 60, 5, 'billing_events']);
    expect(cancels).toEqual(['sub_A']);
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(true);
  });

  it('is idempotent on meta.eventId: a redelivery calls Stripe no more', async () => {
    const { consume, cancels } = setup([message(1)], { processed: true });
    expect((await consume()).body).toMatchObject({ duplicate: 1, handled: 0 });
    expect(cancels).toEqual([]);
  });

  it('drops events for tombstoned users', async () => {
    const { consume, cancels } = setup([message(1)], { tombstoned: true });
    expect((await consume()).body).toMatchObject({ tombstoned: 1 });
    expect(cancels).toEqual([]);
  });

  it('leaves the message for a retry when Stripe fails', async () => {
    const { consume, calls } = setup([message(1)], { stripeDown: true });
    expect((await consume()).body).toMatchObject({ failed: 1 });
    expect(calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
  });

  it('moves a message that breaks the contract to billing_events_dlq at once', async () => {
    const { consume, calls } = setup([message(1, { userId: USER, name: 'Anna' })]);
    expect((await consume()).body).toMatchObject({ 'dead-lettered': 1 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('billing_events_dlq');
  });
});
