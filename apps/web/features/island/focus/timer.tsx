'use client';

import { useState } from 'react';
import type { Locale } from '../../../i18n/config';
import { formatClock } from '../../exams/clock';
import type { Catalog } from '../../lessons/bundles';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';
import { Choices } from './choices';
import { endFocus, limited, resultText, startFocus, useSecondsLeft, useStudy } from './store';

const MINUTES = [15, 25, 45, 60, 90] as const;

/** The focus timer of the island page: choose, start, see the time left and what the session gave. */
export function FocusTimer({ island, courses, locale, m }: { island: Island; courses: Catalog['courses']; locale: Locale; m: IslandMessages }) {
  const { session, result } = useStudy();
  const left = useSecondsLeft(session);
  const [minutes, setMinutes] = useState<(typeof MINUTES)[number]>(25);
  const [topicId, setTopicId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const { focusMin, selfReportedXp, selfReportedMax } = island.today;
  const topicsOf = (course: Catalog['courses'][number]) => (Array.isArray(course.topics) ? course.topics : []);
  const topic = session?.topicId && courses.flatMap(topicsOf).find((t) => t.topicId === session.topicId)?.title;

  async function press() {
    setBusy(true);
    setProblem(undefined);
    if (session) setProblem((await endFocus(session.sessionId)) ? undefined : m.endFailed);
    else {
      const started = await startFocus(minutes, topicId || undefined);
      setProblem(started === 'running' ? m.alreadyRunning : started === 'failed' ? m.startFailed : undefined);
    }
    setBusy(false);
  }

  const time = session && new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(session.endsAt));
  return (
    <section className="qm-card qm-focus" aria-labelledby="qm-focus">
      <h2 id="qm-focus">{m.focusHeading}</h2>
      {session && left !== undefined ? (
        <p>
          <span role="timer" className="qm-number">
            {formatClock(left)}
          </span>
          {topic ? <span className="qm-focus-topic">{topic}</span> : null}
        </p>
      ) : (
        <>
          <Choices label={m.focusMinutes} values={MINUTES} chosen={minutes} name={m.minutes} onChoose={setMinutes} />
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
        </>
      )}
      {/* One button for both, so that it keeps the keyboard focus. The second click of a double click would end the session at once. */}
      <button
        type="button"
        className={session ? undefined : 'qm-focus-start'}
        aria-disabled={busy}
        onKeyDown={(event) => {
          if (event.repeat && event.key === 'Enter') event.preventDefault();
        }}
        onClick={(event) => {
          if (!busy && event.detail < 2) void press();
        }}
      >
        {session ? m.focusEnd : m.focusStart}
      </button>
      <div role="status">
        {problem ? <p>{problem}</p> : null}
        {session ? <p>{left === 0 ? m.timeUp : m.endsAt(time ?? '')}</p> : result ? <p>{resultText(m, result)}</p> : null}
      </div>
      <p className="qm-focus-note">
        {m.focusToday(focusMin, selfReportedXp, selfReportedMax)} {selfReportedXp >= selfReportedMax && !(result && limited(result)) ? m.focusLimit : null}
      </p>
    </section>
  );
}
