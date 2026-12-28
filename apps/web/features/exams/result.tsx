'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useSaleMessages, useShown } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { clearLocal, loadLocal, unsentScope, type Draft } from './answers';
import { examsApi, type ApiResult, type ExamResult, type ExamResultItem, type Problem } from './api';
import { POLL_LIMIT_MS, pollDelay } from './clock';
import { examMessages, problemText, type ExamMessages } from './messages';
import { Explanation, Grade, ReviewProblem, StudentAnswer, findPractice, loadReview, toggleSolutions, type Review, type SolutionsState } from './review';
import { Markdown } from './stem';
import { WrongAnswers, isWrong } from './wrong-answers';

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
            <Grade item={item} m={m} />
            {reviewed ? <StudentAnswer reviewed={reviewed} m={m} /> : null}
            <Explanation item={item} reviewed={reviewed} m={m} />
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

/** The page of practice on the course of this exam, once it is found. The result never waits for it. */
function usePractice(locale: Locale, attemptId: string, complete: boolean): string | undefined {
  const wanted = useShown('adaptive') && complete;
  const [href, setHref] = useState<string>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void findPractice(locale, attemptId).then((found) => {
      if (live) setHref(found);
    });
    return () => {
      live = false;
    };
  }, [locale, attemptId, wanted]);
  return wanted ? href : undefined;
}

/**
 * Drops the second click of a double click, and a held Enter, when it would press the button that took the place of the
 * first one. The same button again counts, so quick presses of "Next" all move on, and so does a double click on it.
 */
function useIgnoreRepeat() {
  // By text: "Next" is a new element at each question.
  const last = useRef<string | null>(undefined);
  const drop = (event: KeyboardEvent | MouseEvent) => (event.preventDefault(), event.stopPropagation());
  return {
    onClickCapture(event: MouseEvent) {
      const pressed = (event.target as Element).closest('button, a')?.textContent;
      if (event.detail > 1 && pressed !== last.current) return drop(event);
      last.current = pressed;
    },
    onKeyDownCapture(event: KeyboardEvent) {
      if (event.repeat && event.key === 'Enter') drop(event);
    },
  };
}

/** The graded questions, or only the wrong ones, one by one. Solutions load on request, so the result itself stays one light call. */
function Solutions({ locale, attemptId, items, complete, m }: { locale: Locale; attemptId: string; items: ExamResultItem[]; complete: boolean; m: ExamMessages }) {
  const [state, setState] = useState<SolutionsState>({ open: false, busy: false });
  const [oneByOne, setOneByOne] = useState(false);
  const wrongButton = useRef<HTMLButtonElement>(null);
  const ignoreRepeat = useIgnoreRepeat();
  const href = usePractice(locale, attemptId, complete);
  const load = () => loadReview(attemptId);
  const wrong = items.filter(isWrong).length;

  function openWrong() {
    if (state.review?.ok) return setOneByOne(true);
    void toggleSolutions(
      state,
      (next) => {
        setState({ ...next, open: false });
        if (next.review?.ok) setOneByOne(true);
      },
      load,
    );
  }

  function close() {
    flushSync(() => setOneByOne(false));
    wrongButton.current?.focus();
  }

  const practice = href ? (
    <a className="qm-button qm-button-secondary qm-exam-onscreen" href={href}>
      {m.practise}
    </a>
  ) : null;
  return (
    <div {...ignoreRepeat}>
      {oneByOne && wrong > 0 && state.review?.ok ? (
        <WrongAnswers items={items} review={state.review.body} practice={practice} m={m} onClose={close} />
      ) : (
        <SolutionsView
          {...{ locale, attemptId, items, m, state, practice }}
          onToggle={() => void toggleSolutions(state, setState, load)}
          mistakes={
            wrong > 0 ? (
              <button type="button" ref={wrongButton} className="qm-button qm-exam-onscreen" aria-disabled={state.busy} onClick={openWrong}>
                {m.mistakes(wrong)}
              </button>
            ) : null
          }
        />
      )}
    </div>
  );
}

interface SolutionsViewProps {
  locale: Locale;
  attemptId: string;
  items: ExamResultItem[];
  m: ExamMessages;
  state: SolutionsState;
  onToggle: () => void;
  /** Stand beside the button for the solutions. */
  mistakes?: ReactNode;
  practice?: ReactNode;
}

export function SolutionsView({ locale, attemptId, items, m, state, onToggle, mistakes, practice }: SolutionsViewProps) {
  const problems = useSaleMessages({ ...m, premiumRequired: m.solutionsPremium, unavailable: m.solutionsUnavailable });
  const { open, busy, review } = state;
  const shown = open && review?.ok ? review.body : undefined;
  return (
    <>
      {/* A question can have a maximum of 0 points, which says nothing about the answer. */}
      {items.length > 0 && items.every((i) => i.status === 'GRADED' && i.maxScore && !isWrong(i)) ? <p className="qm-exam-onscreen">{m.allRight}</p> : null}
      <p className={mistakes || practice ? 'qm-actions qm-exam-actions' : undefined}>
        {mistakes}
        {/* aria-disabled, not disabled: the button keeps the keyboard focus while the solutions load. */}
        <button type="button" aria-expanded={open} aria-disabled={busy} onClick={onToggle}>
          {open ? m.hideSolutions : m.showSolutions}
        </button>
        {practice}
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
  /** Why the last update failed, while the result before it stays on the page. */
  const [failed, setFailed] = useState<Problem>();
  const [run, setRun] = useState(0);
  const refresh = useCallback(() => (setGaveUp(false), setRun((n) => n + 1)), []);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const poll = async (attempt: number) => {
      const loaded = await examsApi.result(attemptId);
      if (!live) return;
      const down = !loaded.ok && (loaded.problem.status === 0 || loaded.problem.status >= 500);
      // A failed update keeps the result, and with it the question that the student is reading.
      setResult((shown) => (down && shown?.ok ? shown : loaded));
      setFailed(down ? loaded.problem : undefined);
      const grading = loaded.ok ? loaded.body.gradingStatus !== 'COMPLETE' : down;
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
      {r.mode === 'adaptive' ? (
        <>
          <h2>{m.practiceResultHeading}</h2>
          <p>{m.practiceNote}</p>
        </>
      ) : null}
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
          <p>{!gaveUp ? m.stillGrading : failed ? problemText(m, locale, failed) : m.gradingGaveUp}</p>
          {failed && !gaveUp ? <p>{failed.code === 'MAINTENANCE' ? problemText(m, locale, failed) : m.updateFailed}</p> : null}
          {gaveUp ? (
            <button type="button" onClick={refresh}>
              {m.refresh}
            </button>
          ) : null}
        </div>
      )}
      <Solutions locale={locale} attemptId={attemptId} items={r.items} complete={r.gradingStatus === 'COMPLETE'} m={m} />
    </>
  );
}
