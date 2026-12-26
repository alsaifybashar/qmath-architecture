import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { runDailyDigest, runReminders } from './index.js';

const USER = '01JF9A00000000000000000001';
const ITEM = '01JF9A00000000000000000002';
const REM = '01JF9A00000000000000000003';
const NOW = Date.parse('2026-12-12T10:00:00Z');

const due = (over: object = {}) => ({
  reminder_id: REM,
  user_id: USER,
  item_id: ITEM,
  channels: ['email', 'inapp'],
  due_at: new Date(NOW - 30_000),
  item_type: 'examDate',
  title: 'Tenta i analys',
  item_due_at: new Date('2026-12-13T08:00:00Z'),
  ...over,
});

function setup(rows: object[] | Error) {
  const { db, calls } = fakeDb((text) => (text.includes('outbox') ? [] : rows));
  const events = () =>
    calls.filter((c) => c.text.includes('"planner".outbox')).map((c) => JSON.parse(String(c.values[3])) as { 'detail-type': string; data: Record<string, unknown> });
  return { db, calls, events };
}

describe('runReminders', () => {
  it('marks due reminders fired and emits planner.reminder.due for each in the same transaction, as the system actor', async () => {
    const { db, calls, events } = setup([due()]);
    expect(await runReminders(db, NOW)).toEqual({ emitted: 1, skipped: 0 });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls[0]?.text).toContain('for update skip locked');
    expect(calls[0]?.text).toContain('planner.tombstones');
    expect(calls[0]?.text).toMatch(/planner\.reminder_pauses p where .* and not p\.cancelled/);
    expect(calls[0]?.values).toEqual([new Date(NOW), 500]);
    expect(events()).toEqual([
      expect.objectContaining({
        'detail-type': 'planner.reminder.due',
        data: {
          userId: USER,
          itemId: ITEM,
          reminderId: REM,
          kind: 'item',
          itemType: 'examDate',
          title: 'Tenta i analys',
          dueAt: '2026-12-13T08:00:00Z',
          channels: ['email', 'inapp'],
          locale: 'sv',
        },
      }),
    ]);
  });

  it('marks a reminder more than a day late fired without emitting', async () => {
    const { db, events } = setup([due({ due_at: new Date(NOW - 25 * 3_600_000) })]);
    expect(await runReminders(db, NOW)).toEqual({ emitted: 0, skipped: 1 });
    expect(events()).toEqual([]);
  });

  it('cuts the title to 120 UTF-16 units without splitting a character', async () => {
    const { db, events } = setup([due({ title: `${'a'.repeat(119)}😀tail` })]);
    await runReminders(db, NOW);
    expect(events()[0]?.data['title']).toBe('a'.repeat(119));
  });

  it('does nothing when nothing is due', async () => {
    const { db, events } = setup([]);
    expect(await runReminders(db, NOW)).toEqual({ emitted: 0, skipped: 0 });
    expect(events()).toEqual([]);
  });

  it('fails as a whole when the database fails, so the rows stay unfired for the next run', async () => {
    const { db } = setup(new Error('db down'));
    await expect(runReminders(db, NOW)).rejects.toThrow('db down');
  });
});

describe('runDailyDigest', () => {
  const at0630 = Date.parse('2026-12-12T05:30:00Z'); // 06:30 in Stockholm (CET)
  const summer0630 = Date.parse('2026-06-12T04:30:00Z'); // 06:30 in Stockholm (CEST)

  it('acts only in the 06 Stockholm hour, in winter and summer time', async () => {
    for (const t of [Date.parse('2026-12-12T06:30:00Z'), Date.parse('2026-06-12T05:30:00Z')]) {
      const { db, calls } = setup([]);
      expect(await runDailyDigest(db, t)).toEqual({ emitted: 0, skipped: 0 });
      expect(calls).toHaveLength(0);
    }
    for (const t of [at0630, summer0630]) {
      const { db, calls } = setup([]);
      await runDailyDigest(db, t);
      expect(calls).toHaveLength(1);
    }
  });

  it('emits one digest per student for today, keyed digest:<date>', async () => {
    const { db, calls, events } = setup([{ user_id: USER, item_id: ITEM, type: 'task', title: 'Läs kapitel 3', due_at: new Date('2026-12-12T15:00:00Z') }]);
    expect(await runDailyDigest(db, at0630)).toEqual({ emitted: 1, skipped: 0 });
    expect(calls[0]?.values).toEqual(['2026-12-12']);
    expect(calls[0]?.text).toContain('distinct on (user_id)');
    expect(calls[0]?.text).toContain('planner.tombstones');
    expect(calls[0]?.text).toMatch(/planner\.reminder_pauses p where .* and not p\.cancelled/);
    expect(events()[0]?.data).toMatchObject({ kind: 'digest', reminderId: 'digest:2026-12-12', itemId: ITEM, channels: ['inapp', 'email'] });
  });
});
