// @vitest-environment happy-dom
import type * as Render from '@qmath/render';
import { renderMarkdown } from '@qmath/render';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { examMessages } from '../exams/messages';
import { MistakesView } from '../mistakes/mistakes-view';
import { PracticeView } from '../practice/practice-view';
import { ReviewView } from '../practice/review-view';
import type { Attempt, Exercise } from './api';
import { exerciseMessages } from './messages';
import { LessonExercises } from './views';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/courses/C/lessons/L' }));
vi.mock('@qmath/render', async (original) => {
  const render = await original<typeof Render>();
  return { ...render, renderMarkdown: vi.fn(render.renderMarkdown) };
});

const m = exerciseMessages('en');
const show = examMessages('en').showSolution;
const refresh = examMessages('en').refresh;
const SOLUTION = 'ZQX solution';
const graded = (extra: object) => ({ status: 200, body: { feedback: 'Feedback', solution: SOLUTION, score: 0, maxScore: 1, ...extra } });
const wrong = graded({ correct: false });
const right = graded({ correct: true, score: 1 });
const unreadable = graded({ status: 'UNDETERMINED', correct: false });
const pending = { status: 202, body: { attemptId: 'P', status: 'GRADING_AI', solution: SOLUTION } };
const attempt = (extra: Partial<Attempt>): Attempt => ({ attemptId: 'P', exerciseId: 'E', status: 'GRADED', solution: SOLUTION, submittedAt: new Date().toISOString(), ...extra });

let root: Root;
let exercise: Exercise;
/** What the server answers to a check, to a question about a grade, and as the latest attempt after a reload. */
let submit: { status: number; body: object };
let late: Partial<Attempt>;
let latest: Attempt[];
let gradeCalls: number;

