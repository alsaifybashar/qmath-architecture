import { dashboardApi, topicsById, type ApiResult } from '../dashboard/api';
import type { Catalog } from '../lessons/bundles';
import { call, type PlannerItem } from '../planner/api';

export type Status = 'practice' | 'new' | 'strong';
export interface TopicState {
  topicId: string;
  title: string;
  status: Status;
}

/** `none`: no exam date ahead. `signedOut` shows nothing, because the dashboard itself asks to sign in. */
export type Exam = PlannerItem | 'none' | 'signedOut' | 'failed';
export type Mastery = ReadonlyMap<string, number> | 'failed';

// The boundaries of the adaptive module (WEAK and STRONG in adaptive/engine/ranking.ts), whose code cannot enter the browser bundle.
const WEAK = 0.4;
const STRONG = 0.7;

const examDates = (from: string) => call<{ items: PlannerItem[] }>(`/items?type=examDate&from=${encodeURIComponent(from)}`);

/**
 * The nearest exam date ahead that is not marked done.
 * shortcut: one exam at a time, show more when students plan several exams at once.
 */
export async function loadExam(now: Date, read: (from: string) => Promise<ApiResult<{ items: PlannerItem[] }>> = examDates): Promise<Exam> {
  const r = await read(now.toISOString());
  if (!r.ok) return r.status === 401 ? 'signedOut' : 'failed';
  if (!Array.isArray(r.body?.items)) return 'failed';
  const ahead = r.body.items.filter((i) => !i.completed && Date.parse(i.dueAt) >= now.getTime());
  return ahead.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))[0] ?? 'none';
}

/** Mastery of every topic, not `?courseId=`: the exam may not have a course until the student chooses one. */
export async function loadMastery(read = dashboardApi.mastery): Promise<Mastery> {
  const r = await read();
  return r.ok && Array.isArray(r.body?.items) ? new Map(r.body.items.map((t) => [t.topicId, t.mastery])) : 'failed';
}

/** Calendar days in the student's own time zone, as the planner shows the date; 0 is today. */
export function daysLeft(dueAt: string, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return (day(new Date(dueAt)) - day(now)) / 86_400_000;
}

/**
 * The topics of a course, most useful first, in the order of adaptive's own recommendations: weak ones (weakest
 * first), then those not started in course order, then the half-learnt and the strong ones.
 */
export function courseTopics(course: Catalog['courses'][number], mastery: ReadonlyMap<string, number>): TopicState[] {
  const rank = (topicId: string) => mastery.get(topicId) ?? WEAK;
  return [...topicsById({ courses: [course] })]
    .map(([topicId, { title }]) => ({ topicId, title, status: !mastery.has(topicId) ? ('new' as const) : rank(topicId) >= STRONG ? ('strong' as const) : ('practice' as const) }))
    .sort((a, b) => rank(a.topicId) - rank(b.topicId));
}
