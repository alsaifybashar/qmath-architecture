'use client';

import { memo, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { toAnswer, type Draft } from './answers';
import type { ExamQuestion } from './api';
import { createAttemptSession, type Question } from './attempt-session';
import { formatClock, secondsLeft } from './clock';
import { MathsKeys, stayInside } from './maths-keys';
import { confirmText, examMessages, problemText, unreadableText, type ExamMessages } from './messages';
import { Markdown } from './stem';
import { StateScreen } from './state-screen';
import { hintFor, readTyped } from './typed-maths';
import { goToQuestion, headingId, QuestionList } from './question-list';
import { useReloadOnRestore } from './use-reload-on-restore';

// The exams module's limit (grading.ts): longer answers are refused with 400. That of a formula counts the converted text, so
// its field has none: it would cut a pasted text without a word.
const MAX_LENGTH: Record<string, number> = { aiGraded: 8000 };

// A phone would turn "x" into "X" or "m" into "M", which is another answer.
// The blank placeholder lets a stylesheet tell an empty field (`:placeholder-shown`).
const BLANK = ' ';
const MATHS_FIELD = { type: 'text', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, placeholder: BLANK } as const;

type ReadingMessages = Pick<ExamMessages, 'readFormula' | 'cannotRead'>;

// Drawn again only for another text: an exam renders at every key and every second.
const Reading = memo(function Reading({ text, readFormula, cannotRead }: { text: string } & ReadingMessages) {
  // An answer that is not sent has its own note.
  const answer = toAnswer('symbolic', { text });
  const reading = typeof answer === 'string' ? readTyped(answer) : undefined;
  if (reading === undefined) return null;
  if ('latex' in reading) return <Markdown text={readFormula(reading.latex)} inline />;
  const hint = hintFor(text);
  return hint === 'halfTyped' ? null : cannotRead(reading.unreadable, hint);
});

/** How the grader reads a formula: drawn at once, and read aloud when the student pauses instead of at every key. */
function TypedFormula({ text, label, readFormula, cannotRead }: { text: string; label: string } & ReadingMessages) {
  const shown = useDeferredValue(text);
  const [spoken, setSpoken] = useState(text);
  useEffect(() => {
    const pause = setTimeout(() => setSpoken(text), 1000);
    return () => clearTimeout(pause);
  }, [text]);
  return (
    <>
      {/* Not hidden from a screen reader: a browser makes it a Tab stop when a long formula scrolls. */}
      <span className="qm-exam-read" role="group" aria-label={label}>
        <Reading text={shown} readFormula={readFormula} cannotRead={cannotRead} />
      </span>
      <span className="qm-exam-spoken" aria-live="polite">
        <Reading text={spoken} readFormula={readFormula} cannotRead={cannotRead} />
      </span>
    </>
  );
}

/** `announceNote`: for a note that does not change while the student types. */
export function AnswerInput({ q, draft, onChange, rejected, note, announceNote = false, m }: { q: ExamQuestion; draft: Draft; onChange: (d: Draft) => void; rejected: boolean; note?: string | undefined; announceNote?: boolean; m: ExamMessages }) {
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
  const typing = q.type === 'numeric' || q.type === 'symbolic' ? m.typing[q.type] : undefined;
  // "1,000" is 1 here and "1 000" is 1000, so neither is read in silence.
  const read = q.type === 'numeric' && /[,\s]/.test(draft.text.trim()) ? toAnswer('numeric', { text: draft.text }) : undefined;
  const readAs = typeof read === 'number' ? m.readAs(read) : null;
  const help = typing === undefined ? undefined : `${id}-help`;
  return (
    <p className="qm-exam-answer" onBlur={q.type === 'symbolic' ? stayInside : undefined}>
      <label htmlFor={id}>{m.answerLabel}</label>
      {typing === undefined ? null : (
        <span id={help} className="qm-exam-help">
          {typing} <span aria-live="polite">{readAs}</span>
        </span>
      )}
      {q.type === 'symbolic' || q.type === 'numeric' ? (
        <input
          id={id}
          // No inputMode: the decimal keypad of an iPhone has no minus key.
          {...MATHS_FIELD}
          aria-invalid={invalid}
          aria-describedby={[help, error].filter(Boolean).join(' ') || undefined}
          value={draft.text}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
        />
      ) : (
        <textarea id={id} rows={6} placeholder={BLANK} maxLength={MAX_LENGTH[q.type]} aria-invalid={invalid} aria-describedby={error} value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
      )}
      {q.type === 'symbolic' ? <MathsKeys field={id} /> : null}
      {q.type === 'symbolic' ? <TypedFormula text={draft.text} label={m.readingLabel} readFormula={m.readFormula} cannotRead={m.cannotRead} /> : null}
      {/* In an exam a note alone is no live region: it can change with every key, and the status bar announces it. */}
      {invalid ? (
        <span id={error} role={rejected || announceNote ? 'alert' : undefined} className="qm-exam-problem">
          {rejected ? m.rejected : null} {note}
        </span>
      ) : null}
      {q.type === 'numeric' ? (
        <>
          <label htmlFor={`${id}-unit`}>{m.unitLabel}</label>
          <input id={`${id}-unit`} {...MATHS_FIELD} aria-describedby={error} value={draft.unit ?? ''} onChange={(e) => onChange({ ...draft, unit: e.target.value })} />
        </>
      ) : null}
    </p>
  );
}

/** exams.css keeps this height free above a question or field that the browser scrolls to. */
function measureBar(bar: HTMLElement | null) {
  if (!bar) return;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(() => style.setProperty('--qm-exam-bar', `${bar.offsetHeight}px`));
  observer.observe(bar);
  return () => {
    observer.disconnect();
    style.removeProperty('--qm-exam-bar');
  };
}

/** Minutes left at which the student is told, the nearest first. */
const NOTICES = [1, 5];

/**
 * The time left. Below 5 minutes and 1 minute it says so, and a screen reader hears each of the two once. An exam that was
 * opened with less time left (`opened`, in seconds) says nothing about that limit.
 */
export function ExamClock({ left, opened, m }: { left: number; opened: number; m: Pick<ExamMessages, 'timeLeft' | 'lessThan'> }) {
  const notice = left > 0 ? NOTICES.find((minutes) => left <= minutes * 60 && opened > minutes * 60) : undefined;
  const said = useRef(new Set<number>());
  const [spoken, setSpoken] = useState<number>();
  useEffect(() => {
    // A screen reader does not hear a tab in the background: `left` changes again once the student is back.
    if (notice === undefined || said.current.has(notice) || document.visibilityState !== 'visible') return;
    said.current.add(notice);
    setSpoken(notice);
  }, [left, notice]);
  useEffect(() => {
    if (spoken === undefined) return;
    // The words beside the clock stay; these would be read a second time by a student who reads through the page.
    const heard = setTimeout(() => setSpoken(undefined), 10_000);
    return () => clearTimeout(heard);
  }, [spoken]);
  return (
    <>
      <p role="timer" aria-live="off" className="qm-exam-clock" data-notice={notice}>
        {notice === undefined ? m.timeLeft : m.lessThan(notice)}: <strong>{formatClock(left)}</strong>
      </p>
      <span className="qm-exam-spoken" aria-live="polite">
        {spoken === undefined ? null : m.lessThan(spoken)}
      </span>
    </>
  );
}

/**
 * A timed attempt. The clock counts down from the server's `remainingSec`; answers save to this device at once and to
 * the server shortly after each change; at zero the attempt submits itself (the server's own auto-submit is the
 * backstop). No tutor is offered here: the tutor is closed during an exam (`423 IN_EXAM`).
 */
export function ExamAttempt({ locale, attemptId }: { locale: Locale; attemptId: string }) {
  const m = useSaleMessages(examMessages(locale));
  const [session] = useState(() => createAttemptSession(attemptId, () => window.location.assign(`/${locale}/exams/${encodeURIComponent(attemptId)}/result`)));
  const { loaded, end, drafts, onServer, replaced, sync, locked, submitProblem } = useSyncExternalStore(session.subscribe, session.view, session.view);
  const [left, setLeft] = useState<number>();
  const [normalDraw, setNormalDraw] = useState(false);

  useReloadOnRestore();
  useEffect(() => {
    // Set by the start page; read once. shortcut: lost on another device, until the server stores it (needs a column).
    try {
      const key = `qm:practice-normal:${attemptId}`;
      setNormalDraw(sessionStorage.getItem(key) === '1');
      sessionStorage.removeItem(key);
    } catch {
      /* storage is blocked: no notice */
    }
  }, [attemptId]);
  const loading = useRef(false);
  useEffect(() => {
    if (loading.current) return;
    loading.current = true;
    void session.load();
  }, [session]);

  useEffect(() => {
    const resync = () => {
      if (document.visibilityState === 'visible') void session.resync();
    };
    document.addEventListener('visibilitychange', resync);
    return () => document.removeEventListener('visibilitychange', resync);
  }, [session]);

  useEffect(() => {
    if (end === undefined) return;
    const tick = () => setLeft(secondsLeft(end));
    tick();
    const ticking = setInterval(tick, 250);
    return () => clearInterval(ticking);
  }, [end]);

  // Once only: if this submit fails, the server's exam-autosubmit job closes the attempt anyway.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (left !== 0 || autoSubmitted.current) return;
    autoSubmitted.current = true;
    void session.timeUp();
  }, [left, session]);

  // Disabled fields drop the focus: it goes to the status, which says why.
  const closed = locked || left === 0;
  const lock = useRef<HTMLFieldSetElement>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (closed && lock.current?.querySelector('input:focus, textarea:focus, button:focus')) statusLine.current?.focus({ preventScroll: true });
  }, [closed]);

  if (loaded === undefined) return <p role="status">{m.loading}</p>;
  if (!loaded.ok && loaded.problem.status === 401) return <SignInPrompt locale={locale} page />;
  if (!loaded.ok) {
    return (
      <StateScreen role="alert" pose="sad" text={problemText(m, locale, loaded.problem)}>
        <button type="button" className="qm-button" onClick={() => window.location.reload()}>
          {m.retry}
        </button>
        <a href={`/${locale}/exams`}>{m.backToExams}</a>
      </StateScreen>
    );
  }
  const { questions } = loaded.body;
  const practice = loaded.body.mode === 'adaptive';
  const noteOn = ({ questionId, type }: ExamQuestion) => {
    const reason = session.reasonFor(questionId);
    if (reason === undefined) return undefined;
    // The rejected text itself comes from AnswerInput.
    return [reason === 'rejected' ? '' : reason === 'unreadable' ? unreadableText(m, type) : m.empty, onServer.has(questionId) ? m.earlierCounts : ''].join(' ').trim() || undefined;
  };
  const status = { saving: m.saving, unsaved: m.unsaved, signedOut: m.signedOut, saved: session.notSaved().length > 0 ? m.notAllSaved : m.saved }[sync];
  const unconfirmed = session.unconfirmed();
  const states = questions.map((q) => session.stateOf(q.questionId));
  const answered = states.filter((s) => s === 'answered').length;
  return (
    <form
      className="qm-exam-attempt"
      onSubmit={(e) => {
        e.preventDefault();
        let cancelled = false;
        const ask = (question: Question) => {
          const go = window.confirm(confirmText(m, question, session.unanswered()));
          cancelled = !go;
          return go;
        };
        void session.submit(ask).then(() => {
          const open = cancelled ? questions.find((q) => session.stateOf(q.questionId) !== 'answered') : undefined;
          if (open) goToQuestion(open.questionId);
        });
      }}
    >
      <div className="qm-exam-bar" ref={measureBar}>
        <ExamClock left={left ?? 0} opened={loaded.body.remainingSec} m={m} />
        <p ref={statusLine} role="status" tabIndex={-1}>{left !== 0 ? status : unconfirmed > 0 ? m.timeUpUnconfirmed(unconfirmed) : m.timeUp}</p>
        <progress value={answered} max={questions.length || 1} aria-label={m.answered(answered, questions.length)} />
      </div>
      {practice ? <p>{m.practiceNote}</p> : null}
      <p role="status" className={normalDraw ? 'qm-notice' : undefined}>{normalDraw ? m.practiceNormalDraw : ''}</p>
      {submitProblem === undefined ? null : (
        <div role="alert" className="qm-notice">
          <p>{problemText(m, locale, submitProblem)}</p>
        </div>
      )}
      <QuestionList questions={questions} states={states} m={m} />
      <fieldset ref={lock} role="presentation" className="qm-exam-lock" disabled={closed}>
        <ol className="qm-exam-questions">
          {questions.map((q, i) => (
            <li key={q.questionId} className="qm-panel">
              <section aria-labelledby={headingId(q.questionId)}>
                <h2 id={headingId(q.questionId)} tabIndex={-1}>{m.question(i + 1, questions.length)}</h2>
                <Markdown text={q.stem} />
                <AnswerInput
                  q={q}
                  draft={drafts[q.questionId] ?? { text: '' }}
                  onChange={(d) => session.change(q, d)}
                  rejected={session.reasonFor(q.questionId) === 'rejected'}
                  note={noteOn(q)}
                  m={m}
                />
                {replaced.has(q.questionId) ? (
                  <p role="alert" className="qm-notice">
                    {m.replaced}
                  </p>
                ) : null}
              </section>
            </li>
          ))}
        </ol>
      </fieldset>
      <button type="submit" aria-disabled={locked}>
        {locked ? m.submitting : m.submit}
      </button>
    </form>
  );
}
