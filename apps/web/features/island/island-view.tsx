'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './progress/progress.css';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { Contained } from '../exercises/contained';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { WorkLinks } from '../practice/work-links';
import { useTopicLessons } from '../search/topic-lessons';
import { archiveMessages } from './archive/messages';
import { reviewHref, weekName } from './archive/weeks';
import { DailyGoal, useGoalState } from './focus/goal';
import { knowStudent, loadIsland, useStudy } from './focus/store';
import { FocusTimer, useTimerState } from './focus/timer';
import { IslandHero } from './hero/hero';
import { LevelPanel, LevelSteps } from './hero/level-panel';
import { heroMessages } from './hero/messages';
import { Journey } from './journey/journey';
import { useKeepFocus } from './keep-focus';
import { daysLeft, nextLevel, type Island } from './layout';
import { islandMessages } from './messages';

/** Where the student works on a topic: its practice, or its first lesson when it has no exercises. */
interface Work {
  href: string;
  label: string;
}

function WorkLink({ work, title }: { work: Work | undefined; title: string }) {
  return work ? (
    <a href={work.href} aria-label={`${work.label}: ${title}`}>
      {work.label}
    </a>
  ) : null;
}

/** The finished week that waits for its review. */
function ReviewWaits({ week, locale, className }: { week: string; locale: Locale; className?: string }) {
  return (
    <p className={className}>
      <span>{islandMessages(locale).reviewWaits}</span> <a href={reviewHref(locale, week)}>{archiveMessages(locale).openReview}</a>
    </p>
  );
}

/** What the next level puts on the island, read from its layout. */
function NextOnIsland({ island, locale, children }: { island: Island; locale: Locale; children?: ReactNode }) {
  const m = islandMessages(locale);
  const next = nextLevel(island);
  return (
    <section className="qm-frost qm-isle-next" aria-labelledby="qm-isle-next">
      <h2 id="qm-isle-next">{m.nextHeading}</h2>
      <p>{next ? m.nextAdds(next.level, heroMessages(locale).adds(next.adds), next.xpLeft) : m.complete(island.level)}</p>
      {children}
    </section>
  );
}

/** The goal and the timer lie over the island from this width of the page, in rem, so that large text gets cards below instead. */
const WIDE_REM = 52;

