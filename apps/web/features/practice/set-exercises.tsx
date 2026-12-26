'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { isGrading, pollAttempt, resume, type Attempt, type Shown } from '../exercises/api';
import { exerciseMessages } from '../exercises/messages';
import { ExerciseItem } from '../exercises/views';
import { practiceMessages } from './messages';
import { summarise, withAnswer, type PracticeSet, type SavedSet, type Summary } from './practice-set';
import { stockholmDate } from './review-set';

export type SetChange = (change: (set: SavedSet) => SavedSet) => void;

/** A topic due for review, with its exercises in the set. */
export interface DueTopic {
  name: string;
  href: string;
  exerciseIds: readonly string[];
}

interface Props {
  locale: Locale;
  set: PracticeSet;
  /** Keeps the change on this device. */
  onAnswer: SetChange;
  /** Only in a review: shown below an exercise once it has an answer, and in the summary. */
  due?: readonly DueTopic[];
  /** What to do next, once each exercise has an answer. */
  children?: ReactNode;
}

/** The exercises of one set and, once each has an answer, how it went. Mounted anew for each set. */
export function SetExercises({ locale, set, onAnswer, due, children }: Props) {
  const m = useSaleMessages(exerciseMessages(locale));
  const ids = set.exercises.map((e) => e.exerciseId);
  // `announced`: the summary was there before the last change, so a reload or a late grade does not read it aloud again.
  const [state, setState] = useState(() => ({ saved: set.saved, announced: summarise(ids, set.saved) !== undefined }));
  const polls = useRef(new Map<string, AbortController>());
  const live = useRef(true);

  function record(attempt: Attempt) {
    const change = (saved: SavedSet) => withAnswer(saved, attempt);
    onAnswer(change);
    setState(({ saved }) => ({ saved: change(saved), announced: summarise(ids, saved) !== undefined }));
  }

  // shortcut: the same polling as in ExerciseItem, which reports only what the submit returned; drop it once ExerciseItem reports the grade too.
  function follow(attempt: Attempt) {
    const controller = new AbortController();
    polls.current.get(attempt.exerciseId)?.abort();
    polls.current.set(attempt.exerciseId, controller);
    void pollAttempt(attempt.attemptId, controller.signal).then((polled) => {
      if (polled?.ok && !controller.signal.aborted) record({ ...attempt, ...polled.body });
    });
  }

  function onShown(exerciseId: string, shown: Shown) {
    // The set is gone, and the next one can hold the same exercise.
    if (!live.current) return;
    polls.current.get(exerciseId)?.abort();
    const attempt = { attemptId: '', ...shown, exerciseId, submittedAt: new Date().toISOString() };
    record(attempt);
    if (isGrading(attempt.status) && attempt.attemptId) follow(attempt);
  }

  useEffect(() => {
    const running = polls.current;
    live.current = true;
    for (const attempt of Object.values(set.saved.results)) if (resume(attempt, false)?.poll) follow(attempt);
    return () => {
      live.current = false;
      for (const controller of running.values()) controller.abort();
    };
  }, []);

  const { saved, announced } = state;
  const summary = summarise(ids, saved);
  return (
    <>
      <ol className="qm-exercises">
        {set.exercises.map((exercise, i) => {
          const id = exercise.exerciseId;
          const answer = saved.results[id];
          const topics = answer ? (due?.filter((t) => t.exerciseIds.includes(id)) ?? []) : [];
          return (
            <li
              key={id}
              onClick={(event) => {
                // "Refresh" in ExerciseItem, after it gave up on the grade.
                if (answer && isGrading(answer.status) && (event.target as Element).closest('[aria-live] button')) follow(answer);
              }}
            >
              {/* ExerciseItem is a list item itself. */}
              <ol role="none" className="qm-exercises">
                <ExerciseItem exercise={exercise} n={i + 1} locale={locale} m={m} latest={set.saved.results[id]} onShown={(shown) => onShown(id, shown)} />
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
      <div aria-live={announced ? 'off' : 'polite'}>{summary ? <Result {...{ locale, summary, due }} /> : null}</div>
      {summary ? children : null}
    </>
  );
}

function Result({ locale, summary, due = [] }: { locale: Locale; summary: Summary; due: readonly DueTopic[] | undefined }) {
  const m = practiceMessages(locale);
  const { right, graded, grading, notGraded, wrong, retried } = summary;
  const topics = due.filter((t) => t.exerciseIds.some((id) => wrong.has(id)));
  // After midnight, a topic failed before it is due already.
  const today = stockholmDate();
  const tomorrow = topics.length > 0 && [...wrong.values()].every((at) => stockholmDate(at) === today);
  return (
    <section aria-labelledby="qm-set-result">
      <h3 id="qm-set-result">{m.resultHeading}</h3>
      {graded > 0 ? <p>{m.right(right, graded)}</p> : null}
      {grading > 0 ? <p>{m.grading(grading)}</p> : null}
      {notGraded > 0 ? <p>{m.notGraded(notGraded)}</p> : null}
      {retried ? <p>{m.retried}</p> : null}
      {topics.length > 0 ? (
        <p>
          {m.wrongIn(topics.map((t) => t.name))} {tomorrow ? m.tomorrow(topics.length) : null}
        </p>
      ) : null}
    </section>
  );
}
