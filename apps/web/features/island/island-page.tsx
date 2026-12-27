'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { NextStep } from '../dashboard/next-step';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { useTopicLessons } from '../search/topic-lessons';
import { DailyGoal } from './focus/goal';
import { loadIsland, useStudy } from './focus/store';
import { FocusTimer } from './focus/timer';
import { MAX_LEVEL, daysLeft, lastDay, layoutOf, weekNumber, type Island } from './layout';
import { islandMessages, type IslandMessages } from './messages';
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
function Progress({ island, m }: { island: Island; m: IslandMessages }) {
  const { weekStart, level, xp, xpPerLevel, today } = island;
  const top = level >= MAX_LEVEL;
  const since = xp - (level - 1) * xpPerLevel;
  return (
    <div className="qm-island-progress">
      <span className="qm-island-level" role="img" aria-label={m.level(level)}>
        <span>{level}</span>
      </span>
      <progress value={top ? xpPerLevel : since} max={xpPerLevel} aria-label={m.levelProgress} />
      <p>
        <span>{m.daysLeft(daysLeft(weekStart, today.date))}</span>
        <span>{top ? m.highestLevel(xp) : m.toNextLevel(since, xpPerLevel, level + 1)}</span>
      </p>
    </div>
  );
}

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059). The list has everything the 3D scene has, for when that is missing. */
export function IslandPage({ locale }: { locale: Locale }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const { island } = useStudy();
  const [failure, setFailure] = useState<'signedOut' | 'failed'>();
  const [shownLevel, setShownLevel] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  const load = useCallback(() => {
    void loadIsland().then((r) => setFailure(r.ok ? undefined : loadFailure(r.problem.status)));
  }, []);
  useEffect(load, [load]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  const level = island && Math.min(shownLevel ?? island.level, island.level);
  const layout = useMemo(() => (island && level !== undefined ? layoutOf(island, level) : undefined), [island, level]);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const lessonsOf = useTopicLessons(locale, island?.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false) ?? false);

  if (failure === 'signedOut') return <SignInPrompt locale={locale} />;
  if (!island || !layout) {
    if (!failure) return <p role="status">{m.loading}</p>;
    return (
      <div className="qm-notice">
        <p role="status">{m.failed}</p>
        <button type="button" onClick={load}>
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
        <Progress island={island} m={m} />
        {broken || topics.length === 0 ? null : (
          <div className="qm-panel qm-island-chosen">
            <p role="status">
              {landmark ? (
                <>
                  <strong>{landmark.title}</strong> {m.xpThisWeek(landmark.xp)} {landmark.strong ? m.strongMeans : null}
                </>
              ) : (
                m.choose
              )}
            </p>
            {landmark ? <WorkLink work={landmark.work} title={landmark.title} className="qm-button" /> : null}
          </div>
        )}
      </div>
      {/* Two columns of cards beside the island. A new card is one more section in either. */}
      <div className="qm-island-side qm-island-right">
        {topics.length === 0 ? null : (
          <section className="qm-card">
            <h2>{m.landmarks}</h2>
            <p>{m.landmarksHint}</p>
            <ul className="qm-island-list">
              {topics.map((t) => (
                <li key={t.topicId}>
                  {broken ? (
                    <strong>{t.title}</strong>
                  ) : (
                    <button type="button" aria-pressed={t.topicId === chosen} onClick={() => setChosen(t.topicId === chosen ? undefined : t.topicId)}>
                      {t.title}
                    </button>
                  )}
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
      </div>
      <div className="qm-island-side">
        {island.xp === 0 ? (
          <section className="qm-card">
            <h2>{m.emptyHeading}</h2>
            <p>{m.empty}</p>
            <NextStep catalog={catalog} locale={locale} m={d} />
          </section>
        ) : null}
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
    </div>
  );
}
