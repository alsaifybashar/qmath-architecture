import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { fakeDb } from '../../fake-db.test-helper.js';
import { recordActivity, runStreakAtRisk } from './index.js';

const USER = '01JF9A00000000000000000001';
const ctx = { correlationId: '01JF9A0000000000000000000C', causationId: '01JF9A0000000000000000000E' };
type Streak = { current_days: number; longest_days: number; last_active_day: string | null };

function fakeTx(opts: { before?: Streak; newDay?: boolean; after?: Streak }) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      if (text.includes('for update')) return { rows: (opts.before ? [opts.before] : []) as R[] };
      if (text.includes('insert into planner.habit_days')) return { rows: (opts.newDay === false ? [] : [{}]) as R[] };
      if (text.includes('update planner.streaks')) return { rows: (opts.after ? [opts.after] : []) as R[] };
      return { rows: [] as R[] };
    },
  };
  const events = () => calls.filter((c) => c.text.includes('"planner".outbox')).map((c) => JSON.parse(String(c.values[3])));
  return { tx, calls, events };
}

describe('recordActivity', () => {
  const zero = { current_days: 0, longest_days: 0, last_active_day: null };

  it('records the Stockholm date and emits study.streak.updated when the streak grows', async () => {
    const { tx, calls, events } = fakeTx({ before: zero, after: { current_days: 1, longest_days: 1, last_active_day: '2026-12-13' } });
    // 23:30 UTC on the 12th is already the 13th in Stockholm.
    expect(await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-12-12T23:30:00Z' }, ctx, Date.parse('2026-12-13T08:00:00Z'))).toBe(true);
    expect(calls.find((c) => c.text.includes('insert into planner.habit_days'))?.values).toEqual([USER, 'b2c', '2026-12-13']);
    expect(events()).toEqual([
      expect.objectContaining({
        'detail-type': 'study.streak.updated',
        data: { userId: USER, currentDays: 1, longestDays: 1, date: '2026-12-13' },
        meta: expect.objectContaining({ correlationId: ctx.correlationId, causationId: ctx.causationId }),
      }),
    ]);
  });

  it('locks the streak row before touching the habit days', async () => {
    const { tx, calls } = fakeTx({ before: zero, after: zero });
    await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-12-12T10:00:00Z' }, ctx);
    const order = calls.map((c) => (c.text.includes('for update') ? 'lock' : c.text.includes('habit_days (') ? 'day' : null)).filter(Boolean);
    expect(order).toEqual(['lock', 'day']);
  });

  it('a second event for the same day changes nothing and emits nothing', async () => {
    const { tx, calls, events } = fakeTx({ before: zero, newDay: false });
    expect(await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-12-12T10:00:00Z' }, ctx)).toBe(false);
    expect(calls.some((c) => c.text.includes('update planner.streaks'))).toBe(false);
    expect(events()).toEqual([]);
  });

  it('a late event for an old day that leaves the streak unchanged emits nothing', async () => {
    const same = { current_days: 3, longest_days: 5, last_active_day: '2026-12-12' };
    const { tx, events } = fakeTx({ before: same, after: same });
    expect(await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-11-01T10:00:00Z' }, ctx)).toBe(false);
    expect(events()).toEqual([]);
  });

  it('recomputes from the habit days, so out-of-order days join the right run', async () => {
    const { tx, calls } = fakeTx({ before: zero, after: zero });
    await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-12-12T10:00:00Z' }, ctx);
    const update = calls.find((c) => c.text.includes('update planner.streaks'))?.text ?? '';
    expect(update).toContain('row_number() over (order by day)');
    expect(update).toContain('greatest(s.longest_days');
  });

  it('reports a streak that already ended as 0 current days', async () => {
    const { tx, events } = fakeTx({ before: zero, after: { current_days: 4, longest_days: 4, last_active_day: '2026-11-20' } });
    await recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-11-19T10:00:00Z' }, ctx, Date.parse('2026-12-13T08:00:00Z'));
    expect(events()[0]?.data).toEqual({ userId: USER, currentDays: 0, longestDays: 4, date: '2026-11-20' });
  });

  it('propagates a database error so the consumer retries the event', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(recordActivity(tx, { userId: USER, tenantId: 'b2c', at: '2026-12-12T10:00:00Z' }, ctx)).rejects.toThrow('db down');
  });
});

describe('runStreakAtRisk', () => {
  it('acts only in the 19 Stockholm hour', async () => {
    const { db, calls } = fakeDb(() => []);
    expect(await runStreakAtRisk(db, Date.parse('2026-12-12T19:00:00Z'))).toEqual({ emitted: 0 });
    expect(calls).toHaveLength(0);
  });

  it('emits study.streak.at-risk for live streaks with no activity today, as the system actor', async () => {
    const { db, calls } = fakeDb((text) => (text.includes('from planner.streaks') ? [{ user_id: USER, current_days: 4 }] : []));
    expect(await runStreakAtRisk(db, Date.parse('2026-12-12T18:00:00Z'))).toEqual({ emitted: 1 });
    expect(calls[0]?.values).toEqual(['2026-12-12']);
    expect(calls[0]?.text).toContain('planner.tombstones');
    expect(calls[0]?.text).toContain('planner.reminder_pauses');
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    const event = JSON.parse(String(calls.find((c) => c.text.includes('"planner".outbox'))?.values[3]));
    expect(event).toMatchObject({ 'detail-type': 'study.streak.at-risk', data: { userId: USER, currentDays: 4 } });
  });
});
