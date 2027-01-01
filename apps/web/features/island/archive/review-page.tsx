'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../../components/shell/sign-in-prompt';
import type { Locale } from '../../../i18n/config';
import { dashboardApi, topicsById, type Topics } from '../../dashboard/api';
import { dashboardMessages } from '../../dashboard/messages';
import { call } from '../../exercises/api';
import { catalogPath, coursesHref, isCatalog } from '../../lessons/bundles';
import { useBundle } from '../../lessons/use-bundle';
import { useTopicLessons, type TopicLessons } from '../../search/topic-lessons';
import { IslandHero } from '../hero/hero';
import { LevelSteps } from '../hero/level-panel';
import { useKeepFocus } from '../keep-focus';
import { islandMessages, type IslandMessages } from '../messages';
import { archiveMessages, type ArchiveMessages } from './messages';
import { isOver, isWeak, mapHref, toRepeat, weekName, type IslandReview, type TopicMastery } from './weeks';

const LOAD_MS = 10_000;

interface StepProps {
  review: IslandReview;
  locale: Locale;
  topics: (IslandReview['topics'][number] & { title: string })[];
  m: IslandMessages;
  a: ArchiveMessages;
}

function Picture({ review: { island, topics: studied }, topics, locale, m, a }: StepProps) {
  const [shown, setShown] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const finished = useMemo(() => ({ ...island, topics: studied }), [island, studied]);
  return (
    <div className="qm-week-island">
      {broken ? (
        <div role="status" className="qm-notice">
          <p>{a.noScene}</p>
        </div>
      ) : null}
      <IslandHero island={finished} shownLevel={shown} interactive topics={topics} chosen={chosen} onChoose={setChosen} onBroken={onBroken} locale={locale} words={{ section: m.heading, scene: a.scene }} />
      <LevelSteps level={island.level} shown={shown ?? island.level} onShow={setShown} m={{ ...m, levelNow: m.level }} />
    </div>
  );
}

const Finished = ({ review: { island }, locale, a }: { review: IslandReview; locale: Locale; a: ArchiveMessages }) => (
  <>
    <dl className="qm-progress-totals qm-week-totals">
      <div>
        <dt>{a.level}</dt>
        <dd className="qm-number">{island.level}</dd>
      </div>
      {island.xp > 0 ? (
        <div>
          <dt>XP</dt>
          <dd className="qm-number">{island.xp.toLocaleString(locale)}</dd>
        </div>
      ) : null}
    </dl>
    <p>{a.finished}</p>
  </>
);

