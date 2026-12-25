'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { clearLocal, drainSaves, loadLocal, notSavedReason, saveLocal, toAnswer, toDraft, type Draft } from './answers';
import { examsApi, forgetKeyOn, idempotencyKey, type ApiResult, type ExamQuestion, type ExamState } from './api';
import { endsAt, formatClock, secondsLeft } from './clock';
import { examMessages, problemText, type ExamMessages } from './messages';
import { Markdown } from './stem';

const SAVE_DEBOUNCE_MS = 800;
const RETRY_MS = 5_000;
// The exams module's limits (grading.ts): longer answers are refused with 400.
const MAX_LENGTH: Record<string, number> = { symbolic: 2048, aiGraded: 8000 };

export function AnswerInput({ q, draft, onChange, rejected, note, m }: { q: ExamQuestion; draft: Draft; onChange: (d: Draft) => void; rejected: boolean; note?: string | undefined; m: ExamMessages }) {
  const id = `answer-${q.questionId}`;
  const invalid = rejected || note !== undefined;
  const error = invalid ? `${id}-error` : undefined;
  if (q.type === 'mc' || q.type === 'tf') {
    const options = q.type === 'tf' ? [['true', m.trueLabel], ['false', m.falseLabel]] : (q.options ?? []).map((o) => [o, o]);
    if (options.length === 0) return <p className="qm-notice">{m.noOptions}</p>;
    return (
      <fieldset>
        <legend>{m.answerLabel}</legend>
        {options.map(([value = '', label = '']) => (
          <label key={value} className="qm-exam-option">
            <input type="radio" name={id} value={value} checked={draft.text === value} onChange={() => onChange({ text: value })} />{' '}
            {q.type === 'mc' ? <Markdown text={label} inline /> : label}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <p className="qm-exam-answer">
      <label htmlFor={id}>{m.answerLabel}</label>
      {q.type === 'symbolic' || q.type === 'numeric' ? (
        <input
          id={id}
          type="text"
          inputMode={q.type === 'numeric' ? 'decimal' : 'text'}
          autoComplete="off"
          maxLength={MAX_LENGTH[q.type]}
          aria-invalid={invalid}
          aria-describedby={error}
          value={draft.text}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
        />
      ) : (
        <textarea id={id} rows={6} maxLength={MAX_LENGTH[q.type]} aria-invalid={invalid} aria-describedby={error} value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
      )}
      {/* A note alone is no live region: it can change with every key, and the exam's status bar announces it. */}
      {invalid ? (
        <span id={error} role={rejected ? 'alert' : undefined} className="qm-exam-problem">
          {rejected ? m.rejected : null} {note}
        </span>
      ) : null}
      {q.type === 'numeric' ? (
        <>
          <label htmlFor={`${id}-unit`}>{m.unitLabel}</label>
          <input id={`${id}-unit`} type="text" autoComplete="off" value={draft.unit ?? ''} onChange={(e) => onChange({ ...draft, unit: e.target.value })} />
        </>
      ) : null}
    </p>
  );
}

/**
 * A timed attempt. The clock counts down from the server's `remainingSec`; answers save to this device at once and to
 * the server shortly after each change; at zero the attempt submits itself (the server's own auto-submit is the
 * backstop). No tutor is offered here: the tutor is closed during an exam (`423 IN_EXAM`).
 */
export function ExamAttempt({ locale, attemptId }: { locale: Locale; attemptId: string }) {
  const m = useSaleMessages(examMessages(locale));
  const resultHref = `/${locale}/exams/${encodeURIComponent(attemptId)}/result`;
  const [state, setState] = useState<ApiResult<ExamState>>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [left, setLeft] = useState<number>();
  const [sync, setSync] = useState<'saved' | 'saving' | 'unsaved' | 'signedOut'>('saved');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const [rejected, setRejected] = useState<ReadonlySet<string>>(new Set());
  const [onServer, setOnServer] = useState<ReadonlySet<string>>(new Set());
  const pending = useRef(new Map<string, unknown>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const end = useRef(0);

  const toResult = useCallback(() => {
    clearLocal(attemptId);
    window.location.assign(resultHref);
  }, [attemptId, resultHref]);

  const flushing = useRef<Promise<boolean>>(Promise.resolve(false));

  // Saves run one after another, so an older answer can never land on the server after a newer one.
  // Resolves to true when an answer it sent was not saved.
  const saveAll = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (pending.current.size === 0) {
      setSync('saved');
      return false;
    }
    setSync('saving');
    const outcomes = await drainSaves(pending.current, (questionId, answer) => examsApi.save(attemptId, questionId, answer));
    const values = [...outcomes.values()];
    if (values.includes('closed')) {
      toResult();
      return false;
    }
    const lost = values.some((v) => v !== 'saved');
    setOnServer((s) => new Set([...s, ...[...outcomes].filter(([, o]) => o === 'saved').map(([q]) => q)]));
    setRejected((r) => {
      const next = new Set(r);
      for (const [questionId, outcome] of outcomes) {
        if (outcome === 'refused') next.add(questionId);
        else if (outcome === 'saved') next.delete(questionId);
      }
      return next;
    });
    if (pending.current.size === 0) setSync('saved');
    // Only edits made during this save are left: send them now, without a warning.
    else if (!values.includes('failed') && !values.includes('signedOut')) void flush();
    else {
      setSync(values.includes('signedOut') ? 'signedOut' : 'unsaved');
      timer.current = setTimeout(() => void flush(), RETRY_MS);
    }
    return lost;
  }, [attemptId, toResult]);

  const flush = useCallback(() => (flushing.current = flushing.current.then(saveAll)), [saveAll]);

  const submit = useCallback(async (timeUp: boolean) => {
    setSubmitting(true);
    // Submitting deletes the drafts on this device, so a last save that failed needs the student's word first.
    if ((await flush()) && !timeUp && !window.confirm(m.confirmNotSaved)) return setSubmitting(false);
    const submitted = await examsApi.submit(attemptId, idempotencyKey(`submit:${attemptId}`));
    // 409: already submitted, by the auto-submit job or a lazy read.
    if (submitted.ok || submitted.problem.status === 409) return toResult();
    forgetKeyOn(`submit:${attemptId}`, submitted.problem);
    setSubmitting(false);
    setError(problemText(m, locale, submitted.problem));
  }, [attemptId, flush, locale, m, toResult]);

  useEffect(() => {
    void examsApi.state(attemptId).then((loaded) => {
      if (loaded.ok && loaded.body.status === 'SUBMITTED') return toResult();
      if (loaded.ok) {
        const local = loadLocal(attemptId);
        const server = Object.fromEntries(Object.entries(loaded.body.answers).map(([q, a]) => [q, toDraft(a)]));
        setDrafts({ ...server, ...local });
        // Answers kept on this device but never confirmed by the server sync now.
        for (const q of loaded.body.questions) {
          const answer = toAnswer(q.type, local[q.questionId]);
          if (answer !== undefined && JSON.stringify(answer) !== JSON.stringify(loaded.body.answers[q.questionId])) pending.current.set(q.questionId, answer);
        }
        setOnServer(new Set(Object.keys(loaded.body.answers)));
        end.current = endsAt(loaded.body.remainingSec);
        setLeft(loaded.body.remainingSec);
        if (pending.current.size > 0) void flush();
      }
      setState(loaded);
    });
  }, [attemptId, flush, toResult]);

  // The device clock can stop while a laptop sleeps: take the server's remaining time again when the page is shown.
  useEffect(() => {
    const resync = () => {
      if (document.visibilityState !== 'visible') return;
      void examsApi.state(attemptId).then((loaded) => {
        if (!loaded.ok) return;
        if (loaded.body.status === 'SUBMITTED') return toResult();
        end.current = endsAt(loaded.body.remainingSec);
        setLeft(loaded.body.remainingSec);
      });
    };
    document.addEventListener('visibilitychange', resync);
    return () => document.removeEventListener('visibilitychange', resync);
  }, [attemptId, toResult]);

  const running = left !== undefined;
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setLeft(secondsLeft(end.current)), 250);
    return () => clearInterval(tick);
  }, [running]);

  // Once only: if this submit fails, the server's exam-autosubmit job closes the attempt anyway.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (left !== 0 || autoSubmitted.current) return;
    autoSubmitted.current = true;
    void submit(true);
  }, [left, submit]);

  function change(q: ExamQuestion, draft: Draft) {
    const next = { ...drafts, [q.questionId]: draft };
    setDrafts(next);
    saveLocal(attemptId, next);
    const answer = toAnswer(q.type, draft);
    if (answer === undefined) {
      // Else the "1" of a "1/3" being typed would still be sent, and graded.
      pending.current.delete(q.questionId);
      return;
    }
    pending.current.set(q.questionId, answer);
    setSync('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }

  if (state === undefined) return <p role="status">{m.loading}</p>;
  if (!state.ok && state.problem.status === 401) return <SignInPrompt locale={locale} />;
  if (!state.ok) {
    return (
      <div role="alert" className="qm-notice">
        <p>{problemText(m, locale, state.problem)}</p>
      </div>
    );
  }
  const { questions } = state.body;
  const notSaved = (q: ExamQuestion) => notSavedReason(q.type, drafts[q.questionId], onServer.has(q.questionId), rejected.has(q.questionId));
  const noteOn = (q: ExamQuestion) => {
    const reason = notSaved(q);
    if (reason === undefined) return undefined;
    // The rejected text itself comes from AnswerInput.
    return [reason === 'rejected' ? '' : m[reason], onServer.has(q.questionId) ? m.earlierCounts : ''].join(' ').trim() || undefined;
  };
  const anyNotSaved = questions.some((q) => notSaved(q) !== undefined);
  return (
    <form
      className="qm-exam-attempt"
      onSubmit={(e) => {
        e.preventDefault();
        if (window.confirm(anyNotSaved ? m.confirmNotSaved : m.confirmSubmit)) void submit(false);
      }}
    >
      <div className="qm-exam-bar">
        <p role="timer" aria-live="off" className="qm-exam-clock">
          {m.timeLeft}: <strong>{formatClock(left ?? 0)}</strong>
        </p>
        <p role="status">{left === 0 ? m.timeUp : sync === 'saving' ? m.saving : sync === 'signedOut' ? m.signedOut : anyNotSaved ? m.notAllSaved : sync === 'unsaved' ? m.unsaved : m.saved}</p>
      </div>
      {error === undefined ? null : (
        <div role="alert" className="qm-notice">
          <p>{error}</p>
        </div>
      )}
      <ol className="qm-exam-questions">
        {questions.map((q, i) => (
          <li key={q.questionId} className="qm-panel">
            <section aria-labelledby={`q-${q.questionId}`}>
              <h2 id={`q-${q.questionId}`}>{m.question(i + 1, questions.length)}</h2>
              <Markdown text={q.stem} />
              <AnswerInput q={q} draft={drafts[q.questionId] ?? { text: '' }} onChange={(d) => change(q, d)} rejected={notSaved(q) === 'rejected'} note={noteOn(q)} m={m} />
            </section>
          </li>
        ))}
      </ol>
      <button type="submit" disabled={submitting}>
        {submitting ? m.submitting : m.submit}
      </button>
    </form>
  );
}
