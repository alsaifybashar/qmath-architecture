import type { Locale } from '../../../i18n/config';
import { addDays, byDate, datesBetween, dayFormat, monday, weekday, type StudyDay } from './days';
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
