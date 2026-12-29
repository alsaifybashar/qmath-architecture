import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ExamResultItem } from './api';
import type { ExamMessages } from './messages';
import { Explanation, Grade, StudentAnswer, type Review } from './review';
import { Markdown } from './stem';

/**
 * Unreadable, or graded with less than full points, unanswered included. A question that is not graded, or not yet, is no
 * mistake. An unreadable answer can come without a score.
 */
export const isWrong = ({ status, score, maxScore }: ExamResultItem): boolean =>
  status === 'UNDETERMINED' || (status === 'GRADED' && score !== undefined && maxScore !== undefined && score < maxScore);

interface Props {
  items: ExamResultItem[];
  review: Review;
  /** Shown at the last mistake. */
  practice: ReactNode;
  m: ExamMessages;
  onClose: () => void;
}

/** The wrong answers one by one. Each solution comes into the page only when the student asks for it. */
export function WrongAnswers({ items, review, practice, m, onClose }: Props) {
  const wrong = items.filter(isWrong);
  // By ID: while grading goes on, a mistake can come before the one in view.
  const [view, setView] = useState({ questionId: wrong[0]?.questionId, solved: false });
  const progress = useId();
  // The button that was pressed goes away or changes its meaning: the focus goes to the question, or to its solution.
  const target = useRef<HTMLDivElement & HTMLHeadingElement>(null);
  useEffect(() => {
    target.current?.focus({ preventScroll: true });
    // A question starts at the top of the window. The solution comes below what the student is reading.
    target.current?.scrollIntoView({ block: view.solved ? 'nearest' : 'start' });
  }, [view]);

  const n = Math.max(0, wrong.findIndex((i) => i.questionId === view.questionId));
  const item = wrong[n];
  if (!item) return null;
  const reviewed = review.get(item.questionId);
  const go = (step: number) => setView({ questionId: wrong[n + step]?.questionId, solved: false });
  return (
    // The elements of the whole list, though it is no list here: a browser gives a list in a question other margins inside a list.
    <ol role="none" className="qm-exam-questions">
      <li role="none" className="qm-panel" key={item.questionId}>
        <h2 ref={view.solved ? undefined : target} className="qm-exam-target" tabIndex={-1} aria-describedby={progress}>
          {m.question(items.indexOf(item) + 1, items.length)}
        </h2>
        <p id={progress}>{m.mistake(n + 1, wrong.length)}</p>
        {reviewed?.question ? <Markdown text={reviewed.question.stem} /> : null}
        {reviewed?.question?.options?.length ? (
          <ul className="qm-exam-choices" aria-label={m.options}>
            {reviewed.question.options.map((option) => (
              <li key={option}>
                <Markdown text={option} inline />
              </li>
            ))}
          </ul>
        ) : null}
        <Grade item={item} m={m} />
        {reviewed ? <StudentAnswer reviewed={reviewed} m={m} /> : null}
        {view.solved ? (
          <div ref={target} className="qm-exam-target" tabIndex={-1} role="group" aria-label={m.solution}>
            <Explanation item={item} reviewed={reviewed} m={m} />
          </div>
        ) : (
          <>
            <p>{m.tryAgain}</p>
            <button type="button" className="qm-button" onClick={() => setView({ ...view, solved: true })}>
              {m.showSolution}
            </button>
          </>
        )}
        <p className="qm-actions">
          {wrong.length > 1 ? (
            <>
              <button type="button" disabled={n === 0} onClick={() => go(-1)}>
                {m.previous}
              </button>
              <button type="button" className={view.solved && n < wrong.length - 1 ? 'qm-button' : undefined} disabled={n === wrong.length - 1} onClick={() => go(1)}>
                {m.next}
              </button>
            </>
          ) : null}
          <button type="button" className={view.solved && n === wrong.length - 1 ? 'qm-button' : undefined} onClick={onClose}>
            {m.close}
          </button>
          {n === wrong.length - 1 ? practice : null}
        </p>
      </li>
    </ol>
  );
}
