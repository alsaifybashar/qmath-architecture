import { dashboardApi, readExercises, REVIEWS_MS, topicsById, type ApiResult } from '../dashboard/api';
import type { Catalog } from '../lessons/bundles';
import { call, plannerApi, type PlannerItem } from '../planner/api';

export type Status = 'practice' | 'new' | 'strong';
export interface TopicState {
  topicId: string;
  title: string;
  status: Status;
}

/** `none`: no exam date ahead. `signedOut` shows nothing, because the dashboard itself asks to sign in. */
export type Exam = PlannerItem | 'none' | 'signedOut' | 'failed';
export interface Learner {
  /** Mastery by topic. */
  mastery: ReadonlyMap<string, number>;
  /** The weak topics known to have a new exercise the student can open, weakest first. */
  open: readonly string[];
}

// The STRONG of the adaptive module (adaptive/engine/ranking.ts), whose code cannot enter the browser bundle.
const STRONG = 0.7;

const startOfDay = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate());

/** Calendar days in the student's own time zone, as the planner shows the date; 0 is today. */
export function daysLeft(dueAt: string, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return (day(new Date(dueAt)) - day(now)) / 86_400_000;
}

/** Not done and not passed. An exam at 00:00 has a date but no known time, so it lasts the whole day. */
export function isAhead(item: PlannerItem, now: Date): boolean {
  const due = new Date(item.dueAt);
  return !item.completed && (due >= now || (due.getTime() === startOfDay(due).getTime() && daysLeft(item.dueAt, now) === 0));
}

const examDates = (from: string) => call<{ items: PlannerItem[] }>(`/items?type=examDate&from=${encodeURIComponent(from)}`);

/**
 * The nearest exam date ahead.
 * shortcut: one exam at a time, show more when students plan several exams at once.
 */
export async function loadExam(now: Date, read: (from: string) => Promise<ApiResult<{ items: PlannerItem[] }>> = examDates): Promise<Exam> {
  const r = await read(startOfDay(now).toISOString());
  if (!r.ok) return r.status === 401 ? 'signedOut' : 'failed';
  if (!Array.isArray(r.body?.items)) return 'failed';
  return r.body.items.filter((i) => isAhead(i, now)).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))[0] ?? 'none';
}

/**
 * Saves the course and gives the exam to show, as the planner now has it. An exam that was deleted, finished or moved
 * into the past elsewhere gives way to the next one. Undefined when nothing was saved.
 */
export async function saveCourse(itemId: string, courseId: string, now: Date, update = plannerApi.update, load: (now: Date) => Promise<Exam> = loadExam): Promise<Exam | undefined> {
  const r = await update(itemId, { courseId });
  if (!r.ok) return r.status === 404 ? load(now) : undefined;
  return r.body && isAhead(r.body, now) ? r.body : load(now);
}

/** Two calls for all topics: adaptive names a new exercise for each weak topic, and only content knows which ones this student can open. */
async function openTopics(recommendations: typeof dashboardApi.recommendations, read: typeof readExercises): Promise<string[]> {
  const r = await recommendations();
  const weak = r.ok && Array.isArray(r.body?.items) ? r.body.items.filter((i) => i.reasonCode === 'WEAK_TOPIC') : [];
  if (weak.length === 0) return [];
  const exercises = await read(weak.map((i) => i.id), AbortSignal.timeout(REVIEWS_MS));
  const open = new Set(exercises.ok ? exercises.body.items.map((e) => e.exerciseId) : []);
  return weak.flatMap((i) => (i.topicId !== undefined && open.has(i.id) ? [i.topicId] : []));
}

/** Mastery of every topic, not `?courseId=`: the exam may not have a course until the student chooses one. */
export async function loadLearner(api: Pick<typeof dashboardApi, 'mastery' | 'recommendations'> = dashboardApi, read = readExercises): Promise<Learner | 'failed'> {
  const [mastery, open] = await Promise.all([api.mastery(), openTopics(api.recommendations, read)]);
  return mastery.ok && Array.isArray(mastery.body?.items) ? { mastery: new Map(mastery.body.items.map((t) => [t.topicId, t.mastery])), open } : 'failed';
}

export const hasTopics = (course: Catalog['courses'][number]) => topicsById({ courses: [course] }).size > 0;

/**
 * The topics of a course: the `open` ones, then those not started by name, then the other ones that need practice and
 * the strong ones, each by mastery. The catalogue gives no teaching order.
 */
export function courseTopics(course: Catalog['courses'][number], { mastery, open }: Learner, locale: string): TopicState[] {
  const known = (topicId: string) => mastery.get(topicId) ?? 0;
  const statusOf = (topicId: string): Status => (!mastery.has(topicId) ? 'new' : known(topicId) >= STRONG ? 'strong' : 'practice');
  const group = (t: TopicState) => (open.includes(t.topicId) ? 0 : { new: 1, practice: 2, strong: 3 }[t.status]);
  return [...topicsById({ courses: [course] })]
    .map(([topicId, { title }]) => ({ topicId, title, status: statusOf(topicId) }))
    .sort((a, b) => group(a) - group(b) || known(a.topicId) - known(b.topicId) || a.title.localeCompare(b.title, locale));
}
