'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { clearLocal, loadLocal, saveLocal, toAnswer, toDraft, type Draft } from './answers';
import { examsApi, idempotencyKey, type ApiResult, type ExamQuestion, type ExamState } from './api';
import { endsAt, formatClock, secondsLeft } from './clock';
import { examMessages, problemText, type ExamMessages } from './messages';
import { Markdown } from './stem';

const SAVE_DEBOUNCE_MS = 800;
const RETRY_MS = 5_000;

function AnswerInput({ q, draft, onChange, m }: { q: ExamQuestion; draft: Draft; onChange: (d: Draft) => void; m: ExamMessages }) {
  const id = `answer-${q.questionId}`;
  if (q.type === 'mc' || q.type === 'tf') {
    const options = q.type === 'tf' ? [['true', m.trueLabel], ['false', m.falseLabel]] : (q.options ?? []).map((o) => [o, o]);
    if (options.length === 0) return <p className="qm-notice">{m.noOptions}</p>;
    return (
      <fieldset>
        <legend>{m.answerLabel}</legend>
        {options.map(([value = '', label = '']) => (
          <label key={value} className="qm-exam-option">
            <input type="radio" name={id} value={value} checked={draft.text === value} onChange={() => onChange({ text: value })} /> {label}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <p className="qm-exam-answer">
      <label htmlFor={id}>{m.answerLabel}</label>
      {q.type === 'symbolic' || q.type === 'numeric' ? (
        <input id={id} type="text" inputMode={q.type === 'numeric' ? 'decimal' : 'text'} autoComplete="off" value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
      ) : (
        <textarea id={id} rows={6} value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
      )}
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
  const m = examMessages(locale);
  const resultHref = `/${locale}/exams/${encodeURIComponent(attemptId)}/result`;
  const [state, setState] = useState<ApiResult<ExamState>>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [left, setLeft] = useState<number>();
  const [sync, setSync] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(new Map<string, unknown>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const end = useRef(0);

  const toResult = useCallback(() => {
    clearLocal(attemptId);
    window.location.assign(resultHref);
  }, [attemptId, resultHref]);

  const flushing = useRef<Promise<void>>(Promise.resolve());

  // Saves run one after another, so an older answer can never land on the server after a newer one.
  const saveAll = useCallback(async () => {
    clearTimeout(timer.current);
    if (pending.current.size === 0) return setSync('saved');
    setSync('saving');
    for (const [questionId, answer] of [...pending.current]) {
      const saved = await examsApi.save(attemptId, questionId, answer);
      if (saved.ok || saved.problem.status === 400) {
        if (pending.current.get(questionId) === answer) pending.current.delete(questionId);
      } else if (saved.problem.code === 'EXAM_CLOSED') {
        return toResult();
      }
    }
    if (pending.current.size === 0) return setSync('saved');
    setSync('unsaved');
    timer.current = setTimeout(() => void flush(), RETRY_MS);
  }, [attemptId, toResult]);

  const flush = useCallback(() => (flushing.current = flushing.current.then(saveAll)), [saveAll]);

  const submit = useCallback(async () => {
    setSubmitting(true);
    await flush();
    const submitted = await examsApi.submit(attemptId, idempotencyKey(`submit:${attemptId}`));
    // 409: already submitted, by the auto-submit job or a lazy read.
    if (submitted.ok || submitted.problem.status === 409) return toResult();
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
        end.current = endsAt(loaded.body.remainingSec);
        setLeft(loaded.body.remainingSec);
        if (pending.current.size > 0) void flush();
      }
      setState(loaded);
    });
  }, [attemptId, flush, toResult]);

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
    void submit();
  }, [left, submit]);

  function change(q: ExamQuestion, draft: Draft) {
    const next = { ...drafts, [q.questionId]: draft };
    setDrafts(next);
    saveLocal(attemptId, next);
    const answer = toAnswer(q.type, draft);
    if (answer === undefined) return;
    pending.current.set(q.questionId, answer);
    setSync('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }

  if (state === undefined) return <p role="status">{m.loading}</p>;
  if (!state.ok) {
    return (
      <div role="alert" className="qm-notice">
        <p>{problemText(m, locale, state.problem)}</p>
      </div>
    );
  }
  const { questions } = state.body;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (window.confirm(m.confirmSubmit)) void submit();
      }}
    >
      <div className="qm-exam-bar">
        <p role="timer" aria-live="off">
          {m.timeLeft}: <strong>{formatClock(left ?? 0)}</strong>
        </p>
        <p role="status">{left === 0 ? m.timeUp : sync === 'saved' ? m.saved : sync === 'saving' ? m.saving : m.unsaved}</p>
      </div>
      {error === undefined ? null : (
        <div role="alert" className="qm-notice">
          <p>{error}</p>
        </div>
      )}
      <ol className="qm-exam-questions">
        {questions.map((q, i) => (
          <li key={q.questionId}>
            <section aria-labelledby={`q-${q.questionId}`}>
              <h2 id={`q-${q.questionId}`}>{m.question(i + 1, questions.length)}</h2>
              <Markdown text={q.stem} />
              <AnswerInput q={q} draft={drafts[q.questionId] ?? { text: '' }} onChange={(d) => change(q, d)} m={m} />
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
