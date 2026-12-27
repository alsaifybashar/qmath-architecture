// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllLocal, loadLocal, saveLocal, unsentScope } from '../exams/answers';
import { practiceMessages } from '../practice/messages';
import { loadSaved } from '../practice/practice-set';
import { PracticeView } from '../practice/practice-view';
import { ReviewView } from '../practice/review-view';
import { LessonExercises } from './views';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L' }));

const KEY = (owner: string, id = 'E') => `qm:exam:exercise:${owner}:${id}`;
/** One open page. Several at once are tabs of one browser. */
interface Tab {
  root: Root;
  at: HTMLElement;
}
let tabs: Tab[];
let requests: string[];
/** What /profile/v1/me answers: at once or after some ms, and the student who was signed in when the request left. */
let me: { userId?: string; ms?: number; status?: number };
let signedOut: boolean;
let submitMs: number;
let due: { topicId: string; courseId: string; exerciseIds: string[] }[];

const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const open = async (view: ReactNode): Promise<Tab> => {
  const at = document.body.appendChild(document.createElement('div'));
  const tab = { root: createRoot(at), at };
  tabs.push(tab);
  await act(async () => tab.root.render(view));
  await after(0);
  return tab;
};
const lesson = () => open(<LessonExercises locale="en" lessonId="L" />);
const practice = (owner: string | undefined) => open(<PracticeView locale="en" owner={owner} courseId="C" topicId="T" />);
const review = (owner: string | undefined) => open(<ReviewView locale="en" owner={owner} />);
const field = ({ at }: Tab) => at.querySelector<HTMLInputElement>('.qm-exercise input');
const type = async (tab: Tab, text: string) => {
  const input = field(tab) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const check = async ({ at }: Tab) => {
  await act(async () => at.querySelector<HTMLButtonElement>('.qm-exercise button[type=submit]')?.click());
  await after(0);
};
const stored = (owner: string) => (JSON.parse(localStorage.getItem(KEY(owner)) ?? 'null') as { answer: { text: string } } | null)?.answer.text;
const meCalls = () => requests.filter((url) => url.endsWith('/profile/v1/me')).length;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  tabs = [];
  requests = [];
  me = { userId: 'A' };
  signedOut = false;
  submitMs = 0;
  due = [{ topicId: 'T', courseId: 'C', exerciseIds: ['E'] }];
  const items = [{ exerciseId: 'E', type: 'symbolic', stem: 'Stem' }];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    if (signedOut) return Response.json({}, { status: 401 });
    if (url.endsWith('/profile/v1/me')) {
      const { userId, ms, status = 200 } = me;
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      return Response.json({ userId }, { status });
    }
    if (url.endsWith('/adaptive/v1/dashboard')) return Response.json({ reviewToday: due });
    if (url.includes('/practice-sets')) return Response.json({ itemIds: ['E'], unattemptedCount: 1 });
    if (url.endsWith('/exercises/E/attempts')) {
      if (submitMs) await new Promise((resolve) => setTimeout(resolve, submitMs));
      return Response.json({ correct: true, score: 1, maxScore: 1, feedback: '' });
    }
    if (url.endsWith('/lessons/L/exercises') || url.includes('/content/v1/exercises?ids=')) return Response.json({ items });
    return Response.json({ items: [], courses: [] });
  });
});
afterEach(async () => {
  await act(async () => tabs.forEach(({ root }) => root.unmount()));
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a typed answer that was not sent', () => {
  it.each<[string, (owner: string) => Promise<Tab>]>([
    ['a lesson', lesson],
    ['practice', practice],
    ['the review', review],
  ])('comes back in %s for its student, and never for the next one', async (_, page) => {
    await type(await page('A'), '7x');
    expect(field(await page('A'))?.value).toBe('7x');
    // A's session ends without a sign-out.
    me = { userId: 'B' };
    expect(field(await page('B'))?.value).toBe('');
    expect(stored('A')).toBeUndefined();
  });

  it('is removed when it has no owner, while the drafts of an exam stay', async () => {
    localStorage.setItem('qm:exam:exercise:E', '{"answer":{"text":"old"}}');
    saveLocal(unsentScope('X'), { Q: { text: '5' } });
    saveLocal('X', { Q: { text: '5' } });
    expect(field(await lesson())?.value).toBe('');
    expect(Object.keys(localStorage).sort()).toEqual(['qm:exam:X', 'qm:exam:unsent:X']);
  });

  it('leaves the device when it is sent or emptied, and on sign-out', async () => {
    const tab = await lesson();
    await type(tab, '7x');
    clearAllLocal();
    expect(localStorage).toHaveLength(0);
    await type(tab, '8x');
    await check(tab);
    expect(localStorage).toHaveLength(0);
    await type(tab, '9x');
    expect(stored('A')).toBe('9x');
    await type(tab, '');
    expect(localStorage).toHaveLength(0);
  });

  it('stays when it was typed while an earlier one was checked, here or in another tab', async () => {
    const [here, there] = [await lesson(), await lesson()];
    submitMs = 1_000;
    await type(here, '7x');
    await check(here);
    await after(500);
    await type(here, '8x');
    await after(500);
    expect(stored('A')).toBe('8x');
    await check(here);
    await after(500);
    await type(there, '9x');
    await after(500);
    expect(stored('A')).toBe('9x');
  });

  it('is not written over by another student in another tab', async () => {
    const a = await lesson();
    me = { userId: 'B' };
    const b = await lesson();
    await type(b, 'b');
    await type(a, 'a');
    expect([stored('A'), stored('B')]).toEqual(['a', 'b']);
  });
});

