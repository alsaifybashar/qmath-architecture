import type { ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import { dashboardMessages } from '../../dashboard/messages';
import type { Habits } from '../../planner/api';
import { stockholmDate } from '../../practice/review-set';
import type { Island } from '../layout';
import { insightMessages } from './messages';

/** As adaptive counts its study days. */
export const MONTH = 30;
/** Dots side by side, the distance between them and their size. */
const [ACROSS, STEP, RADIUS] = [15, 14, 5];

/**
 * Whether today counts for the streak: it does, it is still open, or it has to after a missed day (two in a row end a
 * streak, ADR-0059). Undefined when that is not certain: the answer is from an earlier day, or the island already has XP
 * for maths today and the event has not reached planner.
 */
export function streakToday({ days }: Habits, island: Island | undefined, now = stockholmDate()): 'done' | 'open' | 'missed' | undefined {
  const [yesterday, today] = days.slice(-2);
  if (today?.date !== now) return undefined;
  if (today.active) return 'done';
  if (island?.today.date === now && island.today.xp > island.today.selfReportedXp) return undefined;
  return yesterday?.active ? 'open' : 'missed';
}

const Figure = ({ value, icon, children }: { value: number; icon?: ReactNode; children: string }) => (
  <p className="qm-analytics-figure">
    {icon}
    <strong>{value}</strong> {children}
  </p>
);

interface Props {
  /** Undefined while an answer is missing: the row keeps its height. */
  numbers?: { habits?: Habits | undefined; studyDays?: number | undefined; island?: Island | undefined; right?: { n: number; of: number } | undefined } | undefined;
  locale: Locale;
}

/** The streak with the study days, today's goal, and right first tries. What has no value is left out (ADR-0069). */
export function KeyNumbers({ numbers, locale }: Props) {
  const m = insightMessages(locale);
  if (!numbers) return <p className="qm-analytics-numbers qm-analytics-wait">{m.numbersLoading}</p>;
  const { habits, studyDays = 0, right } = numbers;
  // After midnight an island that was read before has the XP of yesterday.
  const island = numbers.island?.today.date === stockholmDate() ? numbers.island : undefined;
  const today = habits && streakToday(habits, island);
  const streak = habits?.currentStreak ?? 0;
  const start = streak === 0 && (today === 'open' || today === 'missed');
  const dots = habits && habits.days.length >= MONTH ? habits.days.slice(-MONTH) : undefined;
  const reached = island !== undefined && island.today.xp >= island.xpPerLevel;
  const parts = [
    streak > 0 || start || studyDays > 0 ? (
      <li key="streak" className="qm-analytics-streak">
        {streak > 0 || start ? (
          <div>
            {start ? (
              <p className="qm-analytics-start">{m.streakStart}</p>
            ) : (
              <Figure
                value={streak}
                icon={
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12.5 1.5c.6 4.3 6.5 7 6.5 13a7 7 0 0 1-14 0c0-3 1.6-5 3-6.5.3 1.7 1 2.7 2 3.2-.4-3.7.3-7 2.5-9.7z" />
                  </svg>
                }
              >
                {dashboardMessages(locale).dayStreak(streak)}
              </Figure>
            )}
            {start || today ? <p>{start ? m.streakHow : today === 'done' ? m.streakDone : today === 'open' ? m.streakOpen : m.streakMissed}</p> : null}
          </div>
        ) : null}
        {studyDays > 0 ? (
          <div>
            {dots ? (
              <svg className="qm-analytics-dots" viewBox={`0 0 ${ACROSS * STEP} ${(MONTH / ACROSS) * STEP}`} aria-hidden="true">
                {dots.map(({ date, active }, i) => (
                  <circle key={date} cx={((i % ACROSS) + 0.5) * STEP} cy={(Math.floor(i / ACROSS) + 0.5) * STEP} r={RADIUS} data-active={active} />
                ))}
              </svg>
            ) : null}
            {dots ? (
              <p>
                {studyDays} {m.studyDays(studyDays)}
              </p>
            ) : (
              <Figure value={studyDays}>{m.studyDays(studyDays)}</Figure>
            )}
          </div>
        ) : null}
      </li>
    ) : null,
    island ? (
      <li key="goal">
        <Figure value={island.today.xp}>{reached ? m.xpReached : m.xpToday(island.xpPerLevel)}</Figure>
        {/* The line above says it. */}
        <progress aria-hidden="true" value={Math.min(island.today.xp, island.xpPerLevel)} max={island.xpPerLevel} />
        <p data-reached={reached}>
          {reached ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          ) : null}
          {reached ? m.goalReached : m.goalToday}
        </p>
        {island.dailyGoal === island.xpPerLevel ? null : <p>{m.nextGoal(island.dailyGoal)}</p>}
        <a href={`/${locale}/island`} aria-label={m.changeGoal}>
          {m.change}
        </a>
      </li>
    ) : null,
    right ? (
      <li key="right">
        <Figure value={right.n}>{`${m.of(right.of)} ${m.rightFirst}`}</Figure>
      </li>
    ) : null,
  ].filter(Boolean);
  return parts.length > 0 ? (
    <ul role="list" className="qm-analytics-numbers">
      {parts}
    </ul>
  ) : null;
}
