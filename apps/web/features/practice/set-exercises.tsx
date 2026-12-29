'use client';

import { Fragment, useEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Confetti } from '../../components/mascot/confetti';
import { Pip } from '../../components/mascot/pip';
import { useSaleMessages } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { examMessages } from '../exams/messages';
import { isGrading, pollAttempt, resume, type Attempt, type Shown } from '../exercises/api';
import { exerciseMessages } from '../exercises/messages';
import { ExerciseItem } from '../exercises/views';
import { useTopicLessons, type TopicLessons } from '../search/topic-lessons';
import { practiceMessages } from './messages';
import { loadSaved, summarise, ungraded, update, withAnswer, withGrade, type PracticeSet, type SavedSet, type Summary } from './practice-set';
import { stockholmDate } from './review-set';

/** A topic due for review, with its exercises in the set. */
export interface DueTopic {
  name: string;
  courseId: string;
  /** Its name in the catalogue, when that is known. */
  title: string | undefined;
  href: string;
  exerciseIds: readonly string[];
}

interface Props {
  locale: Locale;
  set: PracticeSet;
  /** Where the set is kept on this device: the student, the course and the topic. */
  savedAs: Parameters<typeof loadSaved>;
  /** Only in a review: shown below an exercise once it has an answer, and in the summary. */
  due?: readonly DueTopic[];
  /** What stands below: `finished` while the result is on screen. */
  children: (finished: boolean) => ReactNode;
}

/**
 * The exercises of one set, one at a time, and once each has an answer, how it went. Mounted anew for each set. The others stay in the
 * page, hidden: their answers, grades and random numbers go on as in a list. The place is not in the address or the history, so
 * "Back" leaves the set, and a return starts at the first exercise without an answer.
 */
