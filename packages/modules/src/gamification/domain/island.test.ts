import { describe, expect, it } from 'vitest';
import { BIOMES, addDays, biomeOf, focusXp, islandLevel, parseFocus, parseGoal, parseWeek, selfReportedMax, stockholmDate, weekStart } from './island.js';

describe('weeks', () => {
  it('start on Monday, also across a year', () => {
    expect(['2027-01-04', '2027-01-10', '2027-01-11', '2027-01-01'].map(weekStart)).toEqual(['2027-01-04', '2027-01-04', '2027-01-11', '2026-12-28']);
  });

  it('follow the Stockholm day in winter, in summer and on the days the clock changes', () => {
    const day = (at: string) => stockholmDate(Date.parse(at));
    expect(day('2027-01-10T22:59:00Z')).toBe('2027-01-10');
    expect(day('2027-01-10T23:00:00Z')).toBe('2027-01-11');
    expect(day('2027-07-04T22:00:00Z')).toBe('2027-07-05');
    expect(weekStart(day('2027-03-28T21:59:00Z'))).toBe('2027-03-22');
    expect(weekStart(day('2027-03-28T22:00:00Z'))).toBe('2027-03-29');
  });

  it('refuse a day that is not a Monday or not a date', () => {
    expect(parseWeek('2027-01-04')).toBe('2027-01-04');
    for (const bad of ['2027-01-05', '2027-02-30', '0000-01-03', 'x', '']) expect(() => parseWeek(bad)).toThrow();
  });
});

describe('levels', () => {
  it('rise by one per daily goal and stop at 7', () => {
    expect([0, 39, 40, 239, 240, 9999].map((xp) => islandLevel(xp, 40))).toEqual([1, 1, 2, 6, 7, 7]);
  });
});

describe('focus time', () => {
  it('gives 1 XP per 3 minutes and shares half a goal', () => {
    expect([0, 2, 3, 90].map(focusXp)).toEqual([0, 0, 1, 30]);
    expect([20, 40, 70].map(selfReportedMax)).toEqual([10, 20, 35]);
  });

  it('accepts only the listed lengths, goals and fields', () => {
    expect(parseFocus({ minutes: 25, topicId: 'top_1' })).toEqual({ minutes: 25, topicId: 'top_1' });
    for (const bad of [{ minutes: 26 }, { minutes: 25, topicId: '' }, { minutes: 25, extra: 1 }, null]) expect(() => parseFocus(bad)).toThrow();
    expect(() => parseGoal({ dailyXp: 41 })).toThrow();
  });
});

describe('biomeOf', () => {
  it('shows all six biomes in six weeks', () => {
    const weeks = Array.from({ length: 6 }, (_, i) => biomeOf('01JF9A00000000000000000001', addDays('2027-01-04', 7 * i)));
    expect([...weeks].sort()).toEqual([...BIOMES].sort());
  });
});
