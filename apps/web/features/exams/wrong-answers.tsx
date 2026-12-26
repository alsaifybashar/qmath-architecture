import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ExamResultItem } from './api';
import type { ExamMessages } from './messages';
import { Explanation, Grade, StudentAnswer, type Review } from './review';
import { Markdown } from './stem';

/** Graded with less than full points, unanswered included. A question that is not graded, or not yet, is no mistake. */
export const isWrong = ({ status, score, maxScore }: ExamResultItem): boolean =>
  (status === 'GRADED' || status === 'UNDETERMINED') && score !== undefined && maxScore !== undefined && score < maxScore;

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
    target.current?.scrollIntoView({ block: 'nearest' });
  }, [view]);

  const n = Math.max(0, wrong.findIndex((i) => i.questionId === view.questionId));
  const item = wrong[n];
  if (!item) return null;
  const reviewed = review.get(item.questionId);
  const go = (step: number) => setView({ questionId: wrong[n + step]?.questionId, solved: false });
  return (
    <div className="qm-exam-questions">
      <section className="qm-panel" key={item.questionId}>
        <h2 ref={view.solved ? undefined : target} tabIndex={-1} aria-describedby={progress}>
          {m.question(items.indexOf(item) + 1, items.length)}
        </h2>
        <p id={progress}>{m.mistake(n + 1, wrong.length)}</p>
        {reviewed?.question ? <Markdown text={reviewed.question.stem} /> : null}
        <Grade item={item} m={m} />
        {reviewed ? <StudentAnswer reviewed={reviewed} m={m} /> : null}
        {view.solved ? (
          <div ref={target} tabIndex={-1} role="group" aria-label={m.solution}>
            <Explanation item={item} reviewed={reviewed} m={m} />
          </div>
        ) : (
          <>
            <p>{m.tryAgain}</p>
            <button type="button" onClick={() => setView({ ...view, solved: true })}>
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
              <button type="button" disabled={n === wrong.length - 1} onClick={() => go(1)}>
                {m.next}
              </button>
            </>
          ) : null}
          <button type="button" onClick={onClose}>
            {m.close}
          </button>
          {n === wrong.length - 1 ? practice : null}
        </p>
      </section>
    </div>
  );
}
