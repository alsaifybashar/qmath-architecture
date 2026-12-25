'use client';

import { useEffect, useRef, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { catalogPath, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { dashboardApi, progressLine, studyHref, topicNames, type Dashboard, type Recommendation } from './api';
import { dashboardMessages, type DashboardMessages } from './messages';
import { NextStep } from './next-step';

const CHART = { width: 600, height: 220 } as const;
const percent = (x: number) => Math.round(x * 100);

interface TopicsProps {
  heading: string;
  items: Dashboard['strengths'];
  names: ReadonlyMap<string, string> | undefined;
  m: DashboardMessages;
  strong?: boolean;
}

/** A topic without a name (the catalogue failed, or its items were unpublished) is numbered instead. */
export function Topics({ heading, items, names, m, strong = false }: TopicsProps) {
  if (items.length === 0) return null;
  return (
    <section className="qm-card qm-dash-half" data-strong={strong}>
      <h2>{heading}</h2>
      <ul className="qm-dash-topics">
        {items.map((t, i) => {
          const name = names?.get(t.topicId) ?? m.topic(i + 1);
          return (
            <li key={t.topicId}>
              <span>{name}</span>
              <progress value={percent(t.mastery)} max={100} aria-label={name} />
              <span>{m.mastery(percent(t.mastery))}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Mastery over time: the latest value, and a line on a fixed 0–100 % scale, so a small change never looks big. */
export function Progress({ points, locale, m }: { points: Dashboard['progress']; locale: Locale; m: DashboardMessages }) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return <p>{m.noProgress}</p>;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  const [whole, decimal] = (last.mastery * 100).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).split(/(?=[.,])/);
  const line = progressLine(points, CHART.width, CHART.height);
  const [endX, endY] = line.slice(line.lastIndexOf(' ') + 1).split(',');
  // Each day answers to the pointer in its own full-height band, so 90 days never overlap.
  const edge = (i: number) => Math.min(CHART.width, Math.max(0, ((i - 0.5) * CHART.width) / Math.max(1, points.length - 1)));
  return (
    <>
      <p>
        <span className="qm-number">
          {whole}
          <small>{decimal}</small>
        </span>{' '}
        <span className="qm-dash-unit">{m.masteryUnit}</span>
      </p>
      <div className="qm-dash-chart">
        <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={m.progressLabel(date(first.date), date(last.date), percent(first.mastery), percent(last.mastery))}>
          <path d={[0, 0.5, 1].map((y) => `M0 ${y * CHART.height}H${CHART.width}`).join('')} className="qm-dash-grid" />
          {points.length > 1 ? <polygon points={`0,${CHART.height} ${line} ${CHART.width},${CHART.height}`} className="qm-dash-area" /> : null}
          <polyline points={line} className="qm-dash-line" />
          <circle cx={endX} cy={endY} r="7" className="qm-dash-end" />
          {points.map((p, i) => (
            <rect key={p.date} x={edge(i)} width={edge(i + 1) - edge(i)} height={CHART.height} fill="transparent">
              <title>{`${date(p.date)}: ${percent(p.mastery)} %`}</title>
            </rect>
          ))}
        </svg>
        <div aria-hidden="true" className="qm-dash-scale">
          <span>100 %</span>
          <span>50 %</span>
          <span>0 %</span>
        </div>
        <div aria-hidden="true" className="qm-dash-dates">
          <span>{date(first.date)}</span>
          {points.length > 1 ? <span>{date(last.date)}</span> : null}
        </div>
      </div>
    </>
  );
}

/**
 * The smart dashboard (FR-ADP-03): progress over time, strengths and weaknesses, study habits and streak, and the
 * "study next" action. If the adaptive module is down, it says so in one line and the rest of the app is untouched.
 */
export function DashboardView({ locale }: { locale: Locale }) {
  const m = dashboardMessages(locale);
  const [dashboard, setDashboard] = useState<Dashboard | 'signedOut' | 'failed'>();
  const [next, setNext] = useState<Recommendation | null>();
  const [busy, setBusy] = useState(false);
  const nextHeading = useRef<HTMLHeadingElement>(null);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  useEffect(() => {
    void dashboardApi.dashboard().then((r) => {
      setDashboard(r.ok ? r.body : loadFailure(r.status));
      if (r.ok) setNext(r.body.topRecommendation ?? null);
    });
  }, []);

  async function later(rec: Recommendation) {
    setBusy(true);
    const dismissed = await dashboardApi.dismiss(rec.recommendationId, 1);
    const more = dismissed.ok ? await dashboardApi.recommendations() : undefined;
    setBusy(false);
    if (!dismissed.ok) return;
    setNext(more?.ok ? (more.body.items.find((r) => r.recommendationId !== rec.recommendationId) ?? null) : null);
    nextHeading.current?.focus();
  }

  if (dashboard === undefined) return <p role="status">{m.loading}</p>;
  if (dashboard === 'signedOut') return <SignInPrompt locale={locale} />;
  if (dashboard === 'failed') {
    return (
      <p role="status" className="qm-notice">
        {m.hidden}
      </p>
    );
  }
  const names = catalog.state === 'ok' ? topicNames(catalog.data) : undefined;
  const { progress, strengths, weaknesses, studyHabits, streak } = dashboard;
  return (
    <div className="qm-dash">
      <section className="qm-card qm-dash-next" aria-labelledby="qm-next">
        <div>
        <h2 id="qm-next" ref={nextHeading} tabIndex={-1}>
          {m.studyNext}
        </h2>
        {next ? (
          <>
            <p>{next.reason[locale]}</p>
            <p className="qm-actions">
              <a className="qm-button" href={studyHref(locale, next)}>
                {m.start}
              </a>
              <button type="button" disabled={busy} onClick={() => void later(next)}>
                {m.later}
              </button>
            </p>
          </>
        ) : (
          <NextStep catalog={catalog} locale={locale} m={m} />
        )}
        </div>
        <svg aria-hidden="true" viewBox="0 0 300 220" fill="none">
          <path d="M10 190H290M40 10V210" stroke="var(--qm-hairline)" />
          <path d="M52 24C80 210 150 210 180 150S240 40 282 14" stroke="var(--qm-text)" strokeWidth="2" />
          <path d="M150 210L250 10" stroke="var(--qm-accent)" strokeWidth="2" strokeDasharray="6 5" />
          <circle cx="180" cy="150" r="6" fill="var(--qm-accent)" />
        </svg>
      </section>
      <section className="qm-card qm-dash-progress" aria-labelledby="qm-progress">
        <h2 id="qm-progress">{m.progressHeading}</h2>
        <Progress points={progress} locale={locale} m={m} />
      </section>
      <section className="qm-card qm-dash-wide" aria-labelledby="qm-habits">
        <h2 id="qm-habits">{m.habitsHeading}</h2>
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
              <span className="qm-number">{Math.round(studyHabits.avgSessionMin)}</span> min
            </dd>
          </div>
          <div>
            <dt>{m.activeDays}</dt>
            <dd>
              <span className="qm-number">
                {studyHabits.activeDaysLast30}
                <small>/30</small>
              </span>
              <progress value={studyHabits.activeDaysLast30} max={30} aria-label={m.activeDays} />
            </dd>
          </div>
        </dl>
      </section>
      <Topics heading={m.strengths} items={strengths} names={names} m={m} strong />
      <Topics heading={m.weaknesses} items={weaknesses} names={names} m={m} />
    </div>
  );
}