describe('a device clock that was a day ahead and is put right', () => {
  const NOW = new Date('2026-12-26T12:00:00Z');
  const ahead = () => vi.setSystemTime(NOW.getTime() + 86_400_000);

  it('keeps new typing, and removes the old answer when it is sent, emptied or of another student', async () => {
    for (const end of ['sent', 'emptied', 'left'] as const) {
      ahead();
      await type(await lesson(), 'old');
      vi.setSystemTime(NOW);
      const tab = await lesson();
      expect(field(tab)?.value).toBe('old');
      await type(tab, 'new');
      expect(stored('A')).toBe('new');
      ahead();
      await type(tab, 'old');
      vi.setSystemTime(NOW);
      if (end === 'sent') await check(tab);
      if (end === 'emptied') await type(tab, '');
      if (end === 'left') {
        await practice('A');
        me = { userId: 'B' };
        await lesson();
        expect(loadSaved('A', 'C', 'T')).toBeUndefined();
      }
      expect(stored('A')).toBeUndefined();
    }
  });

  it('is put right while the page is open, before and after the student is known', async () => {
    ahead();
    me = { userId: 'A', ms: 5_000 };
    const tab = await lesson();
    vi.setSystemTime(NOW);
    await type(tab, 'one');
    await after(5_000);
    expect(stored('A')).toBe('one');
    await type(tab, '');
    await type(tab, 'two');
    expect(stored('A')).toBe('two');
  });

  it('changes no draft of an exam', async () => {
    const draft = { Q: { text: '5', typedAt: NOW.getTime() + 86_400_000 } };
    saveLocal(unsentScope('X'), draft);
    await type(await lesson(), 'x');
    await practice('B');
    expect(loadLocal(unsentScope('X'))).toEqual(draft);
  });
});

