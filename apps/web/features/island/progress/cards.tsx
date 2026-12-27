'use client';

import { useState } from 'react';
import type { Locale } from '../../../i18n/config';
import type { Habits } from '../../planner/api';
import { plannerMessages } from '../../planner/messages';
import { addDays, byDate, datesBetween, dayFormat, minutes, monday, weekday, type Metric, type StudyDay } from './days';
import { MetricSwitch } from './heatmap';
import { progressMessages } from './messages';

/** `days` of `GET /api/gamification/v1/progress`; `today` is the date of the server, as in `GET /v1/island`. */
interface CardProps {
  days: readonly StudyDay[];
  today: string;
  locale: Locale;
}

/** This month as a calendar, with the focus minutes of each day. */
export function MonthCard({ days, today, locale }: CardProps) {
  const m = progressMessages(locale);
  const found = byDate(days);
  const first = `${today.slice(0, 8)}01`;
  const last = addDays(`${addDays(first, 31).slice(0, 8)}01`, -1);
  const start = monday(first);
  const weeks = datesBetween(start, last).filter((d) => weekday(d) === 0);
  const [short, long] = [dayFormat(locale, { weekday: 'short' }), dayFormat(locale, { weekday: 'long' })];
  return (
    <section className="qm-card">
      <h2 className="qm-progress-month">{dayFormat(locale, { month: 'long', year: 'numeric' })(today)}</h2>
      <table className="qm-progress-calendar">
        <caption>{m.monthHint}</caption>
        <thead>
          <tr>
            {datesBetween(start, addDays(start, 6)).map((d) => (
              <th key={d} scope="col" abbr={long(d)}>
                {short(d)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week}>
              {datesBetween(week, addDays(week, 6)).map((d) => {
                if (d < first || d > last) return <td key={d} />;
                const focus = found.get(d)?.focusMin ?? 0;
                return (
                  <td key={d} aria-current={d === today ? 'date' : undefined}>
                    <time dateTime={d}>{Number(d.slice(8))}</time>
                    {focus > 0 ? (
                      <strong>
                        {focus}
                        <span className="qm-progress-sr"> min</span>
                      </strong>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The last seven days and the streak, from `GET /api/planner/v1/habits`. */
export function StreakCard({ habits, today, locale }: { habits: Habits; today: string; locale: Locale }) {
  const p = plannerMessages(locale);
  const active = new Set(habits.days.filter((d) => d.active).map((d) => d.date));
  const [short, long] = [dayFormat(locale, { weekday: 'short' }), dayFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' })];
  return (
    <section className="qm-card">
      <h2>{progressMessages(locale).lastSevenDays}</h2>
      {habits.currentStreak > 0 ? (
        <p>
          <span className="qm-number">{habits.currentStreak}</span> {p.streak(habits.currentStreak)}
        </p>
      ) : (
        <p>{p.noHabits}</p>
      )}
      <ol className="qm-progress-seven">
        {datesBetween(addDays(today, -6), today).map((d) => (
          <li key={d}>
            <span className="qm-progress-sr">{active.has(d) ? p.dayActive(long(d)) : p.dayIdle(long(d))}</span>
            <span aria-hidden="true" className="qm-progress-mark" data-active={active.has(d)}>
              {active.has(d) ? '✓' : ''}
            </span>
            <span aria-hidden="true">{short(d)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** XP or focus minutes of this week, Monday to Sunday. */
export function WeekCard({ days, today, locale }: CardProps) {
  const m = progressMessages(locale);
  const [metric, setMetric] = useState<Metric>('xp');
  const found = byDate(days);
  const start = monday(today);
  const [short, long] = [dayFormat(locale, { weekday: 'short' }), dayFormat(locale, { weekday: 'long' })];
  const week = datesBetween(start, addDays(start, 6)).map((date) => ({ date, value: found.get(date)?.[metric] ?? 0 }));
  const max = Math.max(1, ...week.map((d) => d.value));
  return (
    <section className="qm-card">
      <h2>{m.thisWeek}</h2>
      <MetricSwitch metric={metric} onMetric={setMetric} m={m} />
      <ol className="qm-progress-seven">
        {week.map(({ date, value }) => (
          <li key={date}>
            <span className="qm-progress-sr">{`${long(date)}: ${metric === 'xp' ? `${value} XP` : minutes(value)}`}</span>
            <span aria-hidden="true" className="qm-progress-bar">
              {value}
              <span style={{ height: `${(value / max) * 100}%` }} />
            </span>
            <span aria-hidden="true">{short(date)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
