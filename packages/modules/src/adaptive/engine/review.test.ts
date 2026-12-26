import { describe, expect, it } from 'vitest';
import { traceMastery } from './bkt.js';
import { reviewDate, reviewDates, stockholmDate, type PracticeDay } from './review.js';

const date = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const right = (n: number): PracticeDay => ({ day: date(n), failed: false });
const wrong = (n: number): PracticeDay => ({ day: date(n), failed: true });
/** Days from the last practice to the review. */
const wait = (days: PracticeDay[], mastery: number) => {
  const last = days.map((d) => d.day).sort().at(-1) as string;
  return (Date.parse(reviewDate(days, mastery)) - Date.parse(last)) / 86_400_000;
};

describe('reviewDate', () => {
  it('brings a topic practised well back later than one practised badly', () => {
    expect(wait([right(0)], traceMastery(0.3, 1))).toBe(5);
    expect(wait([wrong(0)], traceMastery(0.3, 0))).toBe(1);
  });

  it('grows with each review done on time, up to 60 days, and falls back to 1 after a failure', () => {
    const days = [0, 6, 18, 42, 90].map(right);
    expect(days.map((_, i) => wait(days.slice(0, i + 1), 0.92))).toEqual([6, 12, 24, 48, 60]);
    expect(wait([...days, wrong(150)], 0.92)).toBe(1);
  });

  // Every order of delivery gives the same review.
  it.each<[string, PracticeDay[], number, number]>([
    ['right, then a wrong repeat on the same date', [right(0), wrong(0)], 0.69, 1],
    ['wrong, then a right repeat on the same date', [wrong(0), right(0)], 0.15, 1],
    ['remembered for two weeks, then wrong and a right repeat on the same date', [right(0), right(14), wrong(28), right(28)], 0.92, 1],
    ['wrong, then one right repeat a month later: no more than a day', [wrong(0), right(30)], 0.15, 1],
    ['wrong, then right repeats on the next dates', [wrong(0), right(1), right(2), right(4)], 0.15, 4],
    ['right, wrong between, right again: only the days after the failure count', [right(0), wrong(10), right(11), right(20)], 0.5, 13],
    ['right twice, a week apart', [right(0), right(7)], 0.92, 13],
  ])('%s', (_, history, mastery, expected) => {
    const orders = (rest: PracticeDay[]): PracticeDay[][] => (rest.length < 2 ? [rest] : rest.flatMap((d, i) => orders(rest.toSpliced(i, 1)).map((o) => [d, ...o])));
    for (const order of orders(history)) expect(wait(order, mastery)).toBe(expected);
  });

  it('is not moved by the change to summer time', () => {
    expect(reviewDate([{ day: '2026-03-28', failed: true }], 0)).toBe('2026-03-29');
  });
});

describe('reviewDates', () => {
  it('keeps topics apart, and takes one without a mastery value as not mastered', () => {
    const rows = [{ topic_id: 'A', ...right(0) }, { topic_id: 'B', ...wrong(3) }, { topic_id: 'C', ...right(0) }];
    expect([...reviewDates(rows, new Map([['A', 0.92], ['B', 0.92]]))]).toEqual([['A', date(6)], ['B', date(4)], ['C', date(1)]]);
  });
});

describe('stockholmDate', () => {
  it('is the date in Stockholm, in winter and in summer time', () => {
    expect(stockholmDate(Date.parse('2026-12-13T22:59:00Z'))).toBe('2026-12-13');
    expect(stockholmDate(Date.parse('2026-12-13T23:00:00Z'))).toBe('2026-12-14');
    expect(stockholmDate(Date.parse('2026-07-01T22:00:00Z'))).toBe('2026-07-02');
  });
});
