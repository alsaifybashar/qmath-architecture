// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { examMessages } from '../exams/messages';
import { practiceMessages } from '../practice/messages';
import { PracticeView } from '../practice/practice-view';
import { ReviewView } from '../practice/review-view';
import type { Attempt, Exercise } from './api';
import { exerciseMessages } from './messages';
import { LessonExercises } from './views';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L' }));

const m = exerciseMessages('en');
const e = examMessages('en');
const p = practiceMessages('en');
type Stored = Attempt & { n: number };

/** A small exams module: the answer to draw `n` of an exercise is `n`, and the next draw follows the newest attempt. */
let exercises: Exercise[];
let attempts: Stored[];
let version: number;
/** Exercises whose numbers exams knows. */
let known: Set<string>;
let down: Set<'draws' | 'submit' | 'latest'>;
let slow: { latest?: number; draws?: number; submit?: number };
/** Answers wait for a grade while it is set. */
let grading: boolean;
let drawCalls: string[];
let sent: { answer: unknown; draw?: string }[];

const stem = (id: string, n: number, v = version) => `Question ${id} v${v} number ${n}`;
const next = (id: string) => Math.max(0, ...attempts.filter((a) => a.exerciseId === id).map((a) => a.n)) + 1;
const drawOf = (id: string) => ({ draw: `${version}.${next(id)}`, stem: stem(id, next(id)) });
const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function submit(id: string, body: { answer: unknown; draw?: string }): Response {
  // The seconds and the hints are tested in hints.test.tsx.
  const { durationSec: _s, hintsUsed: _h, ...rest } = body as typeof body & { durationSec?: number; hintsUsed?: number };
  sent.push(rest);
  const again = attempts.find((a) => a.exerciseId === id && a.draw !== undefined && a.draw === body.draw);
  if (!known.has(id)) {
    if (body.draw !== undefined) return Response.json({ code: 'CONFLICT', extra: { stem: 'Fixed now' } }, { status: 409 });
  } else if (body.draw === undefined) return Response.json({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'draw' }] } }, { status: 400 });
  else if (!again && body.draw !== drawOf(id).draw) return Response.json({ code: 'CONFLICT', extra: drawOf(id) }, { status: 409 });
  const n = again?.n ?? next(id);
  const correct = body.answer === n;
  const drawn = known.has(id) ? { draw: body.draw as string, stem: again?.stem ?? stem(id, n) } : {};
  const graded = { status: 'GRADED' as const, correct, score: Number(correct), maxScore: 1, feedback: '' };
  const base = { attemptId: `A${attempts.length}`, exerciseId: id, solution: `Solution ${n}`, submittedAt: new Date().toISOString(), n, ...drawn };
  attempts.push({ ...base, ...(grading ? { status: 'GRADING_DEFERRED' as const } : graded) });
  return grading ? Response.json({ ...base, status: 'GRADING_DEFERRED' }, { status: 202 }) : Response.json({ ...base, ...graded, attemptId: undefined });
}

let root: Root;
const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const mount = async (view: ReactNode = <LessonExercises locale="en" lessonId="L" />) => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(view));
  await after(0);
  await after(0);
};
const unmount = async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
};
const reload = async (view?: ReactNode) => {
  await unmount();
  await mount(view);
};
const section = (i = 0) => document.querySelectorAll('.qm-exercise')[i] as HTMLElement;
const says = (i = 0) => section(i).textContent ?? '';
const result = (i = 0) => section(i).querySelector('.qm-exercise-result')?.textContent;
const button = (name: string, i = 0) => [...section(i).querySelectorAll('button')].find((b) => b.textContent === name);
const press = async (name: string, i = 0) => {
  await act(async () => (button(name, i)?.focus(), button(name, i)?.click()));
  await after(0);
};
const field = (i = 0) => section(i).querySelector<HTMLInputElement>('input') as HTMLInputElement;
const type = (value: string, i = 0) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field(i), value);
    field(i).dispatchEvent(new Event('input', { bubbles: true }));
  });