describe('a lesson while the student is not known', () => {
  beforeEach(() => localStorage.setItem(KEY('A'), '{"answer":{"text":"old"}}'));

  it('shows the stored answer once a slow answer names the student', async () => {
    me = { userId: 'A', ms: 5_000 };
    const tab = await lesson();
    expect(field(tab)?.value).toBe('');
    await after(5_000);
    expect(field(tab)?.value).toBe('old');
    expect(meCalls()).toBe(1);
  });

  it('keeps what is typed meanwhile, and stores it afterwards', async () => {
    localStorage.setItem(KEY('B', 'E2'), '{"answer":{"text":"b"}}');
    me = { userId: 'A', ms: 5_000 };
    const tab = await lesson();
    await type(tab, 'new');
    expect(localStorage).toHaveLength(2);
    expect(stored('A')).toBe('old');
    await after(5_000);
    expect(field(tab)?.value).toBe('new');
    expect(stored('A')).toBe('new');
    expect(localStorage).toHaveLength(1);
  });

  it.each([
    ['before', 0],
    ['after', 6_000],
  ])('does not keep an answer that is received %s the student is known', async (_, ms) => {
    me = { userId: 'A', ms: 5_000 };
    submitMs = ms;
    const tab = await lesson();
    await type(tab, 'new');
    await check(tab);
    await after(6_000);
    expect(tab.at.textContent).toContain('Correct');
    expect(localStorage).toHaveLength(0);
  });

  it.each([
    ['unsent', false, '9x'],
    ['sent', true, '9x'],
  ])('keeps the newer answer of another tab when the one typed here is %s', async (_, send, kept) => {
    me = { userId: 'A', ms: 5_000 };
    const here = await lesson();
    await type(here, '7x');
    if (send) await check(here);
    await after(1_000);
    await type(await practice('A'), '9x');
    await after(4_000);
    expect(stored('A')).toBe(kept);
  });

  it('does not store the text of A for B, who signs in before the next request', async () => {
    me = { status: 503 };
    const tab = await lesson();
    await type(tab, 'a');
    await after(1_000);
    me = { userId: 'B' };
    await after(3_000);
    expect(meCalls()).toBe(3);
    // B has worked in another tab, and A goes on in this one.
    await act(async () => void window.dispatchEvent(new Event('storage')));
    await type(tab, 'a+1');
    expect(stored('B')).toBeUndefined();
    await type(tab, '');
    await type(tab, 'new');
    expect(stored('B')).toBe('new');
  });

  it('leaves alone what B did after A was asked for', async () => {
    me = { userId: 'A', ms: 5_000 };
    await lesson();
    await after(1_000);
    const b = await practice('B');
    await type(b, 'b');
    await after(5_000);
    expect(stored('B')).toBe('b');
    expect(loadSaved('B', 'C', 'T')).toBeDefined();
    expect(stored('A')).toBeUndefined();
  });

  it('asks again when the student types, one at a time and not at every key', async () => {
    me = { status: 503 };
    const tab = await lesson();
    await after(10_000);
    expect(meCalls()).toBe(3);
    for (const text of ['o', 'on', 'one']) await type(tab, text);
    expect(meCalls()).toBe(4);
    await after(3_000);
    me = { userId: 'A', ms: 5_000 };
    for (const text of ['one ', 'one t', 'one tw']) await type(tab, text);
    await after(4_000);
    await type(tab, 'one two');
    expect(meCalls()).toBe(5);
    await after(1_000);
    expect(stored('A')).toBe('one two');
    await after(20_000);
    await type(tab, 'one two three');
    expect(meCalls()).toBe(5);
    expect(stored('A')).toBe('one two three');
  });

  it('waits longer after each failure, up to a minute', async () => {
    me = { status: 503 };
    const tab = await lesson();
    await after(10_000);
    expect(meCalls()).toBe(3);
    await type(tab, 'x');
    expect(meCalls()).toBe(4);
    // Typing just before the end of each wait asks nothing and does not make the wait longer.
    for (const [i, seconds] of [3, 6, 12, 24, 48, 60, 60].entries()) {
      await after(seconds * 1_000 - 1);
      await type(tab, `x+${i}`);
      expect(meCalls()).toBe(4 + i);
      await after(1);
      await type(tab, `x+${i}+1`);
      expect(meCalls()).toBe(5 + i);
    }
  });

  it('works and touches nothing when nobody can say who it is', async () => {
    me = { status: 503 };
    const tab = await lesson();
    await after(10_000);
    expect(meCalls()).toBe(3);
    await type(tab, 'new');
    expect(stored('A')).toBe('old');
    await check(tab);
    expect(tab.at.textContent).toContain('Correct');
    expect(stored('A')).toBe('old');
  });

  it('works without storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const tab = await lesson();
    await type(tab, 'new');
    expect(field(tab)?.value).toBe('new');
    await check(tab);
    expect(tab.at.textContent).toContain('Correct');
  });

  it('does not ask who it is for a visitor who is signed out', async () => {
    signedOut = true;
    expect(field(await lesson())).toBeNull();
    expect(meCalls()).toBe(0);
    expect(stored('A')).toBe('old');
  });
});

describe('a page of A that stays open while B signs in', () => {
  const press = async ({ at }: Tab, name: string) => {
    await act(async () => [...at.querySelectorAll('button')].find((b) => b.textContent === name)?.click());
    await after(0);
  };

  it.each<[string, string, (owner: string) => Promise<Tab>, [string, string | undefined]]>([
    ['practice', practiceMessages('en').newSet, practice, ['C', 'T']],
    ['review', practiceMessages('en').moreReview, review, ['review', undefined]],
  ])('leaves the %s set and the answers of B alone when A asks for a new set', async (_, button, page, set) => {
    const a = await page('A');
    await type(a, 'a');
    await check(a);
    const b = await page('B');
    await type(b, 'b');
    const before = JSON.stringify(loadSaved('B', ...set));
    due = [{ topicId: 'T2', courseId: 'C', exerciseIds: ['E'] }];
    await press(a, button);
    expect(field(a)).not.toBeNull();
    expect(before).toContain('"owner":"B"');
    expect(JSON.stringify(loadSaved('B', ...set))).toBe(before);
    expect(stored('B')).toBe('b');
  });
});
