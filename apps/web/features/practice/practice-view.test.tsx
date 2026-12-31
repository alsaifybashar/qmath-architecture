// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Page from '../../app/[locale]/(app)/practice/[courseId]/[[...topic]]/page';
import { LOCALES } from '../../i18n/config';
import { practiceMessages } from './messages';
import { PracticeTop, PracticeView } from './practice-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/practice/C/T', notFound: vi.fn() }));
vi.mock('./student-id', () => ({ studentId: async () => 'U' }));

const m = practiceMessages('en');
let root: Root;
const hrefs = async (catalog: () => Response) => {
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('catalog.json') ? catalog() : Response.json({ itemIds: [], unattemptedCount: 0 })));
  await act(async () => root.render(<PracticeView locale="en" owner="U" courseId="C" topicId="T" />));
  await vi.waitFor(() => expect(document.body.textContent).toContain(m.nothingNew));
  return [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('the lessons of the topic', () => {
  const lesson = (lessonId: string, topics = ['Limits'], rest = {}) => ({ lessonId, courseId: 'C', title: `About ${lessonId}`, premium: false, topics, headings: [], ...rest });
  const catalog = { courses: [{ courseId: 'C', title: 'Calculus', topics: [{ topicId: 'T', title: 'Limits' }] }] };
  let search: () => Promise<Response>;
  let searches: number;
  const show = async (exerciseIds: string[], unattemptedCount: number, topicId: string | undefined = 'T') => {
    searches = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('catalog.json')) return Response.json(catalog);
      if (url.endsWith('search.json')) return (searches++, search());
      if (url.includes('/practice-sets')) return Response.json({ itemIds: exerciseIds, unattemptedCount });
      return Response.json({ items: exerciseIds.map((exerciseId) => ({ exerciseId, type: 'numeric', stem: 'Stem' })) });
    });
    await act(async () => root.render(<PracticeView locale="en" owner="U" courseId="C" topicId={topicId} />));
    await vi.waitFor(() => expect(document.body.textContent).toContain(exerciseIds.length > 0 ? m.newSet : m.nothingNew));
    await act(async () => {});
  };
  const links = () => [...document.querySelectorAll('a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`);
  beforeEach(() => localStorage.clear());

  it('are linked below everything to press, at most three, and loaded once', async () => {
    search = async () => Response.json({ lessons: [1, 2, 3, 4, 5].map((n) => lesson(`L${n}`)) });
    await show(['A'], 1);
    const last = [...document.querySelectorAll('button')].at(-1) as Element;
    expect(last.compareDocumentPosition(document.querySelector('a') as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(links()).toEqual(['L1', 'L2', 'L3'].map((id) => `About ${id} /en/courses/C/lessons/${id}`));
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === m.newSet)?.click());
    await vi.waitFor(() => expect(links()).toHaveLength(3));
    expect(searches).toBe(1);
  });

  it.each([[['A']], [[]]])('takes the place of the course when nothing is new, with %j to repeat, and keeps the focus', async (exerciseIds) => {
    let arrive = (_: Response) => {};
    search = () => new Promise((resolve) => (arrive = resolve));
    await show(exerciseIds, 0);
    const link = document.querySelector('a');
    link?.focus();
    expect(links()[0]).toBe(`${m.toCourse} /en/courses/C`);
    await act(async () => arrive(Response.json({ lessons: [lesson('L1'), lesson('L2')] })));
    await vi.waitFor(() => expect(links()[0]).toBe(`${m.toLesson} /en/courses/C/lessons/L1`));
    expect(document.activeElement).toBe(link);
    expect(link?.closest('[role=status], [aria-live]')).toBeNull();
  });

  it.each([
    ['fails', async () => new Response(null, { status: 500 })],
    ['cannot be reached', async () => Promise.reject(new Error('offline'))],
    ['does not know the topic', async () => Response.json({ lessons: [lesson('L1', ['Limits at infinity']), lesson('L2', ['Limits'], { courseId: 'D' })] })],
    ['is malformed', async () => Response.json({ lessons: [{}] })],
  ])('are left out when the search file %s', async (_, answer) => {
    search = answer;
    await show(['A'], 1);
    expect(searches).toBe(1);
    expect(links()).toEqual([]);
    expect(document.body.textContent).not.toContain(m.readAbout);
    localStorage.clear();
    await act(async () => root.render(null));
    await show(['A'], 0);
    expect(links()[0]).toBe(`${m.toCourse} /en/courses/C`);
  });

  it('are not looked for when the whole course is practised', async () => {
    await act(async () => root.render(null));
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('search.json')) searches++;
      return Response.json(url.endsWith('catalog.json') ? catalog : { itemIds: [], unattemptedCount: 0 });
    });
    searches = 0;
    await act(async () => root.render(<PracticeView locale="en" owner="U" courseId="C" topicId={undefined} />));
    await vi.waitFor(() => expect(document.body.textContent).toContain(m.nothingNew));
    expect(searches).toBe(0);
  });
});

it.each([
  ['lists the course', () => Response.json({ courses: [{ courseId: 'C', title: 'Calculus' }] }), ['/en/courses/C', '/en/practice/C']],
  ['does not list it', () => Response.json({ courses: [{ courseId: 'D', title: 'Algebra' }] }), ['/en/courses']],
  ['cannot be loaded', () => new Response(null, { status: 503 }), ['/en/courses/C', '/en/practice/C']],
])('an empty practice page leads somewhere when the catalogue %s', async (_, catalog, expected) => {
  expect(await hrefs(catalog)).toEqual(expected);
});

it.each(LOCALES)('leads back to its course from above the heading (%s)', async (locale) => {
  const { title, backToCourse } = practiceMessages(locale);
  const page = renderToStaticMarkup(await Page({ params: Promise.resolve({ locale, courseId: 'C' }) }));
  expect(page).toContain(`<a href="/${locale}/courses/C">${backToCourse}</a></p><h1>${title}</h1>`);
});

it('leads back to the course list from a course that is not listed', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ courses: [{ courseId: 'OTHER', title: 'Other' }] }));
  await act(async () => root.render(<PracticeTop locale="en" courseId="C" />));
  await vi.waitFor(() => expect(document.querySelector('.qm-back a')?.getAttribute('href')).toBe('/en/courses'));
  expect(document.querySelector('.qm-back a')?.textContent).toBe(m.backToCourses);
});
