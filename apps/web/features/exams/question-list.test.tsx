// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n/config';
import type { ExamQuestion } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));
const { ExamAttempt } = await import('./attempt');

const NO_CONTENT = () => new Response(null, { status: 204 });
let remainingSec: number;
let answers: Record<string, unknown>;
let onSave: () => Response;
let submits: number;
let onSubmit: () => Response;
let box: HTMLElement;
let root: Root | undefined;

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function open(count: number, locale: Locale = 'en') {
  const questions: ExamQuestion[] = Array.from({ length: count }, (_, i) => ({ questionId: `Q${i + 1}`, type: 'numeric', stem: `Stem ${i + 1}`, maxScore: 1 }));
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/answers/')) return onSave();
    if (url.endsWith('/submit')) return (submits++, onSubmit());
    if (url.endsWith('/exams/A') && !init?.method) return Response.json({ attemptId: 'A', status: 'ACTIVE', deadline: '2026-12-26T12:00:00Z', remainingSec, questions, answers });
    return new Response('{}', { status: 404 });
  });
  root = createRoot(box);
  await act(async () => root?.render(<ExamAttempt locale={locale} attemptId="A" />));
  await wait(0);
}

const links = () => [...box.querySelectorAll<HTMLAnchorElement>('nav a')];
const names = () => links().map((a) => a.getAttribute('aria-label'));
const summary = () => box.querySelector('nav summary')?.textContent;
const spoken = () => box.querySelector('.qm-exam-bar > .qm-exam-spoken')?.textContent;
const clock = () => box.querySelector('[role=timer]')?.textContent;
const focused = () => document.activeElement?.id;

