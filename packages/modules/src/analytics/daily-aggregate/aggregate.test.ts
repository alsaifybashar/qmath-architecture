import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { dailyAggregate } from './aggregate.js';

const NOW = Date.parse('2026-12-13T03:00:00Z');
const flat = (s: string) => s.replace(/\s+/g, ' ');

describe('dailyAggregate', () => {
  it('rebuilds yesterday and the day before as the system actor, delete before insert, in UTC day bounds', async () => {
    const { db, calls } = fakeDb((text) => (text.includes('returning 1') ? [{}, {}] : []));
    const result = await dailyAggregate(db, { now: NOW });
    expect(result).toEqual({
      done: [
        { day: '2026-12-11', learners: 2, topics: 2, aggregates: 2 },
        { day: '2026-12-12', learners: 2, topics: 2, aggregates: 2 },
      ],
      failed: [],
    });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    const day = calls.slice(6).map((c) => flat(c.text));
    expect(day.slice(0, 3)).toEqual([
      'delete from analytics.daily_aggregates where day = $1::date',
      'delete from analytics.tutor_topics where day = $1::date',
      'delete from analytics.daily_activity where day = $1::date',
    ]);
    expect(day[3]).toContain('insert into analytics.daily_activity');
    expect(calls[9]?.values).toEqual(['2026-12-12', '2026-12-12T00:00:00.000Z', '2026-12-13T00:00:00.000Z']);
  });

  it('curates only learning facts of users with a pseudonym and no tombstone', async () => {
    const { db, calls } = fakeDb();
    await dailyAggregate(db, { now: NOW, days: 1 });
    for (const c of calls.filter((x) => /insert into analytics\.(daily_activity|tutor_topics)/.test(x.text))) {
      const sql = flat(c.text);
      expect(sql).toContain('join analytics.pseudonyms p on p.pseudo_id = e.pseudo_id');
      expect(sql).toContain("e.category = 'learning'");
      expect(sql).toContain('not exists (select 1 from analytics.tombstones t where t.user_id = p.user_id)');
    }
  });

  it('sums study seconds from lessons and exams only: the seconds of an exercise answer are the browser\'s, idle time included', async () => {
    const { db, calls } = fakeDb();
    await dailyAggregate(db, { now: NOW, days: 1 });
    const sql = flat(calls.find((c) => c.text.includes('insert into analytics.daily_activity'))?.text ?? '');
    expect(sql).toContain("filter (where e.name in ('lesson.completed', 'exam.submitted'))");
  });

  it('publishes an aggregate only for cells with at least 10 learners', async () => {
    const { db, calls } = fakeDb();
    await dailyAggregate(db, { now: NOW, days: 1 });
    const sql = flat(calls.find((c) => c.text.includes('insert into analytics.daily_aggregates'))?.text ?? '');
    expect(sql).toContain('having count(*) filter (where m.v > 0) >= 10');
  });

  it('keeps building the other days when one fails, and reports the failed day', async () => {
    const errors: string[] = [];
    const { db } = fakeDb((text, values) => (text.includes('delete') && values[0] === '2026-12-11' ? new Error('db down') : []));
    const result = await dailyAggregate(db, { now: NOW, onError: (day) => void errors.push(day) });
    expect(result.failed).toEqual(['2026-12-11']);
    expect(result.done.map((d) => d.day)).toEqual(['2026-12-12']);
    expect(errors).toEqual(['2026-12-11']);
  });

  it('never rebuilds a day whose raw events may already be purged', async () => {
    const { db } = fakeDb();
    const result = await dailyAggregate(db, { now: NOW, days: 365 });
    expect(result.done).toHaveLength(25);
    expect(result.done[0]?.day).toBe('2026-11-18');
  });
});
