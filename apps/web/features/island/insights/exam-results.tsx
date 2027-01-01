import type { Locale } from '../../../i18n/config';
import type { Dashboard, Topics } from '../../dashboard/api';
import type { DashboardMessages } from '../../dashboard/messages';
import { practiceHref } from '../../lessons/bundles';
import { mistakesHref } from '../../mistakes/api';
import { dayFormat } from '../progress/days';
import { AsTable, Chart, Fold, Line } from './chart';
import { insightMessages } from './messages';
import '../../readiness/topics.css';

const percent = (x: number) => Math.round(x * 100);

/** With `fold` only the latest result stands open. */
export function ExamResults({ results, lost, topics, open, locale, m, fold = false, note }: { results: Dashboard['examResults']; lost: Dashboard['examTopics']; topics: Topics | undefined; open?: readonly string[] | undefined; locale: Locale; m: DashboardMessages; fold?: boolean; note?: string }) {
  const last = results?.[results.length - 1];
  const first = results?.[0];
  if (!results || !first || !last) return null;
  const i = insightMessages(locale);
  const date = dayFormat(locale, { dateStyle: 'medium' });
  const said = (r: typeof last) => `${percent(r.share)} %, ${r.passed ? m.passed : m.notPassed}`;
  const practise = (lost ?? []).flatMap((t) => {
    const topic = topics?.get(t.topicId);
    if (!topic) return [];
    const href = topic.hasExercises !== false || open?.includes(t.topicId) ? practiceHref(locale, topic.courseId, t.topicId) : undefined;
    return [{ topicId: t.topicId, title: topic.title, href }];
  });
  return (
    <section className="qm-card" aria-labelledby="qm-exams">
      <h2 id="qm-exams">{m.examsHeading}</h2>
      {note ? <p className="qm-ins-hint">{note}</p> : null}
      <p>
        <span className="qm-number">{percent(last.share)}</span> <span className="qm-dash-unit">{m.examLatest(last.passed)}</span>
      </p>
      {results.length === 1 && practise.length === 0 ? null : (
        <Fold when={fold} title={i.details}>
          {results.length > 1 ? (
            <>
              <Chart label={m.examsLabel(results.length, date(first.date), date(last.date))} ends={[date(first.date), date(last.date)]}>
                <Line dots={results.map((r, n) => ({ x: n / (results.length - 1), share: r.share, passed: r.passed, title: `${date(r.date)}: ${said(r)}` }))} />
              </Chart>
              <p className="qm-dash-unit">{m.examsKey}</p>
              <AsTable name={m.examsHeading} head={[i.date, i.result]} rows={results.map((r) => [date(r.date), said(r)])} locale={locale} />
            </>
          ) : null}
          {practise.length > 0 ? (
            <>
              <h3>{m.practiseHeading}</h3>
              <ul className="qm-dash-topics">
                {practise.map((t) => (
                  <li key={t.topicId}>{t.href ? <a href={t.href}>{t.title}</a> : <>{t.title} <span className="qm-dash-unit">({m.noExercisesYet})</span></>}</li>
                ))}
              </ul>
              {practise.some((t) => t.href) ? null : (
                <p>
                  <a className="qm-exam-mistakes" href={mistakesHref(locale)}>
                    {m.toMistakes}
                  </a>
                </p>
              )}
            </>
          ) : null}
        </Fold>
      )}
    </section>
  );
}