const answer = async (value: string, i = 0) => {
  await type(value, i);
  await press(m.check, i);
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-04T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), ms);
    return limit.signal;
  });
  localStorage.clear();
  exercises = [{ exerciseId: 'E', type: 'numeric', stem: '', randomNumbers: true }];
  attempts = [];
  version = 1;
  known = new Set(['E', 'F']);
  down = new Set();
  slow = {};
  grading = false;
  drawCalls = [];
  sent = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://x');
    const unavailable = () => Response.json({}, { status: 503 });
    if (pathname.endsWith('/profile/v1/me')) return Response.json({ userId: 'A' });
    if (pathname.endsWith('/adaptive/v1/dashboard')) return Response.json({ reviewToday: [{ topicId: 'T', courseId: 'C', exerciseIds: ['E'] }] });
    if (pathname.endsWith('/practice-sets')) return Response.json({ itemIds: exercises.map((x) => x.exerciseId), unattemptedCount: exercises.length });
    if (pathname.endsWith('/exercise-draws')) {
      const ids = (searchParams.get('ids') ?? '').split(',');
      drawCalls.push(ids.join());
      const items = ids.filter((id) => known.has(id)).map((id) => ({ exerciseId: id, ...drawOf(id) }));
      if (slow.draws) await wait(slow.draws);
      return down.has('draws') ? unavailable() : Response.json({ items });
    }
    if (init?.method === 'POST') {
      if (slow.submit) await wait(slow.submit);
      return down.has('submit') ? unavailable() : submit(pathname.split('/').at(-2) ?? '', JSON.parse(String(init.body)) as { answer: unknown; draw?: string });
    }
    if (pathname.endsWith('/exercise-attempts/latest')) {
      if (slow.latest) await wait(slow.latest);
      return down.has('latest') ? unavailable() : Response.json({ items: [...new Map(attempts.map((a) => [a.exerciseId, a])).values()], nextCursor: null });
    }
    if (pathname.includes('/exercise-attempts/')) return Response.json(attempts.find((a) => pathname.endsWith(`/${a.attemptId}`)));
    if (pathname.endsWith('/exercises')) return Response.json({ items: exercises });
    return Response.json({ items: [], courses: [] });
  });
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('an exercise with random numbers', () => {
  it.each<[string, () => ReactNode]>([
    ['a lesson', () => <LessonExercises locale="en" lessonId="L" />],
    ['practice', () => <PracticeView locale="en" owner="A" courseId="C" topicId="T" />],
    ['the review', () => <ReviewView locale="en" owner="A" />],
  ])('in %s keeps its numbers after a wrong answer, and gets new ones with one press', async (_, view) => {
    await mount(view());
    expect(says()).toContain(stem('E', 1));
    await answer('5');
    expect(result()).toContain(m.incorrect);
    expect(says()).toContain(m.lookFirst);
    expect(says()).not.toContain('Solution 1');
    expect(says()).toContain(stem('E', 1));

    await answer('1');
    expect(result()).toContain(m.correct);
    expect(says()).toContain('Solution 1');
    expect(sent).toEqual([{ answer: 5, draw: '1.1' }, { answer: 1, draw: '1.1' }]);

    await press(m.newNumbers);
    expect(says()).toContain(stem('E', 2));
    expect(says()).not.toContain(stem('E', 1));
    expect(says()).not.toContain('Solution');
    expect([result(), field().value, button(m.newNumbers)]).toEqual([undefined, '', undefined]);
    expect(document.activeElement?.className).toBe('qm-exercise-text');
    await answer('2');
    expect(result()).toContain(m.correct);
    expect(sent.at(-1)).toEqual({ answer: 2, draw: '1.2' });
  });

  it('asks once for all such exercises of the page, and never on a page without them', async () => {
    exercises = [...exercises, { exerciseId: 'X', type: 'numeric', stem: 'Fixed' }, { exerciseId: 'F', type: 'numeric', stem: '', randomNumbers: true }];
    await mount();
    expect(drawCalls).toEqual(['E,F']);
    expect([says(0), says(1), says(2)].map((s) => /Question . v1 number 1|Fixed/.exec(s)?.[0])).toEqual([stem('E', 1), 'Fixed', stem('F', 1)]);
    drawCalls = [];
    exercises = [{ exerciseId: 'X', type: 'numeric', stem: 'Fixed' }];
    known = new Set();
    await reload();
    await answer('5');
    expect(result()).toBeDefined();
    expect(button(m.newNumbers)).toBeUndefined();
    expect(drawCalls).toEqual([]);
  });

  it('asks for more than 50 exercises in parts', async () => {
    exercises = Array.from({ length: 51 }, (_, i) => ({ exerciseId: `E${i}`, type: 'numeric', stem: '', randomNumbers: true }));
    known = new Set(exercises.map((x) => x.exerciseId));
    await mount();
    expect(drawCalls.map((c) => c.split(',').length)).toEqual([50, 1]);
    expect(says(50)).toContain(stem('E50', 1));
  });

  it('shows the question of the last attempt with its result after a reload, and the next numbers without one', async () => {
    await mount();
    await reload();
    expect(says()).toContain(stem('E', 1));
    await answer('5');
    drawCalls = [];
    await reload();
    expect(says()).toContain(stem('E', 1));
    expect(result()).toContain(m.incorrect);
    expect(drawCalls).toEqual([]);
    await press(m.newNumbers);
    expect(says()).toContain(stem('E', 2));
  });

  it('waits for the last attempt before it shows numbers, at most 5 s, and never changes them afterwards', async () => {
    await mount();
    await answer('5');
    slow = { latest: 4_000 };
    await reload();
    expect(says()).toContain(m.loadingOne);
    expect(field()).toBeNull();
    await after(4_000);
    expect(says()).toContain(stem('E', 1));
    expect(result()).toContain(m.incorrect);

    slow = { latest: 8_000 };
    await reload();
    await after(5_000);
    expect(says()).toContain(stem('E', 2));
    await after(4_000);
    expect(says()).toContain(stem('E', 2));
    expect(result()).toBeUndefined();
  });

  it('says so when its numbers cannot be loaded, while the others work, and tries again', async () => {
    exercises = [...exercises, { exerciseId: 'X', type: 'numeric', stem: 'Fixed' }];
    down = new Set(['draws']);
    await mount();
    await after(10_000);
    expect(says()).toContain(m.loadOneFailed);
    expect(field()).toBeNull();
    expect(says(1)).toContain('Fixed');
    button(e.retry)?.focus();
    await press(e.retry);
    expect(says()).toContain(m.loadingOne);
    await after(10_000);
    expect(says()).toContain(m.loadOneFailed);
    expect(document.activeElement).toBe(button(e.retry));
    down.clear();
    await press(e.retry);
    expect(says()).toContain(stem('E', 1));
    expect(document.activeElement?.className).toBe('qm-exercise-text');
  });

  it('offers to try again while exams has not heard of the new version yet', async () => {
    known = new Set();
    await mount();
    expect(says()).toContain(m.loadOneFailed);
    known.add('E');
    await press(e.retry);
    expect(says()).toContain(stem('E', 1));
  });

  it('keeps everything and says so when new numbers cannot be loaded', async () => {
    await mount();
    await answer('5');
    down = new Set(['draws']);
    await press(m.newNumbers);
    await press(m.newNumbers);
    await after(10_000);
    expect(drawCalls).toHaveLength(4);
    expect(says()).toContain(m.newNumbersFailed);
    expect(says()).toContain(stem('E', 1));
    expect([result(), field().value]).toEqual([expect.stringContaining(m.incorrect), '5']);
    down.clear();
    await press(m.newNumbers);
    expect(says()).toContain(stem('E', 2));
    expect(says()).not.toContain(m.newNumbersFailed);
  });

  it('drops new numbers that arrive after the student checked another answer', async () => {
    await mount();
    await answer('5');
    slow = { draws: 1_000 };
    await press(m.newNumbers);
    await answer('1');
    await after(2_000);
    expect(says()).toContain(stem('E', 1));
    expect(result()).toContain(m.correct);
  });

  it('takes the focus from the main element of the page, where Safari puts it after a click on a button', async () => {
    await mount();
    await answer('5');
    const main = document.body.firstElementChild as HTMLElement;
    main.tabIndex = -1;
    main.focus();
    await act(async () => button(m.newNumbers)?.click());
    await after(0);
    expect(says()).toContain(stem('E', 2));
    expect(document.activeElement?.className).toBe('qm-exercise-text');
  });

  it('moves the focus from the answer field of the same exercise, which the new numbers empty', async () => {
    await mount();
    await answer('5');
    slow = { draws: 3_000 };
    await press(m.newNumbers);
    field().focus();
    await after(3_000);
    expect(says()).toContain(stem('E', 2));
    expect(document.activeElement?.className).toBe('qm-exercise-text');
  });

  it('leaves the focus with a student who works on another exercise when the numbers arrive', async () => {
    exercises = [...exercises, { exerciseId: 'X', type: 'numeric', stem: 'Fixed' }];
    down = new Set(['draws']);
    await mount();
    await after(10_000);
    down.clear();
    slow = { draws: 3_000 };
    button(e.retry)?.focus();
    await press(e.retry);
    field(1).focus();
    await after(3_000);
    expect(says()).toContain(stem('E', 1));
    expect(document.activeElement).toBe(field(1));

    await answer('5');
    button(m.newNumbers)?.focus();
    await press(m.newNumbers);
    field(1).focus();
    await after(3_000);
    expect(says()).toContain(stem('E', 2));
    expect(document.activeElement).toBe(field(1));
  });

  it('offers no new numbers while an answer is graded, and shows a late grade beside its own question', async () => {
    grading = true;
    await mount();
    await answer('1');
    expect(says()).toContain(m.grading);
    expect(button(m.newNumbers)).toBeUndefined();
    Object.assign(attempts[0] as Stored, { status: 'GRADED', correct: true, score: 1, maxScore: 1 });
    await after(3_000);
    expect(result()).toContain(m.correct);
    expect(says()).toContain(stem('E', 1));
    expect(button(m.newNumbers)).toBeDefined();
  });

  it('shows no result from before it had random numbers, and none with numbers it has no more', async () => {
    attempts = [{ attemptId: 'OLD', exerciseId: 'E', status: 'GRADED', correct: false, solution: 'Solution of the fixed question', submittedAt: '2027-01-01T00:00:00Z', n: 0 }];
    await mount();
    expect(says()).toContain(stem('E', 1));
    expect([result(), says().includes('Solution')]).toEqual([undefined, false]);
    await answer('5');
    exercises = [{ exerciseId: 'E', type: 'numeric', stem: 'Fixed' }];
    await reload();
    expect(says()).toContain('Fixed');
    expect(result()).toBeUndefined();
  });
});

