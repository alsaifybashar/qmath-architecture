import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import type { DrainLogEntry } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { Quotas } from '../quotas/reserve.js';
import { createAiGradingConsumer } from './consumer.js';

const SECRET = 'current-secret-for-tests-0123456789';
const NOW_MS = Date.UTC(2026, 11, 18, 10, 0, 0);

const message = (n: number, readCt = 1) => {
  const f = eventFixtures['ai.grading.requested'];
  return {
    msg_id: String(n),
    read_ct: readCt,
    headers: null,
    message: { source: 'qmath.exams', 'detail-type': 'ai.grading.requested', meta: { ...f.meta, eventId: `01JF9B${String(n).padStart(2, '0')}K5M7Q9R2T4V6X8Y0A1` }, data: f.data },
  };
};

function setup(o: { batches: object[][]; breaker?: string; failBedrock?: boolean }) {
  const queue = [...o.batches];
  const { db, calls } = fakeDb((text) => {
    if (text.includes('read_events(')) return queue.shift() ?? [];
    if (text.startsWith('insert into tutor.processed_events')) return [{ event_id: 'x' }];
    if (text.includes('insert into tutor.pending_ai_grading')) return [{ parked: true }];
    return [];
  });
  const quotas = {
    reserve: async () => {
      throw new Error('accounting down');
    },
    settle: async () => undefined,
    release: async () => undefined,
  } as unknown as Quotas;
  const bedrock = {
    breaker: () => ({ current: o.breaker ?? 'CLOSED' }),
    converse: async () => {
      throw new Error('not called');
    },
  };
  const log: DrainLogEntry[] = [];
  const consume = createAiGradingConsumer({
    db, bedrock, quotas, secrets: () => ({ current: SECRET }), log: (e) => log.push(e), now: () => NOW_MS,
    store: { read: async () => 'x', writeFeedback: async () => undefined },
  });
  const request = (secret = SECRET) =>
    new Request('https://qmath.test/api/internal/consumers/tutor', {
      method: 'POST',
      headers: { authorization: `Bearer ${signConsumerToken('tutor', secret, NOW_MS / 1000)}` },
    });
  return { consume, request, calls, log };
}

describe('createAiGradingConsumer', () => {
  it('rejects a bad consumer token with 401 and reads nothing', async () => {
    const t = setup({ batches: [[message(1)]] });
    await expect(t.consume(t.request('x'.repeat(40)))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(t.calls).toEqual([]);
  });

  it('reads nothing while the grading breaker is open, so requests keep their reads', async () => {
    const t = setup({ batches: [[message(1)]], breaker: 'OPEN' });
    expect((await t.consume(t.request())).body).toMatchObject({ read: 0 });
    expect(t.calls).toEqual([]);
  });

  it('drains tutor_ai_grading one request at a time with a long visibility, until the queue is empty', async () => {
    const t = setup({ batches: [[message(1)], [message(2)], []] });
    const res = await t.consume(t.request());
    expect(res.body).toMatchObject({ read: 2, failed: 2 });
    const reads = t.calls.filter((c) => c.text.includes('read_events('));
    expect(reads).toHaveLength(3);
    for (const r of reads) expect(r.values).toEqual([1, 240, 6, 'tutor_ai_grading']);
  });

  it('leaves a failed request on the queue for a retry', async () => {
    const t = setup({ batches: [[message(1, 3)], []] });
    await t.consume(t.request());
    expect(t.log).toEqual([expect.objectContaining({ queue: 'tutor_ai_grading', outcome: 'failed', errorName: 'Error' })]);
    expect(t.calls.some((c) => c.text.includes('pgmq.archive'))).toBe(false);
  });

  it('parks a request that fails on its 5th read instead of dead-lettering it', async () => {
    const t = setup({ batches: [[message(1, 5)], []] });
    expect((await t.consume(t.request())).body).toMatchObject({ read: 1, handled: 1, failed: 0, 'dead-lettered': 0 });
    expect(t.calls.some((c) => c.text.includes('insert into tutor.pending_ai_grading'))).toBe(true);
    expect(t.calls.some((c) => c.text.includes('_dlq'))).toBe(false);
  });

  it('dead-letters a message that breaks the contract at once', async () => {
    const bad = { ...message(1), message: { source: 'qmath.exams', 'detail-type': 'ai.grading.requested', meta: {}, data: {} } };
    const t = setup({ batches: [[bad], []] });
    expect((await t.consume(t.request())).body).toMatchObject({ read: 1, 'dead-lettered': 1 });
    expect(t.calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('tutor_ai_grading_dlq');
  });
});
