'use client';

import { Component, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { clearLocal, exerciseScope, loadLocal, notSavedReason, saveLocal, toAnswer, type Draft } from '../exams/answers';
import type { ApiResult, Problem } from '../exams/api';
import { AnswerInput } from '../exams/attempt';
import { examMessages, unreadableText } from '../exams/messages';
import { Markdown } from '../exams/stem';
import { CrossIcon, TickIcon } from '../lessons/icons';
import { me } from '../lessons/save-queue';
import { clearOthers } from '../practice/practice-set';
import { exercisesApi, isGrading, latestAttempts, pollAttempt, resume, shownOf, withRetry, type Attempt, type Exercise, type Shown } from './api';
import { exerciseMessages, problemText, resultLine, type ExerciseMessages } from './messages';

interface Check {
  busy?: boolean;
  shown?: Shown;
  problem?: Problem | undefined;
  stillGrading?: boolean;
  /** Shown from an earlier visit: not announced, or a reload would read every past result aloud. */
  resumed?: boolean;
}

const sameDraft = (a: Draft | undefined, b: Draft) => a?.text === b.text && (a.unit ?? '') === (b.unit ?? '');

interface ItemProps {
  /** The student, whose unsent answer is kept on this device. Undefined while not known: nothing is read or stored yet. */
  owner: string | undefined;
  exercise: Exercise;
  n: number;
  locale: Locale;
  m: ExerciseMessages;
  latest: Attempt | undefined;
  onShown?: (shown: Shown) => void;
}

export function ExerciseItem({ owner, exercise, n, locale, m, latest, onShown }: ItemProps) {
  const e = examMessages(locale);
  // The unsent answer is kept on this device, so a reload loses nothing (README §9).
  const scope = owner === undefined ? undefined : exerciseScope(owner, exercise.exerciseId);
  // For a submit that ends after the student became known.
  const scopeNow = useRef(scope);
  const [draft, setDraft] = useState<Draft>({ text: '' });
  /** What the student left in the field on this page: undefined before the first key, `sent` once the server has it. */
  const typed = useRef<Draft | 'sent'>(undefined);
  const [explain, setExplain] = useState(false);
  const [check, setCheck] = useState<Check>({});
  const polling = useRef<AbortController>(undefined);
  const answered = useRef(false);
  useEffect(() => () => polling.current?.abort(), []);

  useEffect(() => {
    scopeNow.current = scope;
    if (scope === undefined) return;
    if (typed.current === 'sent') clearLocal(scope);
    else if (typed.current) saveLocal(scope, { answer: typed.current });
    else setDraft(loadLocal(scope).answer ?? { text: '' });
  }, [scope]);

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

  // The latest attempt from an earlier visit arrives after the list is on screen.
  useEffect(() => {
    const resumed = resume(latest, answered.current);
    if (resumed === undefined) return;
    setCheck({ shown: resumed.shown, stillGrading: resumed.stillGrading, resumed: true });
    if (resumed.poll !== undefined) follow(resumed.poll);
  }, [latest]);

  const unreadable = (d: Draft) => notSavedReason(exercise.type, d, false, false) === 'unreadable';

  function change(d: Draft) {
    setDraft(d);
    typed.current = d;
    if (scope !== undefined) saveLocal(scope, { answer: d });
    if (!unreadable(d)) setExplain(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const answer = toAnswer(exercise.type, draft);
    if (answer === undefined) return setExplain(unreadable(draft));
    answered.current = true;
    polling.current?.abort();
    setCheck({ busy: true });
    const key = crypto.randomUUID();
    const submitted = await withRetry(() => exercisesApi.submit(exercise.exerciseId, answer, key));
    if (!submitted.ok) return setCheck({ problem: submitted.problem });
    // Not an answer typed since, here or in another tab.
    if (typed.current === draft) typed.current = 'sent';
    if (scopeNow.current !== undefined && sameDraft(loadLocal(scopeNow.current).answer, draft)) clearLocal(scopeNow.current);
    const shown = shownOf(submitted);
    setCheck({ shown });
    onShown?.(shown);
    if (shown.attemptId !== undefined && isGrading(shown.status)) follow(shown.attemptId);
  }

  const { shown, problem } = check;
  const rejected = problem?.status === 400 || problem?.status === 413;
  // AnswerInput shows the refusal under a text field only; for options it is shown below with the other notices.
  const fieldRejected = rejected && exercise.type !== 'mc' && exercise.type !== 'tf';
  const stillGradingId = check.stillGrading ? shown?.attemptId : undefined;
  const id = `exercise-${exercise.exerciseId}`;
  return (
    <li>
      <section aria-labelledby={id} className="qm-exercise">
        <h3 id={id}>{m.exercise(n)}</h3>
        <Markdown text={exercise.stem} />
        <form onSubmit={(event) => void submit(event)} onBlur={() => setExplain(unreadable(draft))}>
          <AnswerInput
            q={{ ...exercise, questionId: exercise.exerciseId }}
            draft={draft}
            onChange={change}
            rejected={fieldRejected && !explain}
            note={explain ? unreadableText(m, exercise.type) : undefined}
            announceNote
            m={{ ...e, rejected: m.rejected }}
          />
          <button type="submit" disabled={check.busy || (toAnswer(exercise.type, draft) === undefined && !unreadable(draft))}>
            {m.check}
          </button>
        </form>
        <div aria-live={check.resumed ? 'off' : 'polite'}>
          {check.busy ? <p>{m.checking}</p> : null}
          {problem && !fieldRejected ? <p className="qm-notice">{rejected ? m.rejected : problemText(m, locale, problem, m.checkFailed)}</p> : null}
          {shown ? (
            <p className="qm-exercise-result">
              {shown.status === 'GRADED' ? shown.correct ? <TickIcon /> : <CrossIcon /> : null}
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

/** README §9: a render failure in the exercises collapses to `fallback`, never to the lesson's error page. */
class Contained extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * The lesson's exercises, loaded after hydration. The lesson renders without them (CLAUDE.md §2.10): any failure here
 * shows a short notice in this section only.
 */
export function LessonExercises({ locale, lessonId }: { locale: Locale; lessonId: string }) {
  const m = exerciseMessages(locale);
  return (
    <Contained
      fallback={
        <div role="alert" className="qm-notice">
          <p>{m.loadFailed}</p>
        </div>
      }
    >
      <ExerciseList locale={locale} lessonId={lessonId} />
    </Contained>
  );
}

function ExerciseList({ locale, lessonId }: { locale: Locale; lessonId: string }) {
  const m = useSaleMessages(exerciseMessages(locale));
  const [list, setList] = useState<ApiResult<{ items: Exercise[] }>>();
  const [latest, setLatest] = useState<Map<string, Attempt>>();
  const [owner, setOwner] = useState<string>();
  useEffect(() => {
    let live = true;
    void withRetry(() => exercisesApi.list(lessonId)).then((loaded) => {
      if (!live) return;
      setList(loaded);
      // Earlier results fill in after the list renders; without them each exercise simply starts empty.
      if (!loaded.ok || loaded.body.items.length === 0) return;
      void latestAttempts(lessonId).then((found) => {
        if (live) setLatest(found);
      });
      // The page is static, so only the browser can ask who the student is. Nothing waits for it.
      void withRetry(me).then((who) => {
        if (!live || !who.ok || typeof who.body.userId !== 'string') return;
        clearOthers(who.body.userId);
        setOwner(who.body.userId);
      });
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
      ) : !list.ok && list.problem.status === 401 ? (
        <SignInPrompt locale={locale} message={m.signedOut} />
      ) : !list.ok ? (
        // A status, not an alert: free lessons are open to visitors who are not signed in, and the lesson itself is fine.
        <div role="status" className="qm-notice">
          <p>{problemText(m, locale, list.problem, m.loadFailed)}</p>
        </div>
      ) : (
        <ol className="qm-exercises">
          {list.body.items.map((exercise, i) => (
            <ExerciseItem key={exercise.exerciseId} owner={owner} exercise={exercise} n={i + 1} locale={locale} m={m} latest={latest?.get(exercise.exerciseId)} />
          ))}
        </ol>
      )}
    </section>
  );
}
