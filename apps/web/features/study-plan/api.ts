import type { Locale } from '../../i18n/config';
import { isLesson, isOutline, loadBundle, outlinePath } from '../lessons/bundles';
import { lessonsOf, loadDoneLessons } from '../lessons/progress';
import { call, plannerApi, type ApiResult, type PlannerItem } from '../planner/api';
import type { Session } from './plan';

type Items = ApiResult<{ items: PlannerItem[] }>;
type ReadSessions = (from: string) => Promise<Items>;

const LIMIT_MS = 15_000;
const LIST_CAP = 500;

const sessionsFrom: ReadSessions = (from) => call(`/items?type=studySession&from=${encodeURIComponent(from)}`);

/** The open study sessions of the course that are still ahead, or the status of the failure. */
export async function openSessions(courseId: string, now: Date, read = sessionsFrom): Promise<PlannerItem[] | number> {
  const found = new Map<string, PlannerItem>();
  // The list has no cursor but stops at 500, earliest first (api.md §4.7), so a full one goes on from its last time.
  for (let from = now.toISOString(); ; ) {
    const r = await read(from);
    if (!r.ok) return r.status;
    if (!Array.isArray(r.body?.items)) return 0;
    const before = found.size;
    for (const i of r.body.items) found.set(i.itemId, i);
    const last = r.body.items.at(-1);
    if (last === undefined || r.body.items.length < LIST_CAP || found.size === before) break;
    from = last.dueAt;
  }
  return [...found.values()].filter((i) => i.type === 'studySession' && i.courseId === courseId && !i.completed && Date.parse(i.dueAt) > now.getTime());
}

interface Ready {
  state: 'ready';
  course: string;
  /** Names of the lessons left, in course order; of all lessons when `progressKnown` is false. */
  lessons: string[];
  progressKnown: boolean;
  /** Lessons left out, because they are premium and this student has no premium. */
  closed: number;
  old: PlannerItem[];
}
export type Basis = Ready | { state: 'failed' | 'signedOut' | 'noLessons' };

const timed: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(LIMIT_MS) });

export async function loadBasis(
  locale: Locale,
  courseId: string,
  load = { bundle: loadBundle, done: loadDoneLessons, sessions: openSessions },
): Promise<Basis> {
  const late = new Promise<undefined>((resolve) => setTimeout(resolve, LIMIT_MS, undefined));
  const [outline, done, old] = await Promise.all([
    load.bundle(outlinePath(locale, courseId), isOutline, timed),
    Promise.race([load.done(courseId), late]),
    load.sessions(courseId, new Date()),
  ]);
  if (old === 401) return { state: 'signedOut' };
  if (outline.state === 'error' && outline.missing) return { state: 'noLessons' };
  if (outline.state !== 'ok' || typeof old === 'number') return { state: 'failed' };
  const all = lessonsOf(outline.data);
  if (all.length === 0) return { state: 'noLessons' };
  const left = all.filter((l) => !done?.has(l.lessonId));
  // Asked once, as the entitlement is the same for every premium lesson. Unknown leaves them in the plan.
  const premium = left.find((l) => l.premium && l.bundlePath);
  const closed = premium?.bundlePath !== undefined && (await load.bundle(premium.bundlePath, isLesson, timed)).state === 'premium';
  const lessons = left.filter((l) => !(closed && l.premium)).map((l) => l.title);
  return { state: 'ready', course: outline.data.title, lessons, progressKnown: done !== undefined, closed: left.length - lessons.length, old };
}

/** What is done so far; a retry goes on from here. */
export interface Work {
  /** By Idempotency-Key. */
  saved: Map<string, PlannerItem>;
  /** Item IDs. */
  removed: Set<string>;
}

/**
 * Saves the sessions one by one and then deletes the `old` ones. Stops at the first failure and gives its status, so
 * nothing is deleted before every new session is saved. An old session that was finished, moved or renamed after the student saw it stays.
 */
export async function savePlan(
  sessions: readonly Session[],
  courseId: string,
  old: readonly PlannerItem[],
  work: Work,
  onStep: () => void,
  api: Pick<typeof plannerApi, 'create' | 'remove'> = plannerApi,
  read = openSessions,
): Promise<'ok' | number> {
  for (const s of sessions) {
    if (work.saved.has(s.key)) continue;
    const r = await api.create({ type: 'studySession', title: s.title, dueAt: s.dueAt, courseId, reminders: [] }, s.key);
    if (!r.ok) return r.status;
    if (typeof r.body?.itemId !== 'string') return 0;
    work.saved.set(s.key, r.body);
    onStep();
  }
  if (old.length === 0) return 'ok';
  const open = await read(courseId, new Date());
  if (typeof open === 'number') return open;
  for (const seen of old) {
    if (!open.some((i) => i.itemId === seen.itemId && i.title === seen.title && i.dueAt === seen.dueAt)) continue;
    const r = await api.remove(seen.itemId);
    if (!r.ok) return r.status;
    work.removed.add(seen.itemId);
    onStep();
  }
  return 'ok';
}
