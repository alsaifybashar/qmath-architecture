// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import type { ExamResultItem } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A/result' }));
const { ExamResultView } = await import('./result');

type Reply = () => Response | Promise<Response>;
const down: Reply = () => Response.json({ status: 503 }, { status: 503 });
const ID = '01J00000000000000000000000';

const graded = (n: number, score: number, more: Partial<ExamResultItem> = {}): ExamResultItem => ({ questionId: `Q${n}`, status: 'GRADED', score, maxScore: 1, ...more });
let items: ExamResultItem[];
let gradingStatus: string;
let answers: Record<string, unknown>;
let replies: Record<'result' | 'review' | 'state' | 'attempts' | 'templates' | 'catalog', Reply>;
let calls: string[];
let statuses: ReturnType<typeof parseClientConfig>;
let box: HTMLElement;
let root: Root | undefined;

const m = examMessages('en');
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const text = () => box.textContent ?? '';
const buttons = () => [...box.querySelectorAll('button')].map((b) => b.textContent);
const button = (name: string) => {
  const found = [...box.querySelectorAll('button')].find((b) => b.textContent === name);
  if (!found) throw new Error(`no button ${name} among ${buttons().join()}`);
  return found;
};
const press = async (name: string) => {
  await act(async () => button(name).click());
  await wait();
};
const heading = () => box.querySelector('h2')?.textContent;
const focused = () => document.activeElement?.textContent;
const count = (call: string) => calls.filter((c) => c === call).length;
const practice = () => box.querySelector('a[href*="/practice/"]')?.getAttribute('href');

