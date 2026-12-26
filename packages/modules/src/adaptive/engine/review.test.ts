import { describe, expect, it } from 'vitest';
import { traceMastery } from './bkt.js';
import { daysBetween, nextReviewDays, reviewDate, stockholmDate } from './review.js';

describe('nextReviewDays', () => {
  it('brings a topic practised well back later than one practised badly', () => {
    const first = (evidence: number) => nextReviewDays(1, 0, traceMastery(0.3, evidence), evidence === 1, false);
    expect(first(1)).toBe(5);
    expect(first(0)).toBe(1);
  });

  it('grows with each review done on time, up to 60 days, and falls back to 1 after a failure', () => {
    const seen: number[] = [];
    let days = 7;
    for (let i = 0; i < 5; i++) seen.push((days = nextReviewDays(days, days, 0.98, true, true)));
    expect(seen).toEqual([14, 28, 56, 60, 60]);
    expect(nextReviewDays(days, 60, 0.85, false, true)).toBe(1);
  });

  it('never shortens after a success that came early', () => {
    expect(nextReviewDays(28, 2, 0.9, true, false)).toBe(28);
  });

  it('keeps the interval after a repeat within a day, when the solution was just shown, but not after a failed one', () => {
    expect(nextReviewDays(1, 0.01, 0.9, true, true)).toBe(1);
    expect(nextReviewDays(6, 0.01, 0.9, false, true)).toBe(1);
  });

  it('ignores an event older than the last practice', () => {
    expect(nextReviewDays(14, -1, 0.5, false, false)).toBe(14);
  });
});

describe('reviewDate', () => {
  it('counts days in Stockholm, not in UTC', () => {
    expect(stockholmDate(Date.parse('2026-12-13T23:30:00Z'))).toBe('2026-12-14');
    expect(reviewDate('2026-12-13T22:30:00Z', 1)).toBe('2026-12-14');
    expect(reviewDate(new Date('2026-12-13T23:30:00Z'), 1)).toBe('2026-12-15');
    expect(reviewDate('2026-07-01T22:30:00Z', 1)).toBe('2026-07-03');
  });

  it('is not moved by the change to summer or winter time', () => {
    expect(reviewDate('2026-03-28T22:59:00Z', 1)).toBe('2026-03-29');
    expect(reviewDate('2026-10-24T21:59:00Z', 2)).toBe('2026-10-26');
  });
});

describe('daysBetween', () => {
  it('is a fraction, and negative for a late event', () => {
    expect(daysBetween('2026-12-13T00:00:00Z', '2026-12-13T12:00:00Z')).toBe(0.5);
    expect(daysBetween(new Date('2026-12-14T00:00:00Z'), '2026-12-13T00:00:00Z')).toBe(-1);
  });
});
