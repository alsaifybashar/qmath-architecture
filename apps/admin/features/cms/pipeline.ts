import type { AdminComponents } from '@qmath/contracts/api';

type S = AdminComponents['schemas'];
export type Entry = S['CmsReviewEntry'];
type Course = S['CmsCourse'];
type Bilingual = S['BilingualText'];

/** Publish order (authoring guide, section 4): a later group publishes after the earlier ones. */
export const GROUPS = ['lesson', 'exercise', 'examQuestion', 'examTemplate'] as const;
export type Group = (typeof GROUPS)[number];
/** The review list holds only versions that are not live yet, so there is no `live` here. */
export const STATES = ['draft', 'review', 'approved', 'publishing', 'failed'] as const;
export type PState = (typeof STATES)[number];
export type Counts = Record<PState, number>;
export type Step = 'submit' | 'approve' | 'publish';
export const LOCALES = ['sv', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const keyOf = (e: Pick<Entry, 'itemId' | 'version'>) => `${e.itemId}.${e.version}`;
export const groupOf = (type: S['CmsItemType']): Group => (type === 'lesson' || type === 'examQuestion' || type === 'examTemplate' ? type : 'exercise');

export function stateOf(e: Entry): PState | undefined {
  if (e.state === 'draft' || e.state === 'review') return e.state;
  if (e.state !== 'approved') return undefined;
  const job = e.publishJob?.status;
  return job === 'failed' ? 'failed' : job === 'queued' || job === 'running' ? 'publishing' : 'approved';
}

/** A failed version stays approved, so publishing it again is its next step. */
export const stepOf = (state: PState | undefined): Step | undefined =>
  state === 'draft' ? 'submit' : state === 'review' ? 'approve' : state === 'approved' || state === 'failed' ? 'publish' : undefined;

const empty = (): Counts => ({ draft: 0, review: 0, approved: 0, publishing: 0, failed: 0 });

export function countByGroup(entries: readonly Entry[]): Record<Group, Counts> {
  const out = Object.fromEntries(GROUPS.map((g) => [g, empty()])) as Record<Group, Counts>;
  for (const e of entries) {
    const s = stateOf(e);
    if (s !== undefined) out[groupOf(e.itemType)][s] += 1;
  }
  return out;
}

const total = (c: Counts) => STATES.reduce((n, s) => n + c[s], 0);
const publishable = (c: Counts) => c.approved + c.failed;

export type Next =
  | { kind: 'submit' | 'approve'; count: number; atLeast?: true }
  | { kind: 'publish'; group: Group; count: number; atLeast?: true }
  | { kind: 'wait'; count: number; atLeast?: true }
  | { kind: 'idle' }
  | { kind: 'unknown' };

/**
 * Submit, then approve, then publish the first group that has something to publish. Publishes in flight make the rest wait.
 * With `capped` (the review list was cut short) the counts are "at least", and a publish is offered only when no earlier
 * type could hold an unseen draft, so only the first type; otherwise the answer is `unknown`.
 */
export function nextAction(counts: Record<Group, Counts>, capped = false): Next {
  const sum = (s: PState) => GROUPS.reduce((n, g) => n + counts[g][s], 0);
  const more = capped ? ({ atLeast: true } as const) : {};
  if (sum('draft') > 0) return { kind: 'submit', count: sum('draft'), ...more };
  if (sum('review') > 0) return { kind: 'approve', count: sum('review'), ...more };
  for (const [i, group] of GROUPS.entries()) {
    if (publishable(counts[group]) > 0) return capped && i > 0 ? { kind: 'unknown' } : { kind: 'publish', group, count: publishable(counts[group]), ...more };
    if (counts[group].publishing > 0) return { kind: 'wait', count: sum('publishing'), ...more };
  }
  return capped ? { kind: 'unknown' } : { kind: 'idle' };
}

export type RowHint = { kind: 'none' | 'publishing' } | { kind: Step; count: number } | { kind: 'locked'; waitsFor: Group };

/** What one item type needs: its own next step, or the earlier type it waits for before it can be published. */
export function rowHint(counts: Record<Group, Counts>, group: Group): RowHint {
  const c = counts[group];
  if (total(c) === 0) return { kind: 'none' };
  const earlier = GROUPS.slice(0, GROUPS.indexOf(group)).reverse().find((g) => total(counts[g]) > 0);
  if (publishable(c) > 0 && c.draft + c.review === 0 && earlier !== undefined) return { kind: 'locked', waitsFor: earlier };
  if (c.draft > 0) return { kind: 'submit', count: c.draft };
  if (c.review > 0) return { kind: 'approve', count: c.review };
  if (publishable(c) > 0) return { kind: 'publish', count: publishable(c) };
  return { kind: 'publishing' };
}

export type StepState = 'done' | 'now' | 'next';
export type Checklist = Record<'create' | 'import' | 'review' | 'publish', StepState>;

export function checklist(course: Pick<Course, 'state' | 'lessons'>, counts: Record<Group, Counts>): Checklist {
  const sum = (s: PState) => GROUPS.reduce((n, g) => n + counts[g][s], 0);
  const pending = GROUPS.reduce((n, g) => n + total(counts[g]), 0);
  const imported = pending > 0 || (course.lessons.length > 0 && course.state === 'published');
  const reviewing = sum('draft') + sum('review') > 0;
  return {
    create: 'done',
    import: imported ? 'done' : 'now',
    review: !imported ? 'next' : reviewing ? 'now' : 'done',
    publish: !imported || reviewing ? 'next' : pending === 0 && course.state === 'published' ? 'done' : 'now',
  };
}

export interface Cell {
  state: PState | undefined;
  key?: string;
  step?: Step;
  error?: string;
}
export interface LessonRow {
  lessonId: string;
  title: Bilingual;
  chapter: number | undefined;
  cells: Record<Locale, Cell>;
}

/** A lesson version holds one language, so each language has its own cell and shows the newest version of that language; no cell state means nothing waits (live or not started: not reported). */
export function lessonRows(course: Pick<Course, 'lessons' | 'chapters'>, entries: readonly Entry[]): LessonRow[] {
  const byLesson = new Map<string, Entry[]>();
  for (const e of entries) if (e.itemType === 'lesson') byLesson.set(e.itemId, [...(byLesson.get(e.itemId) ?? []), e]);
  return course.lessons.map((l) => {
    const cells: Record<Locale, Cell> = { sv: { state: undefined }, en: { state: undefined } };
    const newest: Partial<Record<Locale, number>> = {};
    for (const e of byLesson.get(l.lessonId) ?? []) {
      const state = stateOf(e);
      const step = stepOf(state);
      for (const loc of e.locales) {
        if (e.version < (newest[loc] ?? 0)) continue;
        newest[loc] = e.version;
        cells[loc] = { state, key: keyOf(e), ...(step === undefined ? {} : { step }), ...(e.publishJob?.error === undefined ? {} : { error: e.publishJob.error }) };
      }
    }
    const chapter = course.chapters.findIndex((c) => c.lessonIds.includes(l.lessonId));
    return { lessonId: l.lessonId, title: l.title, chapter: chapter === -1 ? undefined : chapter + 1, cells };
  });
}

export interface Visibility {
  /** Certain: the course says nothing is live in either language. */
  hidden: boolean;
  /** Lessons per language whose next step is publish (approved or failed), and those publishing now. */
  ready: number;
  publishing: number;
}

export function visibility(course: Pick<Course, 'state'>, entries: readonly Entry[], locale: Locale): Visibility {
  const mine = entries.filter((e) => e.itemType === 'lesson' && e.locales.includes(locale)).map(stateOf);
  return {
    hidden: course.state !== 'published',
    ready: mine.filter((s) => s === 'approved' || s === 'failed').length,
    publishing: mine.filter((s) => s === 'publishing').length,
  };
}

export const failures = (entries: readonly Entry[]) => entries.filter((e) => stateOf(e) === 'failed');

/** The versions that the next action runs, in list order, at most `max`. */
export function actionKeys(entries: readonly Entry[], next: Next, max: number): string[] {
  if (next.kind === 'wait' || next.kind === 'idle' || next.kind === 'unknown') return [];
  return entries
    .filter((e) => stepOf(stateOf(e)) === next.kind && (next.kind !== 'publish' || groupOf(e.itemType) === next.group))
    .slice(0, max)
    .map(keyOf);
}

type PageResult<T> = { ok: true; body: { items: T[]; nextCursor: string | null } } | { ok: false };

/** Reads up to `max` pages. `more` says that a page was left unread, so the counts are at least. */
export async function collectPages<T>(fetchPage: (cursor: string | undefined) => Promise<PageResult<T>>, max: number): Promise<{ items: T[]; more: boolean; failed: boolean }> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < max; i += 1) {
    const page = await fetchPage(cursor);
    if (!page.ok) return { items, more: false, failed: true };
    items.push(...page.body.items);
    if (page.body.nextCursor === null) return { items, more: false, failed: false };
    cursor = page.body.nextCursor;
  }
  return { items, more: true, failed: false };
}
