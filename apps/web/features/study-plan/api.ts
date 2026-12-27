import type { Locale } from '../../i18n/config';
import { isLesson, isOutline, loadBundle, outlinePath } from '../lessons/bundles';
import { lessonsOf, loadDoneLessons } from '../lessons/progress';
import { plannerApi, readItems, type PlannerItem } from '../planner/api';
import { isAhead } from '../readiness/api';
import type { Session } from './plan';

const LIMIT_MS = 15_000;
/** So long is a session "just saved". */
const JUST_MS = 30 * 60_000;
/** So long a tab waits for another one, whose page may sleep. */
const TURN_MS = 60_000;

/** Everything in the planner from the start of today, finished items too, or the status of the failure: 0 also when a part cannot be read. */
export async function readPlanner(now: Date, read = plannerApi.items): Promise<PlannerItem[] | number> {
  const { items, whole, status = 0 } = await readItems(new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(), read);
  return whole ? items : status;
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

/** The sessions that the study plans of this page saved, by Idempotency-Key. Without an ID when the answer was lost. */
export type Made = Map<string, { title: string; dueAt: string; at: number; before: ReadonlySet<string>; itemId?: string | undefined }>;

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
 * `seen`, or a session would be in the past, so nothing more is saved until the student has seen the new state.
 */
export async function savePlan(
  { sessions, old }: Run,
  seen: Pick<Ready, 'exam' | 'old'>,
  work: Work,
  onStep: () => void,
  api: Pick<typeof plannerApi, 'create' | 'remove'> = plannerApi,
  read = readPlanner,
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
    work.sent.add(s.key);
    const made = { title: s.title, dueAt: s.dueAt, at: Date.now(), before };
    const r = await api.create({ type: 'studySession', title: s.title, dueAt: s.dueAt, courseId, reminders: [] }, s.key);
    // 504: the server gave up waiting, so the session may be saved.
    if (r.ok || r.status === 0 || r.status === 504) work.made.set(s.key, { ...made, itemId: r.ok ? r.body?.itemId : undefined });
    if (!r.ok) return r.status;
    if (typeof r.body?.itemId !== 'string') return 0;
    work.saved.set(s.key, r.body);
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
 * `onTurn` says whether this tab waits. The waiting ends without the job on `leave` ('left'), and after TURN_MS or when the
 * browser refuses it ('late').
 * The browser frees the lock when the job ends or its tab is closed.
 */
export async function inTurn(courseId: string, job: () => Promise<Result>, onTurn: (state: 'waiting' | 'busy') => void, leave: AbortSignal): Promise<Result | 'left' | 'late'> {
  let running: Promise<Result> | undefined;
  const start = () => {
    onTurn('busy');
    return (running = job().catch(() => 0));
  };
  const locks = (navigator as { locks?: LockManager }).locks;
  if (locks === undefined) return start();
  const name = `qm-study-plan:${courseId}`;
  const wait = new AbortController();
  const stop = () => wait.abort();
  leave.addEventListener('abort', stop);
  const stopped = () => (leave.aborted ? 'left' : 'late');
  // The lock can be granted in the moment in which the waiting ends.
  const granted = () => (wait.signal.aborted ? stopped() : start());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let taken = false;
  try {
    const first = await locks.request(name, { ifAvailable: true }, (lock) => (lock === null ? 'taken' : granted()));
    if (first !== 'taken') return first;
    taken = true;
    onTurn('waiting');
    timer = setTimeout(stop, TURN_MS);
    return await locks.request(name, { signal: wait.signal }, granted);
  } catch {
    // Refused at the first request, the browser has no locks here. Refused later, the other tab may still be saving.
    return running ?? (taken || wait.signal.aborted ? stopped() : start());
  } finally {
    clearTimeout(timer);
  }
}
