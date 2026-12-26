import { memo, useState, type MouseEvent } from 'react';
import type { ExamQuestion } from './api';
import type { AnswerState } from './attempt-session';
import type { ExamMessages } from './messages';

export const headingId = (questionId: string) => `q-${questionId}`;

/** Moves the view and the focus to a question. exams.css keeps the place below the clock free, and nothing scrolls smoothly. */
export function goToQuestion(questionId: string) {
  const heading = document.getElementById(headingId(questionId));
  heading?.scrollIntoView();
  heading?.focus({ preventScroll: true });
}

/** Decorative: always beside words that say the same. */
function Sign({ state }: { state: AnswerState }) {
  return (
    <svg aria-hidden="true" className="qm-exam-sign" data-state={state} width="16" height="16" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="10" />
      <path d={{ answered: 'M6.5 11.3l3 3 6-6.5', unanswered: '', notSaved: 'M11 5.5v7m0 2.5v2' }[state]} />
    </svg>
  );
}

function jump(event: MouseEvent, questionId: string) {
  // Another tab or window, as the student asked.
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  // No new address: Back still leaves the exam at once, instead of going through every question that was opened.
  event.preventDefault();
  goToQuestion(questionId);
}

interface Props {
  questions: ExamQuestion[];
  /** In the order of `questions`. */
  states: AnswerState[];
  m: ExamMessages;
}

/** Links to the questions, open where there is room. */
export const QuestionList = memo(
  function QuestionList({ questions, states, m }: Props) {
    const [open] = useState(() => window.matchMedia('(min-width: 40rem)').matches);
    return (
      <nav className="qm-exam-overview" aria-label={m.questionList}>
        <details open={open}>
          <summary>{m.answered(states.filter((s) => s === 'answered').length, states.length)}</summary>
          <p aria-hidden="true" className="qm-exam-legend">
            {(['answered', 'unanswered', 'notSaved'] as const).map((state) => (
              <span key={state}>
                <Sign state={state} /> {m.answerState[state]}
              </span>
            ))}
          </p>
          <ol>
            {questions.map(({ questionId }, i) => {
              const state = states[i] ?? 'unanswered';
              return (
                <li key={questionId}>
                  <a href={`#${headingId(questionId)}`} aria-label={m.jumpTo(i + 1, m.answerState[state])} onClick={(e) => jump(e, questionId)}>
                    {i + 1} <Sign state={state} />
                  </a>
                </li>
              );
            })}
          </ol>
        </details>
      </nav>
    );
  },
  // The exam renders at every key and every second; the list only when an answer changes its state.
  (a, b) => a.questions === b.questions && a.m === b.m && a.states.join() === b.states.join(),
);
