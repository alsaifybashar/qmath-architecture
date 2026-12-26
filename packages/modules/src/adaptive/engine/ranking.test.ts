import { describe, expect, it } from 'vitest';
import { MAX_RECOMMENDATIONS, PROGRESS_DAYS, REVIEW_AFTER_MS, appendProgress, rankRecommendations } from './ranking.js';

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
  const NOW = Date.parse('2026-12-13T00:00:00Z');
  const ex = (itemId: string, ...topicIds: string[]) => ({ itemId, itemType: 'exercise', topicIds });
  const lesson = (itemId: string, ...topicIds: string[]) => ({ itemId, itemType: 'lesson', topicIds });

  it('ranks weak topics first (weakest first), then a lesson on an unmet topic, then a review that is due', () => {
    const topics = [
      { topicId: 'T2', mastery: 0.35, lastSeen: NOW },
      { topicId: 'T1', mastery: 0.1, lastSeen: NOW },
      { topicId: 'T3', mastery: 0.9, lastSeen: NOW - REVIEW_AFTER_MS },
      { topicId: 'T4', mastery: 0.9, lastSeen: NOW },
    ];
    const items = [ex('E1', 'T1'), ex('E2', 'T2'), ex('E3', 'T3'), ex('E4', 'T4'), lesson('L1', 'T1'), lesson('L5', 'T5')];
    expect(rankRecommendations(topics, items, new Set(), new Set(), NOW)).toEqual([
      { itemType: 'exercise', itemId: 'E1', reasonCode: 'WEAK_TOPIC', topicId: 'T1' },
      { itemType: 'exercise', itemId: 'E2', reasonCode: 'WEAK_TOPIC', topicId: 'T2' },
      { itemType: 'lesson', itemId: 'L5', reasonCode: 'NEXT_LESSON' },
      { itemType: 'exercise', itemId: 'E3', reasonCode: 'REVIEW_DUE', topicId: 'T3' },
    ]);
  });

  it('never offers a hidden item, and never the same item twice', () => {
    const topics = [{ topicId: 'T1', mastery: 0.1, lastSeen: NOW }, { topicId: 'T2', mastery: 0.2, lastSeen: NOW }];
    const items = [ex('E1', 'T1', 'T2'), ex('E2', 'T1'), ex('E3', 'T2')];
    expect(rankRecommendations(topics, items, new Set(['E1']), new Set(), NOW).map((r) => r.itemId)).toEqual(['E2', 'E3']);
    expect(rankRecommendations(topics, items, new Set(), new Set(), NOW).map((r) => r.itemId)).toEqual(['E1', 'E3']);
  });

  it('gives a weak topic only an exercise not attempted yet, and none when all are, so a new lesson comes up', () => {
    const topics = [{ topicId: 'T1', mastery: 0.1, lastSeen: NOW }];
    const items = [ex('E1', 'T1'), ex('E2', 'T1'), lesson('L5', 'T5')];
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1']), NOW).map((r) => r.itemId)).toEqual(['E2', 'L5']);
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1', 'E2']), NOW).map((r) => r.reasonCode)).toEqual(['NEXT_LESSON']);
  });

  it('reviews with a new exercise when there is one, else repeats one', () => {
    const topics = [{ topicId: 'T1', mastery: 0.9, lastSeen: NOW - REVIEW_AFTER_MS }];
    const items = [ex('E1', 'T1'), ex('E2', 'T1')];
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1']), NOW)).toMatchObject([{ itemId: 'E2', reasonCode: 'REVIEW_DUE' }]);
    expect(rankRecommendations(topics, items, new Set(), new Set(['E1', 'E2']), NOW)).toMatchObject([{ itemId: 'E1', reasonCode: 'REVIEW_DUE' }]);
  });

  it('caps the list and offers at most three new lessons', () => {
    const topics = Array.from({ length: 20 }, (_, i) => ({ topicId: `W${String(i).padStart(2, '0')}`, mastery: 0.1, lastSeen: NOW }));
    const items = topics.map((t) => ex(`E${t.topicId}`, t.topicId));
    expect(rankRecommendations(topics, items, new Set(), new Set(), NOW)).toHaveLength(MAX_RECOMMENDATIONS);
    const lessons = Array.from({ length: 6 }, (_, i) => lesson(`L${i}`, `N${i}`));
    expect(rankRecommendations([], lessons, new Set(), new Set(), NOW).map((r) => r.itemId)).toEqual(['L0', 'L1', 'L2']);
  });

  it('returns nothing without content', () => {
    expect(rankRecommendations([{ topicId: 'T1', mastery: 0.1, lastSeen: NOW }], [], new Set(), new Set(), NOW)).toEqual([]);
  });
});
