'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import './progress/progress.css';
import './insights/insights.css';
import { isAvailable, isOff } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { dashboardApi, openTopics, topicsById, type Dashboard } from '../dashboard/api';
import { dashboardMessages } from '../dashboard/messages';
import { useReloadOnRestore } from '../exams/use-reload-on-restore';
import { catalogPath, isCatalog, practiceHref } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import type { Habits } from '../planner/api';
import { WorkLinks } from '../practice/work-links';
import { useTopicLessons } from '../search/topic-lessons';
import { archiveMessages } from './archive/messages';
import { mapHref, reviewHref } from './archive/weeks';
import { DailyGoal } from './focus/goal';
import { loadIsland, useStudy } from './focus/store';
import { FocusTimer } from './focus/timer';
import { ExamResults } from './insights/exam-results';
import { HabitsCard } from './insights/habits';
import { FirstFinding, isNew, MoreInsights, useReviews, type Insights, type TopicWork } from './insights/insights';
import { insightMessages } from './insights/messages';
import { FirstTries, WeeksCard } from './insights/over-time';
import { Topics } from './insights/topics';
import { useKeepFocus } from './keep-focus';
import { MAX_LEVEL, daysLeft, lastDay, layoutOf, weekNumber, type Island } from './layout';
import { islandMessages, type IslandMessages } from './messages';
import { NextCard, useNext } from './next';
import type { Progress } from './progress/days';
import { useAnswer } from './progress/use-answer';
import { Stage } from './stage';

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

/** As in insights.css: from here on the island stands beside the cards. */
const WIDE = '(min-width: 60rem)';
const watchWide = (tell: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', tell);
  return () => query.removeEventListener('change', tell);
};

