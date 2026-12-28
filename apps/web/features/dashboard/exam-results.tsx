import { practiceHref } from '../lessons/bundles';
import type { Locale } from '../../i18n/config';
import { progressLine, type Dashboard, type Topics } from './api';
import type { DashboardMessages } from './messages';

const CHART = { width: 600, height: 160 } as const;
const percent = (x: number) => Math.round(x * 100);

/**
 * The last final exam results on the same fixed 0–100 % scale as `Progress`, and the topics that cost most points, as a plain
 * link to practise: no grade, no rank. Nothing without a result; a topic the catalogue does not list is left out.
 */
export function ExamResults({ results, lost, topics, locale, m }: { results: Dashboard['examResults']; lost: Dashboard['examTopics']; topics: Topics | undefined; locale: Locale; m: DashboardMessages }) {
  const last = results?.[results.length - 1];
  if (!results || !last) return null;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  const first = results[0] ?? last;
  const line = progressLine(results.map((r) => ({ mastery: r.share })), CHART.width, CHART.height);
  const xs = line.split(' ').map((p) => p.split(',') as [string, string]);
  const practise = (lost ?? []).flatMap((t) => {
    const topic = topics?.get(t.topicId);
    return topic ? [{ topicId: t.topicId, title: topic.title, href: practiceHref(locale, topic.courseId, t.topicId) }] : [];
  });
  return (
    <section className="qm-card qm-dash-wide" aria-labelledby="qm-exams">
      <h2 id="qm-exams">{m.examsHeading}</h2>
      <p>
        <span className="qm-number">{percent(last.share)}</span> <span className="qm-dash-unit">{m.examUnit}</span>
      </p>
      <div className="qm-dash-chart">
        <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={m.examsLabel(results.length, date(first.date), date(last.date), percent(first.share), percent(last.share))}>
          <path d={[0, 0.5, 1].map((y) => `M0 ${y * CHART.height}H${CHART.width}`).join('')} className="qm-dash-grid" />
          {results.length > 1 ? <polyline points={line} className="qm-dash-line" /> : null}
          {results.map((r, i) => (
            <circle key={`${r.date}-${i}`} cx={xs[i]?.[0]} cy={xs[i]?.[1]} r="6" className="qm-dash-end" data-passed={r.passed}>
              <title>{`${date(r.date)}: ${percent(r.share)} %, ${r.passed ? m.passed : m.notPassed}`}</title>
            </circle>
          ))}
        </svg>
        <div aria-hidden="true" className="qm-dash-scale">
          <span>100 %</span>
          <span>50 %</span>
          <span>0 %</span>
        </div>
        <div aria-hidden="true" className="qm-dash-dates">
          <span>{date(first.date)}</span>
          {results.length > 1 ? <span>{date(last.date)}</span> : null}
        </div>
      </div>
      {practise.length > 0 ? (
        <>
          <h3>{m.practiseHeading}</h3>
          <ul className="qm-dash-topics">
            {practise.map((t) => (
              <li key={t.topicId}>
                <a href={t.href}>{t.title}</a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
