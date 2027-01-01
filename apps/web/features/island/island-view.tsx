'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import './progress/progress.css';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { WorkLinks } from '../practice/work-links';
import { useTopicLessons } from '../search/topic-lessons';
import { archiveMessages } from './archive/messages';
import { reviewHref, weekName } from './archive/weeks';
import { DailyGoal } from './focus/goal';
import { loadIsland, useStudy } from './focus/store';
import { FocusTimer } from './focus/timer';
import { IslandHero } from './hero/hero';
import { LevelPanel, LevelSteps } from './hero/level-panel';
import { heroMessages } from './hero/messages';
import { Journey } from './journey/journey';
import { useKeepFocus } from './keep-focus';
import { nextLevel, type Island } from './layout';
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

/** What the next level puts on the island, read from its layout, and the finished week that waits for its review. */
function NextOnIsland({ island, locale }: { island: Island; locale: Locale }) {
  const m = islandMessages(locale);
  const next = nextLevel(island);
  return (
    <section className="qm-frost qm-isle-next" aria-labelledby="qm-isle-next">
      <h2 id="qm-isle-next">{m.nextHeading}</h2>
      <p>{next ? m.nextAdds(next.level, heroMessages(locale).adds(next.adds), next.xpLeft) : m.complete(island.level)}</p>
      {island.xp === 0 ? <p>{m.empty}</p> : null}
      {island.reviewWeek === undefined ? null : (
        <p>
          <span>{m.reviewWaits}</span>{' '}
          <a href={reviewHref(locale, island.reviewWeek)}>{archiveMessages(locale).openReview}</a>
        </p>
      )}
    </section>
  );
}

/** As in island.css: from here on the goal and the timer lie over the island. */
const WIDE = '(min-width: 60rem)';
const watchWide = (tell: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', tell);
  return () => query.removeEventListener('change', tell);
};

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059), and how far the student has come: the game and nothing else (ADR-0068). The list has everything the 3D scene has, for when that is missing. */
export function IslandView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const { island, session, failure } = useStudy();
  // Whether a session ran when the island came. Not the present state: the timer must not jump when the student starts or ends one.
  const cameRunning = useRef<boolean>(undefined);
  cameRunning.current = island && (cameRunning.current ?? session !== undefined);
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
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const lessonsOf = useTopicLessons(locale, island?.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false) ?? false);
  const keepFocus = useKeepFocus('qm-content');

  useEffect(() => void loadIsland(), []);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  if (failure === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (!island) {
    if (!failure)
      return (
        <div className="qm-isle">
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
  const goal = <DailyGoal key="goal" island={island} m={m} className={look} />;
  const timer = <FocusTimer key="timer" island={island} courses={catalog.state === 'ok' ? catalog.data.courses : []} locale={locale} m={m} className={look} />;
  const scene = (
    <IslandHero key="island" island={island} shownLevel={shownLevel} interactive topics={topics} chosen={chosen} onChoose={onPick} onBroken={onBroken} locale={locale}>
      <div className="qm-isle-panels">
        <div className="qm-isle-main">
          <LevelPanel island={island} locale={locale}>
            <LevelSteps level={island.level} shown={level} onShow={setShownLevel} m={m} />
            <p className="qm-isle-week">{weekName(island.weekStart, locale, m)}</p>
          </LevelPanel>
          <NextOnIsland island={island} locale={locale} />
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
    <div className="qm-isle">
      {/* In the order in which they are seen, also for the keyboard: on a phone a running clock stands on the first screen. */}
      {wide ? [scene] : cameRunning.current ? [timer, scene, goal] : [scene, goal, timer]}
      {broken ? (
        <p role="status" className="qm-notice">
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
      <Journey locale={locale} island={island} />
    </div>
  );
}
