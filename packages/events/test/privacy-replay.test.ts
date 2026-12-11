import { describe, expect, it } from 'vitest';
import { eraseEventTraces } from '../src/privacy.js';
import { REPLAY_HEADER, replayNameOf, replayOutbox } from '../src/replay.js';
import { FakeDb } from './fake-db.js';

describe('eraseEventTraces', () => {
  it('deletes outbox rows through erase_outbox and writes the tombstone in the same transaction', async () => {
    const db = new FakeDb();
    const n = await db.transaction((tx) => eraseEventTraces(tx, 'planner', '01JF8Z3K5M7Q9R2T4V6X8Y0A1B'));
    expect(n).toBe(2);
    expect(db.queries.map((q) => q.text)).toEqual([
      'select "planner".erase_outbox($1) as n',
      'insert into "planner".tombstones (user_id) values ($1) on conflict (user_id) do update set erased_at = now()',
    ]);
    expect(db.tombstones.has('01JF8Z3K5M7Q9R2T4V6X8Y0A1B')).toBe(true);
  });
});

describe('replay', () => {
  it('reads the replay header', () => {
    expect(replayNameOf({ [REPLAY_HEADER]: 'r1' })).toBe('r1');
    for (const h of [null, undefined, {}, { [REPLAY_HEADER]: '' }, { [REPLAY_HEADER]: 3 }, 'x']) expect(replayNameOf(h)).toBeNull();
  });

  it('calls platform.replay_outbox and requires a name and queues', async () => {
    const calls: unknown[][] = [];
    const sql = { query: async (_t: string, v: readonly unknown[] = []) => (calls.push([_t, ...v]), { rows: [{ n: 3 }] as never[] }) };
    const req = { module: 'exams' as const, queues: ['analytics_events'], from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-02T00:00:00Z'), name: 'rb07' };
    expect(await replayOutbox(sql, req)).toBe(3);
    expect(calls[0]).toEqual(['select platform.replay_outbox($1, $2::text[], $3, $4, $5) as n', 'exams', ['analytics_events'], '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 'rb07']);
    await expect(replayOutbox(sql, { ...req, name: ' ' })).rejects.toThrow();
    await expect(replayOutbox(sql, { ...req, queues: [] })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
});
