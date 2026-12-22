import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult, ExamResultItem, ExamReview, ExamState, Problem } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A/result' }));
const { ResultItems } = await import('./result');
const { ReviewProblem, loadReview } = await import('./review');

const m = examMessages('en');
const items: ExamResultItem[] = [
  { questionId: 'mc', status: 'GRADED', score: 1, maxScore: 1 },
  { questionId: 'tf', status: 'GRADED', score: 0, maxScore: 1 },
  { questionId: 'ai', status: 'NOT_GRADED', maxScore: 4 },
];
const review: ApiResult<ExamReview> = {
  ok: true,
  status: 200,
  body: {
    attemptId: 'A',
    items: [
      { questionId: 'mc', solution: 'Because $x^2$ grows.', answer: '$x^2$' },
      { questionId: 'tf', solution: 'It is **true**.' },
      { questionId: 'ai', solution: 'Differentiate twice.', answer: '2*x*3 <b>' },
    ],
  },
};
const state = { ok: true, status: 200, body: { questions: [{ questionId: 'mc', type: 'mc', stem: 'Which grows *faster*?', maxScore: 1 }] } } as unknown as ApiResult<ExamState>;
const down: ApiResult<never> = { ok: false, problem: { status: 503 } };
const load = (r: ApiResult<ExamReview>, s: ApiResult<ExamState>) => loadReview('A', { review: async () => r, state: async () => s });

describe('exam solutions', () => {
  it('shows grading only until the review is loaded', () => {
    const html = renderToStaticMarkup(<ResultItems items={items} m={m} />);
    expect(html).toContain('1 / 1 points');
    expect(html).not.toContain(m.solution + '</h3>');
  });

  it('shows question, answer, status and solution for graded, unanswered and NOT_GRADED items', async () => {
    const loaded = await load(review, state);
    if (!loaded.ok) throw new Error('expected the review');
    const [mc = '', tf = '', ai = ''] = renderToStaticMarkup(<ResultItems items={items} review={loaded.body} m={m} />).split('</li>');
    expect(mc).toContain('Which grows <em>faster</em>?');
    expect(mc.match(/class="katex"/g)).toHaveLength(2);
    expect(tf).toContain(m.noAnswer);
    expect(tf).toContain('<strong>true</strong>');
    expect(ai).toContain(m.status.NOT_GRADED);
    // The student's own text is shown as typed, never as Markdown or HTML.
    expect(ai).toContain('2*x*3 &lt;b&gt;');
    expect(ai).toContain('Differentiate twice.');
  });

  it('still shows solutions when the question texts fail, and reports the refusal when the review fails', async () => {
    const loaded = await load(review, down);
    expect(loaded.ok && loaded.body.get('mc')?.solution).toBe('Because $x^2$ grows.');
    expect(await load(down, state)).toEqual(down);
  });

  it.each<[string, Problem, string]>([
    ['premium', { status: 403, code: 'TIER_REQUIRED' }, m.premiumRequired],
    ['maintenance', { status: 503, code: 'MAINTENANCE', message: { en: 'Back at 10', sv: 'Åter 10' } }, 'Back at 10'],
    ['an outage', { status: 503 }, m.loadFailed],
    ['an unfinished exam', { status: 409 }, 'href="/en/exams/A"'],
    ['a signed-out visitor', { status: 401 }, 'href="/en/sign-in?next=%2Fen%2Fexams%2FA%2Fresult"'],
  ])('explains %s', (_, problem, expected) => {
    expect(renderToStaticMarkup(<ReviewProblem problem={problem} locale="en" attemptId="A" m={m} />)).toContain(expected);
  });
});
