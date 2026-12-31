// @vitest-environment happy-dom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '../../app/[locale]/(app)/mistakes/page';
import { LOCALES } from '../../i18n/config';
import { exerciseMessages } from '../exercises/messages';
import { practiceMessages } from '../practice/messages';
import { mistakesMessages } from './messages';
import { MistakesView } from './mistakes-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/mistakes', notFound: vi.fn() }));
vi.mock('../practice/student-id', () => ({ studentId: async () => 'U' }));

const m = mistakesMessages('en');
const e = exerciseMessages('en');
const mistake = (id: string, topicId: string, more: object = {}) => ({
  attemptId: `A${id}`, exerciseId: id, status: 'GRADED', correct: false, score: 0, maxScore: 1, feedback: 'Old feedback', solution: 'Old solution', topicIds: [topicId], submittedAt: '2026-12-26T12:00:00Z', ...more,
});

let root: Root;
/** The pages of the list; the cursor is the index of the next one. */
let pages: ReturnType<typeof mistake>[][];
/** Exercises that content does not serve. */
let offline: string[];
let random: string[];
let down: string[];
let sent: { answer: unknown; draw?: string }[];
let asked: string[];

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const open = async (view = <MistakesView locale="en" owner="U" />) => {
  await act(async () => root.render(view));
  for (let i = 0; i < 3; i++) await flush();
};
const text = () => document.body.textContent ?? '';
const stems = () => [...document.querySelectorAll('.qm-exercise-text')].map((x) => x.textContent?.trim());
const headings = () => [...document.querySelectorAll('h2')].map((h) => h.textContent);
const press = async (name: string) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === name);
  await act(async () => (button?.focus(), button?.click()));
  for (let i = 0; i < 3; i++) await flush();
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), ms);
    return limit.signal;
  });
  localStorage.clear();
  [offline, random, down, sent, asked] = [[], [], [], [], []];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://x');
    if (down.some((path) => pathname.endsWith(path))) return Response.json({}, { status: 503 });
    if (pathname.endsWith('/exams/v1/mistakes')) {
      const at = Number(searchParams.get('cursor') ?? 0);
      asked.push(String(at));
      return Response.json({ items: pages[at] ?? [], nextCursor: at + 1 < pages.length ? String(at + 1) : null });
    }
    if (pathname.endsWith('/content/v1/exercises')) {
      const ids = (searchParams.get('ids') ?? '').split(',').filter((id) => !offline.includes(id));
      return Response.json({ items: ids.map((id) => (random.includes(id) ? { exerciseId: id, type: 'numeric', stem: '', randomNumbers: true, hints: [`Hint ${id}`] } : { exerciseId: id, type: 'tf', stem: `Stem ${id}`, hints: [`Hint ${id}`] })) });
    }
    if (pathname.endsWith('/exercise-draws')) return Response.json({ items: [{ exerciseId: 'R', draw: '1.2', stem: 'Fresh stem' }] });
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)) as { answer: unknown });
      return Response.json({ correct: true, score: 1, maxScore: 1, feedback: 'Well done', solution: 'New solution' });
    }
    return Response.json({ courses: [{ courseId: 'C', title: 'Course', topics: [{ topicId: 'T1', title: 'Limits' }, { topicId: 'T2', title: 'Series' }] }] });
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('My mistakes (LRN-06)', () => {
  it('groups the mistakes by topic, without the old result, and keeps an exercise with its result after a right answer', async () => {
    pages = [[mistake('A', 'T1'), mistake('B', 'T2'), mistake('C', 'T1')]];
    await open();
    expect(headings()).toEqual(['Limits', 'Series']);
    expect(stems()).toEqual(['Stem A', 'Stem C', 'Stem B']);
    expect(text()).not.toMatch(/Old (feedback|solution)/);
    await act(async () => document.querySelector<HTMLInputElement>('input[type=radio]')?.click());
    await press(e.check);
    expect(sent).toHaveLength(1);
    expect(stems()).toHaveLength(3);
    expect(text()).toContain('New solution');
  });

  it('starts an exercise with random numbers with those of the wrong attempt, and offers new ones', async () => {
    random = ['R'];
    pages = [[mistake('R', 'T1', { draw: '1.1', stem: 'Old numbers' })]];
    await open();
    expect(stems()).toEqual(['Old numbers']);
    // The numbers can be of an older version than the hints.
    expect(text()).not.toContain(e.showHint(1, 1));
    await press(e.newNumbers);
    expect(stems()).toEqual(['Fresh stem']);
    expect(text()).toContain(e.showHint(1, 1));
    expect(text()).not.toContain(e.newNumbers);
    expect(document.activeElement?.className).toBe('qm-exercise-text');
  });

  it('shows the present question with its hints when it has lost its random numbers', async () => {
    pages = [[mistake('A', 'T1', { draw: '1.1', stem: 'Old numbers' })]];
    await open();
    expect(stems()).toEqual(['Stem A']);
    expect(text()).toContain(e.showHint(1, 1));
    expect(text()).not.toContain(e.newNumbers);
  });

  it('sends the draw of the wrong attempt with the answer', async () => {
    random = ['R'];
    pages = [[mistake('R', 'T1', { draw: '1.1', stem: 'Old numbers' })]];
    await open();
    const field = document.querySelector('input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, '4');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(e.check);
    expect(sent).toEqual([{ answer: 4, draw: '1.1' }]);
  });

  it('adds older mistakes to their topics and moves the focus to the first of them', async () => {
    pages = [[mistake('A', 'T1'), mistake('B', 'T2')], [mistake('C', 'T1')], [mistake('D', 'T2')]];
    offline = ['D'];
    await open();
    expect(asked).toEqual(['0']);
    await press(m.more);
    expect(stems()).toEqual(['Stem A', 'Stem C', 'Stem B']);
    expect(document.activeElement?.id).toBe('exercise-C');
    await press(m.more);
    expect(document.activeElement?.textContent).toBe(m.end);
    expect(text()).not.toContain(m.more);
  });

  it('says so when a press finds only exercises that are offline, and there is more', async () => {
    pages = [[mistake('A', 'T1')], ...Array.from({ length: 7 }, (_, i) => [mistake(`X${i}`, 'T1')])];
    offline = pages.slice(1).flat().map((x) => x.exerciseId);
    await open();
    expect(text()).not.toContain(m.notHere);
    await press(m.more);
    expect(document.activeElement?.textContent).toContain(m.notHere);
    expect(stems()).toEqual(['Stem A']);
    await press(m.more);
    expect(document.activeElement?.textContent).toBe(m.end);
  });

  it('asks for sign-in with Pip only when it is all the page has', async () => {
    const real = fetch;
    let expired = '0';
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url.includes('/exams/v1/mistakes') && (new URL(url, 'http://x').searchParams.get('cursor') ?? '0') === expired ? Response.json({}, { status: 401 }) : real(url, init),
    );
    pages = [[mistake('A', 'T1')], [mistake('B', 'T1')]];
    await open();
    expect(document.querySelector('.qm-pip-card a')).not.toBeNull();
    await act(async () => root.render(null));
    expired = '1';
    await open();
    await press(m.more);
    expect(document.querySelector('.qm-mistakes a[href*="sign-in"]')).not.toBeNull();
    expect(document.querySelector('.qm-pip-card')).toBeNull();
  });

  it('lists each mistake once in Strict Mode', async () => {
    pages = [[mistake('A', 'T1'), mistake('B', 'T1')]];
    await open(<StrictMode><MistakesView locale="en" owner="U" /></StrictMode>);
    expect(stems()).toEqual(['Stem A', 'Stem B']);
  });

  it('reads on past exercises that are offline, and says "no mistakes" only at the end of the list', async () => {
    pages = [[mistake('A', 'T1')], [mistake('B', 'T1')]];
    offline = ['A'];
    await open();
    expect(stems()).toEqual(['Stem B']);

    pages = Array.from({ length: 7 }, (_, i) => [mistake(`X${i}`, 'T1')]);
    offline = pages.flat().map((x) => x.exerciseId);
    await act(async () => root.render(<i />));
    await open();
    expect(text()).toContain(m.notHere);
    expect(text()).not.toContain(m.none);
    await press(m.more);
    expect(text()).toContain(m.none);
  });

  it.each(['/exams/v1/mistakes', '/content/v1/exercises'])('offers another try when %s is down, and keeps what is on screen', async (path) => {
    const p = practiceMessages('en');
    pages = [[mistake('A', 'T1')], [mistake('B', 'T1')]];
    down = [path];
    await open();
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(document.querySelector('[role=alert]')).not.toBeNull();
    expect(text()).not.toContain(m.none);
    down = [];
    await press(p.retry);
    expect(stems()).toEqual(['Stem A']);
    down = [path];
    await press(m.more);
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
    expect(stems()).toEqual(['Stem A']);
    down = [];
    await press(p.retry);
    expect(stems()).toEqual(['Stem A', 'Stem B']);
  });

  it.each(LOCALES)('has a page (%s)', async (locale) => {
    pages = [[]];
    await open(await Page({ params: Promise.resolve({ locale }) }));
    expect(document.querySelector('h1')?.textContent).toBe(mistakesMessages(locale).title);
    expect(text()).toContain(mistakesMessages(locale).none);
    expect(document.querySelector('.qm-back')).toBeNull();
    expect(document.querySelector('a.qm-button')?.getAttribute('href')).toBe(`/${locale}/courses`);
  });
});
