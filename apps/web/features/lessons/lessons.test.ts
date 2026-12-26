import { LessonBody } from '@qmath/render';
import { Window } from 'happy-dom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { contextFrom } from '../tutor/api';
import { ACCESS_PATH, catalogPath, findLesson, isCatalog, isLesson, isOutline, loadBundle, outlinePath, tutorHref, type Outline } from './bundles';
import { lessonMessages } from './messages';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const LESSON = { lessonId: '01JLESSON0000000000000000A', courseId: '01JCOURSE0000000000000000A', version: 1, title: 'Limits', body: '$x$' };
const PREMIUM = '/content/v1/premium/sv/courses/C/abc/L.json';

function fakeFetch(...responses: (Response | Error)[]) {
  const fn = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return next;
  });
  return fn;
}

describe('loadBundle', () => {
  it('returns a valid bundle', async () => {
    expect(await loadBundle('/content/v1/en/x.json', isLesson, fakeFetch(json(LESSON)))).toEqual({ state: 'ok', data: LESSON });
  });

  it.each([
    ['a malformed body', json({ title: 1 })],
    ['a server error', json({}, 503)],
    ['a network failure', new TypeError('offline')],
    ['a non-JSON body', new Response('<html>', { status: 200 })],
  ])('reports an error for %s and never throws', async (_name, response) => {
    expect(await loadBundle('/content/v1/en/x.json', isLesson, fakeFetch(response))).toEqual({ state: 'error' });
  });

  it('says so when the file does not exist', async () => {
    expect(await loadBundle('/content/v1/en/x.json', isLesson, fakeFetch(json({}, 404)))).toEqual({ state: 'error', missing: true });
  });

  it('refuses a path outside the static bundles without fetching', async () => {
    const fetchImpl = fakeFetch();
    expect(await loadBundle('https://evil.example/x.json', isLesson, fetchImpl)).toEqual({ state: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never asks for access on a free bundle', async () => {
    const fetchImpl = fakeFetch(json({}, 403));
    expect(await loadBundle('/content/v1/en/x.json', isLesson, fetchImpl)).toEqual({ state: 'error' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gets the entitlement cookie and retries a refused premium bundle once', async () => {
    const fetchImpl = fakeFetch(json({}, 403), new Response(null, { status: 204 }), json(LESSON));
    expect(await loadBundle(PREMIUM, isLesson, fetchImpl)).toEqual({ state: 'ok', data: LESSON });
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([PREMIUM, ACCESS_PATH, PREMIUM]);
  });

  it('shows the premium state when the content module refuses access', async () => {
    expect(await loadBundle(PREMIUM, isLesson, fakeFetch(json({}, 401), json({ code: 'TIER_REQUIRED' }, 403)))).toEqual({ state: 'premium' });
  });

  it('shows the premium state for a 403 with the cookie, as the access route answers 204 for the free tier too', async () => {
    expect(await loadBundle(PREMIUM, isLesson, fakeFetch(json({}, 401), new Response(null, { status: 204 }), json({ code: 'TIER_REQUIRED' }, 403)))).toEqual({ state: 'premium' });
  });

  it.each([401, 503])('reports an error, not a missing tier, for a %i after the access call', async (status) => {
    expect(await loadBundle(PREMIUM, isLesson, fakeFetch(json({}, 401), new Response(null, { status: 204 }), json({}, status)))).toEqual({ state: 'error' });
  });

  it('reports an error when the access route is down', async () => {
    expect(await loadBundle(PREMIUM, isLesson, fakeFetch(json({}, 403), json({ code: 'MAINTENANCE' }, 503)))).toEqual({ state: 'error' });
  });
});

describe('bundle guards', () => {
  const outline: Outline = {
    courseId: 'C',
    title: 'Calculus',
    chapters: [{ chapterId: 'K', title: 'Limits', lessons: [{ lessonId: 'L', title: 'Intro', premium: false, bundlePath: '/content/v1/en/courses/C/h/L.json' }] }],
  };

  it('accepts the publisher shapes and refuses others', () => {
    expect(isCatalog({ locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false }] })).toBe(true);
    expect(isCatalog({ courses: [{ courseId: 1 }] })).toBe(false);
    expect(isOutline(outline)).toBe(true);
    expect(isOutline({ ...outline, chapters: [{ chapterId: 'K', title: 'x', lessons: [{}] }] })).toBe(false);
    expect(isLesson({ ...LESSON, widgets: 'x' })).toBe(false);
    expect(isLesson(null)).toBe(false);
  });

  it('finds a lesson and its bundle path in the outline', () => {
    expect(findLesson(outline, 'L')?.bundlePath).toBe('/content/v1/en/courses/C/h/L.json');
    expect(findLesson(outline, 'nope')).toBeUndefined();
  });

  it('builds the static paths of README §5.2', () => {
    expect(catalogPath('sv')).toBe('/content/v1/sv/catalog.json');
    expect(outlinePath('en', '01JC')).toBe('/content/v1/en/courses/01JC/outline.json');
  });
});

describe('tutor link', () => {
  it('opens the tutor page on this lesson and version', () => {
    const url = new URL(tutorHref('sv', LESSON.lessonId, 3), 'https://app.example');
    expect(url.pathname).toBe('/sv/tutor');
    expect(contextFrom(Object.fromEntries(url.searchParams))).toEqual({ contextType: 'lesson', contextId: LESSON.lessonId, lessonVersion: 3 });
  });
});

describe('lesson messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map((l) => lessonMessages(l));
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    for (const value of Object.values(sv ?? {})) expect(typeof value === 'function' ? value(1 as never, 2) : value).toMatch(/\S/);
  });
});

describe('a question inside a lesson', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['sv', 'Visa svaret'],
    ['en', 'Show the answer'],
  ] as const)('keeps its answer open when the page draws again (%s)', async (locale, label) => {
    const window = new Window();
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', window.document);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = window.document.createElement('div');
    const root = createRoot(container as unknown as HTMLElement);
    // As the lesson page does it: a new list of widgets and a new function each time.
    const show = () => act(async () => root.render(createElement(LessonBody, { markdown: ':::question Why?\nBecause.\n:::', widgets: [], locale, contents: () => null })));
    await show();
    const answer = container.querySelector('details');
    expect([answer?.open, answer?.querySelector('summary')?.textContent]).toEqual([false, label]);
    answer?.setAttribute('open', '');
    // Next.js brings an older React than these tests run on: it writes the HTML again when this object is a new one.
    const html = () => {
      const [, props] = Object.entries(container.querySelector('.qm-lesson-body > div') ?? {}).find(([key]) => key.startsWith('__reactProps')) ?? [];
      return (props as { dangerouslySetInnerHTML?: object } | undefined)?.dangerouslySetInnerHTML;
    };
    const before = html();
    expect(before).toBeDefined();
    await show();
    expect(html()).toBe(before);
    expect(container.querySelector('details')).toBe(answer);
    expect(answer?.open).toBe(true);
    await act(async () => root.unmount());
    await window.happyDOM.close();
  });
});
