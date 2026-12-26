import { describe, expect, it } from 'vitest';
import { traceMastery } from './bkt.js';
import { nextReviewDays, reviewDate, stockholmDate, type Practice } from './review.js';

/** The interval after `practices`, in order of delivery. */
function after(...practices: Practice[]): number {
  let days = 1;
  let last: string | null = null;
  for (const p of practices) {
    days = nextReviewDays(days, last, p);
    if (last === null || p.at > last) last = p.at;
  }
  return days;
}
const on = (day: number, correct: boolean, mastery?: number): Practice => ({
  at: new Date(Date.UTC(2026, 0, 1 + day, 10)).toISOString(),
  correct,
  ...(mastery === undefined ? {} : { mastery }),
});

describe('nextReviewDays', () => {
  it('brings a topic practised well back later than one practised badly', () => {
    expect(after(on(0, true, traceMastery(0.3, 1)))).toBe(5);
    expect(after(on(0, false, traceMastery(0.3, 0)))).toBe(1);
  });

  it('grows with each review done on time, up to 60 days, and falls back to 1 after a failure', () => {
    const reviews = [on(0, true, 0.98), on(7, true), on(21, true), on(49, true), on(105, true)];
    expect(reviews.map((_, i) => after(...reviews.slice(0, i + 1)))).toEqual([7, 14, 28, 56, 60]);
    expect(after(...reviews, on(165, false))).toBe(1);
  });

  it('never shortens after a success that came early', () => {
    expect(nextReviewDays(28, on(0, true).at, on(2, true, 0.9))).toBe(28);
  });

  it('keeps the interval after a right repeat on the same day, when the solution was just shown', () => {
    expect(after(on(0, false, 0.15), on(0, true))).toBe(1);
    expect(after(on(0, true, 0.9), on(0, false))).toBe(1);
  });

  it('grows after a right repeat on the next date, also when that is less than 24 hours later', () => {
    const failed = { at: '2026-01-01T19:00:00Z', correct: false, mastery: 0.15 };
    const morning = { at: '2026-01-02T07:00:00Z', correct: true };
    expect(after(failed, morning)).toBe(2);
    expect(after(failed, morning, { at: '2026-01-04T06:00:00Z', correct: true })).toBe(4);
    // 23:30 and 00:30 in Stockholm: the same date in UTC, another one for the student.
    expect(after({ ...failed, at: '2026-01-01T22:30:00Z' }, { at: '2026-01-01T23:30:00Z', correct: true })).toBe(2);
  });

  it('gives the same interval when a repeat is delivered before the first attempt', () => {
    const first = { at: '2026-01-01T10:00:00Z', correct: true, mastery: 0.69 };
    const repeat = { at: '2026-01-01T10:05:00Z', correct: false };
    expect(after(first, repeat)).toBe(1);
    expect(after(repeat, first)).toBe(1);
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
