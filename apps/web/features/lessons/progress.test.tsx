import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../exams/api';
import type { Outline } from './bundles';
import { LessonDoneView } from './lesson-done';
import { lessonMessages } from './messages';
import { countDone, loadCourseCounts, loadDoneLessons, markDone, type DoneLessons, type SaveState } from './progress';

const bundles = vi.hoisted(() => ({ done: undefined as ReadonlySet<string> | undefined }));
const lessonIn = (lessonId: string, title: string) => ({ lessonId, title, premium: false, bundlePath: `/content/v1/en/${lessonId}.json` });
const outline: Outline = {
  courseId: 'C',
  title: 'Calculus',
  chapters: [
    { chapterId: 'K1', title: 'Basics', lessons: [lessonIn('L1', 'Limits'), lessonIn('L2', 'Continuity')] },
    { chapterId: 'K2', title: 'Derivatives', lessons: [lessonIn('L3', 'Chain rule')] },
  ],
};
vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L1' }));
vi.mock('./use-bundle', () => ({
  useBundle: (path: string | undefined) => (path === undefined ? { state: 'loading' } : { state: 'ok', data: path.endsWith('outline.json') ? outline : { lessonId: 'L1', version: 1, title: 'Limits', body: '' } }),
}));
vi.mock('./use-progress', () => ({ useProgress: () => [bundles.done, () => undefined] }));
// Every island renders as a marker, so a test sees whether the "Mark as done" button is mounted.
vi.mock('next/dynamic', () => ({ default: () => (props: { onDone?: unknown }) => (props.onDone ? <i>done-island</i> : null) }));
const { Chapters, CourseOutlineView, LessonView } = await import('./views');

const m = lessonMessages('en');
const row = (lessonId: string, status: 'started' | 'completed') => ({ lessonId, status, timeSpentSec: 0, updatedAt: '2026-12-22T10:00:00Z' });
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const refused = (status: number, code = 'X'): ApiResult<never> => ({ ok: false, problem: { status, code } });

afterEach(() => {
  vi.unstubAllGlobals();
  bundles.done = undefined;
});

