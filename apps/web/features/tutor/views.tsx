'use client';

import { renderMarkdown } from '@qmath/render';
import { QUESTION_MAX_CHARS } from '@qmath/contracts/tutor-stream';
import { memo, useDeferredValue, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Pip } from '../../components/mascot/pip';
import '../../components/shell/pip-card.css';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { ask, exhausted, tutorApi, type MessageContext, type Problem } from './api';
import { problemText, tutorMessages } from './messages';

interface Turn {
  id: number;
  question: string;
  answer: string;
}

/** The shared renderer only typesets balanced `$…$` / `$$…$$`, so a half-streamed formula stays plain text (api.md §5). */
const Answer = memo(function Answer({ text }: { text: string }) {
  return <div className="qm-tutor-answer" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
});

function formatReset(iso: string, locale: Locale): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The tutor chat for one lesson or exercise. Self-contained and client-only: every failure becomes a notice inside the
 * panel, so a quota stop or a tutor outage never blocks the page around it (README §5.4, NFR-02).
 */
export function TutorPanel({ locale, context }: { locale: Locale; context: MessageContext }) {
  const m = tutorMessages(locale);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [notice, setNotice] = useState<{ text: string; problem?: Problem }>();
  const [degraded, setDegraded] = useState(false);
  const [remaining, setRemaining] = useState<number>();
  const [locked, setLocked] = useState(false);
  const conversationId = useRef<string>(undefined);
  const controller = useRef<AbortController>(undefined);
  const deferredTurns = useDeferredValue(turns);
  const billing = useShown('billing');
  const log = useRef<HTMLDivElement>(null);
  /** The last question that was brought into view, and where that left the page. NaN until something is asked. */
  const shown = useRef({ id: 0, y: Number.NaN });
  const noticeBox = useRef<HTMLDivElement>(null);
  /** The text on the page lags behind the stream; a message is brought into view when the last piece has been drawn. */
  const caughtUp = deferredTurns === turns;

  // A new question goes to the top of the window. The page can be too short for that until the answer has grown, so every
  // piece tries again, unless the student has scrolled since.
  useEffect(() => {
    const id = deferredTurns.at(-1)?.id;
    if (id === undefined || (id === shown.current.id && Math.abs(window.scrollY - shown.current.y) > 1)) return;
    log.current?.lastElementChild?.scrollIntoView();
    shown.current = { id, y: window.scrollY };
  }, [deferredTurns]);

  // The message stands below the answer, so it can arrive out of sight. Never for a student who has scrolled.
  useEffect(() => {
    if (!notice || !caughtUp || !(Math.abs(window.scrollY - shown.current.y) <= 1)) return;
    noticeBox.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [notice, caughtUp]);

  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    void tutorApi.quota().then((r) => {
      if (abort.signal.aborted || !r.ok) return;
      setRemaining(Math.max(0, r.body.daily.limit - r.body.daily.used));
      if (exhausted(r.body)) lock({ text: m.quotaExhausted });
    });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [m]);

  function lock(next: { text: string; problem?: Problem }) {
    setLocked(true);
    setNotice(next);
  }

  function refuse(problem: Problem) {
    const text = problemText(m, locale, problem);
    if (problem.code === 'QUOTA_EXCEEDED') lock({ text: problem.resetsAt ? `${text} ${m.quotaResets(formatReset(problem.resetsAt, locale))}` : text, problem });
    else if (problem.code === 'IN_EXAM' || problem.code === 'TIER_REQUIRED') lock({ text, problem });
    else setNotice({ text, problem });
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const question = draft.trim();
    if (!question || streaming || locked) return;
    setStreaming(true);
    setNotice(undefined);
    shown.current = { ...shown.current, y: window.scrollY };
    const abort = new AbortController();
    controller.current = abort;
    try {
      if (!conversationId.current) {
        const created = await tutorApi.createConversation(context, locale);
        if (abort.signal.aborted) return;
        if (!created.ok) return refuse(created.problem);
        conversationId.current = created.body.conversationId;
      }
      const id = Date.now();
      let started = false;
      let failedText: string | undefined;
      let retryable = true;
      const result = await ask(
        conversationId.current,
        { question, context, locale, mode: 'normal' },
        (frame) => {
          if (frame.event === 'meta') {
            started = true;
            setDraft('');
            setDegraded(frame.data.degraded);
            setTurns((t) => [...t, { id, question, answer: '' }]);
          } else if (frame.event === 'delta') {
            setTurns((t) => t.map((turn) => (turn.id === id ? { ...turn, answer: turn.answer + frame.data.text } : turn)));
          } else if (frame.event === 'done') {
            setRemaining(frame.data.quotaRemaining.daily);
            if (frame.data.quotaRemaining.daily === 0 || frame.data.quotaRemaining.monthly === 0) lock({ text: m.quotaExhausted });
          } else if (frame.event === 'error') {
            failedText = frame.data.message[locale];
            retryable = frame.data.retryable;
          }
        },
        { signal: abort.signal },
      );
      if (abort.signal.aborted) return;
      // A failed answer is not counted (api.md §5), so give the question back for a retry.
      if (retryable && (failedText || (!result.ok && started))) setDraft((d) => d || question);
      if (failedText) setNotice({ text: failedText });
      else if (!result.ok) {
        if (started) setNotice({ text: m.interrupted });
        else refuse(result.problem);
      }
    } finally {
      if (!abort.signal.aborted) setStreaming(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <section className="qm-columns qm-tutor" aria-labelledby="qm-tutor-heading">
      <div className="qm-card qm-tutor-talk">
        <h2 id="qm-tutor-heading">{m.conversation}</h2>
        {deferredTurns.length === 0 ? (
          <div className="qm-pip-card">
            <Pip pose="wave" size={96} />
            <p>{m.empty}</p>
          </div>
        ) : null}
        <div ref={log} className="qm-tutor-log" role="log" aria-live="polite" aria-busy={streaming} aria-relevant="additions">
          {deferredTurns.map((turn) => (
            <div key={turn.id}>
              <p className="qm-tutor-question">
                <strong>{m.you}:</strong> {turn.question}
              </p>
              <strong>{m.tutor}:</strong>
              <Answer text={turn.answer} />
            </div>
          ))}
        </div>
      </div>
      <div className="qm-card qm-tutor-ask">
        {degraded ? (
          <div className="qm-notice">
            <p>{m.degraded}</p>
          </div>
        ) : null}
        {notice ? (
          <div ref={noticeBox} role="status" className="qm-notice">
            <p>
              {notice.text}
              {notice.problem?.code === 'TIER_REQUIRED' && billing ? (
                <>
                  {' '}
                  <a href={`/${locale}/pricing`}>{m.seePlans}</a>
                </>
              ) : null}
            </p>
          </div>
        ) : null}
        <form className="qm-tutor-form" onSubmit={(e) => void submit(e)}>
          <label htmlFor="qm-tutor-question">{m.questionLabel}</label>
          <textarea
            id="qm-tutor-question"
            rows={3}
            maxLength={QUESTION_MAX_CHARS}
            aria-describedby="qm-tutor-hint"
            value={draft}
            disabled={locked}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <span id="qm-tutor-hint" className="qm-tutor-hint">
            {m.questionHint} {remaining === undefined ? '' : m.remaining(remaining)}
          </span>
          <div className="qm-actions">
            <button type="submit" disabled={streaming || locked || draft.trim() === ''}>
              {m.ask}
            </button>
            <p role="status">{streaming ? m.answering : turns.length > 0 ? m.answered : ''}</p>
          </div>
        </form>
      </div>
    </section>
  );
}