describe('a question that changed after the page showed it', () => {
  it('shows the new one, keeps the answer and does not send it by itself', async () => {
    await mount();
    await type('7');
    version = 2;
    await press(m.check);
    await after(10_000);
    expect(sent).toHaveLength(1);
    expect(says()).toContain(stem('E', 1, 2));
    expect(says()).toContain(m.changed);
    expect([result(), field().value]).toEqual([undefined, '7']);
    await press(m.check);
    expect(sent.at(-1)).toEqual({ answer: 7, draw: '2.1' });
    expect(result()).toContain(m.incorrect);
  });

  it('keeps an answer that came from an earlier visit', async () => {
    await mount();
    await type('7');
    await reload();
    expect(field().value).toBe('7');
    version = 2;
    await press(m.check);
    expect(says()).toContain(stem('E', 1, 2));
    expect(field().value).toBe('7');
    await reload();
    expect([says().includes(stem('E', 1, 2)), field().value]).toEqual([true, '7']);
  });

  it('works when the exercise got random numbers, and when it lost them', async () => {
    exercises = [{ exerciseId: 'E', type: 'numeric', stem: 'Fixed' }];
    await mount();
    await answer('7');
    expect(says()).toContain(stem('E', 1));
    expect(says()).not.toContain('Fixed');
    expect([says().includes(m.changed), says().includes(m.rejected), field().value]).toEqual([true, false, '7']);
    known.clear();
    await press(m.check);
    expect(says()).toContain('Fixed now');
    expect(field().value).toBe('7');
    await press(m.check);
    expect(sent.at(-1)).toEqual({ answer: 7 });
    expect(result()).toBeDefined();
    expect(button(m.newNumbers)).toBeUndefined();
  });

  it('still takes another answer to the numbers of an attempt', async () => {
    await mount();
    await answer('5');
    version = 2;
    await answer('1');
    expect(result()).toContain(m.correct);
    expect(says()).toContain(stem('E', 1, 1));
  });
});

