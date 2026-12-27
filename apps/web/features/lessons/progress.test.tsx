import { LessonBody } from '@qmath/render';
import { Window, type HTMLElement as HappyElement } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { ApiResult } from '../exams/api';
import type { Outline } from './bundles';
import { LessonDoneView } from './lesson-done';
import { lessonMessages } from './messages';
import { countDone, loadCourseCounts, loadDoneLessons, markDone, type DoneLessons, type SaveState } from './progress';

const bundles = vi.hoisted(() => ({ done: undefined as ReadonlySet<string> | undefined, empty: false }));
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
  useBundle: (path: string | undefined) => (path === undefined ? { state: 'loading' } : { state: 'ok', data: path.endsWith('outline.json') ? (bundles.empty ? { ...outline, chapters: [{ ...outline.chapters[0], lessons: [] }] } : outline) : { lessonId: 'L1', version: 1, title: 'Limits', body: '' } }),
}));
vi.mock('./use-progress', () => ({ useProgress: () => [bundles.done, () => undefined] }));
// Every island renders as a marker, so a test sees whether the "Mark as done" button is mounted.
vi.mock('next/dynamic', () => ({ default: () => (props: { onDone?: unknown }) => (props.onDone ? <i>done-island</i> : null) }));
const { Chapters, CourseOutlineView, LessonContents, LessonView } = await import('./views');

const m = lessonMessages('en');
const row = (lessonId: string, status: 'started' | 'completed') => ({ lessonId, status, timeSpentSec: 0, updatedAt: '2026-12-22T10:00:00Z' });
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const refused = (status: number, code = 'X'): ApiResult<never> => ({ ok: false, problem: { status, code } });

afterEach(() => {
  vi.unstubAllGlobals();
  bundles.done = undefined;
  bundles.empty = false;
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

  it('links to the notes, and shows a visitor or a lesson that is not drawn yet no note', () => {
    expect(course()).toContain('href="/en/notes"');
    for (const owner of [undefined, 'A']) expect(renderToStaticMarkup(<LessonView locale="en" courseId="C" lessonId="L1" owner={owner} />)).toBe(lesson());
  });

  it('links to the next lesson across chapters, and to none after the last', () => {
    const at = (lessonId: string) => renderToStaticMarkup(<LessonView locale="en" courseId="C" lessonId={lessonId} />);
    expect(at('L2')).toContain('href="/en/courses/C/lessons/L3">Next: Chain rule</a>');
    expect(at('L3')).not.toContain('Next:');
  });

  it.each(LOCALES)('says that a course has no lessons in this language, with the course list and no practice (%s)', (locale) => {
    const { courseEmpty, otherCourses } = lessonMessages(locale);
    const page = () => renderToStaticMarkup(<CourseOutlineView locale={locale} courseId="C" />);
    expect(page()).toContain(`href="/${locale}/practice/C"`);
    expect(page()).not.toContain(courseEmpty);
    bundles.empty = true;
    expect(page()).toContain(courseEmpty);
    expect(page()).toContain(`href="/${locale}/courses">${otherCourses}</a>`);
    expect(page()).not.toMatch(/\/practice\/|<nav/);
  });

  it('marks the current lesson and survives an empty course', () => {
    const chapters = (o: Outline) => renderToStaticMarkup(<Chapters outline={o} locale="en" courseId="C" done={undefined} current="L2" />);
    expect(chapters(outline).match(/aria-current="page"/g)).toHaveLength(1);
    expect(chapters({ ...outline, chapters: [] })).not.toContain('<li');
  });
});

