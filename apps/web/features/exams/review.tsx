import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { catalogPath, isCatalog, loadBundle, practiceHref } from '../lessons/bundles';
import { readingOf, toDraft } from './answers';
import { examsApi, type ApiResult, type ExamQuestion, type ExamResultItem, type ExamReviewItem, type Problem } from './api';
import { boxesOf } from './grid';
import { matrixLatex } from './grid-input';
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

/**
 * Practice on the course of an exam. The result does not name the course, so it comes from the newest attempts and the
 * exams on offer. Nothing when it is not found there, or when the catalogue in this language has no exercise for it.
 */
export async function findPractice(locale: Locale, attemptId: string): Promise<string | undefined> {
  const [attempts, templates, catalog] = await Promise.all([examsApi.attempts(), examsApi.templates(), loadBundle(catalogPath(locale), isCatalog)]);
  if (!attempts.ok || !templates.ok || catalog.state !== 'ok') return undefined;
  const templateId = attempts.body.items.find((a) => a.attemptId === attemptId)?.templateId;
  const courseId = templates.body.items.find((t) => t.templateId === templateId)?.courseId;
  const course = catalog.data.courses.find((c) => c.courseId === courseId);
  // A catalogue without topics, or without `hasExercises`, is older than these fields: then it is not known.
  return course && (course.topics?.some((t) => t.hasExercises !== false) ?? true) ? practiceHref(locale, course.courseId) : undefined;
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

/** The outcome at a glance, beside the words: full marks, some, or none. Nothing while there is no score. */
function Mark({ score, maxScore }: { score: number | undefined; maxScore: number | undefined }) {
  if (score === undefined || !maxScore) return null;
  const mark = score >= maxScore ? 'full' : score > 0 ? 'part' : 'none';
  return (
    <svg aria-hidden="true" className="qm-exam-mark" data-mark={mark} width="22" height="22" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="11" />
      <path d={{ full: 'M6.5 11.3l3 3 6-6.5', part: 'M6.5 11h9', none: 'M7.5 7.5l7 7m0-7l-7 7' }[mark]} />
    </svg>
  );
}

/** The text of an AI goes with its steps, which can give the solution away. */
const hasSteps = (item: ExamResultItem) => (item.steps?.length ?? 0) > 0;

/** The outcome, and what went wrong when the author has a text for that error (ADR-0064). */
export function Grade({ item, m }: { item: ExamResultItem; m: ExamMessages }) {
  return (
    <>
      <p className="qm-exam-grade">
        <Mark score={item.score} maxScore={item.maxScore} />
        <span>
          <strong>{m.status[item.status]}</strong>
          {item.score !== undefined && item.maxScore !== undefined ? ` · ${m.points(item.score, item.maxScore)}` : null}
        </span>
      </p>
      {item.feedback && !hasSteps(item) ? <Markdown text={item.feedback} /> : null}
    </>
  );
}

/** The feedback of an AI with the points per step, plus the solution once it is loaded. */
export function Explanation({ item, reviewed, m }: { item: ExamResultItem; reviewed: ReviewedQuestion | undefined; m: ExamMessages }) {
  return (
    <>
      {item.feedback && hasSteps(item) ? <Markdown text={item.feedback} /> : null}
      {item.steps && item.steps.length > 0 ? (
        <div className="qm-exam-steps" role="group" aria-label={m.steps} tabIndex={0}>
          <table>
            <caption>{m.steps}</caption>
            <tbody>
              {item.steps.map((s, j) => (
                <tr key={j}>
                  <th scope="row">
                    <Markdown text={s.step} />
                  </th>
                  <td>{m.points(s.awarded, s.maxScore)}</td>
                  <td>{s.comment ? <Markdown text={s.comment} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {reviewed ? (
        <>
          <h3>{m.solution}</h3>
          <Markdown text={reviewed.solution} />
        </>
      ) : null}
    </>
  );
}

export function StudentAnswer({ reviewed, m }: { reviewed: ReviewedQuestion; m: ExamMessages }) {
  const { answer, question } = reviewed;
  const { text, unit } = toDraft(answer);
  const boxes = question?.grid && text !== '' ? boxesOf(text, question.grid) : undefined;
  // Else it is shown as text: nothing of the answer may be missing here.
  const matrix = boxes?.every((box) => 'latex' in (readingOf(box) ?? {})) ? boxes : undefined;
  const options = Array.isArray(answer) ? answer.map(String) : question?.type === 'mc' && text !== '' ? [text] : [];
  return (
    <>
      <h3>{m.answerLabel}</h3>
      {typeof answer === 'boolean' ? (
        <p>{answer ? m.trueLabel : m.falseLabel}</p>
      ) : options.length > 0 ? (
        options.map((option) => (
          <p key={option} className="qm-exam-chosen">
            <Markdown text={option} inline />
          </p>
        ))
      ) : matrix && question?.grid ? (
        <p className="qm-exam-chosen">
          <Markdown text={m.formula(matrixLatex(matrix, question.grid.cols))} inline />
        </p>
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
