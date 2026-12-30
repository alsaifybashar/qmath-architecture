'use client';

import type { AdaptiveComponents } from '@qmath/contracts/api';
import { useEffect, useState, type ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import { openReviews, readExercises, type Review } from '../../dashboard/api';
import { mistakesHref } from '../../mistakes/api';
import { reviewedToday, reviewHref, startReview } from '../../practice/review-set';
import { useKeepFocus } from '../keep-focus';
import type { Answer } from '../progress/use-answer';
import { insightMessages, type InsightMessages } from './messages';

export type Insights = AdaptiveComponents['schemas']['Insights'];
type Finding = Insights['findings'][number];
export interface Action {
  href: string;
  label: string;
  onClick?: () => void;
}
/** A topic by its name in the catalogue, and where to work on it. It can be missing there, or not loaded yet. */
export interface TopicWork {
  title: string;
  /** Its lesson first, and practice when it has none. */
  work?: Action | undefined;
  practice?: Action | undefined;
}
/** So many are enough to know that there is something to do. The rest is not looked up. */
const ENOUGH = 5;
/** The topics found that are ready for review: all of them, the first ones, or those before a failure. Undefined until it is known. */
type Reviews = { topics: Review[]; found: 'all' | 'enough' | 'some' } | undefined;
interface Shared {
  locale: Locale;
  owner: string | undefined;
  reviews: Reviews;
  topicOf: (topicId: string | undefined) => TopicWork | undefined;
}

/** Numbers are shown from this many first tries (ADR-0063 point 4). */
export const FIRST_NUMBERS = 10;
export const percent = (share: number) => Math.round(share * 100);

/** As on the dashboard: without the topics reviewed today on this device, and without those that have no exercise the student can open. */
export function useReviews(insights: Insights | undefined, owner: string | undefined): Reviews {
  const [reviews, setReviews] = useState<Reviews>();
  useEffect(() => {
    if (!insights) return setReviews(undefined);
    let live = true;
    let found: NonNullable<Reviews>['found'] = 'all';
    let topics: Review[] = [];
    const done = reviewedToday(owner);
    const due = insights.reviewToday.filter((t) => !done.includes(t.topicId));
    const read: typeof readExercises = async (ids, signal) => {
      if (topics.length >= ENOUGH) {
        found = 'enough';
        // Ends the search without a request.
        return { ok: false, problem: { status: 0 } };
      }
      const exercises = await readExercises(ids, signal);
      if (!exercises.ok) found = 'some';
      return exercises;
    };
    // The number shows at the end of the search, so that it does not grow.
    void openReviews(due, (open) => (topics = open), read, undefined, due.length).then(() => {
      if (live) setReviews({ topics, found });
    });
    return () => {
      live = false;
    };
  }, [insights, owner]);
  return reviews;
}

const reviewCount = (reviews: Reviews) => reviews?.topics.length ?? 0;
const reviewAction = ({ locale, owner }: Shared, m: InsightMessages): Action => ({ href: reviewHref(locale), label: m.startReview, onClick: () => startReview(owner) });
const mistakesAction = ({ locale }: Shared, m: InsightMessages): Action => ({ href: mistakesHref(locale), label: m.toMistakes });

const CODES: readonly string[] = ['IMPROVING', 'FORGETTING', 'TOO_FAST', 'HINTS', 'REVIEW_DUE', 'OPEN_MISTAKES'] satisfies Finding['code'][];
/** Without a code that this page does not know yet, and without a review that turns out to have nothing to open. */
const shownOf = (insights: Insights, reviews: Reviews) => insights.findings.filter((f) => CODES.includes(f.code) && (f.code !== 'REVIEW_DUE' || reviews === undefined || reviewCount(reviews) > 0));

interface View {
  tone: 'good' | 'work' | 'plain';
  tag: string;
  title: string;
  /** Not there when only a part could be counted. */
  figure?: ReactNode;
  versus: string;
  from: string;
  action?: Action | undefined;
}

function viewOf(finding: Finding, insights: Insights, shared: Shared, m: InsightMessages): View {
  const { topicOf } = shared;
  const count = reviewCount(shared.reviews);
  const review = reviewAction(shared, m);
  const mistakes = mistakesAction(shared, m);
  switch (finding.code) {
    case 'HINTS': {
      const topic = topicOf(finding.topicId);
      return { tone: 'work', tag: m.worthTrying, title: m.hintsTitle, figure: <Of n={finding.withHint} all={finding.right} m={m} />, versus: m.hintsVersus(topic?.title), from: m.hintsFrom(finding.right), action: topic?.work };
    }
    case 'REVIEW_DUE':
      return { tone: 'work', tag: m.toDo, title: m.reviewTitle(topicOf(shared.reviews?.topics[0]?.topicId)?.title), figure: reviewFigure(shared.reviews, m), versus: m.reviewsReady(count), from: m.reviewFrom, action: review };
    case 'OPEN_MISTAKES':
      return { tone: 'work', tag: m.toDo, title: m.mistakesTitle, figure: finding.open, versus: m.mistakesLeft(finding.open), from: m.mistakesFrom(finding.wrong), action: mistakes };
    default: {
      const { title, versus, from } = m[finding.code];
      const good = finding.code === 'IMPROVING';
      // Without a topic to review or a mistake left there is nothing to send the student to.
      const action = finding.code === 'FORGETTING' && count > 0 ? review : finding.code === 'TOO_FAST' && insights.mistakes?.open ? mistakes : undefined;
      return { tone: good ? 'good' : 'work', tag: good ? m.goingWell : m.worthTrying, title, figure: `${percent(finding.now)} %`, versus: versus(percent(finding.other)), from: from(finding.answers), action };
    }
  }
}

/** When no finding is there to show. It praises only what went well. */
function restView(insights: Insights, shared: Shared, m: InsightMessages): View {
  const { open = 0, repaired = 0 } = insights.mistakes ?? {};
  const count = reviewCount(shared.reviews);
  const clear = shared.reviews?.found === 'all' && count === 0 && open === 0;
  const words = clear ? { title: m.clearTitle, from: m.clearFrom } : { title: m.heading, from: m.numbersHint };
  const action = open > 0 ? mistakesAction(shared, m) : undefined;
  if (clear && repaired > 0) return { ...words, tone: 'good', tag: m.goingWell, figure: repaired, versus: m.nowRight(repaired) };
  const right = (insights.levels ?? []).reduce((sum, l) => sum + l.right, 0);
  return { ...words, tone: 'plain', tag: m.rightNow, figure: <Of n={right} all={insights.firstTries ?? 0} m={m} />, versus: m.rightFirst, action };
}

const Of = ({ n, all, m }: { n: number; all: number; m: InsightMessages }) => (
  <>
    {n} <small>{m.of(all)}</small>
  </>
);

const reviewFigure = (reviews: Reviews, m: InsightMessages) =>
  reviews?.found === 'enough' ? (
    <>
      {ENOUGH} <small>{m.orMore}</small>
    </>
  ) : reviews?.found === 'all' ? (
    reviews.topics.length
  ) : undefined;

const Figure = ({ children, text }: { children: ReactNode; text: string }) => (
  <p className="qm-ins-figure">
    <span className="qm-number">{children}</span>{' '}
    {/* The share it is compared with stands out. */}
    <span>{text.split(/(\d+ %)/).map((part, n) => (n % 2 ? <span key={n}>{part}</span> : part))}</span>
  </p>
);

function Tag({ tone, children }: { tone: View['tone']; children: string }) {
  return (
    <p className="qm-ins-tag" data-tone={tone}>
      {tone === 'plain' ? null : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={tone === 'good' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M12 4v10M12 19.5v.01'} />
        </svg>
      )}
      {children}
    </p>
  );
}

const Go = ({ action: { label, ...action } }: { action: Action }) => (
  <a className="qm-ins-link" {...action}>
    {label}
  </a>
);

/** What stands below the title of a finding. */
function Body({ view }: { view: View }) {
  return (
    <>
      {view.figure === undefined ? null : <Figure text={view.versus}>{view.figure}</Figure>}
      <p className="qm-ins-from">{view.from}</p>
      {view.action ? <Go action={view.action} /> : null}
    </>
  );
}

export const isNew = (insights: Insights) => insights.answersAvailable && (insights.firstTries ?? 0) < FIRST_NUMBERS;

/** The one finding of the first screen. It is always there, so that nothing moves when the answer comes, and says so when there is none. */
export function FirstFinding({ answer, off, busy, again, ...shared }: Shared & { answer: Answer<Insights>; off: boolean; busy: boolean; again: () => void }) {
  const m = insightMessages(shared.locale);
  const keepFocus = useKeepFocus('qm-finding');
  const insights = typeof answer === 'object' ? answer : undefined;
  const failed = off || typeof answer === 'string';
  const problem = failed ? m.failed : insights && !insights.answersAvailable ? m.unavailable : undefined;
  const [first] = insights ? shownOf(insights, shared.reviews) : [];
  const tries = insights?.firstTries ?? 0;
  const fresh = insights !== undefined && !problem && isNew(insights);
  // Which topics can be reviewed is known a little later than the rest.
  const waits = shared.reviews === undefined && (!first || first.code === 'REVIEW_DUE');
  const view = !insights || problem || fresh || waits ? undefined : first ? viewOf(first, insights, shared, m) : restView(insights, shared, m);
  const loading = problem ? busy && !off : !view && !fresh;
  return (
    <section className="qm-card qm-ins-finding" data-tone={view?.tone} aria-labelledby="qm-finding">
      {view ? <Tag tone={view.tone}>{view.tag}</Tag> : null}
      <h2 id="qm-finding" tabIndex={-1}>
        {view?.title ?? (fresh ? m.soFar : m.heading)}
      </h2>
      {/* Always there, so that each change is read out. */}
      <p role="status" className={view || fresh ? 'qm-progress-sr' : undefined}>
        {loading ? m.loading : (problem ?? view?.title ?? `${tries} ${m.unlockAfter(FIRST_NUMBERS - tries)}`)}
      </p>
      {view ? <Body view={view} /> : null}
      {fresh ? (
        <>
          <Figure text={m.unlockAfter(FIRST_NUMBERS - tries)}>
            {tries} <small>/ {FIRST_NUMBERS}</small>
          </Figure>
          <progress value={tries} max={FIRST_NUMBERS} aria-label={m.answers} />
        </>
      ) : null}
      {problem ? (
        <p className="qm-actions">
          {off ? null : (
            <button ref={keepFocus} type="button" aria-disabled={busy} onClick={() => busy || again()}>
              {m.retry}
            </button>
          )}
          {/* The mistakes come from exams: the answers that cannot be read are the same. */}
          {failed ? <Go action={mistakesAction(shared, m)} /> : reviewCount(shared.reviews) > 0 ? <Go action={reviewAction(shared, m)} /> : null}
        </p>
      ) : null}
    </section>
  );
}

/** Behind "Show more": the other patterns and the counts, or what a new student unlocks. */
export function MoreInsights({ insights, ...shared }: Shared & { insights: Insights }) {
  const m = insightMessages(shared.locale);
  if (isNew(insights)) {
    // The way to the student's own work, without a number: those come later (ADR-0063 point 4).
    const work = [...(reviewCount(shared.reviews) > 0 ? [reviewAction(shared, m)] : []), ...(insights.mistakes?.open ? [mistakesAction(shared, m)] : [])];
    return (
      <section className="qm-card" aria-labelledby="qm-unlock">
        <h2 id="qm-unlock">{m.unlock}</h2>
        <dl className="qm-ins-unlock">
          {[
            [m.unlockNumbers, m.unlockNumbersAt, m.unlockNumbersHint],
            [m.patterns, m.unlockPatternsAt, m.unlockPatternsHint],
          ].map(([name, at, hint]) => (
            <div key={name}>
              <dt>
                {name} <span>{at}</span>
              </dt>
              <dd>{hint}</dd>
            </div>
          ))}
        </dl>
        {work.map((action) => (
          <p key={action.href}>
            <Go action={action} />
          </p>
        ))}
      </section>
    );
  }
  // The facts stand among the numbers below.
  const others = shownOf(insights, shared.reviews)
    .slice(1)
    .filter((f) => f.kind === 'claim');
  return (
    <>
      {others.length === 0 ? null : (
        <section aria-labelledby="qm-patterns">
          <h2 id="qm-patterns">{m.patterns}</h2>
          <p className="qm-ins-hint">{m.patternsHint}</p>
          <ul className="qm-ins-others">
            {others.map((finding) => {
              const view = viewOf(finding, insights, shared, m);
              return (
                <li key={finding.code} className="qm-card">
                  <Tag tone={view.tone}>{view.tag}</Tag>
                  <h3>{view.title}</h3>
                  <Body view={view} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Numbers insights={insights} {...shared} />
    </>
  );
}

/** Without the answers only the reviews are known. */
function Numbers({ insights: { mistakes, levels }, ...shared }: Shared & { insights: Insights }) {
  const m = insightMessages(shared.locale);
  const { reviews } = shared;
  const count = reviewCount(reviews);
  const figure = reviewFigure(reviews, m);
  const all = mistakes ? mistakes.open + mistakes.repaired : 0;
  return (
    <section aria-labelledby="qm-numbers">
      <h2 id="qm-numbers">{m.numbers}</h2>
      {levels ? <p className="qm-ins-hint">{m.numbersHint}</p> : null}
      <div className="qm-card qm-ins-numbers">
        {reviews?.found === 'all' || count > 0 ? (
          <div>
            <h3>{m.reviews}</h3>
            {figure === undefined ? null : <Figure text={m.reviewsReady(count)}>{figure}</Figure>}
            {count > 0 ? <Go action={reviewAction(shared, m)} /> : null}
          </div>
        ) : null}
        {mistakes ? (
          <div>
            <h3>{m.mistakes}</h3>
            {all === 0 ? (
              <p>{m.noMistakes}</p>
            ) : (
              <Figure text={m.mistakesNow(mistakes.open)}>
                <Of n={mistakes.repaired} all={all} m={m} />
              </Figure>
            )}
            {mistakes.open > 0 ? <Go action={mistakesAction(shared, m)} /> : null}
          </div>
        ) : null}
        {levels ? (
          <div>
            <h3>{m.rightFirstHeading}</h3>
            <dl className="qm-ins-levels">
              {levels.map(({ difficulty, firstTries, right }) => (
                <div key={difficulty}>
                  <dt>{m[difficulty]}</dt>
                  <dd>{firstTries === 0 ? m.noneYet : `${right} ${m.of(firstTries)}`}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </div>
    </section>
  );
}