describe('markDone', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const run = async (responses: (Response | Error)[]) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      const next = responses.shift();
      if (next === undefined || next instanceof Error) throw next ?? new Error('unexpected fetch');
      return next;
    });
    vi.stubGlobal('fetch', fetchImpl);
    const states: SaveState[] = [];
    const onDone = vi.fn();
    const press = async () => {
      const pressed = markDone('L1', 95, (s) => void states.push(s), onDone);
      await vi.runAllTimersAsync();
      await pressed;
    };
    await press();
    return { fetchImpl, states, onDone, press };
  };

  it('puts status completed and the study time to the lesson route', async () => {
    const { fetchImpl, states, onDone } = await run([Response.json(row('L1', 'completed'))]);
    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect([path, init?.method, init?.body]).toEqual(['/api/content/v1/progress/lessons/L1', 'PUT', '{"status":"completed","timeSpentSec":95}']);
    expect(init?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(states).toEqual(['saving', 'saved']);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('gets over a short failure by itself', async () => {
    const { states, fetchImpl } = await run([new TypeError('offline'), Response.json({}, { status: 502 }), Response.json(row('L1', 'completed'))]);
    expect(states).toEqual(['saving', 'saved']);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['maintenance', [Response.json({ code: 'MAINTENANCE' }, { status: 503 })], { status: 503, code: 'MAINTENANCE' }],
    ['a lasting network failure', [new TypeError('offline'), new TypeError('offline'), new TypeError('offline')], { status: 0 }],
  ])('can be pressed again after %s, with nothing queued while the student is unknown', async (_name, failures, problem) => {
    const { states, onDone, press } = await run([...failures, new TypeError('offline'), Response.json(row('L1', 'completed'))]);
    expect(states).toEqual(['saving', problem]);
    expect(onDone).not.toHaveBeenCalled();
    await press();
    expect(states.slice(2)).toEqual(['saving', 'saved']);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it.each<[string, (seen: () => void) => Promise<unknown>]>([
    ['a course', (seen) => loadDoneLessons('C', async () => (seen(), ok({ courseId: 'C', lessons: [] })))],
    ['the course list', (seen) => loadCourseCounts('en', async () => (seen(), ok({ items: [] })))],
  ])('keeps a lesson on this device during maintenance, and sends it before the progress of %s is read', async (_name, load) => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    const { states, onDone, fetchImpl } = await run([Response.json({ code: 'MAINTENANCE' }, { status: 503 }), Response.json({ userId: 'ME' }), Response.json({ userId: 'ME' }), Response.json(row('L1', 'completed'))]);
    expect(states).toEqual(['saving', { status: 503, code: 'MAINTENANCE', queued: true }]);
    expect(onDone).not.toHaveBeenCalled();
    await load(() => expect(store.size).toBe(0));
    expect(fetchImpl.mock.calls.at(-1)?.[1]?.body).toBe('{"status":"completed","timeSpentSec":95}');
  });

  it('forgets the kept lesson once a second press saves it', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    const { press } = await run([Response.json({ code: 'MAINTENANCE' }, { status: 503 }), Response.json({ userId: 'ME' }), Response.json(row('L1', 'completed'))]);
    expect(store.size).toBe(1);
    await press();
    expect(store.size).toBe(0);
  });

  it('says so when the session has ended', async () => {
    const { states, onDone } = await run([Response.json({}, { status: 401 })]);
    expect(states).toEqual(['saving', { status: 401 }]);
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('LessonDoneView', () => {
  const view = (done: boolean, state: SaveState) => renderToStaticMarkup(<LessonDoneView done={done} state={state} counts={{ done: 1, total: 3 }} locale="en" onMark={() => undefined} />);

  it('turns into a done state and announces it', () => {
    expect(view(false, 'idle')).toContain('aria-disabled="false">Mark as done</button><p role="status"></p>');
    expect(view(true, 'saved')).toMatch(/aria-disabled="true">.*Lesson done<\/button><p role="status">Saved\. 1 of 3 lessons done\.<\/p>/);
  });

  it('keeps the button after a failed save, with a message', () => {
    const html = view(false, { status: 0 });
    expect(html).toContain('aria-disabled="false">Mark as done');
    expect(html).toContain(m.saveFailed);
  });

  it('says that a queued lesson waits on this device, and can still be pressed', () => {
    const html = view(false, { status: 502, queued: true });
    expect(html).toContain('aria-disabled="false">Mark as done');
    expect(html).toContain(`${m.saveLater} ${m.saveKept}`);
    expect(view(false, { status: 503, code: 'MAINTENANCE', message: { en: 'Back at noon.', sv: 'Åter kl. 12.' }, queued: true })).toContain(`Back at noon. ${m.saveKept}`);
  });

  it('shows the maintenance message, the admin one first, and a way back after the session ended', () => {
    expect(view(false, { status: 503, code: 'MAINTENANCE' })).toContain(m.saveMaintenance);
    expect(view(false, { status: 503, code: 'MAINTENANCE', message: { en: 'Back at noon.', sv: 'Åter kl. 12.' } })).toContain('Back at noon.');
    expect(view(false, { status: 401 })).toContain('href="/en/sign-in?next=%2Fen%2Fcourses%2FC%2Flessons%2FL1"');
  });
});

describe('loading progress', () => {
  it('keeps only completed lessons', async () => {
    expect(await loadDoneLessons('C', async () => ok({ courseId: 'C', lessons: [row('L1', 'completed'), row('L2', 'started')] }))).toEqual(new Set(['L1']));
  });

  it.each([
    ['signed out', refused(401)],
    ['content in maintenance', refused(503, 'MAINTENANCE')],
    ['an unexpected body', ok({}) as unknown as ApiResult<never>],
  ])('is undefined when %s', async (_name, result) => {
    expect(await loadDoneLessons('C', async () => result)).toBeUndefined();
    expect(await loadCourseCounts('en', async () => result)).toBeUndefined();
  });

  it('reads the counts per course', async () => {
    const items = [
      { courseId: 'A', lessonsCompleted: 1, lessonsTotal: 6 },
      { courseId: 'B', lessonsCompleted: 2, lessonsTotal: 2 },
    ];
    expect(await loadCourseCounts('en', async () => ok({ items }))).toEqual(new Map([['A', { done: 1, total: 6 }], ['B', { done: 2, total: 2 }]]));
  });
});

describe('countDone', () => {
  it.each<[string, Outline, DoneLessons, { done: number; total: number }]>([
    ['nothing done', outline, new Set(), { done: 0, total: 3 }],
    ['lessons across chapters', outline, new Set(['L1', 'L3']), { done: 2, total: 3 }],
    ['a lesson no longer in the outline', outline, new Set(['L1', 'GONE']), { done: 1, total: 3 }],
    ['a course without lessons', { ...outline, chapters: [] }, new Set(['L1']), { done: 0, total: 0 }],
  ])('counts %s', (_name, o, done, expected) => {
    expect(countDone(o, done)).toEqual(expected);
  });
});

describe('progress in the pages', () => {
  const lesson = () => renderToStaticMarkup(<LessonView locale="en" courseId="C" lessonId="L1" />);
  const course = () => renderToStaticMarkup(<CourseOutlineView locale="en" courseId="C" />);

  it('shows the lesson and the outline but no progress while it is unknown (signed out, loading or down)', () => {
    for (const html of [lesson(), course()]) {
      expect(html).toContain('href="/en/courses/C/lessons/L3"');
      expect(html).toContain('3 lessons');
      expect(html).not.toMatch(/done-island|<progress|lessons done|qm-mark-open/);
    }
    expect(lesson()).toContain('<h1>Limits</h1>');
  });

  it('shows the button, the ticks and the count once progress is known', () => {
    bundles.done = new Set(['L2']);
    expect(lesson()).toContain('done-island');
    for (const html of [lesson(), course()]) {
      expect(html).toContain('1 of 3 lessons done');
      expect(html.match(/qm-lesson-state/g)).toHaveLength(1);
    }
  });

  it('links to the next lesson across chapters, and to none after the last', () => {
    const at = (lessonId: string) => renderToStaticMarkup(<LessonView locale="en" courseId="C" lessonId={lessonId} />);
    expect(at('L2')).toContain('href="/en/courses/C/lessons/L3">Next: Chain rule</a>');
    expect(at('L3')).not.toContain('Next:');
  });

  it('marks the current lesson and survives an empty course', () => {
    const chapters = (o: Outline) => renderToStaticMarkup(<Chapters outline={o} locale="en" courseId="C" done={undefined} current="L2" />);
    expect(chapters(outline).match(/aria-current="page"/g)).toHaveLength(1);
    expect(chapters({ ...outline, chapters: [] })).not.toContain('<li');
  });
});
