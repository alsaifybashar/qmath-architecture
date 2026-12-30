'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { pathMessages, type PathMessages } from '../../components/path/messages';
import { isAvailable } from '../../components/shell/client-config';
import { useConfigSettled, useModuleStatuses } from '../../components/shell/module-status';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { IslandCard } from '../island/focus/island-card';
import { catalogPath, isCatalog, loadBundle, practiceHref, type Catalog, type Loaded } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { mistakesHref } from '../mistakes/api';
import { reviewedToday, reviewHref, startReview, tidy } from '../practice/review-set';
import { Readiness } from '../readiness/readiness';
import { useTopicLessons, type TopicLessons } from '../search/topic-lessons';
import { ExamResults } from './exam-results';
import { dashboardApi, firstOpen, openNext, openReviews, openTopics, progressLine, studyHref, topicsById, type Dashboard, type Recommendation, type Review, type Topics as TopicMap } from './api';
import { LearnPath } from './learn-path';
import { COURSES, useLearning, type Path } from './learning';
import { dashboardMessages, type DashboardMessages } from './messages';
import { FoundStep, StepView } from './next-step';
import { TopicLessonName } from './topic-lesson';
import { useHeld } from './use-held';

const CHART = { width: 600, height: 220 } as const;
const percent = (x: number) => Math.round(x * 100);

interface TopicsProps {
  heading: string;
  items: Dashboard['strengths'];
  topics: TopicMap | undefined;
  locale: Locale;
  m: DashboardMessages;
  strong?: boolean;
  /** Topics where a recommendation names an exercise that the student can open. Undefined while that is not known. */
  open?: readonly string[] | undefined;
  lessonsOf?: TopicLessons | undefined;
}

