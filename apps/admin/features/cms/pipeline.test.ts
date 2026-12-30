import { describe, expect, it } from 'vitest';
import { actionKeys, checklist, collectPages, countByGroup, failures, groupOf, lessonRows, nextAction, rowHint, stateOf, visibility, type Entry } from './pipeline';

const id = (n: number) => `01JTESTPIPE${String(n).padStart(15, '0')}`;
const entry = (n: number, over: Partial<Entry> = {}): Entry => ({ itemId: id(n), itemType: 'lesson', locales: ['sv'], state: 'approved', version: 1, ...over });
const job = (status: 'queued' | 'running' | 'succeeded' | 'failed', error?: string) => ({ version: 1, status, ...(error === undefined ? {} : { error }) });

describe('stateOf', () => {
  it('splits an approved version by its latest publish, and drops what is past the pipeline', () => {
    expect(stateOf(entry(1))).toBe('approved');
    expect(stateOf(entry(1, { publishJob: job('queued') }))).toBe('publishing');
    expect(stateOf(entry(1, { publishJob: job('running') }))).toBe('publishing');
    expect(stateOf(entry(1, { publishJob: job('failed', 'PUBLISH_ERROR') }))).toBe('failed');
    expect(stateOf(entry(1, { publishJob: job('succeeded') }))).toBe('approved');
    expect(stateOf(entry(1, { state: 'draft' }))).toBe('draft');
    expect(stateOf(entry(1, { state: 'review' }))).toBe('review');
    expect(stateOf(entry(1, { state: 'published' }))).toBeUndefined();
  });
});

describe('countByGroup', () => {
  it('counts versions per item type and state, with a visualisation under exercises', () => {
    const c = countByGroup([entry(1), entry(2, { state: 'draft' }), entry(3, { itemType: 'exercise' }), entry(4, { itemType: 'visualization', state: 'review' }), entry(5, { state: 'published' })]);
    expect(c.lesson).toEqual({ draft: 1, review: 0, approved: 1, publishing: 0, failed: 0 });
    expect(c.exercise).toMatchObject({ approved: 1, review: 1 });
    expect(groupOf('visualization')).toBe('exercise');
  });
});

describe('nextAction', () => {
  const next = (...es: Entry[]) => nextAction(countByGroup(es));
  it('submits, then approves, then publishes the first type that has something to publish', () => {
    expect(next(entry(1, { state: 'draft' }), entry(2, { state: 'review' }), entry(3))).toEqual({ kind: 'submit', count: 1 });
    expect(next(entry(2, { state: 'review' }), entry(3))).toEqual({ kind: 'approve', count: 1 });
    expect(next(entry(1, { itemType: 'examTemplate' }), entry(2), entry(3))).toEqual({ kind: 'publish', group: 'lesson', count: 2 });
  });
  it('counts a failed version as one to publish again, and waits for earlier publishes that are running before the next type', () => {
    expect(next(entry(1, { publishJob: job('failed', 'X') }), entry(2))).toEqual({ kind: 'publish', group: 'lesson', count: 2 });
    expect(next(entry(1, { publishJob: job('running') }), entry(2, { itemType: 'exercise' }))).toEqual({ kind: 'wait', count: 1 });
    expect(next(entry(1, { publishJob: job('queued') }))).toEqual({ kind: 'wait', count: 1 });
  });
  it('is idle with nothing waiting', () => {
    expect(next()).toEqual({ kind: 'idle' });
  });
  describe('when the review list was cut short', () => {
    const capped = (...es: Entry[]) => nextAction(countByGroup(es), true);
    it('says at least for counts, and for publishes of the first type', () => {
      expect(capped(entry(1, { state: 'draft' }))).toEqual({ kind: 'submit', count: 1, atLeast: true });
      expect(capped(entry(1, { state: 'review' }))).toEqual({ kind: 'approve', count: 1, atLeast: true });
      expect(capped(entry(1))).toEqual({ kind: 'publish', group: 'lesson', count: 1, atLeast: true });
      expect(capped(entry(1, { publishJob: job('queued') }))).toEqual({ kind: 'wait', count: 1, atLeast: true });
    });
    it('does not skip ahead to a later type, and does not call an unread list idle', () => {
      expect(capped(entry(1, { itemType: 'exercise' }))).toEqual({ kind: 'unknown' });
      expect(capped(entry(1, { itemType: 'examTemplate', publishJob: job('failed', 'X') }))).toEqual({ kind: 'unknown' });
      expect(capped()).toEqual({ kind: 'unknown' });
      expect(actionKeys([entry(1, { itemType: 'exercise' })], { kind: 'unknown' }, 40)).toEqual([]);
    });
  });
});

describe('rowHint', () => {
  it('names the earlier type that a publish waits for, but still offers submit and approve', () => {
    const c = countByGroup([entry(1), entry(2, { itemType: 'exercise' }), entry(3, { itemType: 'examQuestion' }), entry(4, { itemType: 'examTemplate', state: 'draft' })]);
    expect(rowHint(c, 'lesson')).toEqual({ kind: 'publish', count: 1 });
    expect(rowHint(c, 'exercise')).toEqual({ kind: 'locked', waitsFor: 'lesson' });
    expect(rowHint(c, 'examQuestion')).toEqual({ kind: 'locked', waitsFor: 'exercise' });
    expect(rowHint(c, 'examTemplate')).toEqual({ kind: 'submit', count: 1 });
    expect(rowHint(countByGroup([]), 'lesson')).toEqual({ kind: 'none' });
    expect(rowHint(countByGroup([entry(1, { publishJob: job('queued') })]), 'lesson')).toEqual({ kind: 'publishing' });
  });
});

