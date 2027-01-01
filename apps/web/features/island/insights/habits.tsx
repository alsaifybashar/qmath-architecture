import type { Locale } from '../../../i18n/config';
import type { Dashboard } from '../../dashboard/api';
import { dashboardMessages, type DashboardMessages } from '../../dashboard/messages';
import type { Habits } from '../../planner/api';
import { addDays, byDate, datesBetween, dayFormat, minutes, type StudyDay } from '../progress/days';
import { Fold } from './chart';
import { insightMessages } from './messages';

/** Each figure is left out when it is not known. */
function HabitFigures({ habits, streak, m }: { habits: Dashboard['studyHabits'] | undefined; streak: Dashboard['streak'] | undefined; m: DashboardMessages }) {
  return (
    <dl className="qm-dash-habits">
      {streak ? (
        <div>
          <dt>{m.streak(streak.longest)}</dt>
          <dd>
            <span className="qm-number">{streak.current}</span> {m.days(streak.current)}
          </dd>
        </div>
      ) : null}
      {habits ? (
        <>
          {Math.round(habits.avgSessionMin) > 0 ? (
            <div>
              <dt>{m.avgSession}</dt>
              <dd>
                <span className="qm-number">{Math.round(habits.avgSessionMin)}</span> min
              </dd>
            </div>
          ) : null}
          <div>
            <dt>{m.activeDays}</dt>
            <dd>
              <span className="qm-number">
                {habits.activeDaysLast30}
                <small>/30</small>
              </span>
              <progress value={habits.activeDaysLast30} max={30} aria-label={m.activeDays} />
            </dd>
          </div>
        </>
      ) : null}
    </dl>
  );
}

/** The figures come from adaptive, the last seven days from gamification and the streak from planner: adaptive's own keeps its last value after the streak has ended. Each shows without the others. */
export function HabitsCard({ dashboard, streak, days, today, locale, fold, note }: { dashboard: Dashboard | undefined; streak: Habits | undefined; days: readonly StudyDay[] | undefined; today: string; locale: Locale; fold: boolean; note?: string }) {
  const [m, i] = [dashboardMessages(locale), insightMessages(locale)];
  const found = byDate(days ?? []);
  const seven = datesBetween(addDays(today, -6), today).map((date) => ({ date, focus: found.get(date)?.focusMin ?? 0 }));
  const max = Math.max(...seven.map((d) => d.focus));
  const figures = dashboard && dashboard.studyHabits.activeDaysLast30 > 0 ? dashboard.studyHabits : undefined;
  const run = streak && streak.longestStreak > 0 ? { current: streak.currentStreak, longest: streak.longestStreak } : undefined;
  if (!figures && !run && max === 0) return null;
  const [short, long] = [dayFormat(locale, { weekday: 'short' }), dayFormat(locale, { weekday: 'long' })];
  return (
    <section className="qm-card qm-ins-card" aria-labelledby="qm-habits">
      <h2 id="qm-habits">{m.habitsHeading}</h2>
      {note ? <p className="qm-ins-hint">{note}</p> : null}
      {figures || run ? <HabitFigures habits={figures} streak={run} m={m} /> : null}
      {max > 0 ? (
        <Fold when={fold} title={i.details}>
          <h3>{i.lastSevenDays}</h3>
          <ol className="qm-progress-seven">
            {seven.map(({ date, focus }) => (
              <li key={date}>
                <span className="qm-progress-sr">{`${long(date)}: ${minutes(focus)}`}</span>
                <span aria-hidden="true" className="qm-progress-bar">
                  {focus}
                  <span style={{ height: `${(focus / max) * 100}%` }} />
                </span>
                <span aria-hidden="true">{short(date)}</span>
              </li>
            ))}
          </ol>
        </Fold>
      ) : null}
    </section>
  );
}
