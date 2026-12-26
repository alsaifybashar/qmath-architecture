import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAfterExam, makePlan, sessionTitle, studyDays } from './plan';

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const names = (n: number) => Array.from({ length: n }, (_, i) => `L${i + 1}`);
const more = (rest: number) => ` + ${rest} more`;
const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts);
const local = (d: Date) => `${d.getMonth() + 1}-${d.getDate()}`;
const plan = (lessons: number, examDay: number, weekdays = EVERY_DAY) =>
  makePlan(names(lessons), studyDays(at(2027, 0, examDay, 9).toISOString(), weekdays, at(2027, 0, 1, 23, 59)), '17:00', more);

afterEach(() => vi.unstubAllEnvs());

describe('studyDays', () => {
  it('goes from tomorrow to the day before the exam, on the chosen weekdays only', () => {
    const exam = at(2027, 0, 9, 0, 0).toISOString();
    expect(studyDays(exam, EVERY_DAY, at(2027, 0, 1, 23, 59)).map(local)).toEqual(['1-2', '1-3', '1-4', '1-5', '1-6', '1-7', '1-8']);
    expect(studyDays(exam, [1, 3], at(2027, 0, 1)).map(local)).toEqual(['1-4', '1-6']);
    expect(studyDays(exam, [], at(2027, 0, 1))).toEqual([]);
  });

  it('is empty for an exam tomorrow, today or past, and stops for one very far away', () => {
    for (const day of [2, 1]) expect(studyDays(at(2027, 0, day, 23).toISOString(), EVERY_DAY, at(2027, 0, 1))).toEqual([]);
    expect(studyDays(at(2026, 0, 1).toISOString(), EVERY_DAY, at(2027, 0, 1))).toEqual([]);
    expect(studyDays(at(9999, 0, 1).toISOString(), EVERY_DAY, at(2027, 0, 1))).toHaveLength(729);
  });
});

describe('isAfterExam', () => {
  const after = (session: Date, exam: Date) => isAfterExam(session.toISOString(), exam.toISOString());

  it('counts a session on the day of the exam only after its time', () => {
    const exam = at(2027, 0, 9, 9);
    expect([at(2027, 0, 8, 23), at(2027, 0, 9, 8, 59), exam, at(2027, 0, 9, 9, 1), at(2027, 0, 10)].map((s) => after(s, exam))).toEqual([false, false, false, true, true]);
  });

  it('takes an exam at 00:00 as one without a known time, also on the day of the change to summer time', () => {
    vi.stubEnv('TZ', 'Europe/Stockholm');
    const exam = at(2027, 2, 28);
    expect([at(2027, 2, 28, 0, 1), at(2027, 2, 28, 23, 59), at(2027, 2, 29)].map((s) => after(s, exam))).toEqual([false, false, true]);
  });
});

describe('makePlan', () => {
  it('spreads fewer lessons than days evenly, one a day, and keeps the last day free', () => {
    const { sessions, practice } = plan(3, 12);
    expect(sessions.map((s) => [local(new Date(s.dueAt)), s.lessons])).toEqual([['1-2', ['L1']], ['1-5', ['L2']], ['1-8', ['L3']]]);
    expect(practice && local(practice)).toBe('1-11');
  });

  it('puts several lessons on a day when there are more lessons than days, in course order', () => {
    const { sessions, practice } = plan(8, 6);
    expect(sessions.map((s) => s.lessons)).toEqual([['L1', 'L2'], ['L3', 'L4', 'L5'], ['L6', 'L7', 'L8']]);
    expect(practice && local(practice)).toBe('1-5');
  });

  it('uses both of two days, and makes at most 30 sessions that hold every lesson', () => {
    expect(plan(5, 4)).toMatchObject({ sessions: [{ lessons: ['L1', 'L2'] }, { lessons: ['L3', 'L4', 'L5'] }] });
    expect(plan(5, 4).practice).toBeUndefined();
    const long = makePlan(names(100), studyDays(at(2027, 3, 1).toISOString(), EVERY_DAY, at(2027, 0, 1)), '17:00', more).sessions;
    expect(long).toHaveLength(30);
    expect(long.flatMap((s) => s.lessons)).toEqual(names(100));
    expect(new Set(long.map((s) => s.dueAt.slice(0, 10))).size).toBe(30);
    expect(new Set(long.map((s) => s.key)).size).toBe(30);
  });

  it('has no session without a day or a lesson', () => {
    expect(plan(5, 2).sessions).toEqual([]);
    expect(plan(0, 9).sessions).toEqual([]);
  });

  it.each([
    ['Europe/Stockholm', ['2027-03-27T16:00:00.000Z', '2027-03-28T15:00:00.000Z']],
    ['America/New_York', ['2027-03-27T21:00:00.000Z', '2027-03-28T21:00:00.000Z']],
    ['Asia/Kolkata', ['2027-03-27T11:30:00.000Z', '2027-03-28T11:30:00.000Z']],
  ])('keeps the clock time in %s, over the change to summer time', (zone, expected) => {
    vi.stubEnv('TZ', zone);
    const days = studyDays(at(2027, 2, 29, 0, 0).toISOString(), EVERY_DAY, at(2027, 2, 26, 23, 30));
    expect(makePlan(names(2), days, '17:00', more).sessions.map((s) => s.dueAt)).toEqual(expected);
  });
});

describe('sessionTitle', () => {
  it('names the lessons, and cuts at a whole name with a count of the rest', () => {
    expect(sessionTitle(['Limits', 'Series'], more)).toBe('Limits, Series');
    const title = sessionTitle(['a'.repeat(90), 'b'.repeat(90), 'c'.repeat(90)], more);
    expect(title).toBe(`${'a'.repeat(90)}, ${'b'.repeat(90)} + 1 more`);
  });

  it('cuts a name only when it is too long by itself, and never half an emoji', () => {
    expect(sessionTitle(['x'.repeat(200)], more)).toBe('x'.repeat(200));
    for (const lessons of [['x'.repeat(201)], ['x'.repeat(200), 'y'], [`${'x'.repeat(198)}\u{1F600}\u{1F600}`]]) {
      const title = sessionTitle(lessons, more);
      expect(title.length).toBeLessThanOrEqual(200);
      expect(title).toContain('…');
      expect(title).not.toMatch(/\p{Surrogate}/u);
    }
  });
});