export function SetExercises({ locale, set, savedAs, due, children }: Props) {
  const m = useSaleMessages(exerciseMessages(locale));
  const ids = set.exercises.map((e) => e.exerciseId);
  // `announced`: the summary was there before the last change, so a reload or a late grade does not read it aloud again.
  // `latest`: results from an earlier visit or another tab. ExerciseItem knows its own, and would show them here without a word.
  // `ended`: answers without a grade that nobody asks about any more. `asked` counts how often the student asked again for those.
  const [state, setState] = useState(() => ({
    saved: set.saved,
    latest: set.saved.results,
    announced: summarise(ids, set.saved) !== undefined,
    today: stockholmDate(),
    ended: new Set<string>(),
    asked: 0,
  }));
  /** The exercise on screen; `ids.length` is the result. */
  const [at, setAt] = useState(() => ids.concat('').findIndex((id) => !set.saved.results[id]));
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const pressed = useRef<Element>(null);
  const polls = useRef(new Map<string, AbortController>());
  const live = useRef(true);

  function record(change: (saved: SavedSet) => SavedSet) {
    update(...savedAs, change);
    setState((s) => ({ ...s, saved: change(s.saved), announced: summarise(ids, s.saved) !== undefined, today: stockholmDate() }));
  }

  /** Not a word to a screen reader: only the button in the summary comes or goes. */
  function setEnded(attemptId: string, ended: boolean) {
    setState((s) => {
      if (s.ended.has(attemptId) === ended) return s;
      const next = new Set(s.ended);
      if (ended) next.add(attemptId);
      else next.delete(attemptId);
      return { ...s, ended: next, announced: summarise(ids, s.saved) !== undefined };
    });
  }

  // ExerciseItem waits for the grade of its own answer too, in the same poll (`pollAttempt`).
  function follow(attempt: Attempt) {
    const { attemptId } = attempt;
    const controller = new AbortController();
    polls.current.get(attemptId)?.abort();
    polls.current.set(attemptId, controller);
    setEnded(attemptId, false);
    void pollAttempt(attemptId, controller.signal).then((polled) => {
      if (controller.signal.aborted) return;
      if (polled?.ok) record((saved) => withGrade(saved, { ...attempt, ...polled.body }));
      else setEnded(attemptId, true);
    });
  }

  /** ExerciseItem asks about its own answer only while that is recent. */
  function followAll(saved: SavedSet) {
    for (const attempt of ungraded(saved)) {
      if (polls.current.has(attempt.attemptId)) continue;
      if (saved.waiting?.includes(attempt) || resume(attempt, false)?.poll) follow(attempt);
      else setEnded(attempt.attemptId, true);
    }
  }

  function followEnded(attempts: readonly Attempt[]) {
    for (const attempt of attempts) if (state.ended.has(attempt.attemptId)) follow(attempt);
  }

  function askAgain() {
    followEnded(ungraded(state.saved));
    setState((s) => ({ ...s, asked: s.asked + 1 }));
  }

  function onShown(exerciseId: string, shown: Shown) {
    // The set is gone, and the next one can hold the same exercise.
    if (!live.current) return;
    const attempt = { attemptId: '', ...shown, exerciseId, submittedAt: new Date().toISOString() };
    // `unseen` stays false once the result was on screen.
    record((saved) => ({ ...withAnswer(saved, attempt), unseen: saved.unseen ?? true }));
    if (isGrading(attempt.status) && attempt.attemptId) follow(attempt);
  }

  useEffect(() => {
    const running = polls.current;
    live.current = true;
    followAll(set.saved);
    // The same set in another tab.
    const sync = () => {
      const saved = loadSaved(...savedAs);
      if (!saved || saved.exerciseIds.join() !== set.saved.exerciseIds.join()) return;
      // A set whose results were removed after midnight is no news.
      setState((s) => (Object.keys(s.saved.results).every((id) => saved.results[id]) ? { ...s, saved, latest: saved.results, announced: true } : s));
      followAll(saved);
    };
    // "Tomorrow" ends at midnight.
    const clock = setInterval(() => setState((s) => (s.today === stockholmDate() ? s : { ...s, announced: true, today: stockholmDate() })), 60_000);
    window.addEventListener('storage', sync);
    return () => {
      live.current = false;
      clearInterval(clock);
      window.removeEventListener('storage', sync);
      for (const controller of running.values()) controller.abort();
      running.clear();
    };
  }, []);

  function go(to: number) {
    moved.current = true;
    setAt(to);
  }

  // The pressed button has gone: the focus goes to the question, or to the heading of the result.
  useEffect(() => {
    if (!moved.current) return;
    (list.current?.children[at]?.querySelector<HTMLElement>('.qm-exercise-text') ?? heading.current)?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: 'start' });
  }, [at]);

  /** Drops the second press of a double click: another exercise is in the place of the button. "Previous exercise" stays where it is. */
  function ignoreSecond(event: MouseEvent) {
    const button = (event.target as Element).closest('button');
    if (event.detail > 1 && moved.current && button !== pressed.current) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.type === 'click') {
      moved.current = false;
      pressed.current = button;
    }
  }

  const { saved, latest, announced, today, ended, asked } = state;
  const summary = summarise(ids, saved);
  const finished = summary !== undefined && at === ids.length;
  const allRight = summary !== undefined && summary.graded > 0 && summary.right === summary.graded;
  useEffect(() => {
    if (finished) update(...savedAs, (saved) => ({ ...saved, unseen: false }));
  }, [finished]);
  /** Not as `summary.wrong`: with an answer that is right in part, and without one that the student has put right since. */
  const mistakes = ids.filter((id) => {
    const last = saved.results[id];
    return !last?.correct && (summary?.wrong.has(id) || (last?.status === 'GRADED' && last.correct === false));
  });
  const answered = ids.filter((id) => saved.results[id]).length;
  const p = practiceMessages(locale);
  const e = examMessages(locale);
  /** On to the next exercise without an answer, from the one on screen and then from the start. */
  const open = ids.map((_, i) => (at + 1 + i) % ids.length).find((i) => i !== at && !saved.results[ids[i] ?? '']);
  const next = summary ? { text: p.seeResult, go: () => go(ids.length) } : open === undefined ? undefined : { text: saved.results[ids[at] ?? ''] ? p.next : p.skip, go: () => go(open) };
  // From the first wrong answer on, so that the links are there before the summary is.
  const lessonsOf = useTopicLessons(locale, due?.some((t) => t.title !== undefined && t.exerciseIds.some((id) => saved.wrong?.[id] !== undefined)) ?? false);
  return (
    <div ref={root} className="qm-set-body" onMouseDownCapture={ignoreSecond} onClickCapture={ignoreSecond}>
      <div className="qm-set-top">
        <button type="button" hidden={at === 0} aria-label={p.previous} onClick={() => go(at - 1)}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24">
            <path d="M19 12H5m7-7-7 7 7 7" />
          </svg>
        </button>
        <progress value={answered} max={ids.length} aria-labelledby="qm-set-answered" />
        <span id="qm-set-answered">{e.answered(answered, ids.length)}</span>
      </div>
      <ol ref={list} className="qm-exercises">
        {set.exercises.map((exercise, i) => {
          const id = exercise.exerciseId;
          const answer = saved.results[id];
          const topics = answer ? (due?.filter((t) => t.exerciseIds.includes(id)) ?? []) : [];
          return (
            <li
              key={id}
              hidden={i !== at}
              onClick={(event) => {
                // "Refresh" in ExerciseItem, after it gave up on the grade. It can show an answer that another tab has replaced.
                if ((event.target as Element).closest('[aria-live] button')) followEnded(ungraded(saved).filter((a) => a.exerciseId === id));
              }}
            >
              {/* ExerciseItem is a list item itself. */}
              <ol role="none" className="qm-exercises">
                <ExerciseItem student={savedAs[0] === undefined ? undefined : { id: savedAs[0], since: 0 }} exercise={exercise} n={i + 1} locale={locale} m={m} latest={latest[id]} askAgain={asked} onShown={(shown) => onShown(id, shown)} next={next} />
              </ol>
              {topics.length === 0 ? null : (
                <p className="qm-actions">
                  <span>{practiceMessages(locale).practiseMore}</span>
                  {topics.map((t) => (
                    <a key={t.href} href={t.href}>
                      {t.name}
                    </a>
                  ))}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {finished ? (
        <div className="qm-set-pip">
          <Pip pose={allRight ? 'cheer' : 'idle'} />
          {allRight && saved.unseen ? <Confetti /> : null}
        </div>
      ) : null}
      <div aria-live={announced ? 'off' : 'polite'}>
        {summary ? <Result {...{ locale, summary, due, lessonsOf, today, heading, finished }} onRefresh={ungraded(saved).some((a) => ended.has(a.attemptId)) ? askAgain : undefined} /> : null}
      </div>
      {finished && mistakes.length > 0 ? (
        <p className="qm-actions qm-set-mistakes">
          <span>{p.mistakes}</span>
          {ids.map((id, i) =>
            mistakes.includes(id) ? (
              <button key={id} type="button" onClick={() => go(i)}>
                {m.exercise(i + 1)}
              </button>
            ) : null,
          )}
        </p>
      ) : null}
      {children(finished)}
    </div>
  );
}

interface ResultProps {
  locale: Locale;
  summary: Summary;
  due: readonly DueTopic[] | undefined;
  lessonsOf: TopicLessons;
  today: string;
  heading: RefObject<HTMLHeadingElement | null>;
  finished: boolean;
  /** Asks again for the grades that nobody asks for any more. */
  onRefresh: (() => void) | undefined;
}

function Result({ locale, summary, due = [], lessonsOf, today, heading, finished, onRefresh }: ResultProps) {
  const m = practiceMessages(locale);
  // The focus is on "Refresh", or that was pressed: Safari gives a pressed button no focus.
  const onButton = useRef(false);
  // Another window or tab takes the focus only for a while: the button stays the active element.
  const track = (event: FocusEvent) => void (onButton.current = document.activeElement === event.currentTarget);
  const refreshes = onRefresh !== undefined && summary.grading > 0;
  useEffect(() => {
    if (!refreshes && onButton.current) heading.current?.focus();
    onButton.current = false;
  }, [refreshes]);
  const { right, graded, grading, notGraded, wrong, retried } = summary;
  // `wrong` leaves out an exercise that is no longer shown, for example one unpublished since.
  const topics = due.filter((t) => t.exerciseIds.some((id) => wrong.has(id))).map((t) => ({ name: t.name, lesson: lessonsOf(t.courseId, t.title)[0] }));
  // After midnight, a topic failed before it is due already.
  const tomorrow = topics.length > 0 && [...wrong.values()].every((at) => stockholmDate(at) === today);
  return (
    <section aria-labelledby="qm-set-result" className="qm-set-result" hidden={!finished}>
      <h3 id="qm-set-result" ref={heading} tabIndex={-1}>
        {m.resultHeading}
      </h3>
      {graded > 0 ? (
        <>
          <p className="qm-set-score">{m.right(right, graded)}</p>
          <progress value={right} max={graded} aria-label={m.right(right, graded)} />
        </>
      ) : null}
      {grading > 0 ? (
        <p>
          {m.grading(grading)}
          {refreshes ? (
            <>
              {' '}
              <button
                type="button"
                onFocus={track}
                onBlur={track}
                onClick={() => {
                  onButton.current = true;
                  onRefresh();
                }}
              >
                {examMessages(locale).refresh}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {notGraded > 0 ? <p>{m.notGraded(notGraded)}</p> : null}
      {retried ? <p>{m.retried}</p> : null}
      {topics.length > 0 ? (
        <p>
          {m.wrongIn}{' '}
          {topics.map(({ name, lesson }, i) => (
            <Fragment key={i}>
              {i > 0 ? ', ' : null}
              {/* Without a lesson it is plain text. A link that comes later only adds the address, which no screen reader reads out by itself. */}
              <a href={lesson?.href} title={lesson && `${m.toLesson}: ${lesson.title}`}>
                {name}
              </a>
            </Fragment>
          ))}
          . {tomorrow ? m.tomorrow(topics.length) : null}
        </p>
      ) : null}
    </section>
  );
}
