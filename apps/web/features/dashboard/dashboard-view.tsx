'use client';

import { useEffect, useRef, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { dashboardApi, progressLine, studyHref, type Dashboard, type Recommendation } from './api';
import { dashboardMessages, type DashboardMessages } from './messages';

const CHART = { width: 600, height: 160 } as const;
const percent = (x: number) => Math.round(x * 100);

function Topics({ heading, items, m }: { heading: string; items: Dashboard['strengths']; m: DashboardMessages }) {
  if (items.length === 0) return null;
  return (
    <section className="qm-card">
      <h2>{heading}</h2>
      <ul className="qm-dash-topics">
        {items.map((t, i) => (
          <li key={t.topicId}>
            {/* shortcut: the dashboard carries topic IDs only; show names when the contract adds them. */}
            <span>{m.topic(i + 1)}</span>
            <progress value={percent(t.mastery)} max={100} aria-label={m.topic(i + 1)} />
            <span>{m.mastery(percent(t.mastery))}</span>
          </li>
        ))}
      </ul>
    </section>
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
  const { progress, strengths, weaknesses, studyHabits, streak } = dashboard;
  const first = progress[0];
  const last = progress[progress.length - 1];
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  return (
    <div className="qm-dash qm-card-grid">
      <section className="qm-card qm-dash-next" aria-labelledby="qm-next">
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
          <p>{m.noRecommendation}</p>
        )}
      </section>
      <section className="qm-card" aria-labelledby="qm-progress">
        <h2 id="qm-progress">{m.progressHeading}</h2>
        {first && last ? (
          <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={m.progressLabel(date(first.date), date(last.date), percent(first.mastery), percent(last.mastery))}>
            <polyline points={progressLine(progress, CHART.width, CHART.height)} className="qm-dash-line" />
          </svg>
        ) : (
          <p>{m.noProgress}</p>
        )}
      </section>
      <Topics heading={m.strengths} items={strengths} m={m} />
      <Topics heading={m.weaknesses} items={weaknesses} m={m} />
      <section className="qm-card" aria-labelledby="qm-habits">
        <h2 id="qm-habits">{m.habitsHeading}</h2>
        <ul>
          <li>{m.streak(streak.current, streak.longest)}</li>
          <li>{m.activeDays(studyHabits.activeDaysLast30)}</li>
          <li>{m.avgSession(Math.round(studyHabits.avgSessionMin))}</li>
        </ul>
      </section>
    </div>
  );
}
