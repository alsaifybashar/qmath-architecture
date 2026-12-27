'use client';

import { Component, useEffect, useRef, useState, type FocusEvent, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { exerciseScope, isEmpty, keepDraft, loadLocal, notSavedReason, toAnswer, type Draft } from '../exams/answers';
import type { ApiResult, Problem } from '../exams/api';
import { pollDelay } from '../exams/clock';
import { AnswerInput } from '../exams/attempt';
import { examMessages, unreadableText } from '../exams/messages';
import { Markdown } from '../exams/stem';
import { CrossIcon, TickIcon } from '../lessons/icons';
import { me } from '../lessons/save-queue';
import { clearOthers } from '../practice/practice-set';
import { exercisesApi, isGrading, latestAttempts, opensAtOnce, pollAttempt, resume, shownOf, withRetry, type Attempt, type Exercise, type Shown } from './api';
import { exerciseMessages, problemText, resultLine, type ExerciseMessages } from './messages';

interface Check {
  busy?: boolean;
  shown?: Shown;
  problem?: Problem | undefined;
  stillGrading?: boolean;
  /** Shown from an earlier visit: not announced, or a reload would read every past result aloud. */
  resumed?: boolean;
  /** The solution is on screen, and stays there until the student checks another answer. */
  open?: boolean | undefined;
}

/**
 * A student, and when the request left that said so. What was typed before that could be another student's. Times on this page
 * are of `performance.now()`, which only goes forward when the clock of the device is changed.
 */
interface Student {
  id: string;
  since: number;
}

/** For a page that has to ask who the student is. */
interface Asking {
  /** When this page was last left, so that another student could sign in. */
  left: RefObject<number>;
  /** Asks again, unless the student is known. */
  ask: RefObject<() => void>;
}

interface ItemProps {
  /** The student, whose unsent answer is kept on this device. Undefined while not known: nothing is read or stored yet. */
  student: Student | undefined;
  asking?: Asking;
  exercise: Exercise;
  n: number;
  locale: Locale;
  m: ExerciseMessages;
  latest: Attempt | undefined;
  /** Asks again for the grade each time it changes, when the answer has none. */
  askAgain?: number;
  onShown?: (shown: Shown) => void;
}

export function ExerciseItem({ student, asking, exercise, n, locale, m, latest, askAgain = 0, onShown }: ItemProps) {
  const e = examMessages(locale);
  // The unsent answer is kept on this device, so a reload loses nothing (README §9).
  const { id: owner, since = 0 } = student ?? {};
  const [draft, setDraft] = useState<Draft>({ text: '' });
  const typed = useRef<Draft>(undefined);
  const sent = useRef<Draft>(undefined);
  // The last time at which all of the text was of the student who was signed in then: the last key, but no key after the page was left.
  const wholeAt = useRef(0);
  const keep = useRef<(d: Draft, sent: boolean) => void>(() => {});
  const [explain, setExplain] = useState(false);
  const [check, setCheck] = useState<Check>({});
  const polling = useRef<AbortController>(undefined);
  const polled = useRef<string>(undefined);
  const answered = useRef(false);
  const solution = useRef<HTMLHeadingElement>(null);
  // The focus is on "Show the solution", or that was pressed: Safari gives a pressed button no focus.
  const onShow = useRef(false);
  const pressed = useRef<Element>(null);
  useEffect(() => () => polling.current?.abort(), []);

  useEffect(() => {
    if (owner === undefined) return;
    const scope = exerciseScope(owner, exercise.exerciseId);
    keep.current = (d, done) => {
      if (since <= wholeAt.current) keepDraft(scope, d, done);
    };
    if (typed.current && !isEmpty(typed.current)) return keep.current(typed.current, sent.current === typed.current);
    wholeAt.current = performance.now();
    setDraft(loadLocal(scope).answer ?? { text: '' });
  }, [owner, since, exercise.exerciseId]);

  function follow(attemptId: string) {
    polling.current?.abort();
    polled.current = attemptId;
    const controller = (polling.current = new AbortController());
    setCheck((c) => ({ ...c, stillGrading: false, problem: undefined }));
    void pollAttempt(attemptId, controller.signal).then((polled) => {
      if (controller.signal.aborted) return;
      // The solution from the submit stays on screen whatever the poll brings.
      setCheck((c) => (polled === undefined ? { ...c, stillGrading: true } : polled.ok ? { shown: { ...c.shown, ...polled.body }, open: c.open } : { ...c, problem: polled.problem }));
    });
  }

  // The latest attempt from an earlier visit arrives after the list is on screen.
  useEffect(() => {
    const resumed = resume(latest, answered.current);
    if (resumed === undefined) return;
    // The student answered again in another tab: the grade of the answer before is not for this one.
    if (latest?.attemptId !== polled.current) polling.current?.abort();
    // Again after a change in another tab, while the student can be reading the solution.
    setCheck((c) => ({ shown: resumed.shown, stillGrading: resumed.stillGrading, resumed: true, open: c.open || opensAtOnce(exercise, c.shown) }));
    if (resumed.poll !== undefined) follow(resumed.poll);
  }, [latest]);

  useEffect(() => {
    if (askAgain > 0 && check.shown?.attemptId && isGrading(check.shown.status)) follow(check.shown.attemptId);
  }, [askAgain]);

  const unreadable = (d: Draft) => notSavedReason(exercise.type, d, false, false) === 'unreadable';

  function change(d: Draft) {
    asking?.ask.current();
    const now = performance.now();
    const anew = isEmpty(draft) || exercise.type === 'mc' || exercise.type === 'tf';
    if (anew || (asking?.left.current ?? 0) < wholeAt.current) wholeAt.current = now;
    typed.current = { ...d, typedAt: Date.now() };
    setDraft(typed.current);
    keep.current(typed.current, false);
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
    sent.current = draft;
    keep.current(draft, true);
    const shown = shownOf(submitted);
    setCheck({ shown });
    onShown?.(shown);
    if (shown.attemptId !== undefined && isGrading(shown.status)) follow(shown.attemptId);
  }

  const { shown, problem } = check;
  const open = check.open || opensAtOnce(exercise, shown);
  const closed = !open && Boolean(shown?.solution);
  // The button has gone, also when a grade that arrived late opened the solution.
  useEffect(() => {
    if (open && onShow.current) solution.current?.focus();
    onShow.current = false;
  }, [open]);

  // Another window or tab takes the focus only for a while: the button stays the active element.
  const trackShow = (event: FocusEvent) => void (onShow.current = document.activeElement === event.currentTarget);

  function show() {
    onShow.current = true;
    setCheck((c) => ({ ...c, open: true }));
  }

  /** Drops the second press of a double click when the button of the first has gone: something else is in its place. */
  function ignoreSecond(event: MouseEvent) {
    if (event.detail > 1 && pressed.current?.isConnected === false) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.type === 'click') pressed.current = (event.target as Element).closest('button');
  }

  const rejected = problem?.status === 400 || problem?.status === 413;
  // AnswerInput shows the refusal under a text field only; for options it is shown below with the other notices.
  const fieldRejected = rejected && exercise.type !== 'mc' && exercise.type !== 'tf';
  const stillGradingId = check.stillGrading ? shown?.attemptId : undefined;
  const id = `exercise-${exercise.exerciseId}`;
  return (
    <li>
      <section aria-labelledby={id} className="qm-exercise" onMouseDownCapture={ignoreSecond} onClickCapture={ignoreSecond}>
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
          {closed ? <p>{shown && isGrading(shown.status) ? m.whileGrading : m.lookFirst}</p> : null}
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
        {/* ADR-0047: the step-by-step solution after every attempt. Outside the live region, where a set takes a button for "Refresh". */}
        {closed ? (
          <button type="button" onFocus={trackShow} onBlur={trackShow} onClick={show}>
            {e.showSolution}
          </button>
        ) : shown?.solution ? (
          <>
            <h4 ref={solution} tabIndex={-1}>
              {m.solution}
            </h4>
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

const ASK_AGAIN_MS = 3_000;
const ASK_AGAIN_MAX_MS = 60_000;

/**
 * Who the student is, for a static page, where only the browser can ask. Asks when `wanted`, twice more when that fails, and
 * when the student types, after a wait that doubles each time: a class shares the rate limit of one address (README §8).
 * One request at a time, and none once it is known.
 */
function useStudent(wanted: boolean): [Student | undefined, Asking] {
  const [student, setStudent] = useState<Student>();
  const left = useRef(0);
  const ask = useRef(() => {});
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let busy = false;
    let failed = 0;
    let next = 0;
    let wait = ASK_AGAIN_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = async () => {
      clearTimeout(timer);
      busy = true;
      const [since, clock] = [performance.now(), Date.now()];
      const who = await me();
      if (!live) return;
      if (who.ok && typeof who.body.userId === 'string') {
        // `busy` stays: it is known.
        clearOthers(who.body.userId, clock);
        return setStudent({ id: who.body.userId, since });
      }
      busy = false;
      if (failed < 2) timer = setTimeout(() => void send(), pollDelay(failed++));
    };
    ask.current = () => {
      if (busy || performance.now() < next) return;
      next = performance.now() + wait;
      wait = Math.min(wait * 2, ASK_AGAIN_MAX_MS);
      void send();
    };
    const leave = () => void (left.current = performance.now());
    // `storage`: another tab is in use.
    for (const name of ['blur', 'storage']) window.addEventListener(name, leave);
    document.addEventListener('visibilitychange', leave);
    void send();
    return () => {
      live = false;
      clearTimeout(timer);
      for (const name of ['blur', 'storage']) window.removeEventListener(name, leave);
      document.removeEventListener('visibilitychange', leave);
    };
  }, [wanted]);
  return [student, { left, ask }];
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
  const [student, asking] = useStudent(list?.ok === true && list.body.items.length > 0);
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
            <ExerciseItem key={exercise.exerciseId} student={student} asking={asking} exercise={exercise} n={i + 1} locale={locale} m={m} latest={latest?.get(exercise.exerciseId)} />
          ))}
        </ol>
      )}
    </section>
  );
}
