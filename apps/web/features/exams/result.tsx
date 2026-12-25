'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { clearLocal, loadLocal, unsentScope, type Draft } from './answers';
import { examsApi, type ApiResult, type ExamResult, type ExamResultItem } from './api';
import { POLL_LIMIT_MS, pollDelay } from './clock';
import { examMessages, problemText, type ExamMessages } from './messages';
import { ReviewProblem, StudentAnswer, loadReview, toggleSolutions, type Review, type SolutionsState } from './review';
import { Markdown } from './stem';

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

/** Every question with its grading, plus the question, the student's answer and the solution once `review` is loaded. */
export function ResultItems({ items, review, m }: { items: ExamResultItem[]; review?: Review | undefined; m: ExamMessages }) {
  return (
    <ol className="qm-exam-questions">
      {items.map((item, i) => {
        const reviewed = review?.get(item.questionId);
        return (
          <li key={item.questionId} className="qm-panel">
            <h2>{m.question(i + 1, items.length)}</h2>
            {reviewed?.question ? <Markdown text={reviewed.question.stem} /> : null}
            <p className="qm-exam-grade">
              <Mark score={item.score} maxScore={item.maxScore} />
              <span>
                <strong>{m.status[item.status]}</strong>
                {item.score !== undefined && item.maxScore !== undefined ? ` · ${m.points(item.score, item.maxScore)}` : null}
              </span>
            </p>
            {reviewed ? <StudentAnswer reviewed={reviewed} m={m} /> : null}
            {item.feedback ? <Markdown text={item.feedback} /> : null}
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
          </li>
        );
      })}
    </ol>
  );
}

/** Answers still on this device after the exam closed: they never reached the server. Kept until the student has read this. */
export function UnsentView({ items, unsent, onClear, m }: { items: ExamResultItem[]; unsent: Record<string, Draft>; onClear: () => void; m: ExamMessages }) {
  if (Object.keys(unsent).length === 0) return null;
  return (
    <div role="alert" className="qm-notice">
      <p>{m.unsentLead}</p>
      <ul>
        {items.map(({ questionId }, i) => {
          const draft = unsent[questionId];
          return draft ? (
            <li key={questionId}>
              {m.unsentAnswer(i + 1)}: <span className="qm-exam-written">{[draft.text, draft.unit].filter(Boolean).join(' ') || m.unsentEmpty}</span>
            </li>
          ) : null;
        })}
      </ul>
      <button type="button" onClick={onClear}>
        {m.unsentClear}
      </button>
    </div>
  );
}

function UnsentAnswers({ attemptId, items, m }: { attemptId: string; items: ExamResultItem[]; m: ExamMessages }) {
  const scope = unsentScope(attemptId);
  const [unsent, setUnsent] = useState(() => loadLocal(scope));
  return <UnsentView items={items} unsent={unsent} m={m} onClear={() => (clearLocal(scope), setUnsent({}))} />;
}

/** The graded questions. Solutions load on request, so the result itself stays one light call. */
function Solutions({ locale, attemptId, items, m }: { locale: Locale; attemptId: string; items: ExamResultItem[]; m: ExamMessages }) {
  const [state, setState] = useState<SolutionsState>({ open: false, busy: false });
  return <SolutionsView {...{ locale, attemptId, items, m, state }} onToggle={() => void toggleSolutions(state, setState, () => loadReview(attemptId))} />;
}

export function SolutionsView({ locale, attemptId, items, m, state, onToggle }: { locale: Locale; attemptId: string; items: ExamResultItem[]; m: ExamMessages; state: SolutionsState; onToggle: () => void }) {
  const problems = useSaleMessages({ ...m, premiumRequired: m.solutionsPremium, unavailable: m.solutionsUnavailable });
  const { open, busy, review } = state;
  const shown = open && review?.ok ? review.body : undefined;
  return (
    <>
      <p>
        {/* aria-disabled, not disabled: the button keeps the keyboard focus while the solutions load. */}
        <button type="button" aria-expanded={open} aria-disabled={busy} onClick={onToggle}>
          {open ? m.hideSolutions : m.showSolutions}
        </button>
      </p>
      <p role="status">{busy ? m.loading : shown ? m.solutionsShown : null}</p>
      {review && !review.ok ? <ReviewProblem problem={review.problem} locale={locale} attemptId={attemptId} m={problems} /> : null}
      <ResultItems items={items} review={shown} m={m} />
    </>
  );
}

/** Results with per-step feedback; polls while any item is still being graded (api.md §2.8). */
export function ExamResultView({ locale, attemptId }: { locale: Locale; attemptId: string }) {
  const m = useSaleMessages(examMessages(locale));
  const [result, setResult] = useState<ApiResult<ExamResult>>();
  const [gaveUp, setGaveUp] = useState(false);
  const [run, setRun] = useState(0);
  const refresh = useCallback(() => (setGaveUp(false), setRun((n) => n + 1)), []);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const poll = async (attempt: number) => {
      const loaded = await examsApi.result(attemptId);
      if (!live) return;
      setResult(loaded);
      const grading = loaded.ok ? loaded.body.gradingStatus !== 'COMPLETE' : loaded.problem.status === 0 || loaded.problem.status >= 500;
      if (!grading) return;
      if (Date.now() - started + pollDelay(attempt) > POLL_LIMIT_MS) return setGaveUp(true);
      timer = setTimeout(() => void poll(attempt + 1), pollDelay(attempt));
    };
    void poll(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [attemptId, run]);

  const back = (
    <p>
      <a href={`/${locale}/exams`}>{m.backToExams}</a>
    </p>
  );
  if (result === undefined) return <p role="status">{m.loading}</p>;
  if (!result.ok && result.problem.status === 401) return <SignInPrompt locale={locale} />;
  if (!result.ok) {
    const notSubmitted = result.problem.status === 409;
    return (
      <>
        {back}
        <div role="alert" className="qm-notice">
          <p>{notSubmitted ? m.notSubmitted : problemText(m, locale, result.problem)}</p>
          {notSubmitted ? <a href={`/${locale}/exams/${encodeURIComponent(attemptId)}`}>{m.backToExam}</a> : null}
          {gaveUp ? (
            <button type="button" onClick={refresh}>
              {m.refresh}
            </button>
          ) : null}
        </div>
      </>
    );
  }
  const r = result.body;
  return (
    <>
      {back}
      <UnsentAnswers attemptId={attemptId} items={r.items} m={m} />
      {/* A maximum of 0 means that nothing could be graded: no total, and not a fail either. */}
      {r.score !== undefined && r.maxScore ? (
        <div className="qm-card qm-exam-summary" data-passed={r.passed}>
          <p className="qm-exam-total">{m.total(r.score, r.maxScore)}</p>
          <progress value={r.score} max={r.maxScore} aria-label={m.total(r.score, r.maxScore)} />
          {r.passed === undefined ? null : <p>{r.passed ? m.passed : m.failed}</p>}
        </div>
      ) : null}
      {r.gradingStatus === 'COMPLETE' ? null : (
        <div role="status" className="qm-notice">
          <p>{gaveUp ? m.gradingGaveUp : m.stillGrading}</p>
          {gaveUp ? (
            <button type="button" onClick={refresh}>
              {m.refresh}
            </button>
          ) : null}
        </div>
      )}
      <Solutions locale={locale} attemptId={attemptId} items={r.items} m={m} />
    </>
  );
}
