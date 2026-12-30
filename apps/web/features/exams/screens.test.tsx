// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveLocal, unsentScope } from './answers';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams' }));
const { ExamAttempt } = await import('./attempt');
const { ExamResultView } = await import('./result');
const { ExamTemplates } = await import('./templates');

const m = examMessages('en');
const css = readFileSync(`${import.meta.dirname}/exams.css`, 'utf8');
const down = () => Response.json({ status: 503, code: 'MAINTENANCE' }, { status: 503 });
const TEMPLATES = { items: [{ templateId: 'T1', courseId: 'C', title: 'Limits', durationSec: 600, questionCount: 1, premium: false, version: 1 }] };
const attempt = (attemptId: string, status: string) => ({ attemptId, templateId: 'T1', status, startedAt: '2026-12-24T10:00:00Z' });
let replies: Record<string, () => Response>;
let box: HTMLElement;
let root: Root;

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
async function show(page: React.ReactNode) {
  await act(async () => root.render(page));
  await flush();
}
const pose = () => box.querySelector('[data-pose]')?.getAttribute('data-pose');
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name);
/** With the keyboard: the button has the focus first. */
async function press(name: string) {
  button(name)?.focus();
  await act(async () => button(name)?.click());
  await flush();
}
const mainButtons = () => [...box.querySelectorAll('.qm-button:not(.qm-button-secondary)')].map((b) => b.textContent);
const alertText = () => box.querySelector('[role=alert] p')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  replies = {};
  vi.stubGlobal('fetch', async (url: string) => (replies[url.replace(/^.*\/v1/, '').replace(/\?.*/, '')] ?? (() => new Response('{}', { status: 404 })))());
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the exam list', () => {
  it('puts a running attempt above the exams and the history below them', async () => {
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': () => Response.json({ items: [attempt('A2', 'ACTIVE'), attempt('A1', 'SUBMITTED')], nextCursor: null }) };
    await show(<ExamTemplates locale="en" />);
    expect([...box.children].map((e) => e.className)).toEqual(['qm-card qm-exam-running', 'qm-exam-list', 'qm-card qm-exam-history']);
    expect([...box.querySelectorAll('.qm-exam-running a')].map((a) => a.getAttribute('href'))).toEqual(['/en/exams/A2']);
    expect([...box.querySelectorAll('.qm-exam-history a')].map((a) => a.getAttribute('href'))).toEqual(['/en/exams/A1/result']);
  });

  it('shows a running attempt in its place at the top of the page, with one request for the attempts', async () => {
    const top = document.body.appendChild(document.createElement('div'));
    top.id = 'qm-exam-running';
    let asked = 0;
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': () => (asked++, Response.json({ items: [attempt('A2', 'ACTIVE')], nextCursor: null })) };
    await show(<ExamTemplates locale="en" />);
    expect(top.querySelector('a')?.getAttribute('href')).toBe('/en/exams/A2');
    expect(box.querySelector('.qm-exam-running')).toBeNull();
    expect(asked).toBe(1);
    top.remove();
  });

  it('lists every running attempt, apart from each other and with the words "In progress"', async () => {
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': () => Response.json({ items: [attempt('A2', 'ACTIVE'), attempt('A1', 'ACTIVE')], nextCursor: null }) };
    await show(<ExamTemplates locale="en" />);
    const rows = [...box.querySelectorAll('.qm-exam-running li')];
    expect(rows.map((r) => r.querySelector('a')?.getAttribute('href'))).toEqual(['/en/exams/A2', '/en/exams/A1']);
    for (const row of rows) expect(row.textContent).toContain('In progress');
    expect(css).toMatch(/\.qm-exam-running li \+ li \{\s*margin-top: var\(--qm-space-4\);/);
  });

  it('counts only the finished exams of "Show more"', async () => {
    let page = { items: [attempt('A1', 'SUBMITTED')], nextCursor: 'n' as string | null };
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': () => Response.json(page) };
    await show(<ExamTemplates locale="en" />);
    page = { items: [attempt('B1', 'ACTIVE'), attempt('B2', 'SUBMITTED')], nextCursor: null };
    await press(m.more);
    expect(box.querySelector('.qm-exam-history [role=status]')?.textContent).toBe('1 more exam shown.');
  });

  it.each([
    ['en', '1 question', '2 questions'],
    ['sv', '1 fråga', '2 frågor'],
  ] as const)('counts questions in words that fit (%s)', (locale, one, two) => {
    expect([1, 2].map(examMessages(locale).questions)).toEqual([one, two]);
  });

  it.each([
    ['finished exams', 'SUBMITTED', '/en/exams/B1/result'],
    ['only a running one', 'ACTIVE', '/en/exams/A1/result'],
  ])('keeps the focus in the history when the last page has %s', async (_, status, focused) => {
    let page = { items: [attempt('A1', 'SUBMITTED')], nextCursor: 'n' as string | null };
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': () => Response.json(page) };
    await show(<ExamTemplates locale="en" />);
    page = { items: [attempt('B1', status)], nextCursor: null };
    const more = box.querySelector<HTMLButtonElement>('.qm-exam-history button');
    more?.focus();
    await act(async () => more?.click());
    await flush();
    expect(document.activeElement?.getAttribute('href')).toBe(focused);
  });

  it('says that there are no exams, and offers a retry in maintenance', async () => {
    replies = { '/exam-templates': () => Response.json({ items: [] }) };
    await show(<ExamTemplates locale="en" />);
    expect(box.textContent).toContain(m.noTemplates);
    await act(async () => root.render(null));
    replies = { '/exam-templates': down };
    await show(<ExamTemplates locale="en" />);
    expect([alertText(), pose()]).toEqual([m.maintenance, 'sad']);
    replies = { '/exam-templates': () => Response.json(TEMPLATES) };
    await act(async () => box.querySelector<HTMLButtonElement>('[role=alert] button')?.click());
    await flush();
    expect(box.querySelector('.qm-exam-list h2')?.textContent).toBe('Limits');
  });
});

