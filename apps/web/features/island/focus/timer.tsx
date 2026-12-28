'use client';

import { useCallback, useRef, useState } from 'react';
import type { Locale } from '../../../i18n/config';
import { formatClock } from '../../exams/clock';
import type { Catalog } from '../../lessons/bundles';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';
import { Choices } from './choices';
import { endFocus, limited, resultText, settleAgain, startFocus, useSecondsLeft, useStudy } from './store';

const MINUTES = [15, 25, 45, 60, 90] as const;

/** The focus timer of the island page: choose, start, see the time left and what the session gave. */
export function FocusTimer({ island, courses, locale, m }: { island: Island; courses: Catalog['courses']; locale: Locale; m: IslandMessages }) {
  const { session, result, problem } = useStudy();
  const left = useSecondsLeft(session);
  const [minutes, setMinutes] = useState<(typeof MINUTES)[number]>(25);
  const [topicId, setTopicId] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Runs just before the part is removed: the keyboard focus must not go with it.
  const keepFocus = useCallback(
    (part: HTMLElement | null) => () => {
      if (part?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
    },
    [],
  );
  const { focusMin, selfReportedXp, selfReportedMax } = island.today;
  const topicsOf = (course: Catalog['courses'][number]) => (Array.isArray(course.topics) ? course.topics : []);
  const topic = session?.topicId && courses.flatMap(topicsOf).find((t) => t.topicId === session.topicId)?.title;

  async function press(act: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    await act();
    setBusy(false);
  }

  const length = session ? Math.max(1, (Date.parse(session.endsAt) - Date.parse(session.startedAt)) / 1000) : 1;
  const time = session && new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(session.endsAt));
  return (
    <section className="qm-card qm-focus" aria-labelledby="qm-focus">
      <h2 id="qm-focus" ref={heading} tabIndex={-1}>{m.focusHeading}</h2>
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
            <button type="button" ref={keepFocus} aria-disabled={busy} onClick={() => void press(() => endFocus(session.sessionId))}>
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
          <Choices label={m.focusMinutes} values={MINUTES} chosen={minutes} unit="min" name={m.minutes} onChoose={setMinutes} />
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
          <button type="button" className="qm-button qm-focus-start" aria-disabled={busy} onClick={() => void press(() => startFocus(minutes, topicId || undefined))}>
            {m.focusStart}
          </button>
        </div>
      )}
      <div role="status">
        {problem ? <p>{m[problem]}</p> : null}
        {session ? problem === 'stuck' ? null : <p>{left === 0 ? m.timeUp : m.endsAt(time ?? '')}</p> : result ? <p>{resultText(m, result)}</p> : null}
      </div>
      <p className="qm-focus-note">
        {m.focusToday(focusMin, selfReportedXp, selfReportedMax)} {selfReportedXp >= selfReportedMax && !(result && limited(result)) ? m.focusLimit : null}
      </p>
    </section>
  );
}
