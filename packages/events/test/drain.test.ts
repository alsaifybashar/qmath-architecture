import { SCHEMA_VERSION, eventFixtures } from '@qmath/contracts/events';
import { describe, expect, it, vi } from 'vitest';
import { drainQueue, type DrainLogEntry } from '../src/drain.js';
import { buildEnvelope } from '../src/outbox.js';
import { FakeDb, type FakeMessage } from './fake-db.js';

const ctx = { correlationId: '01JF8Y3K5M7Q9R2T4V6X8Y0A1B' };
const USER = eventFixtures['exam.graded'].data.userId;

function graded(n: number, headers: unknown = null): FakeMessage {
  const env = buildEnvelope('exams', 'exam.graded', structuredClone(eventFixtures['exam.graded'].data), ctx);
  return { msg_id: String(n), read_ct: 1, message: env, headers };
}

describe('drainQueue', () => {
  it('reads at most 10 with a 60 s visibility and 5 reads from <module>_events by default', async () => {
    const db = new FakeDb();
    await drainQueue({ db, module: 'analytics', handlers: {}, batchSize: 50 });
    expect(db.queries[0]?.text).toMatch(/from "analytics"\.read_events\(\$1, \$2, \$3, \$4\)/);
    expect(db.queries[0]?.values).toEqual([10, 60, 5, 'analytics_events']);
  });

  it('never lets a caller raise the dead-letter threshold above 5 reads', async () => {
    const db = new FakeDb();
    await drainQueue({ db, module: 'analytics', handlers: {}, maxReads: 50, visibilitySec: -3 });
    expect(db.queries[0]?.values).toEqual([10, 0, 5, 'analytics_events']);
  });

  it('handles each message once, archives it and records its event id', async () => {
    const db = new FakeDb([graded(1), graded(2)]);
    const handler = vi.fn(async () => {});
    const result = await drainQueue({ db, module: 'analytics', handlers: { 'exam.graded': handler } });
    expect(result).toMatchObject({ read: 2, handled: 2, failed: 0 });
    expect(handler).toHaveBeenCalledTimes(2);
    expect(db.archived).toEqual(['1', '2']);
    expect(db.processed.size).toBe(2);
  });

  it('suppresses a duplicate delivery of the same event id but still archives it', async () => {
    const first = graded(1);
    const again = { ...first, msg_id: '2' };
    const db = new FakeDb([first, again]);
    const handler = vi.fn(async () => {});
    const result = await drainQueue({ db, module: 'analytics', handlers: { 'exam.graded': handler } });
    expect(result).toMatchObject({ handled: 1, duplicate: 1 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(db.archived).toEqual(['1', '2']);
  });

  it('drops events for tombstoned users without calling the handler', async () => {
    const db = new FakeDb([graded(1)]);
    db.tombstones.add(USER);
    const handler = vi.fn(async () => {});
    const result = await drainQueue({ db, module: 'analytics', handlers: { 'exam.graded': handler } });
    expect(result.tombstoned).toBe(1);
    expect(handler).not.toHaveBeenCalled();
    expect(db.archived).toEqual(['1']);
  });

  it('leaves a message unarchived and unrecorded when its handler fails, so it is retried', async () => {
    const db = new FakeDb([graded(1), graded(2)]);
    const log: DrainLogEntry[] = [];
    let calls = 0;
    const result = await drainQueue({
      db,
      module: 'analytics',
      log: (e) => log.push(e),
      handlers: {
        'exam.graded': async () => {
          calls += 1;
          if (calls === 1) throw new TypeError('student@example.com broke it');
        },
      },
    });
    expect(result).toMatchObject({ failed: 1, handled: 1 });
    expect(db.archived).toEqual(['2']);
    expect(db.processed.size).toBe(1);
    expect(log[0]).toMatchObject({ outcome: 'failed', errorName: 'TypeError', msgId: '1', detailType: 'exam.graded' });
    expect(JSON.stringify(log)).not.toMatch(/example\.com/);
  });

  it('passes the replay name and turns side effects off for replayed messages', async () => {
    const db = new FakeDb([graded(1, { 'replay-name': 'rb07-2026-12-11' }), graded(2, {})]);
    const seen: Array<[string | null, boolean]> = [];
    await drainQueue({
      db,
      module: 'analytics',
      handlers: { 'exam.graded': async (_e, c) => void seen.push([c.replayName, c.sideEffects]) },
    });
    expect(seen).toEqual([
      ['rb07-2026-12-11', false],
      [null, true],
    ]);
  });

  it('dead-letters a message that breaks the contract at once, keeping its headers', async () => {
    const bad = graded(1, { 'replay-name': 'r1' });
    (bad.message as Record<string, unknown>)['data'] = { userId: 'nope' };
    const db = new FakeDb([bad, { msg_id: '2', read_ct: 1, message: 'garbage', headers: null }]);
    const result = await drainQueue({ db, module: 'analytics', handlers: { 'exam.graded': vi.fn() } });
    expect(result['dead-lettered']).toBe(2);
    expect(db.sent.map((s) => s.queue)).toEqual(['analytics_events_dlq', 'analytics_events_dlq']);
    expect(db.sent[0]?.headers).toEqual({ 'replay-name': 'r1', 'dlq-reason': 'invalid-detail' });
    expect(db.archived).toEqual(['1', '2']);
  });

  it('leaves an unknown detail-type on the queue for a newer build instead of dead-lettering it', async () => {
    const msg = graded(1);
    (msg.message as Record<string, unknown>)['detail-type'] = 'exam.regraded';
    const db = new FakeDb([msg]);
    const log: DrainLogEntry[] = [];
    expect(await drainQueue({ db, module: 'analytics', handlers: {}, log: (e) => log.push(e) })).toMatchObject({ failed: 1 });
    expect(db.archived).toEqual([]);
    expect(db.sent).toEqual([]);
    expect(log[0]).toMatchObject({ errorName: 'UnknownDetailType' });
  });

  it('dead-letters a message whose source may not publish its detail-type', async () => {
    const forged = graded(1);
    (forged.message as Record<string, unknown>)['source'] = 'qmath.tutor';
    const missing = graded(2);
    delete (missing.message as Record<string, unknown>)['source'];
    const db = new FakeDb([forged, missing]);
    const handler = vi.fn();
    expect((await drainQueue({ db, module: 'analytics', handlers: { 'exam.graded': handler } }))['dead-lettered']).toBe(2);
    expect(handler).not.toHaveBeenCalled();
    expect(db.sent.map((s) => (s.headers as Record<string, unknown>)['dlq-reason'])).toEqual(['invalid-envelope', 'invalid-envelope']);
  });

  it('archives events the module has no handler for', async () => {
    const db = new FakeDb([graded(1)]);
    expect((await drainQueue({ db, module: 'analytics', handlers: {} })).ignored).toBe(1);
    expect(db.archived).toEqual(['1']);
  });

  it('accepts a newer schemaVersion with unknown fields (events.md §1)', async () => {
    const msg = graded(1);
    const env = msg.message as { meta: Record<string, unknown>; data: Record<string, unknown> };
    env.meta['schemaVersion'] = SCHEMA_VERSION + 1;
    env.data['addedLater'] = true;
    const received: unknown[] = [];
    const db = new FakeDb([msg]);
    const handlers = { 'exam.graded': async (e: { data: unknown }) => void received.push(e.data) };
    expect((await drainQueue({ db, module: 'analytics', handlers })).handled).toBe(1);
    expect(received[0]).not.toHaveProperty('addedLater');
  });

  it('refuses another module queue or a dead-letter queue', async () => {
    const db = new FakeDb();
    await expect(drainQueue({ db, module: 'analytics', queue: 'exams_events', handlers: {} })).rejects.toThrow();
    await expect(drainQueue({ db, module: 'tutor', queue: 'tutor_events_dlq', handlers: {} })).rejects.toThrow();
    expect(db.queries).toHaveLength(0);
  });
});