/** The island of this week, from `GET /api/gamification/v1/island` (ADR-0059), and what the student's answers show (ADR-0063). The list has everything the 3D scene has, for when that is missing. */
export function IslandView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const a = archiveMessages(locale);
  const i = insightMessages(locale);
  const { island, session, failure, returns } = useStudy();
  const { biome, weekStart: week, topics: studied } = island ?? {};
  // Whether a session ran when the island came. Not the present state: the card must not jump when the student starts or ends one.
  const cameRunning = useRef<boolean>(undefined);
  cameRunning.current = island && (cameRunning.current ?? session !== undefined);
  const [shownLevel, setShownLevel] = useState<number>();
  const [chosen, setChosen] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Stays true, so that closing the part keeps what was read for it.
  const [opened, setOpened] = useState(false);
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

  const statuses = useModuleStatuses();
  const settled = useConfigSettled();
  // New XP or focus time changes the numbers of the cards too.
  const version = island && `${island.today.date} ${island.today.xp} ${island.today.focusMin}`;
  const adaptive = isAvailable(statuses, 'adaptive');
  const { answer: insights, ...asked } = useAnswer<Insights>('/adaptive/v1/insights', island !== undefined && settled && adaptive, version);
  const { answer: dashboard, again: dashboardAgain } = useAnswer<Dashboard>('/adaptive/v1/dashboard', settled && adaptive);
  const known = typeof insights === 'object' ? insights : undefined;
  // Below 10 first tries the page has no numbers yet, so nothing more is read (ADR-0063 point 4). When the insights or the
  // answers cannot be read, nobody knows how many there are, and the rest shows without that limit.
  const numbers = opened && (known ? !isNew(known) : insights !== undefined || (settled && !adaptive));
  const { answer: progress, again: progressAgain } = useAnswer<Progress>('/gamification/v1/progress', island !== undefined && numbers, version);
  const planner = isAvailable(statuses, 'planner');
  const { answer: habits, again: habitsAgain } = useAnswer<Habits>('/planner/v1/habits', island !== undefined && numbers && settled && planner, version);
  const reviews = useReviews(known, owner);
  const { next, putOffNext } = useNext(dashboard, settled && !adaptive, catalog, locale);

  useEffect(() => void loadIsland(), []);
  // The next step asks for the dashboard before the island is known, so the first version is no reason to read it again.
  const shownVersion = useRef(version);
  useEffect(() => {
    if (shownVersion.current !== undefined && shownVersion.current !== version) dashboardAgain();
    shownVersion.current = version;
  }, [version]);
  // A part that could not be read has no button: it is tried again with each new report of the island, and when the student opens it.
  useEffect(() => {
    if (!moreOpen) return;
    if (progress === 'failed') progressAgain();
    if (habits === 'failed') habitsAgain();
    if (dashboard === 'failed') dashboardAgain();
  }, [island, moreOpen]);
  // The island then says who is signed in.
  const signedOut = [insights, progress, habits].includes('signedOut');
  useEffect(() => {
    if (signedOut) void loadIsland();
  }, [signedOut]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  const level = island && Math.min(shownLevel ?? island.level, island.level);
  const layout = useMemo(() => (biome && week && studied && level !== undefined ? layoutOf({ biome, weekStart: week, topics: studied }, level) : undefined), [biome, week, studied, level]);
  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const keepFocus = useKeepFocus('qm-content');
  const dashed = typeof dashboard === 'object' ? dashboard : undefined;
  // The public catalogue counts only free exercises, so a premium student may still have one there.
  const unsure = opened && [...(numbers && known ? known.topics : []), ...(dashed?.examTopics ?? [])].some((t) => listed?.get(t.topicId)?.hasExercises === false);
  const [open, setOpen] = useState<readonly string[]>();
  useEffect(() => {
    let live = true;
    setOpen(undefined);
    if (unsure) void openTopics(dashboardApi.recommendations()).then((found) => live && setOpen(found));
    return () => {
      live = false;
    };
  }, [unsure, returns]);
  const lessonFirst = next && typeof next === 'object' && next.reasonCode === 'LESSON_FIRST' ? next : undefined;
  const forTopics = known !== undefined && ((numbers && known.topics.length > 0) || known.findings.some((f) => f.code === 'HINTS'));
  const lessonsOf = useTopicLessons(locale, forTopics || lessonFirst !== undefined || (island?.topics.some((t) => listed?.get(t.topicId)?.hasExercises === false) ?? false));

  if (failure === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (!island || !layout) {
    if (!failure)
      return (
        <div className="qm-ins-page">
          <p className="qm-island-week">&nbsp;</p>
          <p role="status" className="qm-island-hold">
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
  /** For the insights. */
  const topicOf = (topicId: string | undefined): TopicWork | undefined => {
    const topic = topicId === undefined ? undefined : listed?.get(topicId);
    if (!topicId || !topic) return undefined;
    const lesson = lessonsOf(topic.courseId, topic.title)[0];
    const practice = topic.hasExercises === false && !open?.includes(topicId) ? undefined : { href: practiceHref(locale, topic.courseId, topicId), label: i.practise(topic.title) };
    const work = lesson ? { href: lesson.href, label: i.readLesson(topic.title) } : lessonsOf.loading ? undefined : practice;
    return { title: topic.title, work, practice };
  };
  const landmark = topics.find((t) => t.topicId === chosen);
  const { today, weekStart } = island;
  const nextTopic = next && typeof next === 'object' && next.topicId ? listed?.get(next.topicId)?.title : undefined;
  const dates = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(new Date(weekStart), lastDay(weekStart));

  const days = typeof progress === 'object' ? progress.days : undefined;
  // Switched off on purpose is no failure: the streak is then left out without a word.
  const noPlanner = isOff(statuses, 'planner');
  const reads = numbers ? [insights, dashboard, progress, ...(noPlanner ? [] : [habits])] : [insights, dashboard];
  const failed = (numbers && !(adaptive && (planner || noPlanner))) || reads.some((answer) => typeof answer === 'string');
  const restStatus = !opened ? null : failed ? i.restFailed : reads.includes(undefined) ? i.restLoading : null;

  const scene = (
    <section key="island" className="qm-ins-island" aria-label={m.weekIsland}>
      {broken ? (
        <p role="status" className="qm-notice">
          {m.noScene}
        </p>
      ) : (
        <Stage layout={layout} level={island.level} topics={topics} chosen={chosen} onChoose={onPick} onLevel={setShownLevel} onBroken={onBroken} m={m} />
      )}
      <WeekProgress island={island} m={m} />
      {topics.length === 0 ? null : (
        <details className="qm-ins-marks" open={listOpen} onToggle={(event) => setListOpen(event.currentTarget.open)}>
          <summary>{m.landmarks(topics.length)}</summary>
          <p className="qm-ins-hint">{m.landmarksHint}</p>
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
    </section>
  );
  // What may be another student does not see how the reminder of the one before went.
  const nextCard = (
    <NextCard key={`next ${returns}`} next={next} putOffNext={putOffNext} topic={nextTopic} lesson={lessonFirst?.courseId ? lessonsOf(lessonFirst.courseId, nextTopic)[0]?.href : undefined} fresh={island.xp === 0} catalog={catalog} locale={locale} m={m} />
  );
  const goal = <DailyGoal key="goal" island={island} m={m} />;
  const timer = <FocusTimer key="timer" island={island} courses={catalog.state === 'ok' ? catalog.data.courses : []} locale={locale} m={m} />;
  const finding = <FirstFinding key="finding" answer={insights} off={settled && !adaptive} {...asked} reviews={reviews} owner={owner} locale={locale} topicOf={topicOf} />;
  return (
    <div className="qm-ins-page">
      <p className="qm-island-week">{m.week(weekNumber(weekStart), dates)}</p>
      {/* In the order in which they are seen, also for the keyboard: on a phone the finding stands before the island, and a running clock on the first screen. */}
      <div className="qm-ins-hero">{wide ? [scene, nextCard, goal, timer, finding] : cameRunning.current ? [nextCard, timer, goal, finding, scene] : [nextCard, goal, finding, scene, timer]}</div>
      <details
        className="qm-ins-more"
        open={moreOpen}
        onToggle={({ currentTarget: { open } }) => {
          setMoreOpen(open);
          if (open) setOpened(true);
        }}
      >
        <summary>{i.more}</summary>
        <div className="qm-ins-page">
          {known ? <MoreInsights insights={known} reviews={reviews} owner={owner} locale={locale} topicOf={topicOf} /> : null}
          {/* Always there, so that each change is read out. */}
          <p role="status" className={restStatus ? 'qm-ins-hint' : 'qm-progress-sr'}>
            {restStatus}
          </p>
          {opened ? (
            <>
              {/* Each part is left out when its numbers cannot be read or are all zero; the page is complete without them. */}
              {numbers ? (
                <>
                  {/* Without the catalogue the topics have no names yet. */}
                  {known && catalog.state !== 'loading' ? <Topics topics={known.topics} topicOf={topicOf} today={today.date} rows={wide ? 10 : 5} locale={locale} /> : null}
                  <div className="qm-ins-two">
                    {known?.levels ? <FirstTries levels={known.levels} locale={locale} /> : null}
                    <WeeksCard days={days} mastery={dashed?.progress} today={today.date} locale={locale} fold={!wide} />
                  </div>
                </>
              ) : null}
              <div className="qm-ins-two">
                {/* From the first graded exam on, whatever the number of first tries. */}
                <ExamResults results={dashed?.examResults} lost={dashed?.examTopics} topics={listed} open={open} locale={locale} m={d} fold={!wide} />
                {numbers ? <HabitsCard dashboard={dashed} streak={typeof habits === 'object' ? habits : undefined} days={days} today={today.date} locale={locale} fold={!wide} /> : null}
              </div>
            </>
          ) : null}
          <p className="qm-actions qm-ins-links">
            {island.reviewWeek === undefined ? null : (
              <a className="qm-button qm-button-secondary" href={reviewHref(locale, island.reviewWeek)}>
                {a.openReview}
              </a>
            )}
            <a className="qm-button qm-button-secondary" href={mapHref(locale)}>
              {a.mapHeading}
            </a>
            <a className="qm-button qm-button-secondary" href={`/${locale}/island/progress`}>
              {i.history}
            </a>
          </p>
        </div>
      </details>
    </div>
  );
}