const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const mount = async (view: ReactNode = <LessonExercises locale="en" lessonId="L" />) => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(view));
  await after(0);
};
const unmount = () => act(async () => root.unmount());
const section = () => document.querySelector('.qm-exercise') as HTMLElement;
const button = (name: string) => [...section().querySelectorAll('button')].find((b) => b.textContent === name);
const click = async (target: Element | null | undefined, detail = 1) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  await act(async () => void target?.dispatchEvent(event));
  await after(0);
  return event;
};
const field = () => section().querySelector<HTMLInputElement>('input:not([type=radio]), textarea');
const type = (text: string) =>
  act(async () => {
    const input = field() as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
/** Types an answer, or picks the first option, and checks it. */
const check = async (reply = submit) => {
  submit = reply;
  if (field()) await type('7');
  else await act(async () => section().querySelector<HTMLInputElement>('input[type=radio]')?.click());
  await act(async () => section().querySelector<HTMLButtonElement>('button[type=submit]')?.click());
  await after(0);
};
/** In the page at all: in its text, an attribute or a hidden element. */
const isOpen = () => {
  const open = section().outerHTML.includes(SOLUTION);
  expect(section().querySelectorAll('h4')).toHaveLength(open ? 1 : 0);
  expect(button(show) !== undefined).toBe(!open && section().querySelector('.qm-exercise-result') !== null);
  const grading = section().textContent?.includes(m.grading) ?? false;
  const unread = section().textContent?.includes(examMessages('en').status.UNDETERMINED) ?? false;
  expect(section().textContent?.includes(m.lookFirst)).toBe(button(show) !== undefined && !grading && !unread);
  expect(section().textContent?.includes(m.writeAnew)).toBe(button(show) !== undefined && unread);
  expect(section().textContent?.includes(m.whileGrading)).toBe(button(show) !== undefined && grading);
  return open;
};
const region = () => section().querySelector('form + [aria-live]');

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  exercise = { exerciseId: 'E', type: 'symbolic', stem: 'Stem' };
  submit = wrong;
  late = { status: 'GRADING_AI' };
  latest = [];
  gradeCalls = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/profile/v1/me')) return Response.json({ userId: 'A' });
    if (url.endsWith('/adaptive/v1/dashboard')) return Response.json({ reviewToday: [{ topicId: 'T', courseId: 'C', exerciseIds: ['E'] }] });
    if (url.includes('/exams/v1/mistakes')) return Response.json({ items: [{ ...attempt({}), topicIds: ['T'] }], nextCursor: null });
    if (url.includes('/practice-sets')) return Response.json({ itemIds: ['E'], unattemptedCount: 1 });
    if (url.endsWith('/exercises/E/attempts')) return Response.json(submit.body, { status: submit.status });
    if (url.includes('/exercise-attempts/latest')) return Response.json({ items: latest, nextCursor: null });
    if (url.includes('/exercise-attempts/')) return (gradeCalls++, Response.json(attempt(late)));
    if (url.endsWith('/lessons/L/exercises') || url.includes('/content/v1/exercises?ids=')) return Response.json({ items: [exercise] });
    return Response.json({ items: [], courses: [] });
  });
});
afterEach(async () => {
  await unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the solution after a check', () => {
  const of = (t: Exercise['type'], options?: string[]) => ({ exerciseId: 'E', type: t, stem: 'Stem', ...(options ? { options } : {}) });

  it.each<[string, Exercise, boolean]>([
    ['numeric', of('numeric'), false],
    ['symbolic', of('symbolic'), false],
    ['free text', of('freeText'), false],
    ['three options', of('mc', ['1', '2', '3']), false],
    ['two options', of('mc', ['1', '2']), true],
    ['true/false', of('tf'), true],
  ])('%s: a wrong answer, then a right one, then a wrong one', async (_, e, atOnce) => {
    exercise = e;
    await mount();
    expect(isOpen()).toBe(false);
    await check(wrong);
    expect(isOpen()).toBe(atOnce);
    await check(right);
    expect(isOpen()).toBe(true);
    await check(wrong);
    expect(isOpen()).toBe(atOnce);
    expect(document.activeElement?.tagName).not.toBe('H4');
  });

  it('is closed after an unreadable answer, keeps the answer in the field, and closes again at the next check', async () => {
    await mount();
    await check(unreadable);
    expect(isOpen()).toBe(false);
    expect(field()?.value).toBe('7');
    await click(button(show));
    expect(isOpen()).toBe(true);
    await check(wrong);
    expect(isOpen()).toBe(false);
  });

  it('says once that an answer could not be read, and what to do', async () => {
    for (const locale of LOCALES) {
      await mount(<LessonExercises locale={locale} lessonId="L" />);
      await check(unreadable);
      expect([...(region()?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([examMessages(locale).status.UNDETERMINED, exerciseMessages(locale).writeAnew]);
      await unmount();
      document.body.replaceChildren();
    }
  });

  it('is gone with the result when the next check fails', async () => {
    await mount();
    await check(wrong);
    await click(button(show));
    await check({ status: 400, body: {} });
    expect(isOpen()).toBe(false);
    expect(button(show)).toBeUndefined();
    await check(wrong);
    expect(isOpen()).toBe(false);
    expect(button(show)).toBeDefined();
  });

  it('offers nothing to open when the answer came without a solution', async () => {
    await mount();
    await check(graded({ correct: false, solution: undefined }));
    expect(button(show)).toBeUndefined();
    expect(section().textContent).not.toContain(m.lookFirst);
  });

  it('reads in both languages', async () => {
    for (const locale of LOCALES) {
      await mount(<LessonExercises locale={locale} lessonId="L" />);
      await check(wrong);
      expect(section().textContent).toContain(exerciseMessages(locale).lookFirst);
      await check(pending);
      expect(section().textContent).toContain(exerciseMessages(locale).whileGrading);
      await click(button(examMessages(locale).showSolution));
      expect(section().querySelector('h4')?.textContent).toBe(exerciseMessages(locale).solution);
      await unmount();
      document.body.replaceChildren();
    }
  });
});

describe('the button', () => {
  it('moves the focus to the heading, and the hint is announced with the result', async () => {
    await mount();
    await check(wrong);
    expect(region()?.getAttribute('aria-live')).toBe('polite');
    expect(region()?.textContent).toContain(m.lookFirst);
    expect(button(show)?.closest('[aria-live]')).toBeNull();
    await click(button(show));
    expect(document.activeElement).toBe(section().querySelector('h4'));
    expect(region()?.textContent).not.toContain(m.lookFirst);
  });

  // By calls: the React of these tests leaves the same HTML alone, the one inside Next.js writes it again.
  it('writes only the solution, and typing nothing', async () => {
    await mount();
    await check(wrong);
    vi.mocked(renderMarkdown).mockClear();
    await click(button(show));
    await type('8');
    expect(vi.mocked(renderMarkdown).mock.calls).toEqual([[SOLUTION]]);
  });

  it('takes the place of nothing that a double click still presses', async () => {
    submit = pending;
    await mount();
    await check(pending);
    await after(300_000);
    await click(button(refresh));
    await click(button(show), 2);
    expect(isOpen()).toBe(false);
    await click(button(show));
    expect(isOpen()).toBe(true);
    // The second click finds the solution where the button was.
    expect((await click(section().querySelector('h4'), 2)).defaultPrevented).toBe(true);
    expect((await click(section().querySelector('h4'), 1)).defaultPrevented).toBe(false);
    expect((await click(section().querySelector('h4'), 2)).defaultPrevented).toBe(false);
  });
});

describe('the focus after a check in a lesson', () => {
  it.each([
    ['right', () => right, () => region()],
    ['wrong', () => wrong, () => button(examMessages('en').retry)],
    ['pending', () => pending, () => region()],
  ])('is on the page when the answer is %s, from the button that goes away', async (_, reply, expected) => {
    await mount();
    await type('7');
    submit = reply();
    button(m.check)?.focus();
    await click(button(m.check));
    expect(button(m.check)?.hidden).toBe(true);
    expect(document.activeElement).toBe(expected());
  });

  it('is on the feedback when "Refresh" goes away', async () => {
    await mount();
    await check(pending);
    await after(300_000);
    button(refresh)?.focus();
    await click(button(refresh));
    expect(button(refresh)).toBeUndefined();
    expect(document.activeElement).toBe(region());
  });
});

it('a held Enter makes lines in a text, and presses nothing elsewhere', async () => {
  exercise = { exerciseId: 'E', type: 'freeText', stem: 'Stem' };
  await mount();
  const held = (at: Element | null | undefined) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    at?.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(field()?.tagName).toBe('TEXTAREA');
  expect([held(field()), held(button(m.check))]).toEqual([false, true]);
});

describe('a grade that arrives late', () => {
  it('opens the solution when it is right or there is none, and leaves the focus where the student works', async () => {
    for (const grade of [{ correct: true }, { status: 'NOT_GRADED' }] as Partial<Attempt>[]) {
      late = grade;
      await mount();
      await check(pending);
      expect(isOpen()).toBe(false);
      field()?.focus();
      await after(2_000);
      expect(isOpen()).toBe(true);
      expect(document.activeElement).toBe(field());
      await unmount();
      document.body.replaceChildren();
    }
  });

  it('moves the focus to the solution from the button that goes away', async () => {
    late = { correct: true };
    await mount();
    await check(pending);
    await act(async () => button(show)?.focus());
    await after(2_000);
    expect(document.activeElement).toBe(section().querySelector('h4'));
  });

  it('leaves the solution as the student has it when it is wrong, and only then speaks of a mistake', async () => {
    late = { correct: false, score: 0, maxScore: 1 };
    await mount();
    await check(pending);
    expect(isOpen()).toBe(false);
    expect(region()?.textContent).toContain(m.whileGrading);
    await after(2_000);
    expect(region()?.textContent).toContain(m.lookFirst);
    expect(section().textContent).toContain(m.incorrect);
    expect(isOpen()).toBe(false);
    await check(pending);
    await click(button(show));
    const heading = section().querySelector('h4');
    await after(2_000);
    expect(section().textContent).toContain(m.incorrect);
    expect(isOpen()).toBe(true);
    expect(heading?.isConnected).toBe(true);
  });

  it('of an answer that was replaced opens nothing', async () => {
    late = { correct: true };
    await mount();
    await check(pending);
    await check(wrong);
    await after(10_000);
    expect(isOpen()).toBe(false);
  });
});

describe('after a reload', () => {
  it('a wrong answer is closed and says nothing aloud, a right one is open without the focus', async () => {
    latest = [attempt({ correct: false })];
    await mount();
    expect(isOpen()).toBe(false);
    expect(region()?.getAttribute('aria-live')).toBe('off');
    await click(button(show));
    expect(isOpen()).toBe(true);
    await unmount();
    document.body.replaceChildren();
    await mount();
    expect(isOpen()).toBe(false);
    await unmount();
    document.body.replaceChildren();
    latest = [attempt({ correct: true })];
    await mount();
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });
});

describe.each([
  ['practice', () => <PracticeView locale="en" owner="A" courseId="C" topicId="T" />, 'qm:exam:practice:C:T'],
  ['the review', () => <ReviewView locale="en" owner="A" />, 'qm:exam:practice:review:'],
])('in %s', (_, view, key) => {
  /** The same set in another tab, where the exercise now has this answer. */
  const elsewhere = async (extra: Partial<Attempt>) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? '') as object;
    localStorage.setItem(key, JSON.stringify({ ...saved, results: { E: attempt({ attemptId: 'X', ...extra }) } }));
    await act(async () => void window.dispatchEvent(new Event('storage')));
    await after(0);
  };

  it('the button opens the solution and does not ask for a grade', async () => {
    await mount(view());
    await check(pending);
    await after(300_000);
    const calls = gradeCalls;
    await click(button(show));
    expect(isOpen()).toBe(true);
    await after(3_000);
    expect(gradeCalls).toBe(calls);
    expect(button(refresh)).toBeDefined();
    await click(button(refresh));
    await after(3_000);
    expect(gradeCalls).toBeGreaterThan(calls);
  });

  it('an answer in another tab opens it only when it is right, and never closes it', async () => {
    await mount(view());
    await elsewhere({ correct: false });
    expect(isOpen()).toBe(false);
    await click(button(show));
    const heading = section().querySelector('h4');
    await elsewhere({ correct: false });
    expect(isOpen()).toBe(true);
    expect(heading?.isConnected).toBe(true);
    await elsewhere({ correct: true });
    await elsewhere({ correct: false });
    expect(isOpen()).toBe(true);
  });

  it('a right answer from another tab stays open when a wrong one follows there', async () => {
    await mount(view());
    await elsewhere({ correct: false });
    await elsewhere({ correct: true });
    expect(isOpen()).toBe(true);
    await elsewhere({ correct: false });
    expect(isOpen()).toBe(true);
  });
});

describe('an exercise with a grid', () => {
  const boxes = () => [...section().querySelectorAll<HTMLInputElement>('.qm-exam-grid input')];
  const fill = (i: number, text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(boxes()[i], text);
      boxes()[i]?.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const checkIt = async () => {
    await act(async () => section().querySelector<HTMLButtonElement>('button[type=submit]')?.click());
    await after(0);
  };

  it.each<[string, ReactNode]>([
    ['a lesson', <LessonExercises key="l" locale="en" lessonId="L" />],
    ['practice', <PracticeView key="p" locale="en" courseId="C" topicId="T" owner="A" />],
    ['the review', <ReviewView key="r" locale="en" owner="A" />],
    ['my mistakes', <MistakesView key="m" locale="en" owner="A" />],
  ])('has its boxes in %s', async (_, view) => {
    exercise = { exerciseId: 'E', type: 'symbolic', stem: 'Stem', grid: { rows: 3, cols: 1 } };
    await mount(view);
    expect(boxes().map((b) => b.getAttribute('aria-label'))).toEqual(['Row 1, column 1', 'Row 2, column 1', 'Row 3, column 1']);
  });

  it('says which box is missing, keeps the draft, and reads a typical error once, before the solution', async () => {
    exercise = { exerciseId: 'E', type: 'symbolic', stem: 'Stem', grid: { rows: 2, cols: 1 } };
    submit = graded({ correct: false, feedback: 'ZQX typical' });
    await mount();
    await fill(0, '1');
    await checkIt();
    expect(section().querySelector('[role=alert]')?.textContent).toContain('Row 2, column 1 is empty.');
    expect(section().querySelector('.qm-exercise-result')).toBeNull();
    // The note and the mark stay while the student goes from the button to the box.
    await act(async () => (button(m.check)?.focus(), boxes()[1]?.focus()));
    expect(section().querySelector('[role=alert]')).not.toBeNull();
    expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(['false', 'true']);
    await unmount();
    await mount();
    expect(boxes().map((b) => b.value)).toEqual(['1', '']);
    // Leaving a matrix that is not finished is no fault.
    await act(async () => (boxes()[0]?.focus(), boxes()[0]?.blur()));
    expect(section().querySelector('[role=alert]')).toBeNull();

    // "2," on the way to "2,5" is a fault only when it is checked.
    const alert = () => section().querySelector('[role=alert]')?.textContent;
    await checkIt();
    expect(alert()).toContain('is empty');
    await fill(1, '2,');
    expect(alert()).toBeUndefined();
    await checkIt();
    expect(alert()).toContain('Row 2, column 1. The comma is unclear.');
    await fill(1, '2,5');
    expect(alert()).toBeUndefined();

    await fill(1, '2');
    await checkIt();
    expect(section().textContent?.split('ZQX typical')).toHaveLength(2);
    expect(region()?.textContent).toContain('ZQX typical');
    expect(region()?.contains(button(show) ?? null)).toBe(false);
    expect(document.activeElement).toBe(button(examMessages('en').retry));
    const said = region()?.querySelector('.qm-exercise-result + div');
    await click(button(show));
    expect(isOpen()).toBe(true);
    expect(region()?.querySelector('.qm-exercise-result + div')).toBe(said);
  });
});
