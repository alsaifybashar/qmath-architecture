import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import type { ApiResult, ExamResultItem, ExamReview, ExamState, Problem } from './api';
import { examMessages } from './messages';
import type { SolutionsState } from './review';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A/result' }));
const { ResultItems, SolutionsView } = await import('./result');
const { ReviewProblem, StudentAnswer, loadReview, toggleSolutions } = await import('./review');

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

  it('marks full, partial and no points, and nothing without a score', () => {
    const graded = [1, 0.5, 0, undefined].map((score, i): ExamResultItem => ({ questionId: String(i), status: score === undefined ? 'PENDING_AI' : 'GRADED', maxScore: 1, ...(score === undefined ? {} : { score }) }));
    const html = renderToStaticMarkup(<ResultItems items={graded} m={m} />);
    expect([...html.matchAll(/data-mark="(\w+)"/g)].map((x) => x[1])).toEqual(['full', 'part', 'none']);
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

  it('fails the load when either the review or the question texts fail', async () => {
    expect(await load(review, down)).toEqual(down);
    expect(await load(down, state)).toEqual(down);
  });

  it('shows every option of an answer that lists several, and says so when the list is empty', () => {
    const html = (answer: string[]) => renderToStaticMarkup(<StudentAnswer reviewed={{ questionId: 'mc', solution: 's', answer }} m={m} />);
    expect(html(['$1$', 'none of *these*']).match(/class="katex"|<em>these<\/em>/g)).toHaveLength(2);
    expect(html(['$1$', 'none of *these*']).match(/<p class="qm-exam-chosen">/g)).toHaveLength(2);
    expect(html([])).toContain(m.noAnswer);
  });

  it.each([
    ['1/2;2.5|3;4', true],
    ['1;2|3', false],
    ['1;=|3;4', false],
  ])('draws the matrix %s, or shows it as text when it does not fit or cannot be read', (answer, drawn) => {
    const question = { questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1, grid: { rows: 2, cols: 2 } };
    const html = renderToStaticMarkup(<StudentAnswer reviewed={{ questionId: 'Q', solution: 's', answer, question }} m={examMessages('sv')} />);
    expect(html.includes('<mtable')).toBe(drawn);
    expect(html.includes(`<p class="qm-exam-written">${answer}</p>`)).toBe(!drawn);
    if (drawn) expect(html).toContain('<mn>2,5</mn>');
  });

  it('retries on the next press after a failed load, then opens and closes without loading again', async () => {
    let now: SolutionsState = { open: false, busy: false };
    const seen: SolutionsState[] = [];
    const set = (next: SolutionsState) => void seen.push((now = next));
    const loads = vi.fn(() => load(review, state)).mockImplementationOnce(() => load(review, down));
    const view = () => renderToStaticMarkup(<SolutionsView locale="en" attemptId="A" items={items} m={m} state={now} onToggle={() => undefined} />);

    await toggleSolutions(now, set, loads);
    expect(seen[0]).toEqual({ open: false, busy: true });
    expect(view()).toContain(m.loadFailed);
    expect(view()).toContain(m.showSolutions);

    await toggleSolutions(now, set, loads);
    expect(view()).not.toContain(m.loadFailed);
    expect(view()).toContain(m.hideSolutions);
    expect(view()).toContain('Differentiate twice.');

    await toggleSolutions(now, set, loads);
    expect(view()).not.toContain('Differentiate twice.');
    await toggleSolutions(now, set, loads);
    expect(view()).toContain('Differentiate twice.');
    await toggleSolutions({ open: false, busy: true }, set, loads);
    expect(loads).toHaveBeenCalledTimes(2);
  });

  it('words a premium refusal for the solutions, and sells nothing while billing is off', () => {
    const refused: SolutionsState = { open: false, busy: false, review: { ok: false, problem: { status: 403, code: 'TIER_REQUIRED' } } };
    const html = (enabled: boolean) =>
      renderToStaticMarkup(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules: { billing: { enabled } } }), settled: true }}>
          <SolutionsView locale="en" attemptId="A" items={items} m={m} state={refused} onToggle={() => undefined} />
        </ModuleStatusContext>,
      );
    expect(html(true)).toContain(m.solutionsPremium);
    expect(html(false)).toContain(m.solutionsUnavailable);
    expect(html(false)).not.toContain('Premium');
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
