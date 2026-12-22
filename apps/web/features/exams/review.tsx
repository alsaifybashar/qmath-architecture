import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { toDraft } from './answers';
import { examsApi, type ApiResult, type ExamQuestion, type ExamReviewItem, type Problem } from './api';
import { problemText, type ExamMessages } from './messages';
import { Markdown } from './stem';

/** One question's solution and the student's answer, with the question itself when it could be loaded. */
export type ReviewedQuestion = ExamReviewItem & { question?: ExamQuestion | undefined };
export type Review = ReadonlyMap<string, ReviewedQuestion>;

/** The review has no question texts, so those come from the attempt. Either call failing fails the whole load, to retry. */
export async function loadReview(attemptId: string, api: Pick<typeof examsApi, 'review' | 'state'> = examsApi): Promise<ApiResult<Review>> {
  const [review, state] = await Promise.all([api.review(attemptId), api.state(attemptId)]);
  if (!review.ok) return review;
  if (!state.ok) return state;
  const questions = new Map(state.body.questions.map((q) => [q.questionId, q]));
  return { ...review, body: new Map(review.body.items.map((i) => [i.questionId, { ...i, question: questions.get(i.questionId) }])) };
}

export interface SolutionsState {
  open: boolean;
  busy: boolean;
  review?: ApiResult<Review>;
}

/** One press of the solutions button: loads on the first press and after a failure, else only opens or closes. */
export async function toggleSolutions(state: SolutionsState, set: (next: SolutionsState) => void, load: () => Promise<ApiResult<Review>>): Promise<void> {
  if (state.busy) return;
  if (state.review?.ok) return set({ ...state, open: !state.open });
  set({ open: false, busy: true });
  const review = await load();
  set({ open: review.ok, busy: false, review });
}

export function StudentAnswer({ reviewed, m }: { reviewed: ReviewedQuestion; m: ExamMessages }) {
  const { answer, question } = reviewed;
  const { text, unit } = toDraft(answer);
  const options = Array.isArray(answer) ? answer.map(String) : question?.type === 'mc' && text !== '' ? [text] : [];
  return (
    <>
      <h3>{m.answerLabel}</h3>
      {typeof answer === 'boolean' ? (
        <p>{answer ? m.trueLabel : m.falseLabel}</p>
      ) : options.length > 0 ? (
        options.map((option) => (
          <p key={option}>
            <Markdown text={option} inline />
          </p>
        ))
      ) : text.trim() === '' ? (
        <p>{m.noAnswer}</p>
      ) : (
        <p className="qm-exam-written">{unit === undefined ? text : `${text} ${unit}`}</p>
      )}
    </>
  );
}

/** Why the solutions did not load. `m` words the premium refusal for solutions, not for the exam. */
export function ReviewProblem({ problem, locale, attemptId, m }: { problem: Problem; locale: Locale; attemptId: string; m: ExamMessages }) {
  if (problem.status === 401) return <SignInPrompt locale={locale} />;
  return (
    <div role="alert" className="qm-notice">
      <p>{problem.status === 409 ? m.notSubmitted : problemText(m, locale, problem)}</p>
      {problem.status === 409 ? <a href={`/${locale}/exams/${encodeURIComponent(attemptId)}`}>{m.backToExam}</a> : null}
    </div>
  );
}
