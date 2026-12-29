import { describe, expect, it } from 'vitest';
import { MAX_RECOMMENDATIONS, PROGRESS_DAYS, appendProgress, rankRecommendations } from './ranking.js';

describe('appendProgress', () => {
  it('replaces the point for the same date and keeps the series sorted', () => {
    const series = [{ date: '2026-12-02', mastery: 0.5 }, { date: '2026-12-01', mastery: 0.4 }];
    expect(appendProgress(series, '2026-12-02', 0.61234)).toEqual([
      { date: '2026-12-01', mastery: 0.4 },
      { date: '2026-12-02', mastery: 0.6123 },
    ]);
  });

  it('keeps only the last 90 points', () => {
    const series = Array.from({ length: PROGRESS_DAYS }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), mastery: 0.1 }));
    const next = appendProgress(series, '2026-12-31', 0.9);
    expect(next).toHaveLength(PROGRESS_DAYS);
    expect(next[0]?.date).toBe('2026-01-02');
    expect(next.at(-1)).toEqual({ date: '2026-12-31', mastery: 0.9 });
  });
});

describe('rankRecommendations', () => {
  const TODAY = '2026-12-13';
  const NO_LINKS = new Map<string, string[]>();
  const LATER = '2026-12-14';
  const ex = (itemId: string, ...topicIds: string[]) => ({ itemId, topicIds });

  it('ranks weak topics first (weakest first), then a review that is due', () => {
    const topics = [
      { topicId: 'T2', mastery: 0.35, reviewOn: LATER },
      { topicId: 'T1', mastery: 0.1, reviewOn: LATER },
      { topicId: 'T3', mastery: 0.9, reviewOn: TODAY },
      { topicId: 'T4', mastery: 0.9, reviewOn: LATER },
    ];
    const items = [ex('E1', 'T1'), ex('E2', 'T2'), ex('E3', 'T3'), ex('E4', 'T4'), ex('E5', 'T5')];
    expect(rankRecommendations(topics, items, new Set(), new Set(), TODAY, NO_LINKS)).toEqual([
      { itemType: 'exercise', itemId: 'E1', reasonCode: 'WEAK_TOPIC', topicId: 'T1' },
      { itemType: 'exercise', itemId: 'E2', reasonCode: 'WEAK_TOPIC', topicId: 'T2' },
      { itemType: 'exercise', itemId: 'E3', reasonCode: 'REVIEW_DUE', topicId: 'T3' },
    ]);
  });

  it('never offers a hidden item, and never the same item twice', () => {
    const topics = [{ topicId: 'T1', mastery: 0.1, reviewOn: LATER }, { topicId: 'T2', mastery: 0.2, reviewOn: LATER }];
    const items = [ex('E1', 'T1', 'T2'), ex('E2', 'T1'), ex('E3', 'T2')];
    expect(rankRecommendations(topics, items, new Set(['E1']), new Set(), TODAY, NO_LINKS).map((r) => r.itemId)).toEqual(['E2', 'E3']);
    expect(rankRecommendations(topics, items, new Set(), new Set(), TODAY, NO_LINKS).map((r) => r.itemId)).toEqual(['E1', 'E3']);
  });

  it('gives a weak topic only an exercise not attempted yet, and none when all are', () => {
    const topics = [{ topicId: 'T1', mastery: 0.1, reviewOn: LATER }];
    const items = [ex('E1', 'T1'), ex('E2', 'T1')];
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1']), TODAY, NO_LINKS).map((r) => r.itemId)).toEqual(['E2']);
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1', 'E2']), TODAY, NO_LINKS)).toEqual([]);
  });

  it('reviews with a new exercise when there is one, else repeats one', () => {
    const topics = [{ topicId: 'T1', mastery: 0.9, reviewOn: TODAY }];
    const items = [ex('E1', 'T1'), ex('E2', 'T1')];
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1']), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E2', reasonCode: 'REVIEW_DUE' }]);
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1', 'E2']), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E1', reasonCode: 'REVIEW_DUE' }]);
  });

  it('caps the list', () => {
    const topics = Array.from({ length: 20 }, (_, i) => ({ topicId: `W${String(i).padStart(2, '0')}`, mastery: 0.1, reviewOn: LATER }));
    const items = topics.map((t) => ex(`E${t.topicId}`, t.topicId));
    expect(rankRecommendations(topics, items, new Set(), new Set(), TODAY, NO_LINKS)).toHaveLength(MAX_RECOMMENDATIONS);
  });

  it('returns nothing without content', () => {
    expect(rankRecommendations([{ topicId: 'T1', mastery: 0.1, reviewOn: LATER }], [], new Set(), new Set(), TODAY, NO_LINKS)).toEqual([]);
  });

  describe('the level of the exercise (LRN-60)', () => {
    const lv = (itemId: string, difficulty: 'easy' | 'medium' | 'hard' | null, ...topicIds: string[]) => ({ itemId, topicIds, difficulty });
    const items = [lv('E1', 'hard', 'T1'), lv('E2', null, 'T1'), lv('E3', 'easy', 'T1')];

    it('recommends an easy exercise for a weak topic and a hard one for a due review of a strong topic', () => {
      const weak = [{ topicId: 'T1', mastery: 0.2, reviewOn: LATER }];
      expect(rankRecommendations(weak, items, new Set(), new Set(), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E3', reasonCode: 'WEAK_TOPIC' }]);
      const strong = [{ topicId: 'T1', mastery: 0.9, reviewOn: TODAY }];
      expect(rankRecommendations(strong, items, new Set(), new Set(), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E1', reasonCode: 'REVIEW_DUE' }]);
    });

    it('after two misses leads with the easy exercise, and says the lesson explains it when none is left', () => {
      const topics = [{ topicId: 'T1', mastery: 0.2, misses: 2, reviewOn: LATER }];
      expect(rankRecommendations(topics, items, new Set(), new Set(), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E3', reasonCode: 'WEAK_TOPIC' }]);
      expect(rankRecommendations(topics, items, new Set(), new Set(['E3']), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E2', reasonCode: 'LESSON_FIRST' }]);
      // No exercise of the topic has a level: null means medium, so nothing says that no easy one is left.
      const unlevelled = [lv('E5', null, 'T1'), lv('E6', null, 'T1')];
      expect(rankRecommendations(topics, unlevelled, new Set(), new Set(), TODAY, NO_LINKS)).toMatchObject([{ reasonCode: 'WEAK_TOPIC' }]);
      expect(rankRecommendations([{ topicId: 'T1', mastery: 0.2, misses: 1, reviewOn: LATER }], items, new Set(), new Set(['E3']), TODAY, NO_LINKS)).toMatchObject([{ itemId: 'E2', reasonCode: 'WEAK_TOPIC' }]);
    });

    it('keeps EARLIER_TOPIC when a weak topic builds on one with two misses', () => {
      const topics = [{ topicId: 'T1', mastery: 0.3, misses: 2, reviewOn: LATER }, { topicId: 'T2', mastery: 0.1, reviewOn: LATER }];
      const links = new Map([['T2', ['T1']]]);
      expect(rankRecommendations(topics, [...items.slice(0, 2), lv('E4', 'hard', 'T2')], new Set(), new Set(), TODAY, links)[0]).toMatchObject({ itemId: 'E2', reasonCode: 'EARLIER_TOPIC' });
    });

    it('keeps the order of the weak topics', () => {
      const topics = [{ topicId: 'T1', mastery: 0.3, reviewOn: LATER }, { topicId: 'T2', mastery: 0.1, reviewOn: LATER }];
      expect(rankRecommendations(topics, [...items, lv('E4', 'hard', 'T2')], new Set(), new Set(), TODAY, NO_LINKS).map((r) => r.itemId)).toEqual(['E4', 'E3']);
    });
  });

  describe('with topics that build on others', () => {
    /** Weak topics by mastery, each with one exercise named after it. */
    const rank = (mastery: Record<string, number>, links: Record<string, string[]>, { hidden = [] as string[], attempted = [] as string[] } = {}) => {
      const topics = Object.entries(mastery).map(([topicId, m]) => ({ topicId, mastery: m, reviewOn: LATER }));
      const items = Object.keys(mastery).map((t) => ex(`E-${t}`, t));
      return rankRecommendations(topics, items, new Set(hidden.map((t) => `E-${t}`)), new Set(attempted.map((t) => `E-${t}`)), TODAY, new Map(Object.entries(links))).map((r) => `${r.topicId} ${r.reasonCode}`);
    };
    const weak = { integrals: 0.1, algebra: 0.3 };

    it('leads with the weak topic that a weaker one builds on', () => {
      expect(rank(weak, { integrals: ['algebra'] })).toEqual(['algebra EARLIER_TOPIC', 'integrals WEAK_TOPIC']);
    });

    it('ranks as before without a link, or with one between topics that are not both weak', () => {
      const before = ['integrals WEAK_TOPIC', 'algebra WEAK_TOPIC'];
      expect(rank(weak, {})).toEqual(before);
      expect(rank(weak, { algebra: ['sets'], limits: ['integrals'] })).toEqual(before);
      expect(rank({ ...weak, algebra: 0.8 }, { integrals: ['algebra'] })).toEqual(['integrals WEAK_TOPIC']);
      expect(rank({ integrals: 0.1 }, { integrals: ['algebra'] })).toEqual(['integrals WEAK_TOPIC']);
    });

    it.each([['strong', { limits: 0.9 }], ['never practised', {}]])('follows a link through a topic that is %s', (_, limits) => {
      expect(rank({ ...weak, ...limits }, { integrals: ['limits'], limits: ['algebra'] })).toEqual(['algebra EARLIER_TOPIC', 'integrals WEAK_TOPIC']);
    });

    it('takes the weakest of two earlier topics first, unless it builds on the other', () => {
      const topics = { ...weak, limits: 0.2 };
      expect(rank(topics, { integrals: ['algebra', 'limits'] })).toEqual(['limits EARLIER_TOPIC', 'algebra EARLIER_TOPIC', 'integrals WEAK_TOPIC']);
      expect(rank(topics, { integrals: ['algebra', 'limits'], limits: ['algebra'] })).toEqual(['algebra EARLIER_TOPIC', 'limits EARLIER_TOPIC', 'integrals WEAK_TOPIC']);
    });

    it('leaves a weaker topic without links behind the way to the weakest', () => {
      expect(rank({ ...weak, vectors: 0.2 }, { integrals: ['algebra'] })).toEqual(['algebra EARLIER_TOPIC', 'integrals WEAK_TOPIC', 'vectors WEAK_TOPIC']);
      expect(rank({ ...weak, vectors: 0.05 }, { integrals: ['algebra'] })).toEqual(['vectors WEAK_TOPIC', 'algebra EARLIER_TOPIC', 'integrals WEAK_TOPIC']);
    });

    it('leads with the later topic when the earlier one has no new exercise, or a snoozed one', () => {
      expect(rank(weak, { integrals: ['algebra'] }, { attempted: ['algebra'] })).toEqual(['integrals WEAK_TOPIC']);
      expect(rank(weak, { integrals: ['algebra'] }, { hidden: ['algebra'] })).toEqual(['integrals WEAK_TOPIC']);
    });

    it('ends on a cycle, with every topic once', () => {
      expect(rank({ ...weak, limits: 0.2 }, { integrals: ['algebra'], algebra: ['limits', 'algebra'], limits: ['integrals'] }).sort()).toEqual(['algebra EARLIER_TOPIC', 'integrals EARLIER_TOPIC', 'limits EARLIER_TOPIC']);
    });
  });
});
