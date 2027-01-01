'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Locale } from '../../../i18n/config';
import { formatClock } from '../../exams/clock';
import type { Catalog } from '../../lessons/bundles';
import { useKeepFocus } from '../keep-focus';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';
import { Choices } from './choices';
import { endFocus, limited, resultText, settleAgain, startFocus, useSecondsLeft, useStudy } from './store';

const MINUTES = [15, 25, 45, 60, 90] as const;

/** Held by the page, as the goal's state. */
export function useTimerState() {
  const [minutes, setMinutes] = useState<(typeof MINUTES)[number]>(25);
  const [topicId, setTopicId] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return { minutes, setMinutes, topicId, setTopicId, open, setOpen, busy, setBusy };
}

/** The focus timer of the island page: choose, start, see the time left and what the session gave. */
export function FocusTimer({ island, courses, locale, m, className, compact, state }: { island: Island; courses: Catalog['courses']; locale: Locale; m: IslandMessages; /** The look of the block: on glass or on the page. */ className: string; /** One row above the island: the time, its button and what the session gave. */ compact: boolean; state: ReturnType<typeof useTimerState> }) {
  const { session, result, problem } = useStudy();
  const left = useSecondsLeft(session);
  const { minutes, setMinutes, topicId, setTopicId, open, setOpen, busy, setBusy } = state;
  const keepFocus = useKeepFocus('qm-focus');
  const { focusMin, selfReportedXp, selfReportedMax } = island.today;
  const topicsOf = (course: Catalog['courses'][number]) => (Array.isArray(course.topics) ? course.topics : []);
  const titleOf = (id: string | undefined) => (id ? courses.flatMap(topicsOf).find((t) => t.topicId === id)?.title : undefined);
  const topic = titleOf(session?.topicId);
  const picked = titleOf(topicId);

  /** A button of this timer was pressed and what it does is on its way. */
  const pressed = useRef(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const button = () => heading.current?.parentElement?.querySelector('button');
  // The time ran out with the focus on "End now": it went to the heading, and "Start" is here only now.
  useEffect(() => {
    if (!session && compact && document.activeElement === heading.current) button()?.focus({ preventScroll: true });
  }, [session?.sessionId]);

  /** A held Enter would press the button that takes the place of this one, and so start and end sessions in a row. */
  const once = (event: KeyboardEvent) => event.repeat && event.preventDefault();

  async function press(act: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    pressed.current = true;
    await act();
    setBusy(false);
    // After the focus has moved to the new part.
    setTimeout(() => (pressed.current = false));
  }

  const length = session ? Math.max(1, (Date.parse(session.endsAt) - Date.parse(session.startedAt)) / 1000) : 1;
  const time = session && new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(session.endsAt));
  return (
    <section className={`${className} qm-focus${compact ? ' qm-isle-clock' : ''}`} aria-labelledby="qm-focus">
      {/* The focus comes here when its button is replaced. The compact row clips the heading, so after the student's own press it
          goes on to the new button. Also to "Start", when the session ended elsewhere. Not to "End now" after a start elsewhere: Enter would then end that session. */}
      <h2 id="qm-focus" ref={heading} tabIndex={-1} onFocus={() => compact && (pressed.current || !session) && button()?.focus({ preventScroll: true })}>
        {m.focusHeading}
      </h2>
      {session && left !== undefined ? (
        <div key={session.sessionId} ref={keepFocus} className="qm-focus-part qm-focus-running">
          <p>
            <span role="timer" className="qm-number">
              {formatClock(left)}
            </span>
            {topic ? <span className="qm-focus-topic">{topic}</span> : null}
          </p>
          {/* The timer above says it. */}
          <progress aria-hidden="true" value={length - left} max={length} />
          {/* Not when the time is up: a device clock that is a little fast would cost the last minute. */}
          {left > 0 ? (
            <button type="button" ref={keepFocus} aria-disabled={busy} onKeyDown={once} onClick={() => void press(() => endFocus(session.sessionId))}>
              {m.focusEnd}
            </button>
          ) : problem === 'stuck' ? (
            <button type="button" ref={keepFocus} onClick={() => settleAgain(session)}>
              {m.retry}
            </button>
          ) : null}
        </div>
      ) : (
        <div key="choose" ref={keepFocus} className="qm-focus-part">
          <p className="qm-number">{formatClock(minutes * 60)}</p>
          <button type="button" className="qm-button qm-focus-start" aria-disabled={busy} onKeyDown={once} onClick={() => {
              // So that the card is as high when the session ends.
              setOpen(false);
              void press(() => startFocus(minutes, topicId || undefined));
            }}>
            {m.focusStart}
          </button>
          <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>
              {m.focusMinutes}: {minutes}{picked ? ` · ${picked}` : null}
            </summary>
            <Choices label={m.focusMinutes} values={MINUTES} chosen={minutes} unit="min" onChoose={setMinutes} />
            {courses.some((c) => topicsOf(c).length > 0) ? (
              <label>
                {m.focusTopic}
                <select value={topicId} onChange={(event) => setTopicId(event.target.value)}>
                  <option value="">{m.noTopic}</option>
                  {courses.map((course) => (
                    <optgroup key={course.courseId} label={course.title}>
                      {topicsOf(course).map((t) => (
                        <option key={t.topicId} value={t.topicId}>
                          {t.title}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ) : null}
          </details>
        </div>
      )}
      <div role="status">
        {problem ? <p>{m[problem]}</p> : null}
        {session ? problem === 'stuck' ? null : left === 0 ? <p>{m.timeUp}</p> : <p className="qm-focus-ends">{m.endsAt(time ?? '')}</p> : result ? <p>{resultText(m, result)}</p> : null}
      </div>
      {selfReportedXp > 0 ? (
        <p className="qm-focus-note">
          {m.focusToday(focusMin, selfReportedXp, selfReportedMax)} {selfReportedXp >= selfReportedMax && !(result && limited(result)) ? m.focusLimit : null}
        </p>
      ) : null}
    </section>
  );
}