async function open(locale: Locale = 'en') {
  document.documentElement.lang = locale;
  root = createRoot(box);
  await act(async () =>
    root?.render(
      <ModuleStatusContext value={{ statuses, settled: true }}>
        <ExamResultView locale={locale} attemptId="A" />
      </ModuleStatusContext>,
    ),
  );
  await wait();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  items = Array.from({ length: 20 }, (_, i) => graded(i + 1, 1));
  items[2] = graded(3, 0.5, { feedback: 'ZQX feedback', steps: [{ step: 'ZQX step', awarded: 0.5, maxScore: 1, comment: 'ZQX comment' }] });
  items[6] = graded(7, 0);
  items[8] = { questionId: 'Q9', status: 'NOT_GRADED', maxScore: 1 };
  items[11] = graded(12, 0, { status: 'UNDETERMINED' });
  gradingStatus = 'COMPLETE';
  answers = { Q3: 'x^2', Q12: '2*x*(' };
  statuses = {};
  calls = [];
  replies = {
    result: () => Response.json({ attemptId: 'A', gradingStatus, score: 16.5, maxScore: 19, passed: true, items }),
    review: () => Response.json({ attemptId: 'A', items: items.map(({ questionId }) => ({ questionId, solution: `ZQX solution ${questionId} $x^2$`, answer: answers[questionId] })) }),
    state: () => Response.json({ questions: items.map(({ questionId }) => ({ questionId, type: 'symbolic', stem: `Stem ${questionId} with **bold**`, maxScore: 1 })) }),
    attempts: () => Response.json({ items: [{ attemptId: 'B', templateId: 'T0' }, { attemptId: 'A', templateId: 'T1' }], nextCursor: null }),
    templates: () => Response.json({ items: [{ templateId: 'T0', courseId: 'C0' }, { templateId: 'T1', courseId: ID }] }),
    catalog: () => Response.json({ locale: 'en', courses: [{ courseId: ID, title: 'Calculus', premium: false }] }),
  };
  vi.stubGlobal('fetch', async (url: string) => {
    const call = url.endsWith('/result') ? 'result' : url.endsWith('/review') ? 'review' : url.endsWith('/exams/A') ? 'state' : url.includes('/exams?') ? 'attempts' : url.endsWith('/exam-templates') ? 'templates' : url.endsWith('/catalog.json') ? 'catalog' : undefined;
    if (!call) throw new Error(`unexpected ${url}`);
    calls.push(call);
    return replies[call]();
  });
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  box.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('going through the mistakes', () => {
  it('shows the text of a typical error with the result, before the solution', async () => {
    items[2] = graded(3, 0, { feedback: 'ZQX typical' });
    items[6] = graded(7, 0, { feedback: 'ZQX of an AI', steps: [] });
    await open();
    await press(m.mistakes(3));
    expect(text().split('ZQX typical')).toHaveLength(2);
    expect(text().indexOf('ZQX typical')).toBeLessThan(text().indexOf(m.showSolution));
    await press(m.showSolution);
    expect(text().split('ZQX typical')).toHaveLength(2);
    // Not that of an AI, also when it has no steps.
    await press(m.next);
    expect(text()).not.toContain('ZQX of an AI');
    await press(m.showSolution);
    expect(text()).toContain('ZQX of an AI');
  });

  it('shows only the wrong answers, one at a time, each solution after it is asked for', async () => {
    await open();
    expect(buttons()).toEqual([m.mistakes(3), m.showSolutions]);
    expect(count('review')).toBe(0);
    await press(m.mistakes(3));

    // Partial points, with the feedback and the steps kept back.
    expect(heading()).toBe('Question 3 of 20');
    expect(focused()).toBe('Question 3 of 20');
    expect(document.getElementById(box.querySelector('h2')?.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Mistake 1 of 3');
    expect(box.querySelectorAll('h2')).toHaveLength(1);
    // A list inside a question has the same margins as in the list of all questions.
    expect(box.querySelector('ol[role=none].qm-exam-questions > li[role=none] > h2')).not.toBeNull();
    expect(box.querySelector('strong')?.textContent).toBe('bold');
    expect(text()).toContain('Graded · 0.5 / 1 points');
    expect(text()).toContain('x^2');
    expect(text()).toContain(m.tryAgain);
    expect(box.innerHTML).not.toContain('ZQX');
    expect(buttons()).toEqual([m.showSolution, m.previous, m.next, m.close]);
    expect(button(m.previous).disabled).toBe(true);

    await press(m.showSolution);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(m.solution);
    for (const part of ['ZQX feedback', 'ZQX step', 'ZQX comment', 'ZQX solution Q3']) expect(focused()).toContain(part);
    expect(box.querySelector('.katex')).not.toBeNull();
    expect(text()).not.toContain(m.tryAgain);

    // Unanswered.
    await press(m.next);
    expect([heading(), focused()]).toEqual(['Question 7 of 20', 'Question 7 of 20']);
    expect(text()).toContain(m.noAnswer);
    expect(box.innerHTML).not.toContain('ZQX');

    // Unreadable, and the last one: question 9 is not graded, so it is no mistake.
    await press(m.next);
    expect(heading()).toBe('Question 12 of 20');
    expect(text()).toContain(m.status.UNDETERMINED);
    expect(text()).toContain('2*x*(');
    expect(button(m.next).disabled).toBe(true);

    // A solution that was open is closed again.
    await press(m.previous);
    await press(m.previous);
    expect(heading()).toBe('Question 3 of 20');
    expect(box.innerHTML).not.toContain('ZQX');

    await press(m.close);
    expect(focused()).toBe(m.mistakes(3));
    expect(box.querySelectorAll('h2')).toHaveLength(20);
    expect(count('review') + count('state')).toBe(2);
  });

  it('shares one load with Show solutions, which is as it was left after Close', async () => {
    await open();
    await press(m.showSolutions);
    expect(text()).toContain('ZQX solution Q1 ');
    await press(m.mistakes(3));
    expect(box.innerHTML).not.toContain('ZQX');
    expect(text()).not.toContain(m.solutionsShown);
    await press(m.close);
    expect(text()).toContain('ZQX solution Q20');
    await press(m.hideSolutions);
    expect(text()).not.toContain('ZQX solution');
    expect(count('review') + count('state')).toBe(2);
  });

  it('works in Swedish with one mistake, which has nothing to move to', async () => {
    const sv = examMessages('sv');
    items = [graded(1, 1), graded(2, 0)];
    await open('sv');
    await press(sv.mistakes(1));
    expect(text()).toContain('Poäng: 16,5 av 19');
    expect(heading()).toBe('Fråga 2 av 2');
    expect(text()).toContain('Fel 1 av 1');
    expect(buttons()).toEqual([sv.showSolution, sv.close]);
  });

  it.each<[string, Reply, string]>([
    ['a refusal', () => Response.json({ status: 403, code: 'TIER_REQUIRED' }, { status: 403 }), m.solutionsPremium],
    ['an outage', down, m.loadFailed],
    ['maintenance', () => Response.json({ status: 503, code: 'MAINTENANCE' }, { status: 503 }), m.maintenance],
    ['a lost connection', () => Promise.reject(new TypeError('offline')), m.loadFailed],
  ])('explains %s under both buttons, keeps the focus, and loads at the next press', async (_, reply, expected) => {
    const good = replies.review;
    replies.review = reply;
    await open();
    button(m.mistakes(3)).focus();
    await press(m.mistakes(3));
    expect(box.querySelector('[role=alert]')?.textContent).toBe(expected);
    expect(buttons()).toEqual([m.mistakes(3), m.showSolutions]);
    expect(focused()).toBe(m.mistakes(3));
    expect(box.querySelectorAll('h2')).toHaveLength(20);

    replies.review = good;
    await press(m.mistakes(3));
    expect(heading()).toBe('Question 3 of 20');
    expect(box.querySelector('[role=alert]')).toBeNull();
  });

  it('asks a signed-out student to sign in', async () => {
    replies.review = () => Response.json({ status: 401 }, { status: 401 });
    await open();
    await press(m.mistakes(3));
    expect(box.querySelector('a[href^="/en/sign-in?next="]')).not.toBeNull();
  });

  it('loads once when both buttons are pressed while it loads', async () => {
    const good = replies.review;
    replies.review = async () => (await new Promise((r) => setTimeout(r, 1_000)), good());
    await open();
    await press(m.mistakes(3));
    await press(m.showSolutions);
    await press(m.mistakes(3));
    expect(box.querySelector('[role=status]')?.textContent).toBe(m.loading);
    await wait(1_000);
    expect(heading()).toBe('Question 3 of 20');
    expect(count('review')).toBe(1);
  });

  it('keeps the question, the open solution and the focus while grading goes on, also through a failed update', async () => {
    const pending = items.map((i) => (['Q3', 'Q12'].includes(i.questionId) ? { questionId: i.questionId, status: 'GRADING_AI' as const, maxScore: 1 } : i));
    const finished = items;
    items = pending;
    gradingStatus = 'GRADING_AI';
    await open();
    expect(text()).toContain(m.stillGrading);
    await press(m.mistakes(1));
    await press(m.showSolution);
    const solution = document.activeElement;

    const good = replies.result;
    replies.result = down;
    const region = box.querySelector('[role=status]');
    expect(region?.textContent).toBe(m.stillGrading);
    await wait(2_000);
    expect(count('result')).toBe(2);
    expect(region?.textContent).toBe(m.stillGrading + m.updateFailed);
    expect(document.activeElement).toBe(solution);
    // A second failure changes nothing on the page, so it is not announced again.
    const page = box.innerHTML;
    const changes = new MutationObserver(() => undefined);
    changes.observe(box, { subtree: true, childList: true, characterData: true, attributes: true });
    await wait(4_000);
    expect(count('result')).toBe(3);
    expect([box.innerHTML, changes.takeRecords().length]).toEqual([page, 0]);
    changes.disconnect();

    replies.result = good;
    items = finished;
    gradingStatus = 'COMPLETE';
    await wait(8_000);
    expect(text()).not.toContain(m.updateFailed);
    expect(text()).not.toContain(m.stillGrading);
    expect(heading()).toBe('Question 7 of 20');
    expect(text()).toContain('Mistake 2 of 3');
    expect(text()).toContain('ZQX solution Q7');
    expect(document.activeElement).toBe(solution);
    await press(m.previous);
    expect(heading()).toBe('Question 3 of 20');
  });

  it('says why the updates failed after the last try, and goes on with Refresh', async () => {
    gradingStatus = 'GRADING_AI';
    await open();
    const good = replies.result;
    replies.result = () => Response.json({ status: 503, code: 'MAINTENANCE', message: { en: 'Back at 10', sv: 'Åter 10' } }, { status: 503 });
    const region = box.querySelector('[role=status]');
    await wait(2_000);
    expect(region?.textContent).toBe(`${m.stillGrading}Back at 10`);
    replies.result = down;
    await wait(300_000);
    expect(region?.textContent).toBe(m.loadFailed + m.refresh);
    await press(m.refresh);
    expect(region?.textContent).toBe(m.stillGrading + m.updateFailed);
    replies.result = good;
    await wait(2_000);
    expect(region?.textContent).toBe(m.stillGrading);
    // Without a failure the last try says what it says today.
    await wait(300_000);
    expect(region?.textContent).toBe(m.gradingGaveUp + m.refresh);
  });

  it('shows the options of a multiple-choice question in their order, and marks none as right', async () => {
    items = [graded(1, 0), graded(2, 0)];
    answers = { Q1: 'none of *these*' };
    const options = ['$x^2$', 'none of *these*', '$\\dfrac{1}{2}$'];
    replies.state = () => Response.json({ questions: [{ questionId: 'Q1', type: 'mc', stem: 'Which?', maxScore: 1, options }, { questionId: 'Q2', type: 'tf', stem: 'Is it?', maxScore: 1 }] });
    await open();
    await press(m.mistakes(2));
    const list = box.querySelector('ul');
    expect(list?.getAttribute('aria-label')).toBe(m.options);
    const rows = [...(list?.children ?? [])];
    expect(rows.map((r) => r.querySelectorAll('.katex').length)).toEqual([1, 0, 1]);
    expect(rows[1]?.innerHTML).toContain('none of <em>these</em>');
    expect(rows.map((r) => r.attributes.length)).toEqual([0, 0, 0]);
    expect(list && box.querySelector('h3') && list.compareDocumentPosition(box.querySelector('h3') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // The same class in both views, which wraps a long option as the list does.
    const chosen = () => box.querySelector('h3 + p.qm-exam-chosen')?.textContent;
    expect(chosen()).toBe('none of these');
    expect(readFileSync(`${import.meta.dirname}/exams.css`, 'utf8')).toMatch(/\.qm-exam-choices > li,\s*\.qm-exam-chosen \{\s*overflow: auto hidden;\s*overflow-wrap: anywhere;/);
    await press(m.next);
    expect(box.querySelector('ul')).toBeNull();
    await press(m.close);
    await press(m.showSolutions);
    expect(chosen()).toBe('none of these');
  });

  it('counts an unreadable answer without a score, and writes no points for it', async () => {
    items = [graded(1, 1), { questionId: 'Q2', status: 'UNDETERMINED', maxScore: 1 }];
    await open();
    await press(m.mistakes(1));
    expect(heading()).toBe('Question 2 of 2');
    expect(box.querySelector('.qm-exam-grade')?.textContent).toBe(m.status.UNDETERMINED);
  });

  it('ignores a second click that lands on another button and a held Enter, but not quick presses of one button', async () => {
    items[13] = graded(14, 0);
    await open();
    const click = async (name: string, detail: number) => {
      await act(async () => void button(name).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));
      await wait();
    };
    await click(m.mistakes(4), 1);
    await click(m.showSolution, 2);
    await click(m.next, 3);
    expect(heading()).toBe('Question 3 of 20');
    expect(buttons()).toContain(m.showSolution);
    // Another place, and a screen reader.
    await click(m.showSolution, 1);
    await click(m.next, 2);
    expect(heading()).toBe('Question 3 of 20');
    await click(m.next, 0);
    expect(heading()).toBe('Question 7 of 20');
    await click(m.next, 2);
    await click(m.next, 3);
    expect(heading()).toBe('Question 14 of 20');
    // At the end "Next" does nothing, and what comes to its place is not pressed either.
    await click(m.next, 4);
    await click(m.close, 5);
    expect(heading()).toBe('Question 14 of 20');
    await click(m.close, 1);
    await click(m.showSolutions, 2);
    expect(text()).not.toContain('ZQX solution');
    await click(m.showSolutions, 1);
    expect(text()).toContain('ZQX solution');

    for (const repeat of [true, false]) {
      const enter = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
      await act(async () => void button(m.mistakes(4)).dispatchEvent(enter));
      expect(enter.defaultPrevented).toBe(repeat);
    }
  });

  it('offers nothing to go through without a mistake, and says that all was right only when all was graded', async () => {
    items = [graded(1, 1), graded(2, 1)];
    await open();
    expect(buttons()).toEqual([m.showSolutions]);
    expect(text()).toContain(m.allRight);
    await act(async () => root?.unmount());

    items = [graded(1, 1), { questionId: 'Q2', status: 'NOT_GRADED', maxScore: 1 }];
    await open();
    expect(buttons()).toEqual([m.showSolutions]);
    expect(text()).not.toContain(m.allRight);
    await act(async () => root?.unmount());

    // A rubric can give 0 points in all: then nobody knows whether the answer was right.
    items = [graded(1, 1), graded(2, 0, { maxScore: 0 })];
    await open();
    expect(buttons()).toEqual([m.showSolutions]);
    expect(text()).not.toContain(m.allRight);
  });
});

describe('the link to practice', () => {
  it('comes after the result, stands beside the buttons and at the last mistake', async () => {
    const good = replies.templates;
    replies.templates = async () => (await new Promise((r) => setTimeout(r, 3_000)), good());
    await open();
    expect(buttons()).toEqual([m.mistakes(3), m.showSolutions]);
    expect(practice()).toBeUndefined();
    await wait(3_000);
    expect(practice()).toBe(`/en/practice/${ID}`);
    await press(m.mistakes(3));
    expect(practice()).toBeUndefined();
    await press(m.next);
    await press(m.next);
    expect(practice()).toBe(`/en/practice/${ID}`);
  });

  const catalog = (course: object): Reply => () => Response.json({ locale: 'en', courses: [{ courseId: ID, title: 'Calculus', premium: false, ...course }] });
  const topics = (...has: (boolean | undefined)[]) => ({ topics: has.map((hasExercises, i) => ({ topicId: `K${i}`, title: 'K', hasExercises })) });
  it.each<[string, () => void, boolean]>([
    ['an exam that is not on the first page', () => (replies.attempts = () => Response.json({ items: [{ attemptId: 'B', templateId: 'T1' }], nextCursor: 'c' })), false],
    ['an exam that is no longer on offer', () => (replies.templates = () => Response.json({ items: [{ templateId: 'T0', courseId: ID }] })), false],
    ['a course that is not in the catalogue', () => (replies.catalog = catalog({ courseId: 'other' })), false],
    ['a course without exercises', () => (replies.catalog = catalog(topics(false, false))), false],
    ['a course with exercises on one topic', () => (replies.catalog = catalog(topics(false, true))), true],
    ['an older catalogue', () => (replies.catalog = catalog(topics(undefined))), true],
    ['failed attempts', () => (replies.attempts = down), false],
    ['failed exams on offer', () => (replies.templates = down), false],
    ['a failed catalogue', () => (replies.catalog = down), false],
    ['practice in maintenance', () => (statuses = parseClientConfig({ modules: { adaptive: { maintenance: true } } })), false],
    ['a result that is still being graded', () => (gradingStatus = 'PARTIAL'), false],
  ])('for %s', async (_, set, shown) => {
    set();
    await open();
    expect(practice()).toBe(shown ? `/en/practice/${ID}` : undefined);
    expect(box.querySelector('[role=alert]')).toBeNull();
    expect(buttons()).toEqual([m.mistakes(3), m.showSolutions]);
  });
});

it('prints a result without what is new on the screen', async () => {
  await open();
  const css = readFileSync(`${import.meta.dirname}/exams.css`, 'utf8');
  expect(css).toMatch(/@media print \{\s*\.qm-exam-onscreen \{\s*display: none;/);
  const row = [...(box.querySelector('.qm-exam-actions')?.children ?? [])].filter((e) => !e.matches('.qm-exam-onscreen'));
  expect(row.map((e) => e.textContent)).toEqual([m.showSolutions]);
});