describe('the attempt', () => {
  it('offers a retry and the way back when it cannot load', async () => {
    replies = { '/exams/A': down };
    await show(<ExamAttempt locale="en" attemptId="A" />);
    expect(alertText()).toBe(m.maintenance);
    expect(box.querySelector('[role=alert] button')?.textContent).toBe(m.retry);
    expect(box.querySelector('[role=alert] a')?.getAttribute('href')).toBe('/en/exams');
  });

  it('shows how many answers are given, not how many are right', async () => {
    const questions = [1, 2, 3].map((n) => ({ questionId: `Q${n}`, type: 'numeric', stem: 'S', maxScore: 1 }));
    replies = { '/exams/A': () => Response.json({ attemptId: 'A', status: 'ACTIVE', deadline: '2026-12-26T12:00:00Z', remainingSec: 600, questions, answers: { Q2: 4 } }) };
    await show(<ExamAttempt locale="en" attemptId="A" />);
    const bar = box.querySelector('.qm-exam-bar progress');
    expect([bar?.getAttribute('value'), bar?.getAttribute('max'), bar?.getAttribute('aria-label')]).toEqual(['1', '3', '1 of 3 answered']);
  });
});

describe('the focus', () => {
  const content = () => box.setAttribute('id', 'qm-content');
  beforeEach(() => (content(), (box.tabIndex = -1)));

  it('stays on "Start exam" while the exam starts, and a second press starts nothing', async () => {
    replies = { '/exam-templates': () => Response.json(TEMPLATES) };
    await show(<ExamTemplates locale="en" />);
    const starts = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', starts);
    vi.stubGlobal('confirm', () => true);
    const [start, practice] = box.querySelectorAll<HTMLButtonElement>('.qm-exam-list button');
    start?.focus();
    await act(async () => start?.click());
    await act(async () => start?.click());
    await act(async () => practice?.click());
    expect(starts).toHaveBeenCalledTimes(1);
    expect([document.activeElement, start?.disabled, start?.getAttribute('aria-disabled')]).toEqual([start, false, 'true']);
  });

  it('goes to the page when the retry works and its button is gone', async () => {
    replies = { '/exam-templates': down };
    await show(<ExamTemplates locale="en" />);
    replies = { '/exam-templates': () => Response.json(TEMPLATES) };
    const retry = box.querySelector<HTMLButtonElement>('[role=alert] button');
    retry?.focus();
    await act(async () => retry?.click());
    await flush();
    expect(document.activeElement).toBe(box);
  });

  it.each([
    ['nothing', []],
    ['only a running attempt', [attempt('A2', 'ACTIVE')]],
  ])('goes to the page when the retry of the history finds %s', async (_, items) => {
    replies = { '/exam-templates': () => Response.json(TEMPLATES), '/exams': down };
    await show(<ExamTemplates locale="en" />);
    replies['/exams'] = () => Response.json({ items, nextCursor: null });
    await press(m.retry);
    expect(box.querySelector('.qm-exam-history')).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('goes to the page when the retry finds that the session has ended', async () => {
    replies = { '/exam-templates': down };
    await show(<ExamTemplates locale="en" />);
    replies = { '/exam-templates': () => Response.json({ status: 401 }, { status: 401 }) };
    await press(m.retry);
    expect(button(m.retry)).toBeUndefined();
    expect(document.activeElement).toBe(box);
  });

  it('goes to the page after "I have read this" and after "Refresh"', async () => {
    localStorage.clear();
    saveLocal(unsentScope('A'), { Q1: { text: '1/3' } });
    replies = { '/exams/A/result': () => Response.json({ attemptId: 'A', gradingStatus: 'PARTIAL', items: [{ questionId: 'Q1', status: 'GRADING_AI' }] }) };
    await show(<ExamResultView locale="en" attemptId="A" />);
    await press(m.unsentClear);
    expect(button(m.unsentClear)).toBeUndefined();
    expect(document.activeElement).toBe(box);
    await act(async () => void (await vi.advanceTimersByTimeAsync(300_000)));
    await press(m.refresh);
    expect(button(m.refresh)).toBeUndefined();
    expect(document.activeElement).toBe(box);
  });

  it('goes from a field to the status when the time runs out', async () => {
    replies = { '/exams/A': () => Response.json({ attemptId: 'A', status: 'ACTIVE', deadline: '2026-12-26T12:00:00Z', remainingSec: 2, questions: [{ questionId: 'Q1', type: 'numeric', stem: 'S', maxScore: 1 }], answers: {} }), '/exams/A/submit': down };
    await show(<ExamAttempt locale="en" attemptId="A" />);
    box.querySelector<HTMLInputElement>('#answer-Q1')?.focus();
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_500)));
    expect(document.activeElement).toBe(box.querySelector('.qm-exam-bar > [role=status]'));
    expect(document.activeElement?.textContent).toBe(m.timeUp);
  });
});

