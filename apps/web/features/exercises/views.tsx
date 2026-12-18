'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Locale } from '../../i18n/config';
import { toAnswer, type Draft } from '../exams/answers';
import type { ApiResult, Problem } from '../exams/api';
import { AnswerInput } from '../exams/attempt';
import { examMessages } from '../exams/messages';
import { Markdown } from '../exams/stem';
import { exercisesApi, isGrading, pollAttempt, shownOf, type Exercise, type Shown } from './api';
import { exerciseMessages, problemText, resultLine, type ExerciseMessages } from './messages';

interface Check {
  busy?: boolean;
  shown?: Shown;
  problem?: Problem | undefined;
  stillGrading?: boolean;
}

function ExerciseItem({ exercise, n, locale, m }: { exercise: Exercise; n: number; locale: Locale; m: ExerciseMessages }) {
  const e = examMessages(locale);
  const [draft, setDraft] = useState<Draft>({ text: '' });
  const [check, setCheck] = useState<Check>({});
  const polling = useRef<AbortController>(undefined);
  useEffect(() => () => polling.current?.abort(), []);

  function follow(attemptId: string) {
    polling.current?.abort();
    const controller = (polling.current = new AbortController());
    setCheck((c) => ({ ...c, stillGrading: false, problem: undefined }));
    void pollAttempt(attemptId, controller.signal).then((polled) => {
      if (controller.signal.aborted) return;
      // The solution from the submit stays on screen whatever the poll brings.
      setCheck((c) => (polled === undefined ? { ...c, stillGrading: true } : polled.ok ? { shown: { ...c.shown, ...polled.body } } : { ...c, problem: polled.problem }));
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const answer = toAnswer(exercise.type, draft);
    if (answer === undefined) return;
    polling.current?.abort();
    setCheck({ busy: true });
    const submitted = await exercisesApi.submit(exercise.exerciseId, answer);
    if (!submitted.ok) return setCheck({ problem: submitted.problem });
    const shown = shownOf(submitted);
    setCheck({ shown });
    if (shown.attemptId !== undefined && isGrading(shown.status)) follow(shown.attemptId);
  }

  const { shown, problem } = check;
  const rejected = problem?.status === 400 || problem?.status === 413;
  const stillGradingId = check.stillGrading ? shown?.attemptId : undefined;
  const id = `exercise-${exercise.exerciseId}`;
  return (
    <li>
      <section aria-labelledby={id}>
        <h3 id={id}>{m.exercise(n)}</h3>
        <Markdown text={exercise.stem} />
        <form onSubmit={(event) => void submit(event)}>
          <AnswerInput q={{ ...exercise, questionId: exercise.exerciseId }} draft={draft} onChange={setDraft} rejected={rejected} m={{ ...e, rejected: m.rejected }} />
          <button type="submit" disabled={check.busy || toAnswer(exercise.type, draft) === undefined}>
            {m.check}
          </button>
        </form>
        <div aria-live="polite">
          {check.busy ? <p>{m.checking}</p> : null}
          {problem && !rejected ? <p className="qm-notice">{problemText(m, locale, problem, m.checkFailed)}</p> : null}
          {shown ? (
            <p>
              <strong>{resultLine(m, e, shown)}</strong>
            </p>
          ) : null}
          {stillGradingId !== undefined ? (
            <p>
              {e.gradingGaveUp}{' '}
              <button type="button" onClick={() => follow(stillGradingId)}>
                {e.refresh}
              </button>
            </p>
          ) : null}
          {shown?.feedback ? <Markdown text={shown.feedback} /> : null}
        </div>
        {shown?.steps && shown.steps.length > 0 ? (
          <table>
            <caption>{e.steps}</caption>
            <tbody>
              {shown.steps.map((s, j) => (
                <tr key={j}>
                  <th scope="row">
                    <Markdown text={s.step} />
                  </th>
                  <td>{e.points(s.awarded, s.maxScore)}</td>
                  <td>{s.comment ? <Markdown text={s.comment} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {/* ADR-0047: the step-by-step solution after every attempt, right, wrong or still grading. */}
        {shown?.solution ? (
          <>
            <h4>{m.solution}</h4>
            <Markdown text={shown.solution} />
          </>
        ) : null}
      </section>
    </li>
  );
}

/**
 * The lesson's exercises, loaded after hydration. The lesson renders without them (CLAUDE.md §2.10): any failure here
 * shows a short notice in this section only.
 */
export function LessonExercises({ locale, lessonId }: { locale: Locale; lessonId: string }) {
  const m = exerciseMessages(locale);
  const [list, setList] = useState<ApiResult<{ items: Exercise[] }>>();
  useEffect(() => {
    let live = true;
    void exercisesApi.list(lessonId).then((loaded) => {
      if (live) setList(loaded);
    });
    return () => {
      live = false;
    };
  }, [lessonId]);

  if (list?.ok && list.body.items.length === 0) return null;
  return (
    <section aria-labelledby="qm-exercises">
      <h2 id="qm-exercises">{m.heading}</h2>
      {list === undefined ? (
        <p role="status">{m.loading}</p>
      ) : !list.ok ? (
        <div role="alert" className="qm-notice">
          <p>{problemText(m, locale, list.problem, m.loadFailed)}</p>
        </div>
      ) : (
        <ol className="qm-exam-questions">
          {list.body.items.map((exercise, i) => (
            <ExerciseItem key={exercise.exerciseId} exercise={exercise} n={i + 1} locale={locale} m={m} />
          ))}
        </ol>
      )}
    </section>
  );
}