function useWide() {
  const [wide, setWide] = useState(false);
  const measure = useCallback((page: HTMLElement | null) => {
    if (!page) return;
    const read = () => setWide(page.clientWidth >= WIDE_REM * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    read();
    const seen = new ResizeObserver(read);
    seen.observe(page);
    return () => seen.disconnect();
  }, []);
  return [wide, measure] as const;
}

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059), and how far the student has come: the game and nothing else (ADR-0068). The list has everything the 3D scene has, for when that is missing. */
export function IslandView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = islandMessages(locale);
  const { island, session, failure } = useStudy();
  const [wide, measure] = useWide();
  const keepFocus = useKeepFocus('qm-content');

  useEffect(() => {
    // So that a return as another student clears what the one before chose.
    knowStudent(owner);
    void loadIsland();
  }, [owner]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  if (failure === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (!island) {
    if (!failure)
      return (
        <div ref={measure} className="qm-isle">
          <p role="status" className="qm-isle-hold">
            {m.loading}
          </p>
        </div>
      );
    return (
      <>
        <div className="qm-notice">
          <p role="status">{m.failed}</p>
          <button ref={keepFocus} type="button" onClick={() => void loadIsland()}>
            {m.retry}
          </button>
        </div>
        <WorkLinks locale={locale} owner={owner} />
      </>
    );
  }
  return <Isle locale={locale} island={island} session={session} wide={wide} measure={measure} />;
}

/** Everything the student chooses here lives in this part, so it goes when the island does: for another student, or signed out. */
function Isle({ locale, island, session, wide, measure }: { locale: Locale; island: Island; session: ReturnType<typeof useStudy>['session']; wide: boolean; measure: ReturnType<typeof useWide>[1] }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  // Whether a clock has run on this visit. On a narrow page the timer then stands above the island, also after the session.
  const ran = useRef(false);
  ran.current ||= session !== undefined;
  const goalState = useGoalState();
  const timerState = useTimerState();
  const { returns } = useStudy();
  // It is not known that the same student came back, so nothing of what the one before chose is used or told.
  useEffect(() => {
    goalState.setSaved(undefined);
    timerState.setTopicId('');
  }, [returns]);
  const [shownLevel, setShownLevel] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => {
    setBroken(true);
    setListOpen(true);
  }, []);
  const onPick = useCallback((topicId: string | undefined) => {
    setChosen(topicId);
    if (topicId !== undefined) setListOpen(true);
  }, []);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const lessonsOf = useTopicLessons(locale, island.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false));
  // Started from the card below the island, the clock moves above it: the student keeps seeing it.
  useEffect(() => {
    if (session && !wide) document.querySelector('.qm-isle-clock')?.scrollIntoView?.({ block: 'nearest' });
  }, [session?.sessionId]);

  const topics = island.topics.map((t, n) => {
    const topic = listed?.get(t.topicId);
    const lesson = topic?.hasExercises === false ? lessonsOf(topic.courseId, topic.title)[0] : undefined;
    const work: Work | undefined = !topic
      ? undefined
      : topic.hasExercises !== false
        ? { href: practiceHref(locale, topic.courseId, t.topicId), label: m.practise }
        : lesson && { href: lesson.href, label: m.readLesson };
    return { ...t, title: topic?.title ?? d.topic(n + 1), work };
  });
  const landmark = topics.find((t) => t.topicId === chosen);
  const level = Math.min(shownLevel ?? island.level, island.level);

  const look = wide ? 'qm-frost' : 'qm-card';
  const above = !wide && ran.current;
  const goal = <DailyGoal key="goal" island={island} m={m} className={look} state={goalState} />;
  const timer = <FocusTimer key="timer" island={island} courses={catalog.state === 'ok' ? catalog.data.courses : []} locale={locale} m={m} className={look} compact={above} state={timerState} />;
  const review = island.reviewWeek;
  const scene = (
    <IslandHero key="island" island={island} shownLevel={shownLevel} interactive topics={topics} chosen={chosen} onChoose={onPick} onBroken={onBroken} locale={locale}>
      <div className="qm-isle-panels">
        <div className="qm-isle-main">
          <LevelPanel island={island} locale={locale}>
            <LevelSteps level={island.level} shown={level} onShow={setShownLevel} m={{ ...m, levelNow: () => `${m.now} · ${m.daysLeft(daysLeft(island.weekStart, island.today.date))}` }} />
            <p className="qm-isle-week">{weekName(island.weekStart, locale, m)}</p>
          </LevelPanel>
          <NextOnIsland island={island} locale={locale}>
            {wide && island.xp === 0 ? <p>{m.empty}</p> : null}
            {wide && review !== undefined ? <ReviewWaits week={review} locale={locale} /> : null}
          </NextOnIsland>
        </div>
        {wide ? (
          <div className="qm-isle-side">
            {goal}
            {timer}
          </div>
        ) : null}
      </div>
    </IslandHero>
  );
  return (
    <div ref={measure} className="qm-isle" data-wide={wide}>
      {/* In the order in which they are seen, also for the keyboard. On a phone the first XP and the review have their own rows, so that the island stays free. */}
      {wide
        ? [scene]
        : [
            above ? timer : null,
            scene,
            island.xp === 0 ? (
              <p key="empty" className="qm-isle-row">
                {m.empty}
              </p>
            ) : null,
            review === undefined ? null : <ReviewWaits key="review" week={review} locale={locale} className="qm-isle-row" />,
            goal,
            above ? null : timer,
          ]}
      {broken ? (
        <p role="status" className="qm-isle-plain">
          {m.noScene}
        </p>
      ) : null}
      {topics.length === 0 ? null : (
        <details className="qm-isle-marks" open={listOpen} onToggle={(event) => setListOpen(event.currentTarget.open)}>
          <summary>{m.landmarks(topics.length)}</summary>
          <p>{m.landmarksHint}</p>
          <ul className="qm-island-list">
            {topics.map((t) => (
              <li key={t.topicId}>
                <button type="button" aria-pressed={t.topicId === chosen} onClick={() => setChosen(t.topicId === chosen ? undefined : t.topicId)}>
                  {t.title}
                </button>
                <span>
                  {t.xp} XP
                  {t.strong ? <span className="qm-island-strong"> · {m.strong}</span> : null}
                </span>
                <WorkLink work={t.work} title={t.title} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <p role="status" className="qm-progress-sr">
        {landmark ? `${landmark.title} ${m.xpThisWeek(landmark.xp)} ${landmark.strong ? m.strongMeans : ''}` : null}
      </p>
      {/* An answer that breaks this part does not take the island with it. */}
      <Contained fallback={null}>
        <Journey locale={locale} island={island} />
      </Contained>
    </div>
  );
}
