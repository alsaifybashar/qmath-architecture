'use client';

import { useEffect, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { isAvailable } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { dashboardApi, openNext, studyHref, type Dashboard, type Recommendation } from '../dashboard/api';
import { COURSES, useLearning } from '../dashboard/learning';
import { dashboardMessages } from '../dashboard/messages';
import { FoundStep, StepView } from '../dashboard/next-step';
import type { Catalog, Loaded } from '../lessons/bundles';
import { useStudy } from './focus/store';
import type { IslandMessages } from './messages';
import { useAnswer } from './progress/use-answer';

/** As on the dashboard: `later` when the student put the recommendation off, `null` for the next lesson from the static content. Undefined until one is found. */
export type Next = Recommendation | 'later' | null | undefined;

/** The next lesson does not wait longer than this for adaptive. */
const SLOW_MS = 3_500;

/** What adaptive recommends, when the student can open it. The first answer stays, because it stands under the pointer. */
export function useNext(catalog: Loaded<Catalog>, locale: Locale): Next {
  const [next, setNext] = useState<Next>();
  const settled = useConfigSettled();
  const available = isAvailable(useModuleStatuses(), 'adaptive');
  const { answer } = useAnswer<Dashboard>('/adaptive/v1/dashboard', settled && available);
  const { returns } = useStudy();
  // What may be another student gets a recommendation of their own.
  useEffect(() => setNext(undefined), [returns]);
  const waiting = next === undefined;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setNext(null), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  useEffect(() => {
    let live = true;
    const show = (found: Next) => {
      if (live) setNext((shown) => (shown === undefined ? found : shown));
    };
    if (typeof answer === 'string' || (settled && !available)) show(null);
    else if (answer === undefined) return;
    else if (!answer.topRecommendation) show(answer.recommendationSnoozed ? 'later' : null);
    else if (catalog.state !== 'loading') void openNext(answer.topRecommendation, locale, Promise.resolve(catalog), dashboardApi.recommendations()).then(show);
    return () => {
      live = false;
    };
  }, [answer, settled, available, catalog, locale]);
  return next;
}

/** The only filled button of the page. */
export function NextCard({ next, topic, lesson, fresh, catalog, locale, m }: { next: Next; topic: string | undefined; /** Of the topic, when the words say to read it first. */ lesson: string | undefined; fresh: boolean; catalog: Loaded<Catalog>; locale: Locale; m: IslandMessages }) {
  const d = dashboardMessages(locale);
  const learning = useLearning(catalog, locale);
  return (
    <section className="qm-card qm-ins-next" aria-labelledby="qm-next">
      <Pip pose={fresh ? 'wave' : 'idle'} size={72} />
      <h2 id="qm-next">{fresh ? m.emptyHeading : d.studyNext}</h2>
      {fresh ? <p>{m.empty}</p> : null}
      {next === undefined ? (
        <p role="status">{d.findingNext}</p>
      ) : next === null ? (
        <FoundStep found={learning?.step} locale={locale} m={d} />
      ) : next === 'later' ? (
        <StepView step={COURSES} locale={locale} m={d} />
      ) : (
        <>
          <p>{topic === undefined ? next.reason[locale] : `${next.reason[locale]}: ${topic}`}</p>
          <p className="qm-actions">
            <a className="qm-button" href={lesson ?? studyHref(locale, next)}>
              {d.start}
            </a>
          </p>
        </>
      )}
    </section>
  );
}
