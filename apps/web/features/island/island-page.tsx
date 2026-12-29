'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import './progress/progress.css';
import { Pip } from '../../components/mascot/pip';
import { isAvailable } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { NextStep } from '../dashboard/next-step';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import type { Habits } from '../planner/api';
import { useTopicLessons } from '../search/topic-lessons';
import { archiveMessages } from './archive/messages';
import { ReviewLink } from './archive/review-link';
import { mapHref } from './archive/weeks';
import { DailyGoal } from './focus/goal';
import { loadIsland, useStudy } from './focus/store';
import { FocusTimer } from './focus/timer';
import { useKeepFocus } from './keep-focus';
import { MAX_LEVEL, daysLeft, lastDay, layoutOf, weekNumber, type Island } from './layout';
import { islandMessages, type IslandMessages } from './messages';
import { MonthCard, StreakCard, WeekCard } from './progress/cards';
import type { Progress } from './progress/days';
import { progressMessages } from './progress/messages';
import { useAnswer } from './progress/use-answer';
import { Stage } from './stage';

/** Where the student works on a topic: its practice, or its first lesson when it has no exercises. */
interface Work {
  href: string;
  label: string;
}

function WorkLink({ work, title, className }: { work: Work | undefined; title: string; className?: string }) {
  return work ? (
    <a href={work.href} className={className} aria-label={`${work.label}: ${title}`}>
      {work.label}
    </a>
  ) : null;
}

