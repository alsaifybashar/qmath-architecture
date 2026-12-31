// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type Locale } from '../../i18n/config';
import { examMessages } from '../exams/messages';
import { exerciseMessages } from '../exercises/messages';
import { practiceMessages } from './messages';
import { PracticeView } from './practice-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/practice/C/T' }));

const m = practiceMessages('en');
const x = exerciseMessages('en');
const e = examMessages('en');
const RIGHT = { correct: true, score: 1, maxScore: 1, feedback: '', solution: 'S' };
const WRONG = { ...RIGHT, correct: false, score: 0 };
const PARTLY = { ...WRONG, score: 0.6 };
const PENDING = { attemptId: 'P', status: 'GRADING_AI', solution: 'S' };

let root: Root;
let replies: Record<string, { status: number; body: object }>;
/** The grade that a poll brings. */
let late: object;
/** The exercises of a new set. */
let picked: string[];
let submits: number;
/** A submit waits for it. */
let gate: Promise<void> | undefined;

const flush = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const mount = async (locale: Locale = 'en') => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<PracticeView locale={locale} owner="U" courseId="C" topicId="T" />));
  await flush();
};
const reload = async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  await mount();
};
const seen = (at: Element) => !at.closest('[hidden]');
const onScreen = () => [...document.querySelectorAll('.qm-exercise')].filter(seen).map((s) => /Stem (\w)/.exec(s.textContent ?? '')?.[1]);
const buttons = () => [...document.querySelectorAll('button')].filter(seen);
const button = (name: string) => buttons().find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
const primary = () => buttons().filter((b) => b.type === 'submit' || b.classList.contains('qm-button')).map((b) => b.textContent);
const press = async (name: string, detail = 1) => {
  const at = button(name);
  await act(async () => (at?.focus(), at?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))));
  await flush();
};
const choose = (n = 0) => act(async () => [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')].filter(seen)[n]?.click());
const answer = async () => {
  await choose();
  await press(x.check);
};
const result = () => document.querySelector('.qm-set-result');
const pose = (at: string) => document.querySelector(`${at} [data-pose]`)?.getAttribute('data-pose');

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  replies = {};
  late = { ...WRONG, status: 'GRADED' };
  picked = ['A', 'B', 'C'];
  submits = 0;
  gate = undefined;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/practice-sets')) return Response.json({ itemIds: picked, unattemptedCount: 3 });
    if (url.includes('/content/v1/exercises?ids=')) return Response.json({ items: (url.split('ids=')[1] ?? '').split(',').map((exerciseId) => ({ exerciseId, type: 'mc', stem: `Stem ${exerciseId}`, options: ['1', '2', '3'] })) });
    if (init?.method === 'POST') {
      submits++;
      await gate;
      const { status, body } = replies[/exercises\/(\w)\/attempts/.exec(url)?.[1] ?? ''] ?? { status: 200, body: RIGHT };
      return Response.json(body, { status });
    }
    if (url.includes('/exercise-attempts/')) return Response.json({ attemptId: 'P', submittedAt: new Date().toISOString(), ...late });
    return Response.json({ items: [], courses: [] });
  });
  await mount();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a set, one exercise at a time', () => {
  it('goes from question to question to the result, with one main button and the focus each time', async () => {
    expect([onScreen(), primary(), button(m.previous)]).toEqual([['A'], [x.check], undefined]);
    await answer();
    expect(primary()).toEqual([m.next]);
    expect(document.activeElement).toBe(button(m.next));
    await press(m.next);
    expect([onScreen(), primary()]).toEqual([['B'], [x.check]]);
    expect(document.activeElement?.textContent).toContain('Stem B');
    expect(document.querySelector<HTMLProgressElement>('.qm-set-top progress')?.value).toBe(1);
    await answer();
    await press(m.next);
    await answer();
    expect(result()?.closest('[hidden]')).not.toBeNull();
    await press(m.seeResult);
    expect([onScreen(), primary()]).toEqual([[], [m.newSet]]);
    expect(result()?.closest('[hidden]')).toBeNull();
    expect(result()?.textContent).toContain(m.right(3, 3));
    expect(document.activeElement?.id).toBe('qm-set-result');
    expect(document.body.textContent).not.toContain(m.mistakes);
    expect(pose('.qm-set-pip')).toBe('cheer');
    expect(document.querySelector('.qm-set-pip .qm-confetti')).not.toBeNull();
  });

  it('has a quiet button for a new set, and on the result a main one, with no second way back to the course', async () => {
    const back = () => [...document.querySelectorAll('a')].find((a) => a.textContent === m.toCourse)?.getAttribute('href');
    expect([button(m.newSet)?.className, back()]).toEqual(['qm-button-quiet', undefined]);
    expect(document.body.textContent).toContain(m.intro);
    for (const on of [m.next, m.next, m.seeResult]) {
      await answer();
      await press(on);
    }
    expect([button(m.newSet)?.className, back()]).toEqual(['qm-button', undefined]);
    expect(document.body.textContent).not.toContain(m.intro);
  });

  it('comes back to a skipped exercise, and offers no way on from the last one that is open', async () => {
    await press(m.skip);
    expect(onScreen()).toEqual(['B']);
    await answer();
    await press(m.next);
    await answer();
    await press(m.next);
    expect(onScreen()).toEqual(['A']);
    expect([button(m.skip), button(m.next), button(m.seeResult)]).toEqual([undefined, undefined, undefined]);
    await answer();
    expect(button(m.seeResult)).toBeDefined();
  });

  it('starts after a reload at the first exercise without an answer', async () => {
    await answer();
    await reload();
    expect(onScreen()).toEqual(['B']);
    expect(document.activeElement).toBe(document.body);
    await press(m.previous);
    expect(onScreen()).toEqual(['A']);
    // The earlier result, and nothing to check.
    expect(primary()).toEqual([m.next]);
  });

  it('leads from the result to each mistake and back', async () => {
    replies = { B: { status: 200, body: WRONG } };
    for (const on of [m.next, m.next, m.seeResult]) {
      await answer();
      await press(on);
    }
    expect(result()?.textContent).toContain(m.right(2, 3));
    expect(pose('.qm-set-pip')).toBe('idle');
    expect(document.querySelector('.qm-confetti')).toBeNull();
    expect(button(x.exercise(1))).toBeUndefined();
    await press(x.exercise(2));
    expect(onScreen()).toEqual(['B']);
    await press(m.seeResult);
    expect(document.activeElement?.id).toBe('qm-set-result');
  });

  it('lists an answer that is right in part, and not one that was put right later', async () => {
    replies = { A: { status: 200, body: PARTLY }, B: { status: 200, body: WRONG } };
    await answer();
    await press(m.next);
    await answer();
    replies = {};
    await press(e.retry);
    await press(x.check);
    await press(m.next);
    await answer();
    await press(m.seeResult);
    expect(result()?.textContent).toContain(m.right(1, 3));
    expect(result()?.textContent).toContain(m.retried);
    expect([1, 2, 3].map((n) => button(x.exercise(n)) !== undefined)).toEqual([true, false, false]);
  });

  it('keeps a finished set over a reload until its result was on screen', async () => {
    for (const on of [m.next, m.next]) {
      await answer();
      await press(on);
    }
    await answer();
    picked = ['D'];
    await reload();
    expect([onScreen(), primary()]).toEqual([[], [m.newSet]]);
    expect(result()?.textContent).toContain(m.right(3, 3));
    await reload();
    expect(onScreen()).toEqual(['D']);
  });

  it('does not bring back a result that was seen, also after another try', async () => {
    replies = { C: { status: 200, body: WRONG } };
    for (const on of [m.next, m.next, m.seeResult]) {
      await answer();
      await press(on);
    }
    await press(x.exercise(3));
    await press(e.retry);
    await press(x.check);
    picked = ['D'];
    await reload();
    expect(onScreen()).toEqual(['D']);
  });

  it('lets the student go on while an answer is graded, and the late grade reaches the result', async () => {
    replies = { A: { status: 202, body: PENDING } };
    await answer();
    expect(primary()).toEqual([m.next]);
    for (const on of [m.next, m.next]) {
      await press(on);
      await answer();
    }
    const at = document.activeElement;
    await flush(2_000);
    expect(document.activeElement).toBe(at);
    await press(m.seeResult);
    expect(result()?.textContent).toContain(m.right(2, 3));
    expect(button(x.exercise(1))).toBeDefined();
  });

  it('drops the second press of a double click, which would land on the next exercise', async () => {
    await answer();
    await press(m.next);
    await press(m.skip, 2);
    expect(onScreen()).toEqual(['B']);
    await press(m.skip);
    expect(onScreen()).toEqual(['C']);
  });

  it('takes quick presses on "Previous exercise" one by one', async () => {
    await press(m.skip);
    await press(m.skip);
    expect(onScreen()).toEqual(['C']);
    await press(m.previous);
    await press(m.previous, 2);
    expect(onScreen()).toEqual(['A']);
  });

  it('can go on when an answer could not be checked', async () => {
    replies = { A: { status: 400, body: {} } };
    await answer();
    expect(document.querySelector('.qm-exercise')?.textContent).toContain(x.rejected);
    expect(primary()).toEqual([x.check]);
    await press(m.skip);
    expect(onScreen()).toEqual(['B']);
  });

  it('has its words in both languages', async () => {
    for (const locale of LOCALES) {
      await act(async () => root.unmount());
      document.body.replaceChildren();
      localStorage.clear();
      await mount(locale);
      expect(button(practiceMessages(locale).skip)).toBeDefined();
    }
  });
});

