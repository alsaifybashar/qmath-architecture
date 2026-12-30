import type { Locale } from '../../../i18n/config';
import type { Dashboard } from '../../dashboard/api';
import { dashboardMessages, type DashboardMessages } from '../../dashboard/messages';
import { addDays, byDate, datesBetween, dayFormat, minutes, type StudyDay } from '../progress/days';
import { Fold } from './chart';
import { insightMessages } from './messages';

/** Also in the fold of the dashboard. */
export function HabitFigures({ habits, streak, m }: { habits: Dashboard['studyHabits']; streak: Dashboard['streak']; m: DashboardMessages }) {
  return (
    <dl className="qm-dash-habits">
      <div>
        <dt>{m.streak(streak.longest)}</dt>
        <dd>
          <span className="qm-number">{streak.current}</span> {m.days(streak.current)}
        </dd>
      </div>
      <div>
        <dt>{m.avgSession}</dt>
        <dd>
          <span className="qm-number">{Math.round(habits.avgSessionMin)}</span> min
        </dd>
      </div>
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
    </dl>
  );
}

/** The figures come from adaptive and the last seven days from gamification: each shows without the other, and when there is something to show. */
export function HabitsCard({ dashboard, days, today, locale, fold }: { dashboard: Dashboard | undefined; days: readonly StudyDay[] | undefined; today: string; locale: Locale; fold: boolean }) {
  const [m, i] = [dashboardMessages(locale), insightMessages(locale)];
  const found = byDate(days ?? []);
  const seven = datesBetween(addDays(today, -6), today).map((date) => ({ date, focus: found.get(date)?.focusMin ?? 0 }));
  const max = Math.max(...seven.map((d) => d.focus));
  const figures = dashboard && (dashboard.studyHabits.activeDaysLast30 > 0 || dashboard.streak.longest > 0) ? dashboard : undefined;
  if (!figures && max === 0) return null;
  const [short, long] = [dayFormat(locale, { weekday: 'short' }), dayFormat(locale, { weekday: 'long' })];
  return (
    <section className="qm-card qm-ins-card" aria-labelledby="qm-habits">
      <h2 id="qm-habits">{m.habitsHeading}</h2>
      {figures ? <HabitFigures habits={figures.studyHabits} streak={figures.streak} m={m} /> : null}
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