describe('a typed answer that was not sent', () => {
  it('comes back only beside its own numbers', async () => {
    await mount();
    await type('7');
    await reload();
    expect(field().value).toBe('7');
    version = 2;
    await reload();
    expect(says()).toContain(stem('E', 1, 2));
    expect(field().value).toBe('');
  });

  it('to new numbers is not shown beside the result of the old ones, and is there again with them', async () => {
    await mount();
    await answer('5');
    await press(m.newNumbers);
    await type('8');
    await reload();
    expect([says().includes(stem('E', 1)), field().value]).toEqual([true, '']);
    await press(m.newNumbers);
    expect([says().includes(stem('E', 2)), field().value]).toEqual([true, '8']);
  });
});

describe('in a set', () => {
  const set = <PracticeView locale="en" owner="A" courseId="C" topicId="T" />;
  const KEY = 'qm:exam:practice:C:T';
  beforeEach(() => {
    exercises = [...exercises, { exerciseId: 'F', type: 'numeric', stem: '', randomNumbers: true }];
  });

  it('counts an exercise that went wrong as wrong, also when it goes right with new numbers', async () => {
    await mount(set);
    await answer('5');
    await press(m.newNumbers);
    await answer('2');
    await answer('1', 1);
    const page = document.body.textContent ?? '';
    expect(page).toContain(p.right(1, 2));
    expect(page).toContain(p.retried);
  });

  it('shows after a reload the numbers of the saved answer, before and after new ones were asked for', async () => {
    await mount(set);
    await answer('5');
    await reload(set);
    expect([says().includes(stem('E', 1)), result()?.includes(m.incorrect)]).toEqual([true, true]);
    expect(says(1)).toContain(stem('F', 1));
    await press(m.newNumbers);
    await reload(set);
    expect([says().includes(stem('E', 1)), result()?.includes(m.incorrect)]).toEqual([true, true]);
    await press(m.newNumbers);
    await answer('2');
    await reload(set);
    expect([says().includes(stem('E', 2)), result()?.includes(m.correct)]).toEqual([true, true]);
  });

  /** Another tab stores an answer to draw `n` of E. */
  const otherTab = async (n: number, value: number) => {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '') as { results: Record<string, object> };
    submit('E', { answer: value, draw: `1.${n}` });
    saved.results['E'] = attempts.at(-1) as Stored;
    localStorage.setItem(KEY, JSON.stringify(saved));
    await act(async () => void window.dispatchEvent(new Event('storage')));
    await after(0);
  };

  it('takes over the result of another tab only for the same numbers', async () => {
    await mount(set);
    await otherTab(1, 5);
    expect([says().includes(stem('E', 1)), result()?.includes(m.incorrect)]).toEqual([true, true]);
    await otherTab(2, 2);
    expect([says().includes(stem('E', 1)), result()?.includes(m.incorrect)]).toEqual([true, true]);
    // An answer to the older numbers is still graded against them.
    await answer('1');
    expect([says().includes(stem('E', 1)), result()?.includes(m.correct)]).toEqual([true, true]);
  });
});