describe('checklist', () => {
  const course = (lessons: number, state: 'draft' | 'published') => ({ state, lessons: Array.from({ length: lessons }, (_, i) => ({ lessonId: id(i), title: { en: '', sv: '' } })) });
  it('marks one current step', () => {
    expect(checklist(course(0, 'draft'), countByGroup([]))).toEqual({ create: 'done', import: 'now', review: 'next', publish: 'next' });
    expect(checklist(course(1, 'draft'), countByGroup([entry(1, { state: 'draft' })]))).toEqual({ create: 'done', import: 'done', review: 'now', publish: 'next' });
    expect(checklist(course(1, 'draft'), countByGroup([entry(1)]))).toEqual({ create: 'done', import: 'done', review: 'done', publish: 'now' });
    expect(checklist(course(1, 'published'), countByGroup([]))).toEqual({ create: 'done', import: 'done', review: 'done', publish: 'done' });
  });
  it('asks for an import, not a publish, for a draft course whose lessons have no versions', () => {
    expect(checklist(course(2, 'draft'), countByGroup([]))).toEqual({ create: 'done', import: 'now', review: 'next', publish: 'next' });
    expect(nextAction(countByGroup([]))).toEqual({ kind: 'idle' });
  });
});

describe('lessonRows', () => {
  it('gives each lesson a cell per language, the chapter number, and the error of a failed publish', () => {
    const rows = lessonRows(
      { lessons: [{ lessonId: id(1), title: { en: 'A', sv: 'B' } }, { lessonId: id(2), title: { en: 'C', sv: 'D' } }], chapters: [{ title: { en: 'x', sv: 'y' }, lessonIds: [id(2)] }] },
      [entry(1, { locales: ['en'], publishJob: job('failed', 'PUBLISH_ERROR') }), entry(1, { locales: ['sv'], state: 'draft', version: 2 }), entry(9, { itemType: 'exercise' })],
    );
    expect(rows[0]?.cells.en).toEqual({ state: 'failed', key: `${id(1)}.1`, step: 'publish', error: 'PUBLISH_ERROR' });
    expect(rows[0]?.cells.sv).toEqual({ state: 'draft', key: `${id(1)}.2`, step: 'submit' });
    expect(rows[1]?.cells).toEqual({ sv: { state: undefined }, en: { state: undefined } });
    expect([rows[0]?.chapter, rows[1]?.chapter]).toEqual([undefined, 1]);
  });
  it('shows the newest version of a language, whatever the list order', () => {
    const course = { lessons: [{ lessonId: id(1), title: { en: '', sv: '' } }], chapters: [] };
    const v1 = entry(1, { version: 1 });
    const v2 = entry(1, { version: 2, state: 'draft' });
    for (const es of [[v1, v2], [v2, v1]]) expect(lessonRows(course, es)[0]?.cells.sv).toEqual({ state: 'draft', key: `${id(1)}.2`, step: 'submit' });
  });
  it('gives a publishing version no step', () => {
    const rows = lessonRows({ lessons: [{ lessonId: id(1), title: { en: '', sv: '' } }], chapters: [] }, [entry(1, { publishJob: job('running') })]);
    expect(rows[0]?.cells.sv).toEqual({ state: 'publishing', key: `${id(1)}.1` });
  });
});

describe('visibility, failures and actionKeys', () => {
  const es = [entry(1, { locales: ['en'] }), entry(2, { locales: ['en'], publishJob: job('failed', 'E') }), entry(3, { locales: ['sv'], publishJob: job('queued') }), entry(4, { itemType: 'exercise', locales: ['en'] })];
  it('says hidden only when the course has nothing live, and counts lessons per language', () => {
    expect(visibility({ state: 'draft' }, es, 'en')).toEqual({ hidden: true, ready: 2, publishing: 0 });
    expect(visibility({ state: 'published' }, es, 'sv')).toEqual({ hidden: false, ready: 0, publishing: 1 });
  });
  it('lists failed versions', () => {
    expect(failures(es).map((e) => e.itemId)).toEqual([id(2)]);
  });
  it('runs the next action for its own type only, up to the limit', () => {
    const c = countByGroup(es);
    expect(actionKeys(es, nextAction(c), 40)).toEqual([`${id(1)}.1`, `${id(2)}.1`]);
    expect(actionKeys(es, nextAction(c), 1)).toEqual([`${id(1)}.1`]);
    expect(actionKeys(es, { kind: 'wait', count: 1 }, 40)).toEqual([]);
  });
});

describe('collectPages', () => {
  const pages = (n: number) => async (cursor: string | undefined) => {
    const i = cursor === undefined ? 0 : Number(cursor);
    return { ok: true as const, body: { items: [i], nextCursor: i + 1 < n ? String(i + 1) : null } };
  };
  it('reads every page, or stops at the limit and says more is left', async () => {
    expect(await collectPages(pages(3), 5)).toEqual({ items: [0, 1, 2], more: false, failed: false });
    expect(await collectPages(pages(9), 2)).toEqual({ items: [0, 1], more: true, failed: false });
  });
  it('keeps what it has and reports a failed page', async () => {
    const flaky = async (cursor: string | undefined) => (cursor === undefined ? { ok: true as const, body: { items: [1], nextCursor: 'x' } } : { ok: false as const });
    expect(await collectPages(flaky, 5)).toEqual({ items: [1], more: false, failed: true });
  });
});
