'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { topicsById } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { NextStep } from '../dashboard/next-step';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { call } from '../exercises/api';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { useTopicLessons } from '../search/topic-lessons';
import { MAX_LEVEL, lastDay, layoutOf, weekNumber, type Island } from './layout';
import { islandMessages, type IslandMessages } from './messages';
import { Stage } from './stage';

const LOAD_MS = 10_000;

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

function Week({ island, locale, m }: { island: Island; locale: Locale; m: IslandMessages }) {
  const { weekStart, level, xp, xpPerLevel, today } = island;
  const dates = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(weekStart), lastDay(weekStart));
  const top = level >= MAX_LEVEL;
  return (
    <section className="qm-card">
      <h2>{m.week(weekNumber(weekStart), dates)}</h2>
      <p className="qm-island-row">
        <span className="qm-number">{m.level(level)}</span>
        <span>{top ? m.highestLevel : m.toNextLevel(level * xpPerLevel - xp, level + 1)}</span>
      </p>
      <progress value={top ? xpPerLevel : xp - (level - 1) * xpPerLevel} max={xpPerLevel} aria-label={m.levelProgress} />
      <p className="qm-island-row">
        <span>{m.today}</span>
        <span>{m.todayXp(today.xp, xpPerLevel)}</span>
      </p>
      <progress value={Math.min(today.xp, xpPerLevel)} max={xpPerLevel} aria-label={m.today} />
      <details>
        <summary>{m.howHeading}</summary>
        <ul>
          {m.how(today.selfReportedMax).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059). The list has everything the 3D scene has, for when that is missing. */
export function IslandPage({ locale }: { locale: Locale }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const [island, setIsland] = useState<Island | 'signedOut' | 'failed'>();
  const [shownLevel, setShownLevel] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [broken, setBroken] = useState(false);
  const onBroken = useCallback(() => setBroken(true), []);
  const catalog = useBundle(catalogPath(locale), isCatalog);

  const load = useCallback(() => {
    void call<Island>('/gamification/v1/island', { signal: AbortSignal.timeout(LOAD_MS) }).then((r) => setIsland(r.ok ? r.body : loadFailure(r.problem.status)));
  }, []);
  useEffect(load, [load]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  const loaded = typeof island === 'object' ? island : undefined;
  const level = loaded && Math.min(shownLevel ?? loaded.level, loaded.level);
  const layout = useMemo(() => (loaded && level !== undefined ? layoutOf(loaded, level) : undefined), [loaded, level]);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const lessonsOf = useTopicLessons(locale, loaded?.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false) ?? false);

  if (island === undefined) return <p role="status">{m.loading}</p>;
  if (island === 'signedOut') return <SignInPrompt locale={locale} />;
  if (island === 'failed' || !layout) {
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
  return (
    <div className="qm-island">
      <div className="qm-island-main">
        {broken ? (
          <p role="status" className="qm-notice">
            {m.noScene}
          </p>
        ) : (
          <>
            <Stage layout={layout} level={island.level} topics={topics} chosen={chosen} onChoose={setChosen} onLevel={setShownLevel} onBroken={onBroken} m={m} />
            {topics.length === 0 ? null : (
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
          </>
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
        <Week island={island} locale={locale} m={m} />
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
    </div>
  );
}