describe('contents of a lesson', () => {
  const body = (markdown: string, label = m.contents) =>
    renderToStaticMarkup(<LessonBody markdown={markdown} locale="en" contents={(headings) => <LessonContents headings={headings} label={label} />} />);

  it.each(LOCALES)('links to every heading above the text of a longer lesson (%s)', (locale) => {
    const { contents } = lessonMessages(locale);
    const html = body('# Översikt\n\n## Bevis för $x^2$\n\n## Översikt', contents);
    expect(html).toContain(`<nav class="qm-contents" aria-label="${contents}"><details><summary>${contents}</summary>`);
    const [nav = '', text = ''] = html.split('</nav>');
    const linked = [...nav.matchAll(/href="#([^"]+)"/g)].map((a) => a[1]);
    expect(linked).toEqual([...text.matchAll(/<h\d id="([^"]+)"/g)].map((h) => h[1]));
    expect(new Set(linked).size).toBe(3);
    expect(nav).toContain('class="katex"');
  });

  it('leaves a lesson with two headings as it was, but for the IDs', () => {
    const markdown = '# One\n\n# Two';
    const plain = '<div class="qm-lesson-body"><div><h1>One</h1>\n<h1>Two</h1>\n</div></div>';
    expect(body(markdown)).toBe(plain.replace('<h1>One', '<h1 id="h-One">One').replace('<h1>Two', '<h1 id="h-Two">Two'));
    // The CMS preview and the formula sheet.
    expect(renderToStaticMarkup(<LessonBody markdown={markdown} locale="en" />)).toBe(plain);
  });

  describe('in the browser', () => {
    const markdown = 'Intro\n\n# Översikt\n\n# Bevis\n\n# Bevis';
    let window: Window;
    let root: Root;
    let scrolled: string[];
    const show = () => act(async () => root.render(<LessonBody markdown={markdown} locale="en" contents={(headings) => <LessonContents headings={headings} label={m.contents} />} />));
    const open = async (hash: string, width = 1280, prepare: (w: Window) => void = () => undefined) => {
      window = new Window({ url: `https://app.example/en/courses/C/lessons/L1${hash}`, width });
      vi.stubGlobal('window', window);
      vi.stubGlobal('document', window.document);
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      scrolled = [];
      window.HTMLElement.prototype.scrollIntoView = function () {
        scrolled.push(this.id);
      };
      prepare(window);
      const container = window.document.createElement('div');
      window.document.body.appendChild(container);
      root = createRoot(container as unknown as HTMLElement);
      await show();
    };
    afterEach(async () => {
      await act(async () => root.unmount());
      await window.happyDOM.close();
    });

    it.each([
      ['#h-%C3%96versikt', 'h-Översikt'],
      ['#h-Bevis', 'h-Bevis'],
      ['#h-Bevis~2', 'h-Bevis~2'],
      ['#h-Bevis%7E2', 'h-Bevis~2'],
    ])('goes to %s once the text is there, and the focus stays when the page draws again', async (hash, id) => {
      await open(hash);
      const heading = window.document.activeElement;
      expect([heading?.id, scrolled]).toEqual([id, [id]]);
      // Next.js brings an older React than these tests run on: it writes the HTML again when this object is a new one.
      const html = () => {
        const [, props] = Object.entries(heading?.parentElement ?? {}).find(([key]) => key.startsWith('__reactProps')) ?? [];
        return (props as { dangerouslySetInnerHTML?: object } | undefined)?.dangerouslySetInnerHTML;
      };
      const before = html();
      expect(before).toBeDefined();
      await show();
      expect(html()).toBe(before);
      expect(window.document.activeElement).toBe(heading);
      expect(scrolled).toEqual([id]);
    });

    it.each(['', '#', '#gone', '#%', '#qm-content'])('stays at the top for %j, with headings that can take the focus of a later jump', async (hash) => {
      await open(hash);
      expect([scrolled, window.document.activeElement]).toEqual([[], window.document.body]);
      expect(window.document.querySelectorAll('h1[tabindex="-1"]')).toHaveLength(3);
    });

    it('moves the focus back to the link after Back, and to the heading again after Forward', async () => {
      await open('#h-Bevis~2');
      const heading = window.document.activeElement;
      const goTo = (hash: string) => {
        const oldURL = window.location.href;
        window.happyDOM.setURL(`https://app.example/en/courses/C/lessons/L1${hash}`);
        window.dispatchEvent(new window.HashChangeEvent('hashchange', { oldURL }));
        return window.document.activeElement;
      };
      expect(goTo('')?.getAttribute('href')).toBe('#h-Bevis~2');
      expect(goTo('#h-Bevis~2')).toBe(heading);
      expect(goTo('#h-Bevis~2')).toBe(heading);
    });

    it('moves the focus from heading to heading when the browser does not', async () => {
      await open('#h-Bevis');
      const oldURL = window.location.href;
      window.happyDOM.setURL('https://app.example/en/courses/C/lessons/L1#h-%C3%96versikt');
      window.dispatchEvent(new window.HashChangeEvent('hashchange', { oldURL }));
      expect(window.document.activeElement?.id).toBe('h-Översikt');
    });

    it('moves the focus to the folded list when the link in it is hidden', async () => {
      await open('#h-Bevis', 360);
      const link = window.document.querySelector('.qm-contents a[href="#h-Bevis"]') as HappyElement | null;
      // happy-dom lets a hidden link take the focus, a browser does not.
      if (link) link.focus = () => undefined;
      window.happyDOM.setURL('https://app.example/en/courses/C/lessons/L1');
      window.dispatchEvent(new window.HashChangeEvent('hashchange', { oldURL: 'https://app.example/en/courses/C/lessons/L1#h-Bevis' }));
      expect(window.document.activeElement?.tagName).toBe('SUMMARY');
    });

    describe('when a widget above grows late', () => {
      // The text starts 1000 px down the page. Its first block is 100 px high until it grows, each heading 100 px.
      let y: number;
      let first: number;
      let grow: () => void;
      const disconnect = vi.fn();
      const load = async (hash: string, scrollY: number, anchoring = '') => {
        y = scrollY;
        first = 100;
        disconnect.mockClear();
        await open(hash, 1280, (w) => {
          w.document.documentElement.style.setProperty('overflow-anchor', anchoring);
          w.document.body.style.setProperty('overflow-anchor', anchoring);
          w.scrollBy = ((_x: number, by: number) => void (y += by)) as typeof w.scrollBy;
          class Observer {
            constructor(callback: () => void) {
              grow = () => {
                first = 800;
                callback();
              };
            }
            observe() {}
            disconnect = disconnect;
          }
          Object.assign(w, { ResizeObserver: Observer });
          w.HTMLElement.prototype.scrollIntoView = function () {
            y += this.getBoundingClientRect().top;
          };
          w.HTMLElement.prototype.getBoundingClientRect = function () {
            const at = [...(this.parentElement?.children ?? [])].indexOf(this);
            const [top, height] = this.className === 'qm-lesson-body' ? [0, first + 300] : at === 0 ? [0, first] : [first + (at - 1) * 100, 100];
            return new w.DOMRect(0, 1000 + top - y, 100, height);
          };
        });
        y = scrollY;
      };

      it.each<[string, string, number, string, number]>([
        ['holds the heading that the student jumped to', '#h-Bevis', 1200, '', 1900],
        ['holds what a student sees who has scrolled on, without going back to the heading', '#h-%C3%96versikt', 1350, '', 2050],
        ['holds the end of the page', '', 1500, '', 2200],
        ['does not move the text above a loading widget for a focused heading below it', '#h-Bevis', 1050, '', 1050],
        ['leaves a student at the top there', '#h-Bevis', 0, '', 0],
        ['leaves it to a browser that does this itself', '#h-Bevis', 1200, 'auto', 1200],
      ])('%s', async (_name, hash, scrollY, anchoring, expected) => {
        await load(hash, scrollY, anchoring);
        const focus = window.document.activeElement;
        grow();
        grow();
        expect(y).toBe(expected);
        expect(window.document.activeElement).toBe(focus);
      });

      describe.each(['', 'auto'])('Back and Forward (anchoring %j)', (anchoring) => {
        const top = (id: string) => window.document.getElementById(id)?.getBoundingClientRect().top;
        /** `restored`: the browser goes to this old position. Without it, it goes to the heading, as for a link. */
        const go = (from: string, to: string, restored?: number) => {
          window.happyDOM.setURL(`https://app.example/en/courses/C/lessons/L1${to}`);
          y = restored ?? y + (top(to.slice(1)) ?? 0);
          window.dispatchEvent(new window.HashChangeEvent('hashchange', { oldURL: `https://app.example/en/courses/C/lessons/L1${from}` }));
        };

        it('stays at the heading that the browser went to, when the text has grown since', async () => {
          await load('#h-Bevis', 1200, anchoring);
          go('#h-Bevis', '#h-Bevis~2');
          grow();
          go('#h-Bevis~2', '#h-Bevis');
          expect([top('h-Bevis'), y]).toEqual([0, 1900]);
        });

        it('goes to the heading when the browser restores a position from before the text grew', async () => {
          await load('#h-Bevis', 1200, anchoring);
          go('#h-Bevis', '', 0);
          grow();
          expect(y).toBe(0);
          go('', '#h-Bevis', 1200);
          expect([top('h-Bevis'), y]).toEqual([0, 1900]);
        });

        it('keeps the restored position of a student who had read on, when the text is as it was', async () => {
          await load('#h-Bevis', 1200, anchoring);
          go('#h-Bevis', '', 0);
          go('', '#h-Bevis', 1350);
          expect(y).toBe(1350);
        });

        it('stays at the heading of a link in the text to a part from before the text grew', async () => {
          await load('#h-Bevis', 1200, anchoring);
          go('#h-Bevis', '', 1400);
          grow();
          go('', '#h-Bevis');
          expect([top('h-Bevis'), y]).toEqual([0, 1900]);
        });
      });

      it('stops when the student leaves the lesson', async () => {
        await load('#h-Bevis', 1200);
        await act(async () => root.render(null));
        expect(disconnect).toHaveBeenCalledOnce();
      });
    });

    it.each([[1280, true], [360, false]])('at %i px wide the contents are open: %s', async (width, expected) => {
      await open('', width);
      expect(window.document.querySelector('details')?.hasAttribute('open')).toBe(expected);
    });
  });
});