describe('the result', () => {
  const result = (body: object) => () => Response.json({ attemptId: 'A', gradingStatus: 'COMPLETE', items: [], ...body });

  it.each([
    [true, 'Passed', 'cheer'],
    [false, 'Not passed', 'idle'],
  ])('comes in the region that was there while it loaded (passed: %s)', async (passed, words, expected) => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    await show(<ExamResultView locale="en" attemptId="A" />);
    const region = box.querySelector('[aria-live=polite]');
    expect(region?.textContent).toBe(m.loading);
    await act(async () => answer(result({ score: 1, maxScore: 2, passed })()));
    await flush();
    expect(box.querySelector('[aria-live=polite]')).toBe(region);
    expect(region?.textContent).toContain('Score: 1 of 2');
    expect(region?.querySelector('.qm-exam-verdict')?.textContent).toBe(words);
    expect(pose()).toBe(expected);
  });

  it('comes in the same region after a first load that failed', async () => {
    replies = { '/exams/A/result': down };
    await show(<ExamResultView locale="en" attemptId="A" />);
    const region = box.querySelector('[aria-live=polite]');
    expect([alertText(), region?.textContent]).toEqual([m.maintenance, '']);
    replies = { '/exams/A/result': result({ score: 1, maxScore: 2, passed: true }) };
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(box.querySelector('[aria-live=polite]')).toBe(region);
    expect(region?.textContent).toContain('Score: 1 of 2');
  });

  it('of a practice without a pass mark says neither Passed nor Not passed', async () => {
    replies = { '/exams/A/result': result({ mode: 'adaptive', score: 1, maxScore: 2 }) };
    await show(<ExamResultView locale="en" attemptId="A" />);
    expect(box.textContent).toContain('Score: 1 of 2');
    expect(box.querySelector('.qm-exam-verdict')).toBeNull();
    expect(box.textContent).not.toMatch(/passed/i);
    expect(pose()).toBe('idle');
  });

  it('has one main button at each step: solutions, or mistakes, then Next, then Close', async () => {
    const graded = (n: number, score: number) => ({ questionId: `Q${n}`, status: 'GRADED', score, maxScore: 1 });
    replies = { '/exams/A/result': result({ items: [graded(1, 1)] }) };
    await show(<ExamResultView locale="en" attemptId="A" />);
    expect(mainButtons()).toEqual([m.showSolutions]);
    await act(async () => root.render(null));
    replies = {
      '/exams/A/result': result({ items: [graded(1, 0), graded(2, 0)] }),
      '/exams/A/review': () => Response.json({ attemptId: 'A', items: [1, 2].map((n) => ({ questionId: `Q${n}`, answer: 1, solution: 'S' })) }),
      '/exams/A': () => Response.json({ questions: [] }),
    };
    await show(<ExamResultView locale="en" attemptId="A" />);
    expect(mainButtons()).toEqual([m.mistakes(2)]);
    await press(m.mistakes(2));
    expect(mainButtons()).toEqual([m.showSolution]);
    await press(m.showSolution);
    expect(mainButtons()).toEqual([m.next]);
    await press(m.next);
    await press(m.showSolution);
    expect(mainButtons()).toEqual([m.close]);
  });

  it('gives no total and no verdict when nothing could be graded, or not yet', async () => {
    replies = { '/exams/A/result': result({ score: 0, maxScore: 0, passed: false }) };
    await show(<ExamResultView locale="en" attemptId="A" />);
    expect(box.querySelector('.qm-exam-summary')).toBeNull();
    await act(async () => root.render(null));
    replies = { '/exams/A/result': result({ gradingStatus: 'PARTIAL' }) };
    await show(<ExamResultView locale="en" attemptId="A" />);
    expect(box.querySelector('.qm-exam-verdict')).toBeNull();
    expect(box.querySelector('.qm-notice[role=status]')?.textContent).toBe(m.stillGrading);
  });
});

// happy-dom has no layout: the sizes were measured in a browser, and these keep the rules that give them.
describe('exams.css', () => {
  it.each([
    ['gives options with a formula the whole width', /fieldset:has\(\.katex\) \{\s*grid-template-columns: minmax\(0, 1fr\);/],
    ['shows an edge where an option scrolls', /\.qm-exam-option > span \{\s*background:[^}]*no-repeat local,[^}]*no-repeat scroll;/],
    ['leaves room beside a matrix, which else is a Tab stop', /\.qm-exam-option > span \{\s*padding-inline-end: var\(--qm-space-1\);/],
    ['keeps a waiting button of the result flat under the pointer', /:is\([^)]*\.qm-exam-result\) button\[aria-disabled='true'\]:hover/],
    ['keeps a focused field above the tab bar of a phone', /max-width: 71\.99rem\) \{\s*:root:has\([^)]*\.qm-exam-attempt[^)]*\) \{\s*scroll-padding-bottom: calc\(5rem/],
  ])('%s', (_, rule) => expect(css).toMatch(rule));
});