/** A weak topic links to its practice, or to its first lesson when the catalogue knows no exercise there and it is not in `open`. One the catalogue does not list (it failed, or the items were unpublished) is only numbered. */
export function Topics({ heading, items, topics, locale, m, strong = false, open, lessonsOf }: TopicsProps) {
  if (items.length === 0) return null;
  return (
    <section className="qm-card qm-dash-half" data-strong={strong}>
      <h2>{heading}</h2>
      <ul className="qm-dash-topics">
        {items.map((t, i) => {
          const topic = topics?.get(t.topicId);
          const name = topic?.title ?? m.topic(i + 1);
          return (
            <li key={t.topicId}>
              {!topic || strong ? (
                <span>{name}</span>
              ) : topic.hasExercises !== false || open?.includes(t.topicId) ? (
                <a href={practiceHref(locale, topic.courseId, t.topicId)}>{name}</a>
              ) : (
                <TopicLessonName name={name} lesson={open && lessonsOf?.(topic.courseId, topic.title)[0]} locale={locale} />
              )}
              <progress value={percent(t.mastery)} max={100} aria-label={name} />
              <span>{m.mastery(percent(t.mastery))}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The topics whose review is due today: one mixed set on all of them, and a link to the practice of each; nothing when none is. */
export function ReviewToday({ owner, items, topics, locale, m }: { owner: string | undefined; items: readonly Review[]; topics: TopicMap | undefined; locale: Locale; m: DashboardMessages }) {
  if (items.length === 0) return null;
  return (
    <section className="qm-card" aria-labelledby="qm-review">
      <h2 id="qm-review">{m.reviewHeading}</h2>
      <p>{m.reviewIntro}</p>
      {/* Above the list, which can still grow. */}
      <p className="qm-actions">
        <a className="qm-button qm-button-secondary" href={reviewHref(locale)} onClick={() => startReview(owner)}>
          {m.startReview}
        </a>
      </p>
      <ul className="qm-dash-topics">
        {items.map((t, i) => (
          <li key={t.topicId}>
            <a href={practiceHref(locale, t.courseId, t.topicId)}>{topics?.get(t.topicId)?.title ?? m.topic(i + 1)}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Mastery over time: the latest value, and a line on a fixed 0–100 % scale, so a small change never looks big. */
export function Progress({ points, locale, m }: { points: Dashboard['progress']; locale: Locale; m: DashboardMessages }) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return <p>{m.noProgress}</p>;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  const date = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
  const [whole, decimal] = (last.mastery * 100).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).split(/(?=[.,])/);
  const line = progressLine(points, CHART.width, CHART.height);
  const [endX, endY] = line.slice(line.lastIndexOf(' ') + 1).split(',');
  // Each day answers to the pointer in its own full-height band, so 90 days never overlap.
  const edge = (i: number) => Math.min(CHART.width, Math.max(0, ((i - 0.5) * CHART.width) / Math.max(1, points.length - 1)));
  return (
    <>
      <p>
        <span className="qm-number">
          {whole}
          <small>{decimal}</small>
        </span>{' '}
        <span className="qm-dash-unit">{m.masteryUnit}</span>
      </p>
      <div className="qm-dash-chart">
        <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} role="img" aria-label={m.progressLabel(date(first.date), date(last.date), percent(first.mastery), percent(last.mastery))}>
          <path d={[0, 0.5, 1].map((y) => `M0 ${y * CHART.height}H${CHART.width}`).join('')} className="qm-dash-grid" />
          {points.length > 1 ? <polygon points={`0,${CHART.height} ${line} ${CHART.width},${CHART.height}`} className="qm-dash-area" /> : null}
          <polyline points={line} className="qm-dash-line" />
          <circle cx={endX} cy={endY} r="7" className="qm-dash-end" />
          {points.map((p, i) => (
            <rect key={p.date} x={edge(i)} width={edge(i + 1) - edge(i)} height={CHART.height} fill="transparent">
              <title>{`${date(p.date)}: ${percent(p.mastery)} %`}</title>
            </rect>
          ))}
        </svg>
        <div aria-hidden="true" className="qm-dash-scale">
          <span>100 %</span>
          <span>50 %</span>
          <span>0 %</span>
        </div>
        <div aria-hidden="true" className="qm-dash-dates">
          <span>{date(first.date)}</span>
          {points.length > 1 ? <span>{date(last.date)}</span> : null}
        </div>
      </div>
    </>
  );
}

/** Outside ModuleGate, so that it works in maintenance too. */
export function TidyDevice({ owner }: { owner: string | undefined }) {
  useEffect(() => tidy(owner), [owner]);
  return null;
}

/** `later`: the student put the recommendation off and there is no other, so no lesson is suggested in its place. `signedOut`: the session has ended. */
export type Next = Recommendation | 'later' | 'signedOut' | null;

/** What to show first: a recommendation the student put off earlier, maybe on another device, is still put off. */
export const nextOf = (d: Pick<Dashboard, 'topRecommendation' | 'recommendationSnoozed'>): Next => d.topRecommendation ?? (d.recommendationSnoozed ? 'later' : null);

/** Puts `rec` off until tomorrow and gives what to show instead; undefined when that failed. One that is no longer there needs no reminder: newer ones have replaced it. */
export async function putOff(rec: Recommendation, locale: Locale, catalog: Promise<Loaded<Catalog>>, api: Pick<typeof dashboardApi, 'dismiss' | 'recommendations'> = dashboardApi, open = firstOpen): Promise<Next | undefined> {
  const dismissed = await api.dismiss(rec.recommendationId, 1);
  if (!dismissed.ok && dismissed.status !== 404 && dismissed.status !== 409) return dismissed.status === 401 ? 'signedOut' : undefined;
  const more = await api.recommendations();
  return (more.ok ? await open(more.body.items.filter((r) => r.recommendationId !== rec.recommendationId), locale, catalog) : undefined) ?? 'later';
}

// The config, the dashboard and the check of its recommendation take up to 1 s each, and a next step found before that would win.
// With the limit of the next step, the card has something to press after 6 s at most when the dashboard hangs.
const SLOW_MS = 3_500;

/**
 * The smart dashboard (FR-ADP-03): progress over time, strengths and weaknesses, study habits and streak, and the
 * "study next" action. If the adaptive module is down or slow, the next step comes from the static content instead.
 */
export function DashboardView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const [dashboard, setDashboard] = useState<DashboardState>();
  const [next, setNext] = useState<Next>();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [laterFailed, setLaterFailed] = useState(false);
  const nextHeading = useRef<HTMLHeadingElement>(null);
  const [catalog, setCatalog] = useState<Loaded<Catalog>>({ state: 'loading' });
  const catalogLoad = useRef<Promise<Loaded<Catalog>>>(undefined);
  const [open, setOpen] = useState<readonly string[]>();
  const recommendations = useRef<ReturnType<typeof dashboardApi.recommendations>>(undefined);
  const settled = useConfigSettled();

  useEffect(() => {
    let live = true;
    catalogLoad.current = loadBundle(catalogPath(locale), isCatalog);
    void catalogLoad.current.then((loaded) => {
      if (live) setCatalog(loaded);
    });
    return () => {
      live = false;
    };
  }, [locale]);

  const waiting = dashboard === undefined;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  // Waits for the config, because in maintenance ModuleGate then unmounts this view before it calls the API.
  useEffect(() => {
    if (!settled) return;
    // At the same time, so that another one is at hand when the first does not open.
    const list = dashboardApi.recommendations();
    recommendations.current = list;
    const done = reviewedToday(owner);
    void dashboardApi.dashboard().then((r) => {
      setDashboard(r.ok ? r.body : loadFailure(r.status));
      if (!r.ok) return;
      // What the card offers changes only when the student asks for it.
      const show = (found: Next) => setNext((shown) => (shown === undefined ? found : shown));
      const first = nextOf(r.body);
      if (first && typeof first === 'object' && catalogLoad.current) void openNext(first, locale, catalogLoad.current, list).then(show);
      else show(first);
      void openReviews((r.body.reviewToday ?? []).filter((t) => !done.includes(t.topicId)), setReviews);
    });
  }, [settled, locale, owner]);

  // The public catalogue counts only free exercises, so a premium student may still have one there.
  const unsure = typeof dashboard === 'object' && catalog.state === 'ok' && dashboard.weaknesses.some((t) => topicsById(catalog.data).get(t.topicId)?.hasExercises === false);
  useEffect(() => {
    if (unsure && recommendations.current) void openTopics(recommendations.current).then(setOpen);
  }, [unsure]);

  async function later(rec: Recommendation) {
    if (!catalogLoad.current) return;
    setBusy(true);
    setLaterFailed(false);
    const instead = await putOff(rec, locale, catalogLoad.current);
    setBusy(false);
    if (instead === undefined) return setLaterFailed(true);
    setNext(instead);
    nextHeading.current?.focus();
  }

  const onStep = useCallback(() => setNext((shown) => (shown === undefined ? null : shown)), []);
  return <DashboardPage {...{ locale, owner, dashboard, next, reviews, open, slow, busy, laterFailed, catalog, nextHeading }} onStep={onStep} onLater={(rec) => void later(rec)} />;
}

/** The "study next" card from static content, for below the maintenance notice of ModuleGate; it never calls the adaptive API. */
export function MaintenanceNextStep({ locale }: { locale: Locale }) {
  const available = isAvailable(useModuleStatuses(), 'adaptive');
  const catalog = useBundle(available ? undefined : catalogPath(locale), isCatalog);
  if (available) return null;
  return <DashboardPage {...{ locale, catalog }} dashboard="maintenance" next={null} slow={false} busy={false} onLater={() => {}} />;
}

type DashboardState = Dashboard | 'maintenance' | 'signedOut' | 'failed' | undefined;
interface PageProps {
  locale: Locale;
  /** The signed-in student (student-id.ts). */
  owner?: string | undefined;
  dashboard: DashboardState;
  /** Undefined while the card has nothing to offer yet. `null` is the next step from the static content. */
  next: Next | undefined;
  reviews?: readonly Review[];
  open?: readonly string[] | undefined;
  slow: boolean;
  busy: boolean;
  /** "Remind me tomorrow" did not reach the server. */
  laterFailed?: boolean;
  catalog: Loaded<Catalog>;
  nextHeading?: Ref<HTMLHeadingElement>;
  onStep?: () => void;
  onLater: (rec: Recommendation) => void;
}

/** As in dashboard.css: from here on the cards stand beside the path. */
const WIDE = '(min-width: 72rem)';
const watchWide = (tell: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', tell);
  return () => query.removeEventListener('change', tell);
};
/** Undefined on the server, which does not know. */
const useWide = () => useSyncExternalStore<boolean | undefined>(watchWide, () => window.matchMedia(WIDE).matches, () => undefined);

export function DashboardPage({ locale, owner, dashboard, next, reviews = [], open, slow, busy, laterFailed = false, catalog, nextHeading, onStep, onLater }: PageProps) {
  const m = dashboardMessages(locale);
  const pathArea = useRef<HTMLDivElement>(null);
  const learning = useHeld(useLearning(catalog, locale), pathArea);
  const wide = useWide();
  // One main action on the page: the current lesson of the path, where there is one.
  const quiet = !learning || (typeof learning.path === 'object' && learning.path.current !== undefined);
  const topics = catalog.state === 'ok' ? topicsById(catalog.data) : undefined;
  const topic = next && typeof next === 'object' && next.topicId ? topics?.get(next.topicId)?.title : undefined;
  const lessonFirst = next && typeof next === 'object' && next.reasonCode === 'LESSON_FIRST' ? next : undefined;
  const [examWants, setExamWants] = useState(false);
  const onNoExercise = useCallback(() => setExamWants(true), []);
  const weakWants = typeof dashboard === 'object' && open !== undefined && dashboard.weaknesses.some(({ topicId }) => topics?.get(topicId)?.hasExercises === false && !open.includes(topicId));
  // Only after the next step, which the student came for.
  const lessonsOf = useTopicLessons(locale, dashboard !== undefined && next !== undefined && (examWants || weakWants || lessonFirst !== undefined));
  // The words say to read the lesson again, so the button opens it. Practice when it is not found.
  const firstLesson = lessonFirst?.courseId ? lessonsOf(lessonFirst.courseId, topic)[0]?.href : undefined;
  const path = learning?.path;
  if (dashboard === 'signedOut' || path === 'signedOut') return <SignInPrompt locale={locale} page />;
  return (
    <>
    <div className="qm-dash-top">
      {dashboard === undefined || typeof dashboard === 'object' ? <Streak days={dashboard?.streak.current} m={m} /> : null}
      <div className="qm-dash-path" ref={pathArea}>
        <LearnPath path={path} catalog={catalog} locale={locale} />
      </div>
      <div className="qm-dash-rail">
      {/* Always there, so that each change is read out. The path shows its own state on the page. */}
      <p role="status" className={dashboard === 'failed' ? 'qm-notice' : dashboard === undefined ? undefined : 'qm-dash-sr'}>
        {dashboard === 'failed' ? m.hidden : dashboard === undefined ? m.loading : null}{' '}
        <span className="qm-dash-sr">{pathStatus(path, pathMessages(locale))}</span>
      </p>
      {dashboard === undefined && !slow ? null : (
      // Hidden, the card already looks for the next step; the page says that it is loading.
      <section className="qm-card qm-dash-next" hidden={dashboard === undefined && next === undefined} aria-labelledby="qm-next">
        <h2 id="qm-next" ref={nextHeading} tabIndex={-1}>
          {m.studyNext}
        </h2>
        {next && typeof next === 'object' ? (
          <>
            <p>{topic === undefined ? next.reason[locale] : `${next.reason[locale]}: ${topic}`}</p>
            <p className="qm-actions">
              <a className={quiet ? 'qm-button qm-button-secondary' : 'qm-button'} href={firstLesson ?? studyHref(locale, next)}>
                {m.start}
              </a>
              {/* aria-disabled, not disabled: the button keeps the keyboard focus. A held Enter and the second click of a double click send nothing. */}
              <button
                type="button"
                className="qm-dash-later"
                aria-disabled={busy}
                onKeyDown={(event) => {
                  if (event.repeat && event.key === 'Enter') event.preventDefault();
                }}
                onClick={(event) => {
                  if (!busy && event.detail < 2) onLater(next);
                }}
              >
                {busy ? m.findingNext : m.later}
              </button>
              <span role="status" data-failed={laterFailed || undefined}>
                {busy ? m.findingNext : laterFailed ? m.laterFailed : null}
              </span>
            </p>
          </>
        ) : next === 'signedOut' ? (
          <SignInPrompt locale={locale} message={m.laterSignedOut} />
        ) : next === 'later' ? (
          <StepView step={COURSES} locale={locale} m={m} quiet={quiet} />
        ) : next === undefined && typeof dashboard === 'object' && !slow ? (
          <p role="status">{m.findingNext}</p>
        ) : (
          <FoundStep onShown={onStep} found={learning?.step} locale={locale} m={m} quiet={quiet} />
        )}
      </section>
      )}
      <ReviewToday owner={owner} items={reviews} topics={topics} locale={locale} m={m} />
      {wide ? <IslandCard locale={locale} owner={owner} /> : null}
      </div>
    </div>
    <div className="qm-dash">
      <Readiness locale={locale} catalog={catalog} lessonsOf={lessonsOf} onNoExercise={onNoExercise} />
    </div>
    {/* The page needs no adaptive module, so the link is there without it; with the insights it is inside their fold. */}
    {typeof dashboard === 'object' || (dashboard === undefined && !slow) ? null : (
      <p>
        <a href={mistakesHref(locale)}>{m.toMistakes}</a>
      </p>
    )}
    {/* Below the rest, which it would move when it comes late. */}
    {wide === false ? <IslandCard locale={locale} owner={owner} /> : null}
    {/* Last: it is for looking back, not for choosing what to do now. */}
    {typeof dashboard === 'object' ? <ProgressFold dashboard={dashboard} open={open} lessonsOf={lessonsOf} topics={topics} locale={locale} m={m} /> : null}
    </>
  );
}

const pathStatus = (path: Exclude<Path, 'signedOut'> | undefined, m: PathMessages) =>
  path === undefined ? m.loading : path === 'failed' ? m.failed : typeof path === 'object' && !path.done ? m.progressDown : null;

/** Keeps its place while the number is on its way. */
function Streak({ days, m }: { days: number | undefined; m: DashboardMessages }) {
  return (
    <p className="qm-dash-streak">
      {days === undefined ? null : (
        <>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2c1 3.5 5.5 6 5.5 11a5.5 5.5 0 01-11 0c0-2 1-3.4 2-4.4 0 2 1 3 2 3 0-3-1-6 1.5-9.6z" />
          </svg>
          {m.streakNow(days)}
        </>
      )}
    </p>
  );
}

const FOLD_KEY = 'qm-dash-fold';

/** The insights, closed on a first visit: they are for looking back, not for choosing what to do now. Whether it was left open stays in this browser. */
function ProgressFold(props: InsightsProps) {
  const { dashboard, locale, m } = props;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === 'open';
    } catch {
      return false;
    }
  });
  const { studyHabits } = dashboard;
  return (
    <details
      className="qm-dash-fold"
      open={open}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        setOpen(now);
        try {
          localStorage.setItem(FOLD_KEY, now ? 'open' : 'closed');
        } catch {
          // Private mode: it simply starts closed next time.
        }
      }}
    >
      <summary>
        <strong>{m.progressFold}</strong>
        <span>{m.foldTeaser(studyHabits.activeDaysLast30)}</span>
      </summary>
      <div className="qm-dash">
        <Insights {...props} />
      </div>
      <p>
        <a href={mistakesHref(locale)}>{m.toMistakes}</a>
      </p>
    </details>
  );
}

interface InsightsProps {
  dashboard: Dashboard;
  open: readonly string[] | undefined;
  lessonsOf: TopicLessons;
  topics: TopicMap | undefined;
  locale: Locale;
  m: DashboardMessages;
}

function Insights({ dashboard, open, lessonsOf, topics, locale, m }: InsightsProps) {
  const { progress, strengths, weaknesses, studyHabits, streak, examResults, examTopics } = dashboard;
  return (
    <>
      <section className="qm-card qm-dash-progress" aria-labelledby="qm-progress">
        <h2 id="qm-progress">{m.progressHeading}</h2>
        <Progress points={progress} locale={locale} m={m} />
      </section>
      <section className="qm-card qm-dash-habit-card" aria-labelledby="qm-habits">
        <h2 id="qm-habits">{m.habitsHeading}</h2>
        <dl className="qm-dash-habits">
          <div>
            <dt>{m.streak(streak.longest)}</dt>
            <dd>
              <span className="qm-number">{streak.current}</span> {m.days(streak.current)}
            </dd>
          </div>
          <div>
            <dt>{m.avgSession}</dt>
            <dd>
              <span className="qm-number">{Math.round(studyHabits.avgSessionMin)}</span> min
            </dd>
          </div>
          <div>
            <dt>{m.activeDays}</dt>
            <dd>
              <span className="qm-number">
                {studyHabits.activeDaysLast30}
                <small>/30</small>
              </span>
              <progress value={studyHabits.activeDaysLast30} max={30} aria-label={m.activeDays} />
            </dd>
          </div>
        </dl>
      </section>
      <ExamResults results={examResults} lost={examTopics} topics={topics} open={open} locale={locale} m={m} />
      <Topics heading={m.strengths} items={strengths} topics={topics} locale={locale} m={m} strong />
      <Topics heading={m.weaknesses} items={weaknesses} open={open} lessonsOf={lessonsOf} topics={topics} locale={locale} m={m} />
    </>
  );
}
