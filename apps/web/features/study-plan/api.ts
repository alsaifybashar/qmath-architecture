import type { Locale } from '../../i18n/config';
import { isLesson, isOutline, loadBundle, outlinePath } from '../lessons/bundles';
import { lessonsOf, loadDoneLessons } from '../lessons/progress';
import { plannerApi, readItems, type PlannerItem } from '../planner/api';
import { isAhead } from '../readiness/api';
import type { Session } from './plan';

const LIMIT_MS = 15_000;
/** So long is a session "just saved". */
const JUST_MS = 30 * 60_000;
/** So long a tab waits for another one. A page that sleeps may never finish, so its turn is then taken over. */
const TURN_MS = 60_000;

/** Everything in the planner from the start of today, finished items too, or the status of the failure. */
export async function readPlanner(now: Date, read = plannerApi.items): Promise<PlannerItem[] | number> {
  const { items, status } = await readItems(new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(), read);
  return status ?? items;
}

export type Exam = PlannerItem & { courseId: string };

function examIn(items: readonly PlannerItem[], examId: string, now: Date): Exam | undefined {
  const exam = items.find((i) => i.itemId === examId && i.courseId !== undefined && isAhead(i, now));
  return exam as Exam | undefined;
}

const sessionsIn = (items: readonly PlannerItem[], courseId: string) => items.filter((i) => i.type === 'studySession' && i.courseId === courseId);

/** The open study sessions of the course that are still ahead. */
const openIn = (items: readonly PlannerItem[], courseId: string, now: Date) => sessionsIn(items, courseId).filter((i) => !i.completed && Date.parse(i.dueAt) > now.getTime());

interface Ready {
  state: 'ready';
  /** As the planner has it now, which can differ from the list on the page. */
  exam: Exam;
  course: string;
  /** Names of the lessons left, in course order; of all lessons when `progressKnown` is false. */
  lessons: string[];
  progressKnown: boolean;
  /** Lessons left out, because they are premium and this student has no premium. */
  closed: number;
  /** Premium lessons in the plan of which it is not known whether the student can open them. */
  unchecked: number;
  old: PlannerItem[];
}
export type Basis = Ready | { state: 'failed' | 'signedOut' | 'noLessons' | 'gone' };

const timed: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(LIMIT_MS) });

export async function loadBasis(locale: Locale, examId: string, load = { bundle: loadBundle, done: loadDoneLessons, planner: readPlanner }): Promise<Basis> {
  const now = new Date();
  const items = await load.planner(now);
  if (typeof items === 'number') return { state: items === 401 ? 'signedOut' : 'failed' };
  const exam = examIn(items, examId, now);
  if (exam === undefined) return { state: 'gone' };
  const late = new Promise<undefined>((resolve) => setTimeout(resolve, LIMIT_MS, undefined));
  const [outline, done] = await Promise.all([load.bundle(outlinePath(locale, exam.courseId), isOutline, timed), Promise.race([load.done(exam.courseId), late])]);
  if (outline.state === 'error' && outline.missing) return { state: 'noLessons' };
  if (outline.state !== 'ok') return { state: 'failed' };
  const all = lessonsOf(outline.data);
  if (all.length === 0) return { state: 'noLessons' };
  const left = all.filter((l) => !done?.has(l.lessonId));
  const premium = left.filter((l) => l.premium);
  // Asked once, as the entitlement is the same for every premium lesson.
  const path = premium.find((l) => l.bundlePath)?.bundlePath;
  const access = path === undefined ? 'error' : (await load.bundle(path, isLesson, timed)).state;
  return {
    state: 'ready',
    exam,
    course: outline.data.title,
    lessons: left.filter((l) => !(access === 'premium' && l.premium)).map((l) => l.title),
    progressKnown: done !== undefined,
    closed: access === 'premium' ? premium.length : 0,
    unchecked: access === 'error' ? premium.length : 0,
    old: openIn(items, exam.courseId, now),
  };
}

/** The sessions that the study plans of this page saved, by Idempotency-Key. */
export type Made = Map<string, { title: string; dueAt: string; at: number; before: ReadonlySet<string>; itemId?: string }>;

/** Saved by a study plan of this page a moment ago. One whose answer was lost is known as savePlan knows it: it is new, with that title and time. */
export function isJustSaved(item: PlannerItem, made: Made, now: Date): boolean {
  return [...made.values()].some(
    (s) => now.getTime() - s.at < JUST_MS && (s.itemId === undefined ? s.title === item.title && Date.parse(s.dueAt) === Date.parse(item.dueAt) && !s.before.has(item.itemId) : s.itemId === item.itemId),
  );
}

/** What is done so far; a retry goes on from here. */
export interface Work {
  /** By Idempotency-Key. */
  saved: Map<string, PlannerItem>;
  /** The keys and the IDs of old sessions for which a request was sent: it may have worked although no answer came. */
  sent: Set<string>;
  /** Item IDs. */
  removed: Set<string>;
  made: Made;
}
export interface Run {
  sessions: readonly Session[];
  /** The sessions to delete, which the student agreed to. */
  old: readonly PlannerItem[];
}

const same = (a: PlannerItem, b: PlannerItem) => a.itemId === b.itemId && a.title === b.title && a.dueAt === b.dueAt;

export type Result = 'ok' | 'changed' | number;

