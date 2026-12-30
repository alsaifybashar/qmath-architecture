'use client';

import type { AdaptiveComponents } from '@qmath/contracts/api';
import type { ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import { mistakesHref } from '../../mistakes/api';
import { reviewHref } from '../../practice/review-set';
import { useKeepFocus } from '../keep-focus';
import type { Answer } from '../progress/use-answer';
import { insightMessages, type InsightMessages } from './messages';

export type Insights = AdaptiveComponents['schemas']['Insights'];
type Finding = Insights['findings'][number];
interface Action {
  href: string;
  label: string;
}
/** A topic by its name in the catalogue, and where to work on it. It can be missing there, or not loaded yet. */
export interface TopicWork {
  title: string;
  work?: Action | undefined;
}
interface Shared {
  locale: Locale;
  topicOf: (topicId: string | undefined) => TopicWork | undefined;
}

/** Numbers are shown from this many first tries (ADR-0063 point 4). */
export const FIRST_NUMBERS = 10;
const percent = (share: number) => Math.round(share * 100);

interface View {
  tone: 'good' | 'work';
  tag: string;
  title: string;
  figure: ReactNode;
  versus: string;
  from: string;
  action?: Action | undefined;
}

function viewOf(finding: Finding, insights: Insights, { locale, topicOf }: Shared, m: InsightMessages): View {
  const review = { href: reviewHref(locale), label: m.startReview };
  const mistakes = { href: mistakesHref(locale), label: m.toMistakes };
  switch (finding.code) {
    case 'HINTS': {
      const topic = topicOf(finding.topicId);
      return { tone: 'work', tag: m.worthTrying, title: m.hintsTitle, figure: <Of n={finding.withHint} all={finding.right} m={m} />, versus: m.hintsVersus(topic?.title), from: m.hintsFrom(finding.right), action: topic?.work };
    }
    case 'REVIEW_DUE':
      return { tone: 'work', tag: m.toDo, title: m.reviewTitle(topicOf(finding.topicId)?.title), figure: finding.count, versus: m.reviewsReady(finding.count), from: m.fromExercises(insights.firstTries ?? 0), action: review };
    case 'OPEN_MISTAKES':
      return { tone: 'work', tag: m.toDo, title: m.mistakesTitle, figure: finding.open, versus: m.mistakesLeft(finding.open), from: m.mistakesFrom(finding.wrong), action: mistakes };
    default: {
      const { title, versus, from } = m[finding.code];
      const good = finding.code === 'IMPROVING';
      // Without a topic to review or a mistake left there is nothing to send the student to.
      const action = finding.code === 'FORGETTING' && insights.reviewToday.length > 0 ? review : finding.code === 'TOO_FAST' && insights.mistakes?.open ? mistakes : undefined;
      return { tone: good ? 'good' : 'work', tag: good ? m.goingWell : m.worthTrying, title, figure: `${percent(finding.now)} %`, versus: versus(percent(finding.other)), from: from(finding.answers), action };
    }
  }
}

const Of = ({ n, all, m }: { n: number; all: number; m: InsightMessages }) => (
  <>
    {n} <small>{m.of(all)}</small>
  </>
);

const Figure = ({ children, text }: { children: ReactNode; text: string }) => (
  <p className="qm-ins-figure">
    <span className="qm-number">{children}</span> <span>{text}</span>
  </p>
);

function Tag({ tone, children }: { tone: View['tone']; children: string }) {
  return (
    <p className="qm-ins-tag" data-tone={tone}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={tone === 'good' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M12 4v10M12 19.5v.01'} />
      </svg>
      {children}
    </p>
  );
}

/** What stands below the title of a finding. */
function Body({ view }: { view: View }) {
  return (
    <>
      <Figure text={view.versus}>{view.figure}</Figure>
      <p className="qm-ins-from">{view.from}</p>
      {view.action ? (
        <a className="qm-ins-link" href={view.action.href}>
          {view.action.label}
        </a>
      ) : null}
    </>
  );
}

const isNew = (insights: Insights) => insights.answersAvailable && (insights.firstTries ?? 0) < FIRST_NUMBERS;

/** The one finding of the first screen. It is always there, so that nothing moves when the answer comes, and says so when there is none. */
export function FirstFinding({ answer, off, busy, again, ...shared }: Shared & { answer: Answer<Insights>; off: boolean; busy: boolean; again: () => void }) {
  const m = insightMessages(shared.locale);
  const keepFocus = useKeepFocus('qm-finding');
  const insights = typeof answer === 'object' ? answer : undefined;
  const failed = off || typeof answer === 'string';
  const problem = failed ? m.failed : insights && !insights.answersAvailable ? m.unavailable : undefined;
  const reviews = insights?.reviewToday.length ?? 0;
  const [first] = insights?.findings ?? [];
  const tries = insights?.firstTries ?? 0;
  const view: View | undefined =
    !insights || problem || isNew(insights)
      ? undefined
      : first
        ? viewOf(first, insights, shared, m)
        : { tone: 'good', tag: m.goingWell, title: m.clearTitle, figure: <Of n={(insights.levels ?? []).reduce((sum, l) => sum + l.right, 0)} all={tries} m={m} />, versus: m.rightFirst, from: m.clearFrom };
  return (
    <section className="qm-card qm-ins-finding" data-tone={view?.tone} aria-labelledby="qm-finding">
      {view ? <Tag tone={view.tone}>{view.tag}</Tag> : null}
      <h2 id="qm-finding" tabIndex={-1}>
        {view?.title ?? (insights && !problem ? m.soFar : m.heading)}
      </h2>
      {/* Always there, so that each change is read out. */}
      <p role="status">{problem ?? (insights ? null : m.loading)}</p>
      {view ? <Body view={view} /> : null}
      {insights && !problem && !view ? (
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
          {failed ? (
            <a className="qm-ins-link" href={mistakesHref(shared.locale)}>
              {m.toMistakes}
            </a>
          ) : reviews > 0 ? (
            <a className="qm-ins-link" href={reviewHref(shared.locale)}>
              {m.startReview}
            </a>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

/** Behind "Show more": the other patterns and the counts, or what a new student unlocks. */
export function MoreInsights({ insights, ...shared }: Shared & { insights: Insights }) {
  const m = insightMessages(shared.locale);
  if (isNew(insights))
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
      </section>
    );
  // The facts stand among the numbers below.
  const others = insights.findings.slice(1).filter((f) => f.kind === 'claim');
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
      <Numbers insights={insights} locale={shared.locale} m={m} />
    </>
  );
}

/** Without the answers only the reviews are known. */
function Numbers({ insights: { reviewToday, mistakes, levels }, locale, m }: { insights: Insights; locale: Locale; m: InsightMessages }) {
  const all = mistakes ? mistakes.open + mistakes.repaired : 0;
  return (
    <section aria-labelledby="qm-numbers">
      <h2 id="qm-numbers">{m.numbers}</h2>
      {levels ? <p className="qm-ins-hint">{m.numbersHint}</p> : null}
      <div className="qm-card qm-ins-numbers">
        <div>
          <h3>{m.reviews}</h3>
          <Figure text={m.reviewsReady(reviewToday.length)}>{reviewToday.length}</Figure>
          {reviewToday.length > 0 ? (
            <a className="qm-ins-link" href={reviewHref(locale)}>
              {m.startReview}
            </a>
          ) : null}
        </div>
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
            {mistakes.open > 0 ? (
              <a className="qm-ins-link" href={mistakesHref(locale)}>
                {m.toMistakes}
              </a>
            ) : null}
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
