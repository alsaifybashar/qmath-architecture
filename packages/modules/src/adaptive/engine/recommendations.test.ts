import type { Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { rebuildSummary, refreshRecommendations } from './recommendations.js';

const NOW = Date.parse('2026-12-13T10:00:00Z');
const NO_LINKS = new Map<string, string[]>();
const USER = '01JF9A00000000000000000001';
const COURSE = '01JF9A0000000000000000000C';
const T1 = '01JF9A00000000000000000T01';
const T2 = '01JF9A00000000000000000T02';

/** A transaction whose queries answer from `respond`; records every query. */
function fakeTx(respond: (text: string, values: readonly unknown[]) => unknown[] | Error = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      const rows = respond(text, values);
      if (rows instanceof Error) throw rows;
      return { rows: rows as R[] };
    },
  };
  return { tx, calls, find: (fragment: string) => calls.find((c) => c.text.includes(fragment)) };
}

describe('refreshRecommendations', () => {
  const ITEMS = [
    { item_id: '01JF9A000000000000000000E1', topic_ids: [T1] },
    { item_id: '01JF9A000000000000000000E2', topic_ids: [T2] },
  ];
  const world = (existing: unknown[]) => (text: string) => {
    if (text.includes('adaptive.practice_days')) return [];
    if (text.includes('from adaptive.mastery')) {
      return [
        { topic_id: T1, course_id: COURSE, mastery: '0.1' },
        { topic_id: T2, course_id: COURSE, mastery: '0.2' },
      ];
    }
    if (text.includes('from adaptive.topic_items')) return ITEMS;
    if (text.includes('from adaptive.recommendations')) return existing;
    return [];
  };

  it('keeps the ID of a recommendation that stays, drops stale ones, and reports a new top', async () => {
    const { tx, find } = fakeTx(
      world([
        { recommendation_id: 'R-OLD-TOP', item_id: 'gone', reason_code: 'WEAK_TOPIC', hidden: false },
        { recommendation_id: 'R-E2', item_id: '01JF9A000000000000000000E2', reason_code: 'WEAK_TOPIC', hidden: false },
      ]),
    );
    const top = await refreshRecommendations(tx, USER, NOW, NO_LINKS);
    expect(find('delete from adaptive.recommendations')?.values).toEqual([USER, ['R-OLD-TOP']]);
    const upsert = find('insert into adaptive.recommendations')?.values as unknown[][];
    expect(upsert[1]?.[1]).toBe('R-E2');
    expect(upsert[5]).toEqual([0, 1]);
    expect(top).toEqual({
      userId: USER,
      recommendationId: upsert[1]?.[0],
      nextItem: { type: 'exercise', id: '01JF9A000000000000000000E1' },
      reasonCode: 'WEAK_TOPIC',
    });
  });

  it('stores and reports the earlier topic first when a weaker one builds on it', async () => {
    const { tx, find } = fakeTx(world([]));
    expect(await refreshRecommendations(tx, USER, NOW, new Map([[T1, [T2]]]))).toMatchObject({ nextItem: { id: '01JF9A000000000000000000E2' }, reasonCode: 'EARLIER_TOPIC' });
    const upsert = find('insert into adaptive.recommendations')?.values as unknown[][];
    expect(upsert[4]).toEqual(['EARLIER_TOPIC', 'WEAK_TOPIC']);
    expect(upsert[6]).toEqual([T2, T1]);
  });

  it('reports nothing when the top recommendation did not change', async () => {
    const { tx } = fakeTx(world([{ recommendation_id: 'R-E1', item_id: '01JF9A000000000000000000E1', reason_code: 'WEAK_TOPIC', hidden: false }]));
    expect(await refreshRecommendations(tx, USER, NOW, NO_LINKS)).toBeUndefined();
  });

  it('never re-offers a dismissed or snoozed item and leaves its row alone', async () => {
    const { tx, find } = fakeTx(world([{ recommendation_id: 'R-E1', item_id: '01JF9A000000000000000000E1', reason_code: 'WEAK_TOPIC', hidden: true }]));
    const top = await refreshRecommendations(tx, USER, NOW, NO_LINKS);
    expect(top?.nextItem.id).toBe('01JF9A000000000000000000E2');
    expect(find('delete from adaptive.recommendations')).toBeUndefined();
    expect((find('insert into adaptive.recommendations')?.values as unknown[][])[3]).toEqual(['01JF9A000000000000000000E2']);
  });

  it('stores the topic of a recommendation and leaves out what the student has attempted', async () => {
    const { tx, find } = fakeTx((text) => (text.includes('attempted_exercises') ? [{ exercise_id: ITEMS[0]?.item_id }] : world([])(text)));
    await refreshRecommendations(tx, USER, NOW, NO_LINKS);
    const upsert = find('insert into adaptive.recommendations')?.values as unknown[][];
    expect(upsert[3]).toEqual([ITEMS[1]?.item_id]);
    expect(upsert[6]).toEqual([T2]);
  });

  it('recommends the review of a strong topic once it is due', async () => {
    const strong = (day?: string) => (text: string) => {
      if (text.includes('adaptive.practice_days')) return day === undefined ? [] : [{ topic_id: T1, day, failed: true }];
      return text.includes('from adaptive.mastery') ? [{ topic_id: T1, course_id: COURSE, mastery: '0.9' }] : world([])(text);
    };
    expect(await refreshRecommendations(fakeTx(strong('2026-12-12')).tx, USER, NOW, NO_LINKS)).toMatchObject({ reasonCode: 'REVIEW_DUE' });
    expect(await refreshRecommendations(fakeTx(strong('2026-12-13')).tx, USER, NOW, NO_LINKS)).toBeUndefined();
    expect(await refreshRecommendations(fakeTx(strong()).tx, USER, NOW, NO_LINKS)).toBeUndefined();
  });

  it('writes nothing for a student without content to recommend', async () => {
    const { tx, find } = fakeTx((text) => (text.includes('from adaptive.mastery') ? [] : []));
    expect(await refreshRecommendations(tx, USER, NOW, NO_LINKS)).toBeUndefined();
    expect(find('insert into adaptive.recommendations')).toBeUndefined();
  });
});

describe('rebuildSummary', () => {
  it("sets today's point to the mean mastery and stamps the rebuild date", async () => {
    const { tx, calls } = fakeTx((text) =>
      text.includes('avg(mastery)') ? [{ mean: '0.55', summary: { progress: [{ date: '2026-12-12', mastery: 0.5 }] } }] : [],
    );
    await rebuildSummary(tx, USER, '2026-12-13');
    expect(JSON.parse(calls[1]?.values[1] as string)).toEqual({
      progress: [{ date: '2026-12-12', mastery: 0.5 }, { date: '2026-12-13', mastery: 0.55 }],
      rebuiltOn: '2026-12-13',
    });
  });

  it('keeps the series as it is for a student with no mastery left', async () => {
    const { tx, calls } = fakeTx((text) => (text.includes('avg(mastery)') ? [{ mean: null, summary: null }] : []));
    await rebuildSummary(tx, USER, '2026-12-13');
    expect(JSON.parse(calls[1]?.values[1] as string)).toEqual({ progress: [], rebuiltOn: '2026-12-13' });
  });
});
