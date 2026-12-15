import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { processFeedbackBatch } from './index.js';

const HASH = createHash('sha256').update('student@example.test').digest('hex');
const bounce = { resendEventId: 'evt_bounce_1', addressSha256: HASH, reason: 'bounce' };

function setup(messages: unknown[], insert: () => unknown[] | Error = () => [{}]) {
  const { db, calls } = fakeDb((text) => {
    if (text.includes('read_events')) return messages.map((message, i) => ({ msg_id: i + 1, message }));
    if (text.includes('insert into notifications.suppressions')) return insert();
    return [];
  });
  const writes = () => calls.filter((c) => c.text.includes('suppressions'));
  const deleted = () => calls.filter((c) => c.text.includes('pgmq.delete')).map((c) => c.values);
  return { db, calls, writes, deleted };
}

describe('processFeedbackBatch', () => {
  it('suppresses the address hash and deletes the message, as the system actor', async () => {
    const { db, calls, writes, deleted } = setup([bounce]);
    expect(await processFeedbackBatch({ db })).toMatchObject({ read: 1, suppressed: 1 });
    expect(writes()[0]?.values.slice(1)).toEqual([HASH, 'bounce']);
    expect(deleted()).toEqual([['notifications_feedback', '1']]);
    expect(calls[0]?.values).toEqual([10, 60, 5, 'notifications_feedback']);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('lands a redelivered or repeated event on the list once', async () => {
    const { db, deleted } = setup([bounce, { ...bounce, resendEventId: 'evt_complaint_2', reason: 'complaint' }], () => []);
    expect(await processFeedbackBatch({ db })).toMatchObject({ suppressed: 0, duplicate: 2 });
    expect(deleted()).toHaveLength(2);
  });

  it('dead-letters a malformed message, including one carrying a raw address', async () => {
    for (const bad of [{ ...bounce, addressSha256: 'student@example.test' }, { ...bounce, email: 'student@example.test' }, 'nope']) {
      const { db, calls, writes } = setup([bad]);
      expect(await processFeedbackBatch({ db })).toMatchObject({ 'dead-lettered': 1 });
      expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('notifications_feedback_dlq');
      expect(writes()).toHaveLength(0);
    }
  });

  it('leaves the message for a retry when the write fails, and goes on with the batch', async () => {
    let n = 0;
    const { db, deleted } = setup([bounce, { ...bounce, resendEventId: 'evt_2' }], () => (n++ === 0 ? new Error('db') : [{}]));
    expect(await processFeedbackBatch({ db })).toMatchObject({ failed: 1, suppressed: 1 });
    expect(deleted()).toEqual([['notifications_feedback', '2']]);
  });

  it('logs provider event IDs and outcomes only', async () => {
    const entries: object[] = [];
    const { db } = setup([bounce]);
    await processFeedbackBatch({ db, log: (e) => void entries.push(e) });
    expect(entries).toEqual([{ queue: 'notifications_feedback', msgId: '1', outcome: 'suppressed', resendEventId: 'evt_bounce_1' }]);
  });

  it('starts nothing after the deadline', async () => {
    const { db, writes } = setup([bounce]);
    expect(await processFeedbackBatch({ db, now: () => 5 }, 5)).toMatchObject({ read: 1, suppressed: 0 });
    expect(writes()).toHaveLength(0);
  });
});
