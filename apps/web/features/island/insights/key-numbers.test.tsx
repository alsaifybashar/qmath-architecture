import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Habits } from '../../planner/api';
import type { Island } from '../layout';
import { addDays } from '../progress/days';
import { KeyNumbers, streakToday } from './key-numbers';
import { insightMessages } from './messages';
import { stockholmDate } from '../../practice/review-set';

const NOW = stockholmDate();
/** `ago`: the days with study, 0 is today. */
const habits = (ago: number[], currentStreak = ago.length, until = NOW): Habits => ({
  days: Array.from({ length: 91 }, (_, i) => ({ date: addDays(until, i - 90), active: ago.includes(90 - i) })),
  currentStreak,
  longestStreak: 9,
});
const island = (xp: number, selfReportedXp = 0): Island => ({
  weekStart: NOW,
  biome: 'tropical',
  xp,
  xpPerLevel: 40,
  level: 1,
  topics: [],
  today: { date: NOW, xp, focusMin: 0, selfReportedXp, selfReportedMax: 20 },
  dailyGoal: 40,
});

describe('whether today counts for the streak', () => {
  it.each<[string, Habits, Island | undefined, ReturnType<typeof streakToday>]>([
    ['today counts', habits([0, 1]), undefined, 'done'],
    ['yesterday counts, so a day off is fine', habits([1, 2]), undefined, 'open'],
    ['yesterday was missed, so today decides', habits([2, 3]), undefined, 'missed'],
    ['the answer is of an earlier day', habits([0, 1], 2, addDays(NOW, -1)), undefined, undefined],
    ['there are no days', { ...habits([]), days: [] }, undefined, undefined],
    ['the island has XP for maths that planner does not know yet', habits([1]), island(10), undefined],
    ['the XP of today is only focus time', habits([1]), island(5, 5), 'open'],
  ])('%s', (_, answer, isle, expected) => {
    expect(streakToday(answer, isle)).toBe(expected);
  });
});

describe.each(['en', 'sv'] as const)('the key numbers (%s)', (locale) => {
  const m = insightMessages(locale);
  const html = (numbers: Parameters<typeof KeyNumbers>[0]['numbers']) => renderToStaticMarkup(<KeyNumbers numbers={numbers} locale={locale} />);
  const FLAME = 'M12.5 1.5';

  it.each([
    [[0, 1], m.streakDone],
    [[1, 2], m.streakOpen],
    [[2, 3], m.streakMissed],
  ])('says with the streak what today means (%j)', (ago, line) => {
    const shown = html({ habits: habits(ago), studyDays: 2 });
    for (const part of [FLAME, '<strong>2</strong>', line, `2 ${m.studyDays(2)}`]) expect(shown).toContain(part);
    // One picture, which the text beside it says.
    expect(shown.match(/<circle/g)).toHaveLength(30);
    expect(shown.match(/data-active="true"/g)).toHaveLength(2);
    expect(shown).toContain('aria-hidden="true"><circle');
  });

  it('invites to a first day instead of a streak of 0', () => {
    const shown = html({ habits: habits([]), studyDays: 0 });
    for (const part of [m.streakStart, m.streakHow]) expect(shown).toContain(part);
    for (const part of [FLAME, '<strong>0', '<circle']) expect(shown).not.toContain(part);
    // Not after a day that planner does not know yet.
    expect(html({ habits: habits([]), studyDays: 0, island: island(10) })).not.toContain(m.streakStart);
  });

  it('shows the number of study days alone without the days', () => {
    const shown = html({ studyDays: 17 });
    expect(shown).toContain('<strong>17</strong>');
    expect(shown).not.toContain('<circle');
  });

  it('leaves out the goal when the island is of an earlier day', () => {
    const late = island(26);
    expect(html({ island: { ...late, today: { ...late.today, date: addDays(NOW, -1) } } })).toBe('');
  });

  it('says from when a goal counts that was changed this week', () => {
    expect(html({ island: { ...island(26), dailyGoal: 70 } })).toContain(`${m.xpToday(40)}</p>`);
    expect(html({ island: { ...island(26), dailyGoal: 70 } })).toContain(m.nextGoal(70));
    expect(html({ island: island(26) })).not.toContain(m.nextGoal(40));
  });

  it.each([
    [26, false],
    [40, true],
    [62, true],
  ])("shows today's goal at %i XP, with the way to change it", (xp, reached) => {
    const shown = html({ island: island(xp) });
    for (const part of [`<strong>${xp}</strong> ${reached ? m.xpReached : m.xpToday(40)}</p>`, `value="${Math.min(xp, 40)}" max="40"`, `href="/${locale}/island"`]) expect(shown).toContain(part);
    expect(shown.includes(m.goalReached)).toBe(reached);
    expect(shown.includes(`${m.goalToday}</p>`)).toBe(!reached);
    expect(shown).not.toContain('qm-button');
  });

  it('shows nothing without a number, and its place while they load', () => {
    expect(html({})).toBe('');
    expect(html(undefined)).toContain(m.numbersLoading);
  });
});

it('names the link by the words that are seen', () => {
  for (const locale of ['en', 'sv'] as const) expect(insightMessages(locale).changeGoal).toContain(insightMessages(locale).change);
});