/** Below the island: the level, how far it is to the next one and how long the week lasts. */
function WeekProgress({ island, m }: { island: Island; m: IslandMessages }) {
  const { weekStart, level, xp, xpPerLevel, today } = island;
  const top = level >= MAX_LEVEL;
  const since = xp - (level - 1) * xpPerLevel;
  return (
    <div className="qm-island-progress">
      <span className="qm-island-level" role="img" aria-label={m.level(level)}>
        <span>{level}</span>
      </span>
      <p>
        <strong>{top ? m.highestLevel(xp) : m.toNextLevel(since, xpPerLevel, level + 1)}</strong>
        <span>{m.daysLeft(daysLeft(weekStart, today.date))}</span>
      </p>
      <progress value={top ? xpPerLevel : since} max={xpPerLevel} aria-label={m.levelProgress} />
    </div>
  );
}

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059). The list has everything the 3D scene has, for when that is missing. */
export function IslandPage({ locale }: { locale: Locale }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const { island, failure } = useStudy();
  const { biome, weekStart: week, topics: studied } = island ?? {};
  const [shownLevel, setShownLevel] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  const statuses = useModuleStatuses();
  const settled = useConfigSettled();
  // New XP or focus time changes the numbers of the cards too.
  const version = island && `${island.today.date} ${island.today.xp} ${island.today.focusMin}`;
  const { answer: progress, again: progressAgain } = useAnswer<Progress>('/gamification/v1/progress', island !== undefined, version);
  const { answer: habits, again: habitsAgain } = useAnswer<Habits>('/planner/v1/habits', island !== undefined && settled && isAvailable(statuses, 'planner'), version);

  useEffect(() => void loadIsland(), []);
  // A card that could not be read has no button: it is tried again with each new report of the island.
  useEffect(() => {
    if (progress === 'failed') progressAgain();
    if (habits === 'failed') habitsAgain();
  }, [island]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  const level = island && Math.min(shownLevel ?? island.level, island.level);
  const layout = useMemo(() => (biome && week && studied && level !== undefined ? layoutOf({ biome, weekStart: week, topics: studied }, level) : undefined), [biome, week, studied, level]);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const keepFocus = useKeepFocus('qm-content');
  const lessonsOf = useTopicLessons(locale, island?.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false) ?? false);

  if (failure === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (!island || !layout) {
    if (!failure)
      return (
        <div className="qm-island">
          <div className="qm-island-main">
            <p className="qm-island-week">&nbsp;</p>
            <p role="status" className="qm-island-hold">
              {m.loading}
            </p>
          </div>
        </div>
      );
    return (
      <div className="qm-notice">
        <p role="status">{m.failed}</p>
        <button ref={keepFocus} type="button" onClick={() => void loadIsland()}>
          {m.retry}
        </button>
      </div>
    );
  }

  const topics = island.topics.map((t, i) => {
    const topic = listed?.get(t.topicId);
    const lesson = topic?.hasExercises === false ? lessonsOf(topic.courseId, topic.title)[0] : undefined;
    const work: Work | undefined = !topic
      ? undefined
      : topic.hasExercises !== false
        ? { href: practiceHref(locale, topic.courseId, t.topicId), label: m.practise }
        : lesson && { href: lesson.href, label: m.readLesson };
    return { ...t, title: topic?.title ?? d.topic(i + 1), work };
  });
  const landmark = topics.find((t) => t.topicId === chosen);
  const about = (t: (typeof topics)[number]) => (
    <>
      <strong>{t.title}</strong> {m.xpThisWeek(t.xp)} {t.strong ? m.strongMeans : null}
    </>
  );
  const { today, weekStart, xpPerLevel } = island;
  const dates = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(weekStart), lastDay(weekStart));
  return (
    <div className="qm-island">
      <div className="qm-island-main">
        <p className="qm-island-week">{m.week(weekNumber(weekStart), dates)}</p>
        {broken ? (
          <p role="status" className="qm-notice">
            {m.noScene}
          </p>
        ) : (
          <Stage layout={layout} level={island.level} topics={topics} chosen={chosen} onChoose={setChosen} onLevel={setShownLevel} onBroken={onBroken} m={m} />
        )}
        <WeekProgress island={island} m={m} />
        {/* One next action: the work on the chosen landmark, or else the next lesson. All lie in one place, as high as the highest, so choosing moves nothing. */}
        <div className="qm-island-action">
          <section className="qm-card qm-island-next" inert={landmark?.work !== undefined}>
            {island.xp === 0 ? <Pip pose="wave" size={72} /> : null}
            <div>
              <h2>{island.xp === 0 ? m.emptyHeading : m.growHeading}</h2>
              {island.xp === 0 ? <p>{m.empty}</p> : null}
              <NextStep catalog={catalog} locale={locale} m={d} />
            </div>
          </section>
          {topics.map((t) =>
            t.work ? (
              <section key={t.topicId} className="qm-card qm-island-chosen" inert={t !== landmark}>
                <p>{about(t)}</p>
                <WorkLink work={t.work} title={t.title} className="qm-button" />
              </section>
            ) : null,
          )}
        </div>
        <p role="status" className="qm-progress-sr">
          {landmark ? about(landmark) : null}
        </p>
        {broken || topics.length === 0 ? null : <p className="qm-island-hint">{m.choose}</p>}
      </div>
      {/* On a wide screen this and the days stand below the island, and the cards of today beside it. */}
      <div className="qm-island-side qm-island-right">
        {topics.length === 0 ? null : (
          <section className="qm-card">
            <h2>{m.landmarks}</h2>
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
          </section>
        )}
        <ReviewLink week={island.reviewWeek} locale={locale} />
        <p className="qm-actions qm-island-links">
          <a className="qm-button qm-button-secondary" href={mapHref(locale)}>
            {archiveMessages(locale).mapHeading}
          </a>
          <a className="qm-button qm-button-secondary" href={`/${locale}/island/progress`}>
            {progressMessages(locale).heading}
          </a>
        </p>
      </div>
      <div className="qm-island-side qm-island-today">
        <section className="qm-card">
          <h2>{m.today}</h2>
          <p>{m.todayXp(today.xp, xpPerLevel)}</p>
          <progress value={Math.min(today.xp, xpPerLevel)} max={xpPerLevel} aria-label={m.today} />
        </section>
        <FocusTimer island={island} courses={catalog.state === 'ok' ? catalog.data.courses : []} locale={locale} m={m} />
        <DailyGoal island={island} m={m} />
        <section className="qm-card">
          <h2>{m.howHeading}</h2>
          <ul className="qm-island-how">
            {m.how(today.selfReportedMax).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      </div>
      {/* Each card is left out when its numbers cannot be read; the page is complete without them. */}
      <div className="qm-island-side qm-island-right qm-island-days">
        {typeof progress === 'object' ? <WeekCard days={progress.days} today={today.date} locale={locale} /> : null}
        {typeof habits === 'object' ? <StreakCard habits={habits} today={today.date} locale={locale} /> : null}
        {typeof progress === 'object' ? <MonthCard days={progress.days} today={today.date} locale={locale} /> : null}
      </div>
    </div>
  );
}
