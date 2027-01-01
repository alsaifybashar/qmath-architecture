'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import '../progress/progress.css';
import './insights.css';
import './analytics.css';
import { isAvailable, isOff } from '../../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../../components/shell/module-status';
import { SignInPrompt } from '../../../components/shell/sign-in-prompt';
import type { Locale } from '../../../i18n/config';
import { dashboardApi, openTopics, topicsById, type Dashboard } from '../../dashboard/api';
import { dashboardMessages } from '../../dashboard/messages';
import { useReloadOnRestore } from '../../exams/use-reload-on-restore';
import { practiceHref, type Catalog, type Loaded } from '../../lessons/bundles';
import type { Habits } from '../../planner/api';
import { stockholmDate } from '../../practice/review-set';
import { useTopicLessons } from '../../search/topic-lessons';
import { loadIsland, useStudy } from '../focus/store';
import { islandMessages } from '../messages';
import { NextCard, useNext } from '../next';
import type { Progress } from '../progress/days';
import { useAnswer } from '../progress/use-answer';
import { ExamResults } from './exam-results';
import { HabitsCard } from './habits';
import { FirstFinding, isNew, MoreInsights, useReviews, type Insights, type TopicWork } from './insights';
import { KeyNumbers, MONTH } from './key-numbers';
import { insightMessages } from './messages';
import { FirstTries, WeeksCard } from './over-time';
import { Topics } from './topics';

/** As in insights.css: from here on cards stand beside each other and the charts stand open. */
const WIDE = '(min-width: 60rem)';
const watchWide = (tell: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', tell);
  return () => query.removeEventListener('change', tell);
};