describe('after a check', () => {
  const actions = () => [...document.querySelectorAll('.qm-exercise-actions button')].filter(seen).map((b) => b.textContent);

  it('has the main button first in the page, and a late grade that moves it leaves the focus there', async () => {
    replies = { A: { status: 202, body: PENDING } };
    await answer();
    expect(actions()).toEqual([m.next, e.showSolution]);
    const next = button(m.next);
    expect(document.activeElement).toBe(next);
    await flush(2_000);
    expect(actions()).toEqual([e.retry, e.showSolution, m.next]);
    expect(button(m.next)).toBe(next);
    expect(document.activeElement).toBe(next);
    await press(e.showSolution);
    expect(actions()).toEqual([m.next, e.retry]);
  });

  it('scrolls to the main button and then to the result, which stays on a small screen', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    replies = { A: { status: 200, body: WRONG } };
    await answer();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(scrolled.mock.contexts).toEqual([button(e.retry), document.querySelector('.qm-exercise-result')]);
    expect(scrolled.mock.calls).toEqual([[{ block: 'nearest' }], [{ block: 'nearest' }]]);
    vi.restoreAllMocks();
  });

  it('a wrong answer offers another try first, which brings the button back and the focus to the answer', async () => {
    replies = { A: { status: 200, body: WRONG } };
    await answer();
    expect(document.querySelector('.qm-exercise-feedback')?.getAttribute('data-result')).toBe('wrong');
    expect(primary()).toEqual([e.retry]);
    expect(document.activeElement).toBe(button(e.retry));
    await press(e.retry);
    expect(primary()).toEqual([x.check]);
    expect((document.activeElement as HTMLInputElement).checked).toBe(true);
    await press(x.check);
    expect(submits).toBe(2);
    await press(e.showSolution);
    expect(primary()).toEqual([m.next]);
    await choose(1);
    expect(primary()).toEqual([x.check]);
  });

  it('keeps the focus on the button while it waits, and sends the answer once', async () => {
    let arrive = () => {};
    gate = new Promise((resolve) => (arrive = resolve));
    await answer();
    const check = button(x.check);
    expect(document.activeElement).toBe(check);
    expect([check?.disabled, check?.getAttribute('aria-disabled')]).toEqual([false, 'true']);
    await press(x.check);
    expect(submits).toBe(1);
    // The next answer is chosen meanwhile: it stays with the student.
    await choose(1);
    const radio = [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')].filter(seen)[1];
    radio?.focus();
    arrive();
    await flush();
    expect(document.activeElement).toBe(radio);
    expect(primary()).toEqual([x.check]);
  });

  it('drops the second press of a double click on "Check answer", which would land on "Try again"', async () => {
    replies = { A: { status: 200, body: WRONG } };
    await answer();
    await press(e.retry, 2);
    expect(primary()).toEqual([e.retry]);
    await press(e.retry);
    expect(primary()).toEqual([x.check]);
  });

  it('offers another try when the answer could not be graded, and leads on', async () => {
    replies = { A: { status: 202, body: PENDING } };
    late = { status: 'NOT_GRADED' };
    await answer();
    await flush(2_000);
    expect(document.querySelector('.qm-exercise')?.getAttribute('data-result')).toBe('ungraded');
    expect(primary()).toEqual([m.next]);
    await press(e.retry);
    expect(primary()).toEqual([x.check]);
  });

  it('shows an answer that could not be read as that, not as a wrong one', async () => {
    replies = { A: { status: 200, body: { ...WRONG, status: 'UNDETERMINED' } } };
    await answer();
    expect(document.querySelector('.qm-exercise-feedback')?.getAttribute('data-result')).toBe('unread');
    expect(document.querySelector('.qm-exercise-result svg')?.classList.contains('qm-mark')).toBe(true);
  });

  it('leaves out feedback that only says the verdict again, and shows any other', async () => {
    replies = { A: { status: 200, body: { ...WRONG, feedback: 'Not correct.' } } };
    await answer();
    const said = () => document.querySelector('.qm-exercise-feedback')?.textContent;
    expect(said()).not.toContain('Not correct.');
    replies = { A: { status: 200, body: { ...WRONG, feedback: 'Mind the sign.' } } };
    await press(e.retry);
    await press(x.check);
    expect(said()).toContain('Mind the sign.');
  });

  it('a held Enter presses nothing again', async () => {
    replies = { A: { status: 200, body: WRONG } };
    await answer();
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
  });
});