async function type(questionId: string, text: string) {
  const field = box.querySelector<HTMLInputElement>(`#answer-${questionId}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text);
    field?.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function pressSubmit(...replies: boolean[]) {
  const confirm = vi.fn<(text: string) => boolean>(() => replies.shift() ?? false);
  vi.stubGlobal('confirm', confirm);
  await act(async () => void box.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await wait(0);
  return confirm.mock.calls.map(([text]) => text);
}

/** The student comes back to the tab, and the server says how much time is left. */
async function comeBack(seconds: number) {
  remainingSec = seconds;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  await wait(250);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  remainingSec = 1_800;
  answers = {};
  onSave = NO_CONTENT;
  submits = 0;
  onSubmit = () => Response.json({ attemptId: 'A', gradingStatus: 'COMPLETE', items: [] });
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  box.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the list of questions', () => {
  it('says the state of each question, and follows an answer that is typed, unreadable or cleared', async () => {
    answers = { Q2: 4 };
    await open(3);
    expect(names()).toEqual(['Question 1, unanswered', 'Question 2, answered', 'Question 3, unanswered']);
    expect(summary()).toBe('1 of 3 answered');
    await type('Q1', '1/3');
    await type('Q2', '');
    await type('Q3', '5');
    expect(names()).toEqual(['Question 1, answer not saved', 'Question 2, answer not saved', 'Question 3, answered']);
    await type('Q1', '');
    expect(names()[0]).toBe('Question 1, unanswered');
    expect(summary()).toBe('1 of 3 answered');
  });

  it('follows an answer that is refused, and one replaced from another device', async () => {
    await open(2, 'sv');
    onSave = () => Response.json({ status: 400, code: 'VALIDATION_FAILED' }, { status: 400 });
    await type('Q1', '5');
    expect(names()[0]).toBe('Fråga 1, besvarad');
    await wait(1_000);
    expect(names()[0]).toBe('Fråga 1, svaret är inte sparat');
    onSave = () => Response.json({ status: 409, code: 'CONFLICT', extra: { answer: 7 } }, { status: 409 });
    await type('Q1', '6');
    await wait(1_000);
    expect(names()).toEqual(['Fråga 1, besvarad', 'Fråga 2, obesvarad']);
    expect(box.querySelector<HTMLInputElement>('#answer-Q1')?.value).toBe('7');
  });

  it('moves the view and the focus to the heading, without a new address, also after the time is up', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    remainingSec = 5;
    await open(20);
    const before = [location.href, history.length];
    await act(async () => links()[13]?.click());
    expect(focused()).toBe('q-Q14');
    expect(scrolled.mock.contexts).toEqual([document.activeElement]);
    expect(box.querySelector('section[aria-labelledby="q-Q14"] > h2')?.textContent).toBe('Question 14 of 20');
    onSave = () => new Response(null, { status: 503 });
    await type('Q1', '5');
    await wait(6_000);
    expect(box.querySelector('fieldset')?.disabled).toBe(true);
    await act(async () => links()[2]?.click());
    expect(focused()).toBe('q-Q3');
    expect([location.href, history.length]).toEqual(before);
  });

  it('leaves a click for a new tab to the browser', async () => {
    await open(2);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    // The page must not follow the link here.
    box.addEventListener('click', (e) => (expect(e.defaultPrevented).toBe(false), e.preventDefault()), { once: true });
    await act(async () => void links()[1]?.dispatchEvent(click));
    expect(focused()).not.toBe('q-Q2');
  });

  it('draws nothing again while a longer answer is typed or the clock ticks', async () => {
    await open(100);
    await type('Q1', '1');
    const stem = box.querySelector('#q-Q1 + div')?.firstChild;
    expect(stem?.textContent).toBe('Stem 1');
    const drawn = vi.spyOn(examMessages('en'), 'jumpTo');
    await type('Q1', '12');
    await wait(2_000);
    expect(drawn).not.toHaveBeenCalled();
    expect(box.querySelector('#q-Q1 + div')?.firstChild).toBe(stem);
    await type('Q1', '');
    expect(drawn).toHaveBeenCalledTimes(100);
  });
});

describe('a cancelled submit', () => {
  it('moves to the first question that is unanswered or not saved', async () => {
    answers = { Q1: 1, Q2: 2 };
    await open(4);
    expect(await pressSubmit(false)).toEqual([expect.stringMatching(/^2 questions are unanswered\./)]);
    expect(focused()).toBe('q-Q3');
    await type('Q2', '1/3');
    await pressSubmit(false);
    expect(focused()).toBe('q-Q2');
    expect(submits).toBe(0);
  });

  it('moves to an answer that the submit itself found refused', async () => {
    answers = { Q1: 1 };
    await open(2);
    onSave = () => Response.json({ status: 400, code: 'VALIDATION_FAILED' }, { status: 400 });
    await type('Q2', '5');
    expect(await pressSubmit(true, false)).toHaveLength(2);
    expect(focused()).toBe('q-Q2');
    expect(names()[1]).toBe('Question 2, answer not saved');
  });

  it('stays where it is when every question is answered, in an exam with one question', async () => {
    await open(1);
    expect([summary(), names()]).toEqual(['0 of 1 answered', ['Question 1, unanswered']]);
    await pressSubmit(false);
    expect(focused()).toBe('q-Q1');
    await type('Q1', '7');
    await wait(1_000);
    const button = box.querySelector<HTMLButtonElement>('button[type=submit]');
    button?.focus();
    expect(await pressSubmit(false)).toEqual(['Submit your answers? You cannot change them afterwards.']);
    expect(document.activeElement).toBe(button);
    expect(submits).toBe(0);
  });
});

describe('an answer that waits for the connection when the time runs out', () => {
  const offline = () => {
    throw new TypeError('offline');
  };
  const status = () => box.querySelector('.qm-exam-bar > [role=status]')?.textContent;
  const waiting = 'Time is up. Your answers are being submitted.';
  const unconfirmed = 'Time is up. We could not confirm that 1 answer was saved.';

  /** Types 9 in question 1 without a connection, 5 s before the end, and lists every status from the end on. */
  async function runOut() {
    remainingSec = 5;
    onSave = offline;
    onSubmit = offline;
    await open(3);
    await type('Q1', '9');
    await wait(4_000);
    expect([status(), names()[0], summary()]).toEqual(['Saved on this device; will sync when the connection is back', 'Question 1, answered', '1 of 3 answered']);
    const said: (string | null | undefined)[] = [];
    new MutationObserver(() => said.push(status())).observe(box.querySelector('.qm-exam-bar > [role=status]') as Node, { childList: true, characterData: true, subtree: true });
    await wait(1_250);
    return said;
  }

  it('counts as answered during the retries, then as not saved, which is said once', async () => {
    const said = await runOut();
    await wait(8_500);
    expect([names()[0], submits]).toEqual(['Question 1, answered', 0]);
    await wait(2_000);
    expect([names(), summary(), submits]).toEqual([['Question 1, answer not saved', 'Question 2, unanswered', 'Question 3, unanswered'], '0 of 3 answered', 1]);
    await wait(60_000);
    await pressSubmit();
    await wait(2_000);
    expect(submits).toBe(2);
    expect(said).toEqual([waiting, unconfirmed]);
  });

  it('is never called not saved when the connection is back in time', async () => {
    const said = await runOut();
    await wait(5_000);
    onSave = NO_CONTENT;
    await wait(2_000);
    expect([names()[0], submits, said]).toEqual(['Question 1, answered', 1, [waiting]]);
    await wait(30_000);
    expect(said).toEqual([waiting]);
  });

  it('counts as answered again when a later retry still reaches the server', async () => {
    await runOut();
    await wait(10_500);
    expect(status()).toBe(unconfirmed);
    onSave = NO_CONTENT;
    await wait(6_000);
    expect([names()[0], status()]).toEqual(['Question 1, answered', waiting]);
  });

  it('stays not saved when the connection comes back after the exam has closed', async () => {
    const said = await runOut();
    await wait(10_500);
    onSave = () => Response.json({ status: 409, code: 'EXAM_CLOSED' }, { status: 409 });
    await wait(10_000);
    expect(names()[0]).toBe('Question 1, answer not saved');
    expect(said).toEqual([waiting, unconfirmed]);
  });

  it('is said also when only the submit is refused and the answer cannot be read', async () => {
    remainingSec = 5;
    onSubmit = () => new Response(null, { status: 503 });
    await open(3);
    await type('Q1', '1/3');
    await type('Q2', '5');
    await wait(6_000);
    expect([submits, status(), summary()]).toEqual([1, unconfirmed, '1 of 3 answered']);
  });
});

describe('the notices of the time left', () => {
  /** Every text the screen reader gets, in order. */
  function listen() {
    const heard: string[] = [];
    const region = box.querySelector('.qm-exam-bar > .qm-exam-spoken') as Node;
    new MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
    return heard;
  }

  it.each([
    ['en', 'Less than 5 minutes left', 'Less than 1 minute left'],
    ['sv', 'Mindre än 5 minuter kvar', 'Mindre än 1 minut kvar'],
  ] as const)('come once each at 5 minutes and at 1 minute, and leave the focus alone (%s)', async (locale, five, one) => {
    remainingSec = 302;
    await open(1, locale);
    const heard = listen();
    box.querySelector<HTMLInputElement>('#answer-Q1')?.focus();
    await wait(1_000);
    expect([clock()?.includes(five), heard]).toEqual([false, []]);
    await wait(1_000);
    expect(clock()).toBe(`${five}: 05:00`);
    expect(spoken()).toBe(five);
    await wait(20_000);
    expect(spoken()).toBe('');
    expect(clock()).toBe(`${five}: 04:40`);
    await wait(220_000);
    expect(clock()).toBe(`${one}: 01:00`);
    await wait(59_000);
    expect(heard).toEqual([five, one]);
    expect(focused()).toBe('answer-Q1');
    await wait(1_000);
    expect(clock()).toMatch(/: 00:00$/);
    expect(clock()).not.toContain(one);
  });

  it.each([
    [300, ['Less than 1 minute left']],
    [180, ['Less than 1 minute left']],
    [60, []],
    [40, []],
  ])('leave out a limit that has passed when the exam opens with %i s left', async (seconds, expected) => {
    remainingSec = seconds;
    await open(1);
    const heard = listen();
    expect(clock()).toMatch(/^Time left: /);
    await wait((seconds - 1) * 1_000);
    expect(heard).toEqual(expected);
  });

  it('are not announced again when a sync moves the clock back over the limit', async () => {
    remainingSec = 301;
    await open(1);
    const heard = listen();
    await wait(2_000);
    await comeBack(310);
    expect(clock()).toBe('Time left: 05:10');
    await wait(15_000);
    expect(clock()).toBe('Less than 5 minutes left: 04:55');
    expect(heard).toEqual(['Less than 5 minutes left']);
  });

  it('are not announced after a sync over a limit that had passed when the exam opened', async () => {
    remainingSec = 299;
    await open(1);
    const heard = listen();
    await comeBack(305);
    await wait(10_000);
    expect(heard).toEqual([]);
  });

  it('say only the nearest limit after a sleep past both, and nothing in a tab in the background', async () => {
    remainingSec = 400;
    await open(1);
    const heard = listen();
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await wait(110_000);
    expect(clock()).toBe('Less than 5 minutes left: 04:50');
    expect(heard).toEqual([]);
    vi.setSystemTime(Date.now() + 240_000);
    visible.mockReturnValue('visible');
    await comeBack(45);
    expect(clock()).toMatch(/^Less than 1 minute left: /);
    await wait(30_000);
    expect(heard).toEqual(['Less than 1 minute left']);
  });
});