/** The learning insights of ADR-0063, for any page: the key numbers, one finding and the rest on request (ADR-0068). It does not need the island. */
export function Analytics({ locale, owner, catalog }: { locale: Locale; owner: string | undefined; catalog: Loaded<Catalog> }) {
  const m = islandMessages(locale);
  const d = dashboardMessages(locale);
  const i = insightMessages(locale);
  const { island, failure, returns = 0 } = useStudy();
  const [moreOpen, setMoreOpen] = useState(false);
  // Stays true, so that closing the part keeps what was read for it.
  const [opened, setOpened] = useState(false);
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches, () => false);

  const statuses = useModuleStatuses();
  const settled = useConfigSettled();
  // New XP or focus time changes the numbers too. The first report of the island is no reason to read them again, and nothing waits for it.
  // One that comes only after a failure can be newer than what was read meanwhile.
  const version = island && `${island.today.date} ${island.today.xp} ${island.today.focusMin}`;
  const firstVersion = useRef<string>(undefined);
  firstVersion.current ??= failure ? '' : version;
  const changed = version === firstVersion.current ? undefined : version;
  const adaptive = isAvailable(statuses, 'adaptive');
  const { answer: insights, ...asked } = useAnswer<Insights>('/adaptive/v1/insights', settled && adaptive, changed);
  const { answer: dashboard, again: dashboardAgain } = useAnswer<Dashboard>('/adaptive/v1/dashboard', settled && adaptive, changed);
  const known = typeof insights === 'object' ? insights : undefined;
  // Below 10 first tries there are no numbers yet, so nothing more is read (ADR-0063 point 4). When the insights or the
  // answers cannot be read, nobody knows how many there are, and the rest shows without that limit.
  const numbers = opened && (known ? !isNew(known) : insights !== undefined || (settled && !adaptive));
  const gamification = isAvailable(statuses, 'gamification');
  const { answer: progress, again: progressAgain } = useAnswer<Progress>('/gamification/v1/progress', numbers && gamification, changed);
  const planner = isAvailable(statuses, 'planner');
  // Read at once: the streak is one of the key numbers.
  const { answer: planned, again: habitsAgain } = useAnswer<Habits>('/planner/v1/habits', settled && planner, changed);
  const habits = typeof planned === 'object' && !Array.isArray(planned?.days) ? 'failed' : planned;
  const reviews = useReviews(known, owner);

  // After a return of what may be another student the island from before can stay, when nobody can say who it is. Its numbers
  // do not stand beside new ones.
  const [before, setBefore] = useState<{ returns: number; island: typeof island }>({ returns: 0, island: undefined });
  if (before.returns !== returns) setBefore({ returns, island });
  const ownIsland = before.returns === returns && island !== before.island ? island : undefined;

  // The key numbers show together, once each answer is there or has failed: at most the 5 s of the config and the 10 s of a
  // request. The streak, the study days and the goal stay out when they failed then, so that the row does not change while it
  // is read (ADR-0069). Right first tries are read again with new XP or by the button of the finding, and come in then.
  const [shown, setShown] = useState<{ returns: number; habits: boolean; dashboard: boolean; island: boolean }>();
  const habitsKnown = typeof habits === 'object';
  const answered =
    settled &&
    (!planner || habits !== undefined) &&
    (!adaptive || (insights !== undefined && (habitsKnown || dashboard !== undefined))) &&
    (!gamification || ownIsland !== undefined || failure !== undefined);
  if (answered && shown?.returns !== returns) setShown({ returns, habits: habitsKnown, dashboard: typeof dashboard === 'object', island: ownIsland !== undefined });
  const { next, putOffNext } = useNext(dashboard, settled && !adaptive, catalog, locale);

  useEffect(() => void loadIsland(), []);
  // A part that could not be read has no button: it is tried again with each new report of the island, and when the student opens
  // it. Habits and dashboard also while it is closed: their numbers stand above it.
  useEffect(() => {
    if (moreOpen && progress === 'failed') progressAgain();
    if (habits === 'failed') habitsAgain();
    if (dashboard === 'failed') dashboardAgain();
  }, [island, moreOpen]);
  // The island then says who is signed in.
  const gone = [insights, progress, habits].includes('signedOut');
  useEffect(() => {
    if (gone) void loadIsland();
  }, [gone]);
  // Back from practice shows the new XP.
  useReloadOnRestore();

  const listed = useMemo(() => (catalog.state === 'ok' ? topicsById(catalog.data) : undefined), [catalog]);
  const summary = typeof dashboard === 'object' ? dashboard : undefined;
  // The public catalogue counts only free exercises, so a premium student may still have one there.
  const unsure = opened && [...(numbers && known ? known.topics : []), ...(summary?.examTopics ?? [])].some((t) => listed?.get(t.topicId)?.hasExercises === false);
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
  const lessonsOf = useTopicLessons(locale, forTopics || lessonFirst !== undefined);

  // Until gamification says who is signed in, or when it cannot, the other answers have to.
  if (failure === 'signedOut' || (gone && (failure || !island))) return <SignInPrompt locale={locale} />;

  const topicOf = (topicId: string | undefined): TopicWork | undefined => {
    const topic = topicId === undefined ? undefined : listed?.get(topicId);
    if (!topicId || !topic) return undefined;
    const lesson = lessonsOf(topic.courseId, topic.title)[0];
    const practice = topic.hasExercises === false && !open?.includes(topicId) ? undefined : { href: practiceHref(locale, topic.courseId, topicId), label: i.practise(topic.title) };
    const work = lesson ? { href: lesson.href, label: i.readLesson(topic.title) } : lessonsOf.loading ? undefined : practice;
    return { title: topic.title, work, practice };
  };
  const today = island?.today.date ?? stockholmDate();
  const nextTopic = next && typeof next === 'object' && next.topicId ? listed?.get(next.topicId)?.title : undefined;

  const days = typeof progress === 'object' ? progress.days : undefined;
  const streak = typeof habits === 'object' ? habits : undefined;
  // Switched off on purpose is no failure: what comes from that module is then left out without a word.
  const noPlanner = isOff(statuses, 'planner');
  const noGamification = isOff(statuses, 'gamification');
  const reads = numbers ? [insights, dashboard, ...(noGamification ? [] : [progress]), ...(noPlanner ? [] : [habits])] : [insights, dashboard];
  const down = !adaptive || !(planner || noPlanner) || !(gamification || noGamification);
  const failed = (numbers && down) || reads.some((answer) => typeof answer === 'string');
  const restStatus = !opened ? null : failed ? i.restFailed : reads.includes(undefined) ? i.restLoading : null;

  const right = known?.answersAvailable && !isNew(known) && known.levels ? known.levels.reduce((sum, l) => sum + l.right, 0) : undefined;
  // One count for the row and the card below it: the calendar of planner has today too, the habits of adaptive can be later.
  const month = streak && streak.days.length >= MONTH ? streak.days.slice(-MONTH).filter((day) => day.active).length : undefined;
  const dashed = summary && month !== undefined ? { ...summary, studyHabits: { ...summary.studyHabits, activeDaysLast30: month } } : summary;

  return (
    <div className="qm-ins-page qm-analytics">
      <KeyNumbers
        numbers={
          shown?.returns === returns
            ? {
                habits: shown.habits ? streak : undefined,
                studyDays: (shown.habits ? month : undefined) ?? (shown.dashboard ? summary?.studyHabits.activeDaysLast30 : undefined),
                island: shown.island && !noGamification ? ownIsland : undefined,
                right: right === undefined ? undefined : { n: right, of: known?.firstTries ?? 0 },
              }
            : undefined
        }
        locale={locale}
      />
      <FirstFinding answer={insights} off={settled && !adaptive} {...asked} reviews={reviews} owner={owner} locale={locale} topicOf={topicOf} />
      <details
        className="qm-ins-more"
        open={moreOpen}
        onToggle={({ currentTarget: { open } }) => {
          setMoreOpen(open);
          if (open) setOpened(true);
        }}
      >
        <summary className="qm-button qm-button-secondary">{i.more}</summary>
        <div className="qm-ins-page">
          {opened ? (
            // What may be another student does not see how the reminder of the one before went.
            <NextCard key={returns} secondary next={next} putOffNext={putOffNext} topic={nextTopic} lesson={lessonFirst?.courseId ? lessonsOf(lessonFirst.courseId, nextTopic)[0]?.href : undefined} fresh={island?.xp === 0} catalog={catalog} locale={locale} m={m} />
          ) : null}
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
                  {known && catalog.state !== 'loading' ? <Topics topics={known.topics} topicOf={topicOf} today={today} rows={wide ? 10 : 5} locale={locale} /> : null}
                  <div className="qm-ins-two">
                    {known?.levels ? <FirstTries levels={known.levels} locale={locale} /> : null}
                    <WeeksCard days={days} mastery={dashed?.progress} today={today} locale={locale} fold={!wide} />
                  </div>
                </>
              ) : null}
              <div className="qm-ins-two">
                {/* From the first graded exam on, whatever the number of first tries. */}
                <ExamResults results={dashed?.examResults} lost={dashed?.examTopics} topics={listed} open={open} locale={locale} m={d} fold={!wide} note={i.allCourses} />
                {numbers ? <HabitsCard dashboard={dashed} streak={streak} days={days} today={today} locale={locale} fold={!wide} note={i.allCourses} /> : null}
              </div>
            </>
          ) : null}
          <p className="qm-actions qm-ins-links">
            <a className="qm-button qm-button-secondary" href={`/${locale}/island/progress`}>
              {i.history}
            </a>
          </p>
        </div>
      </details>
    </div>
  );
}
