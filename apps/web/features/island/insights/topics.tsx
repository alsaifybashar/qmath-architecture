'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import type { Locale } from '../../../i18n/config';
import { dashboardMessages } from '../../dashboard/messages';
import { dayFormat } from '../progress/days';
import { masteryText, STRONG, WEAK } from '../progress/strength';
import { Fold } from './chart';
import type { Insights, TopicWork } from './insights';
import { insightMessages, type InsightMessages } from './messages';

type Topic = Insights['topics'][number];
type Shown = Topic & { title: string; work: TopicWork | undefined };
const practised = (t: Topic) => t.reviewOn !== undefined || (t.answers ?? 0) > 0;

interface TopicsProps {
  topics: readonly Topic[];
  topicOf: (topicId: string) => TopicWork | undefined;
  /** The date of the server. */
  today: string;
  /** Rows shown at first. */
  rows: number;
  locale: Locale;
}

/** Every practised topic, weakest first, and the student's own numbers for the chosen one. No direction and no ranking (ADR-0063 point 5). */
export function Topics({ topics, topicOf, today, rows, locale }: TopicsProps) {
  const m = insightMessages(locale);
  const [chosen, setChosen] = useState<string>();
  const [all, setAll] = useState(false);
  // What closes above a pressed button would move it out of view.
  const keep = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    keep.current?.();
    keep.current = undefined;
  });
  if (topics.length === 0) return null;
  let untitled = 0;
  const named: Shown[] = [...topics]
    .sort((a, b) => a.mastery - b.mastery)
    .map((t) => {
      const work = topicOf(t.topicId);
      return { ...t, work, title: work?.title ?? dashboardMessages(locale).topic(++untitled) };
    });
  const met = named.filter(practised);
  const fresh = named.filter((t) => !practised(t));
  const day = dayFormat(locale, { day: 'numeric', month: 'short' });
  return (
    <section className="qm-card qm-ins-card" aria-labelledby="qm-topics">
      <h2 id="qm-topics">{m.topics}</h2>
      {met.length === 0 ? null : (
        <>
          <p className="qm-ins-hint">
            {m.topicsHint} {met.some((t) => t.lastFive?.length) ? m.marksHint : null}
          </p>
          <ul className="qm-ins-topics" data-open={met.slice(0, all ? undefined : rows).some((t) => t.topicId === chosen)}>
            {met.slice(0, all ? undefined : rows).map((t) => {
              const open = t.topicId === chosen;
              const due = t.reviewOn !== undefined && t.reviewOn <= today;
              const word = t.mastery < WEAK ? m.toDo : t.mastery < STRONG ? m.onTheWay : undefined;
              return (
                <li key={t.topicId}>
                  <button type="button" aria-expanded={open} data-status={t.mastery < WEAK ? 'work' : t.mastery < STRONG ? 'middle' : 'strong'} onClick={({ currentTarget }) => {
                    keep.current = () => currentTarget.scrollIntoView({ block: 'nearest' });
                    setChosen(open ? undefined : t.topicId);
                  }}>
                    <span>{t.title}</span>
                    <progress aria-hidden="true" value={t.mastery} max={1} />
                    <span>{word ? `${word}, ${masteryText(t.mastery, locale)}` : masteryText(t.mastery, locale)}</span>
                    <Marks right={t.lastFive ?? []} m={m} />
                    <span>{t.answers ? m.answersCount(t.answers) : null}</span>
                    <span>{t.reviewOn === undefined ? null : due ? m.reviewNow : m.reviewOn(day(t.reviewOn))}</span>
                  </button>
                  {open ? <Detail topic={t} due={due} day={day} m={m} /> : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {met.length > rows ? (
        <p>
          <button type="button" className="qm-ins-link qm-ins-all" aria-expanded={all} onClick={({ currentTarget }) => {
              // At the bottom, so that the shorter list stands above it.
              if (all) keep.current = () => currentTarget.scrollIntoView({ block: 'end' });
              setAll(!all);
            }}>
            {all ? m.fewerTopics(rows) : m.allTopics(met.length)}
          </button>
        </p>
      ) : null}
      {fresh.length === 0 ? null : (
        <Fold when title={m.notPractised(fresh.length)}>
          <ul>
            {fresh.map((t) => (
              <li key={t.topicId}>{t.title}</li>
            ))}
          </ul>
        </Fold>
      )}
    </section>
  );
}

/** The last answers, oldest first: a tick in a green disc is right, a cross is wrong. */
const Marks = ({ right, m }: { right: readonly boolean[]; m: InsightMessages }) => (
  <span className="qm-ins-marks-five">
    {right.length === 0 ? null : <span className="qm-progress-sr">{`${m.lastAnswers}: ${right.map((r) => (r ? m.markRight : m.markWrong)).join(', ')}.`}</span>}
    {right.map((r, i) => (
      <svg key={i} viewBox="0 0 24 24" aria-hidden="true" data-right={r}>
        <path d={r ? 'M5 12.5l4.5 4.5L19 7.5' : 'M5 5l14 14M19 5L5 19'} />
      </svg>
    ))}
  </span>
);

function Detail({ topic: t, due, day, m }: { topic: Shown; due: boolean; day: (date: string) => string; m: InsightMessages }) {
  const { open = 0, repaired = 0 } = t.mistakes ?? {};
  const facts = [
    [m.rightFirstHeading, t.right, t.firstTries],
    [m.rightWithHint, t.rightWithHint, t.right],
    [m.repaired, repaired, open + repaired],
  ] as const;
  const action = t.mastery < WEAK ? t.work?.work : (t.work?.practice ?? t.work?.work);
  const dates = [t.lastPractisedOn && m.lastPractised(day(t.lastPractisedOn)), t.reviewOn && (due ? m.readyNow : m.nextReview(day(t.reviewOn)))]
    // A short month in Swedish ends with a full stop of its own.
    .flatMap((said) => (said ? [said.endsWith('.') ? said : `${said}.`] : []))
    .join(' ');
  return (
    <div className="qm-ins-topic">
      <h3>{t.title}</h3>
      {dates ? <p>{dates}</p> : null}
      <dl className="qm-ins-levels">
        {facts.map(([name, n, of]) =>
          of ? (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                {n ?? 0} {m.of(of)}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      {action ? (
        <p className="qm-actions">
          <a className="qm-button qm-button-secondary" href={action.href}>
            {action.label}
          </a>
        </p>
      ) : null}
    </div>
  );
}
