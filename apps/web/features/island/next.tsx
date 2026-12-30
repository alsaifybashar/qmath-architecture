'use client';

import { useEffect, useRef, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import { useConfigSettled } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { dashboardApi, firstOpen, openNext, studyHref, type Dashboard, type Recommendation } from '../dashboard/api';
import { COURSES, useLearning } from '../dashboard/learning';
import { dashboardMessages } from '../dashboard/messages';
import { FoundStep, StepView } from '../dashboard/next-step';
import type { Catalog, Loaded } from '../lessons/bundles';
import { useStudy } from './focus/store';
import type { IslandMessages } from './messages';
import type { Answer } from './progress/use-answer';

/** `later` when the student put the recommendation off and there is no other, `null` for the next lesson from the static content. Undefined until one is found. */
export type Next = Recommendation | 'later' | 'signedOut' | null | undefined;

/** The next lesson does not wait longer than this for adaptive. */
const SLOW_MS = 3_500;

/** Puts `rec` off until tomorrow and gives what to show instead; undefined when that failed. One that is no longer there needs no reminder: newer ones have replaced it. */
async function putOff(rec: Recommendation, locale: Locale, catalog: Loaded<Catalog>): Promise<Next> {
  const dismissed = await dashboardApi.dismiss(rec.recommendationId);
  if (!dismissed.ok && dismissed.status !== 404 && dismissed.status !== 409) return dismissed.status === 401 ? 'signedOut' : undefined;
  const more = await dashboardApi.recommendations();
  const others = more.ok && Array.isArray(more.body?.items) ? more.body.items.filter((r) => r.recommendationId !== rec.recommendationId) : [];
  return (await firstOpen(others, locale, Promise.resolve(catalog))) ?? 'later';
}

interface NextStep {
  next: Next;
  /** Puts the recommendation off, and says whether something else is shown now. */
  putOffNext: () => Promise<boolean>;
}

/** What adaptive recommends in `answer` (nothing when it is `off`), when the student can open it. The first answer stays until the student puts it off, because it stands under the pointer. */
export function useNext(answer: Answer<Dashboard>, off: boolean, catalog: Loaded<Catalog>, locale: Locale): NextStep {
  const [next, setNext] = useState<Next>();
  const { returns } = useStudy();
  const settled = useConfigSettled();
  // What may be another student gets a recommendation of their own.
  useEffect(() => setNext(undefined), [returns]);
  const waiting = next === undefined;
  useEffect(() => {
    // Adaptive is asked only then.
    if (!waiting || !settled) return;
    const timer = setTimeout(() => setNext(null), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting, settled]);
  useEffect(() => {
    let live = true;
    const show = (found: Next) => {
      if (live) setNext((shown) => (shown === undefined ? found : shown));
    };
    if (!waiting) return;
    if (typeof answer === 'string' || off) show(null);
    else if (answer === undefined) return;
    else if (!answer.topRecommendation) show(answer.recommendationSnoozed ? 'later' : null);
    else if (catalog.state !== 'loading') void openNext(answer.topRecommendation, locale, Promise.resolve(catalog), dashboardApi.recommendations()).then(show);
    return () => {
      live = false;
    };
  }, [waiting, answer, off, catalog, locale]);
  const student = useRef(returns);
  student.current = returns;
  const putOffNext = async () => {
    if (!next || typeof next !== 'object') return false;
    const instead = await putOff(next, locale, catalog);
    // The card then finds one for the student who came back.
    if (student.current !== returns) return true;
    if (instead === undefined) return false;
    setNext(instead);
    return true;
  };
  return { next, putOffNext };
}

/** The only filled button of the page. */
export function NextCard({ next, putOffNext, topic, lesson, fresh, catalog, locale, m }: NextStep & { topic: string | undefined; /** Of the topic, when the words say to read it first. */ lesson: string | undefined; fresh: boolean; catalog: Loaded<Catalog>; locale: Locale; m: IslandMessages }) {
  const d = dashboardMessages(locale);
  const learning = useLearning(catalog, locale);
  const heading = useRef<HTMLHeadingElement>(null);
  const [later, setLater] = useState<'busy' | 'failed'>();
  async function onLater() {
    setLater('busy');
    const gone = await putOffNext();
    setLater(gone ? undefined : 'failed');
    // The button that was pressed goes away.
    if (gone) heading.current?.focus();
  }
  return (
    <section className="qm-card qm-ins-next" aria-labelledby="qm-next">
      <Pip pose={fresh ? 'wave' : 'idle'} size={72} />
      <h2 id="qm-next" ref={heading} tabIndex={-1}>{fresh ? m.emptyHeading : d.studyNext}</h2>
      {fresh ? <p>{m.empty}</p> : null}
      {next === undefined ? (
        <p role="status">{d.findingNext}</p>
      ) : next === null ? (
        <FoundStep found={learning?.step} locale={locale} m={d} />
      ) : next === 'signedOut' ? (
        <SignInPrompt locale={locale} message={d.laterSignedOut} />
      ) : next === 'later' ? (
        <StepView step={COURSES} locale={locale} m={d} />
      ) : (
        <>
          <p>{topic === undefined ? next.reason[locale] : `${next.reason[locale]}: ${topic}`}</p>
          <p className="qm-actions">
            <a className="qm-button" href={lesson ?? studyHref(locale, next)}>
              {d.start}
            </a>
            {/* aria-disabled, not disabled: the button keeps the keyboard focus. A held Enter and the second click of a double click send nothing. */}
            <button
              type="button"
              className="qm-ins-later"
              aria-disabled={later === 'busy'}
              onKeyDown={(event) => {
                if (event.repeat && event.key === 'Enter') event.preventDefault();
              }}
              onClick={(event) => {
                if (later !== 'busy' && event.detail < 2) void onLater();
              }}
            >
              {later === 'busy' ? d.findingNext : d.later}
            </button>
          </p>
          <p role="status" className={later === 'failed' ? undefined : 'qm-progress-sr'}>
            {later === 'busy' ? d.findingNext : later === 'failed' ? d.laterFailed : null}
          </p>
        </>
      )}
    </section>
  );
}