/**
 * Saves the sessions one by one and then deletes the `old` ones. Stops at the first failure and gives its status, so
 * nothing is deleted before every new session is saved. `changed`: the exam or the sessions of the course are not as
 * `seen`, a session would be in the past, or another tab took the turn, so nothing more is saved until the student has
 * seen the new state.
 */
export async function savePlan(
  { sessions, old }: Run,
  seen: Pick<Ready, 'exam' | 'old'>,
  work: Work,
  onStep: () => void,
  api: Pick<typeof plannerApi, 'create' | 'remove'> = plannerApi,
  read = readPlanner,
  myTurn = async () => true,
): Promise<Result> {
  const { itemId, courseId, dueAt } = seen.exam;
  const now = new Date();
  const items = await read(now);
  if (typeof items === 'number') return items;
  const examChanged = (list: readonly PlannerItem[], at: Date) => {
    const exam = examIn(list, itemId, at);
    return exam?.dueAt !== dueAt || exam.courseId !== courseId;
  };
  if (examChanged(items, now)) return 'changed';
  const unseen = sessionsIn(items, courseId).filter((i) => !seen.old.some((o) => o.itemId === i.itemId));
  // A request without an answer may have been saved, and the server forgets its key after 24 hours.
  for (const s of sessions) {
    const found = work.sent.has(s.key) && !work.saved.has(s.key) ? unseen.find((i) => i.title === s.title && i.dueAt === s.dueAt) : undefined;
    if (found) work.saved.set(s.key, found);
  }
  const mine = [...work.saved.values()];
  if (openIn(items, courseId, now).some((i) => ![...seen.old, ...mine].some((known) => same(known, i)))) return 'changed';
  if (sessions.some((s) => !work.saved.has(s.key) && Date.parse(s.dueAt) <= now.getTime())) return 'changed';
  const before = new Set(items.map((i) => i.itemId));
  for (const s of sessions) {
    if (work.saved.has(s.key)) continue;
    if (!(await myTurn())) return 'changed';
    work.sent.add(s.key);
    const made = { title: s.title, dueAt: s.dueAt, at: Date.now(), before };
    work.made.set(s.key, made);
    const r = await api.create({ type: 'studySession', title: s.title, dueAt: s.dueAt, courseId, reminders: [] }, s.key);
    if (!r.ok) return r.status;
    if (typeof r.body?.itemId !== 'string') return 0;
    work.saved.set(s.key, r.body);
    work.made.set(s.key, { ...made, itemId: r.body.itemId });
    onStep();
  }
  const at = new Date();
  const latest = await read(at);
  // Without old sessions nothing is left to do: every session is saved.
  if (typeof latest === 'number') return old.length === 0 ? 'ok' : latest;
  if (examChanged(latest, at)) return 'changed';
  const open = openIn(latest, courseId, at);
  for (const o of old) {
    if (work.sent.has(o.itemId) && Date.parse(o.dueAt) > at.getTime() && !latest.some((i) => i.itemId === o.itemId)) work.removed.add(o.itemId);
    // One that was finished, moved or renamed after the student saw it stays.
    if (work.removed.has(o.itemId) || !open.some((i) => same(i, o))) continue;
    if (!(await myTurn())) return 'changed';
    work.sent.add(o.itemId);
    const r = await api.remove(o.itemId);
    if (!r.ok) return r.status;
    work.removed.add(o.itemId);
    onStep();
  }
  return 'ok';
}

/**
 * Runs `job` while no other tab of this browser runs one for the same course, and at once in a browser without locks.
 * `onTurn` says whether this tab waits. `leave` ends the waiting, never a job that has begun. The browser frees the lock
 * when the job ends or its tab is closed.
 */
export async function inTurn(courseId: string, job: (myTurn: () => Promise<boolean>) => Promise<Result>, onTurn: (state: 'waiting' | 'busy') => void, leave: AbortSignal): Promise<Result | 'left'> {
  const start = (myTurn: () => Promise<boolean>) => {
    onTurn('busy');
    return job(myTurn).catch(() => 0);
  };
  const locks = (navigator as { locks?: LockManager }).locks;
  if (locks === undefined) return start(async () => true);
  const name = `qm-study-plan:${courseId}`;
  // Asked of the browser: a page that wakes up goes on with its job before it hears that it lost the lock.
  const owner = async () => (await locks.query()).held?.find((l) => l.name === name)?.clientId;
  // Rejects only when there is no lock and the job has not begun.
  const ask = (options: LockOptions) =>
    new Promise<Result | 'left' | 'taken'>((resolve, reject) => {
      let begun = false;
      let mine = true;
      locks
        .request(name, options, async (lock) => {
          if (lock === null) return resolve('taken');
          const me = await owner();
          if (leave.aborted) return resolve('left');
          begun = true;
          resolve(await start(async () => mine && (await owner()) === me));
        })
        .catch((error: unknown) => {
          // Also when another tab took the lock over while the job runs.
          mine = false;
          if (!begun) reject(error);
        });
    });
  try {
    const first = await ask({ ifAvailable: true });
    if (first !== 'taken') return first;
    onTurn('waiting');
    const wait = new AbortController();
    const stop = () => wait.abort();
    leave.addEventListener('abort', stop);
    const timer = setTimeout(stop, TURN_MS);
    const next = await ask({ signal: wait.signal }).catch(() => (leave.aborted ? 'left' : ask({ steal: true })));
    clearTimeout(timer);
    return next === 'taken' ? 0 : next;
  } catch {
    // The browser has locks but refuses them here.
    return leave.aborted ? 'left' : start(async () => true);
  }
}