/** Only what there was: a zero would be a reproach, also for work that gave no XP because of the daily limit. */
function Did({ review: { island, bySource }, a }: StepProps) {
  const focus = bySource.find((s) => s.source === 'focus.session');
  const lines = [
    ...bySource.flatMap(({ source, count, xp }) => {
      const text = a.did[source]?.(count);
      return text === undefined ? [] : [{ id: source, text, xp }];
    }),
    ...(island.focusMin > 0 ? [{ id: 'focus', text: `${a.focus}: ${a.minutes(island.focusMin)}`, xp: focus?.xp ?? 0 }] : []),
  ];
  return (
    <ul className="qm-island-list">
      {lines.map(({ id, text, xp }) => (
        <li key={id}>
          <strong>{text}</strong>
          {xp > 0 ? <span>{a.xp(xp)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

const Studied = ({ topics, m, a }: StepProps) =>
  topics.length === 0 ? null : (
    <>
      <h3>{a.topics}</h3>
      <ul className="qm-island-list">
        {topics.map((t) => (
          <li key={t.topicId}>
            <strong>{t.title}</strong>
            <span>
              {t.xp > 0 ? a.xp(t.xp) : null}
              {t.xp > 0 && t.strong ? ' · ' : null}
              {t.strong ? <span className="qm-island-strong">{m.strong}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </>
  );

interface RepeatProps {
  mastery: readonly TopicMastery[] | 'failed' | undefined;
  listed: Topics | 'failed' | undefined;
  lessonsOf: TopicLessons;
  locale: Locale;
  m: IslandMessages;
  a: ArchiveMessages;
}

function Repeat({ mastery, listed, lessonsOf, locale, m, a }: RepeatProps) {
  const topics = mastery === 'failed' || listed === 'failed' ? 'failed' : mastery && listed && toRepeat(mastery, listed, lessonsOf, locale);
  if (!topics || (topics !== 'failed' && lessonsOf.loading)) return <p role="status">{a.repeatLoading}</p>;
  if (topics === 'failed' || topics.length === 0) {
    return (
      <>
        <p role="status">{topics === 'failed' ? a.repeatFailed : Array.isArray(mastery) && mastery.some(isWeak) ? a.repeatUnlisted : a.repeatNone}</p>
        <p className="qm-actions">
          <a className="qm-button qm-button-secondary" href={coursesHref(locale)}>
            {a.toCourses}
          </a>
        </p>
      </>
    );
  }
  return (
    <>
      <p>{a.repeat}</p>
      <ul className="qm-island-list qm-week-repeat">
        {topics.map((t) => (
          <li key={t.topicId}>
            <strong>{t.title}</strong>
            <a href={t.href} aria-label={`${t.lesson ? m.readLesson : m.practise}: ${t.title}`}>
              {t.lesson ? m.readLesson : m.practise}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Three short steps about a finished week, from `GET /api/gamification/v1/islands/{weekStart}`. Each one can be opened at once. */
export function ReviewPage({ locale, weekStart }: { locale: Locale; weekStart: string }) {
  const m = islandMessages(locale);
  const a = archiveMessages(locale);
  const d = dashboardMessages(locale);
  const path = `/gamification/v1/islands/${encodeURIComponent(weekStart)}`;
  const [review, setReview] = useState<IslandReview | 'signedOut' | 'failed' | 'unknown'>();
  const [mastery, setMastery] = useState<readonly TopicMastery[] | 'failed'>();
  const [step, setStep] = useState(0);
  const keepFocus = useKeepFocus('review-step');
  const heading = useRef<HTMLHeadingElement>(null);
  const marked = useRef(false);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : catalog.state === 'loading' ? undefined : 'failed'), [catalog]);
  const lessonsOf = useTopicLessons(locale, listed instanceof Map && Array.isArray(mastery) && mastery.some((t) => isWeak(t) && listed.get(t.topicId)?.hasExercises === false));

  const load = useCallback(() => {
    setReview(undefined);
    void call<IslandReview>(path, { signal: AbortSignal.timeout(LOAD_MS) }).then((r) => {
      if (r.ok) setReview(isOver(r.body.island.weekStart) ? r.body : 'unknown');
      else setReview(r.problem.status === 404 || r.problem.status === 400 ? 'unknown' : loadFailure(r.problem.status));
    });
  }, [path]);
  useEffect(load, [load]);
  useEffect(() => {
    void dashboardApi.mastery().then((r) => setMastery(r.ok && Array.isArray(r.body?.items) ? r.body.items : 'failed'));
  }, []);

  const open = (to: number) => {
    setStep(to);
    // The step is new content: a screen reader reads on from its heading, and a phone starts at its top.
    requestAnimationFrame(() => heading.current?.focus());
    if (to < 2 || marked.current) return;
    marked.current = true;
    // The student may leave at once. When it fails, the link to this review stays on the island page.
    void fetch(`/api${path}/review`, { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(() => undefined);
  };

  if (review === undefined)
    return (
      <div className="qm-card qm-columns">
        <p role="status" className="qm-island-hold">
          {a.reviewLoading}
        </p>
      </div>
    );
  if (review === 'signedOut') return <SignInPrompt locale={locale} page />;
  const toMap = (
    <a className={review === 'unknown' ? 'qm-button qm-button-secondary' : step === 2 ? 'qm-button' : 'qm-button-quiet'} href={mapHref(locale)}>
      {a.toMap}
    </a>
  );
  if (review === 'unknown') {
    return (
      <div className="qm-card">
        <p role="status">{a.unknownWeek}</p>
        <p className="qm-actions">{toMap}</p>
      </div>
    );
  }
  if (review === 'failed') {
    return (
      <div className="qm-notice">
        <p role="status">{a.reviewFailed}</p>
        <button ref={keepFocus} type="button" onClick={load}>
          {m.retry}
        </button>
      </div>
    );
  }

  const topics = review.topics.map((t, i) => ({ ...t, title: (listed instanceof Map ? listed.get(t.topicId)?.title : undefined) ?? d.topic(i + 1) }));
  const props = { review, topics, locale, m, a };
  const names = [a.finishedStep, a.didStep, a.repeatStep];
  return (
    <div className="qm-week">
      <p className="qm-island-week">{weekName(weekStart, locale, m)}</p>
      <nav aria-label={a.steps}>
        <ol>
          {names.map((name, i) => (
            <li key={name}>
              <button type="button" aria-label={a.step(i + 1, name)} title={name} aria-current={i === step ? 'step' : undefined} onClick={() => open(i)}>
                {i + 1}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {/* With only the buttons for the second column, there is one. */}
      <section className={step === 2 || (step === 1 && topics.length === 0) ? 'qm-card qm-columns qm-week-one' : 'qm-card qm-columns'} aria-labelledby="review-step">
        <div>
          <h2 id="review-step" ref={heading} tabIndex={-1}>
            {names[step]}
          </h2>
          {step === 0 ? <Picture {...props} /> : step === 1 ? <Did {...props} /> : <Repeat mastery={mastery} listed={listed} lessonsOf={lessonsOf} locale={locale} m={m} a={a} />}
        </div>
        <div>
          {step === 0 ? <Finished review={review} locale={locale} a={a} /> : step === 1 ? <Studied {...props} /> : null}
          <p className="qm-actions">
            {step === 0 ? null : (
              <button type="button" className="qm-button-quiet" onClick={() => open(step - 1)}>
                {a.back}
              </button>
            )}
            {step === 2 ? null : (
              <button type="button" className="qm-button" onClick={() => open(step + 1)}>
                {a.next}
              </button>
            )}
            {toMap}
          </p>
        </div>
      </section>
    </div>
  );
}
