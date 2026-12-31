'use client';

import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useSeenSeconds } from './seen';
import { Pip, type Pose } from '../../components/mascot/pip';
import { useSaleMessages } from '../../components/shell/module-status';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { exerciseScope, isEmpty, keepDraft, loadLocal, notSavedReason, toAnswer, type Draft } from '../exams/answers';
import type { ApiResult, Problem } from '../exams/api';
import { pollDelay } from '../exams/clock';
import { AnswerInput } from '../exams/attempt';
import { examMessages, unreadableText } from '../exams/messages';
import { Markdown } from '../exams/stem';
import { watchXp } from '../island/focus/store';
import { CrossIcon, TickIcon } from '../lessons/icons';
import { me } from '../lessons/save-queue';
import { clearOthers, practiceApi } from '../practice/practice-set';
import { Contained } from './contained';
import { nextDraw } from './draws';
import { changedQuestion, drawnOf, exercisesApi, isGrading, latestAttempts, opensAtOnce, pollAttempt, resume, shownOf, withRetry, type Attempt, type Drawn, type Exercise, type Shown } from './api';
import { exerciseMessages, problemText, resultLine, type ExerciseMessages } from './messages';

/** The part of a draw that names the version of its question (api.md §4.3). */
const versionOf = (draw: string | undefined) => draw?.split('.')[0];

interface Check {
  busy?: boolean;
  shown?: Shown;
  problem?: Problem | undefined;
  stillGrading?: boolean;
  /** Shown from an earlier visit: not announced, or a reload would read every past result aloud. */
  resumed?: boolean;
  /** The solution is on screen, and stays there until the student checks another answer. */
  open?: boolean | undefined;
  /** The question changed after the page showed it, so the answer was not graded. */
  changed?: boolean;
}

/** The question on screen when it is not the one of the exercise: with the random numbers of a draw, or changed meanwhile. */
interface Question {
  stem: string;
  draw?: string;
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
  /** False while `latest` can still come: an exercise with random numbers waits for it, or its numbers would change under the student. */
  ready?: boolean;
  /** The numbers to start with, of an earlier attempt whose result is not shown. */
  first?: Drawn | undefined;
  /** Asks again for the grade each time it changes, when the answer has none. */
  askAgain?: number;
  onShown?: (shown: Shown) => void;
  /** In a set, where one exercise is on screen at a time: the button that leads on. */
  next?: { text: string; go: () => void } | undefined;
}

/** How a result looks. The words come from `resultLine`. */
const LOOKS: Record<'right' | 'wrong' | 'unread' | 'waiting' | 'ungraded', { pose: Pose; icon: ReactNode }> = {
  right: { pose: 'cheer', icon: <TickIcon /> },
  wrong: { pose: 'sad', icon: <CrossIcon /> },
  unread: { pose: 'sad', icon: <Sign d="M7.4 7.8a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2.8-1.2 1.7M10 14.2v.6" /> },
  waiting: { pose: 'thinking', icon: <Sign d="M10 5.4V10l3 1.8" /> },
  ungraded: { pose: 'idle', icon: <Sign d="M10 5.4v5.4M10 13.9v.6" /> },
};

function lookOf({ status, correct }: Shown): keyof typeof LOOKS {
  if (isGrading(status)) return 'waiting';
  if (status === 'GRADED') return correct ? 'right' : 'wrong';
  return status === 'UNDETERMINED' ? 'unread' : 'ungraded';
}

function Sign({ d }: { d: string }) {
  return (
    <svg className="qm-mark" aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <circle cx="10" cy="10" r="9.2" fill="var(--qm-accent)" />
      <path d={d} stroke="var(--qm-accent-text)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function ExerciseItem({ student, asking, exercise, n, locale, m, latest, ready = true, first, askAgain = 0, onShown, next }: ItemProps) {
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
  const right = useRef<() => void>(undefined);
  const answered = useRef(false);
  // A result and a typed answer belong to one question. They change only together with it, and none is shown beside another.
  const random = exercise.randomNumbers === true;
  const [question, setQuestion] = useState<Question | undefined>(random ? first : undefined);
  const onScreen = useRef(question);
  const waiting = random && question === undefined;
  const draw = question?.draw;
  const [drawing, setDrawing] = useState<{ busy: boolean; problem?: Problem }>({ busy: false });
  // It stays while the student tries again, so that "Try again" keeps the focus until the question is there.
  const [failed, setFailed] = useState(false);
  const asks = useRef(0);
  const text = useRef<HTMLDivElement>(null);
  const [focusText, setFocusText] = useState(0);
  // shortcut: none with the numbers of an earlier attempt, as those can be of an older version than the hints; until attempts name the version of the hints.
  const [hints, setHints] = useState(random && first ? [] : (exercise.hints ?? []));
  // New numbers leave them open: a hint is the same for all numbers.
  const [opened, setOpened] = useState(0);
  const newest = useRef<HTMLDivElement>(null);
  // From the first sight of the exercise to the send, while the tab is visible; each accepted answer and new numbers start it again.
  const shownAs = useRef<HTMLElement>(null);
  const clock = useSeenSeconds(shownAs);
  // Only the hints opened since the last accepted answer are this answer's.
  const hintsSent = useRef(0);
  // Bumped when new hints replace the open ones, so an answer that was sent before cannot write its count over the reset.
  const hintsEra = useRef(0);
  const solution = useRef<HTMLHeadingElement>(null);
  // The focus is on "Show the solution", or that was pressed: Safari gives a pressed button no focus.
  const onShow = useRef(false);
  const pressed = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  /** The student pressed "Try again", so "Check answer" is back for the same answer too. */
  const [again, setAgain] = useState(false);
  /** Counts the results that came while the student waited for them. */
  const [arrived, setArrived] = useState(0);
  useEffect(() => () => polling.current?.abort(), []);

  useEffect(() => {
    if (owner === undefined || waiting) return;
    const scope = exerciseScope(owner, exercise.exerciseId);
    keep.current = (d, done) => {
      if (since <= wholeAt.current) keepDraft(scope, d, done);
    };
    if (typed.current && !isEmpty(typed.current)) return keep.current(typed.current, sent.current === typed.current);
    wholeAt.current = performance.now();
    const stored = loadLocal(scope).answer;
    setDraft(stored && stored.draw === draw ? stored : { text: '' });
  }, [owner, since, exercise.exerciseId, waiting, draw]);

  function showQuestion(next: Question) {
    onScreen.current = next;
    setQuestion(next);
  }

  /** Puts `next` in the place of the question on screen. A new version of the question can have other hints. */
  function replaceQuestion(next: Question) {
    const from = onScreen.current?.draw;
    if (next.draw === undefined || versionOf(next.draw) !== versionOf(from) || from === first?.draw) {
      // The hints and their button go away, and the focus with them.
      const at = document.activeElement;
      if (at?.closest('section') === text.current?.closest('section') && !at?.closest('form')) setFocusText((n) => n + 1);
      setHints([]);
      setOpened(0);
      hintsSent.current = 0;
      hintsEra.current++;
      void practiceApi.exercises([exercise.exerciseId]).then((got) => {
        if (got.ok) setHints(got.body.items[0]?.hints ?? []);
      });
    }
    showQuestion(next);
  }

  /** The next draw. Undefined when something else came first: another question, or an answer. */
  async function ask(): Promise<Drawn | undefined> {
    const n = ++asks.current;
    setDrawing({ busy: true });
    const got = await nextDraw(exercise.exerciseId);
    if (n !== asks.current) return undefined;
    setDrawing({ busy: false, ...(got.ok ? {} : { problem: got.problem }) });
    return got.ok ? got.body : undefined;
  }

  function stopAsking() {
    asks.current++;
    setDrawing({ busy: false });
  }

  /** For an exercise without a question on screen. `again`: the student pressed "Try again", and that button goes away. */
  async function load(again = false) {
    const drawn = await ask();
    if (!drawn) return setFailed(true);
    showQuestion(drawn);
    if (again) setFocusText((n) => n + 1);
  }

  async function newNumbers() {
    const drawn = await ask();
    if (!drawn) return;
    polling.current?.abort();
    typed.current = undefined;
    setDraft({ text: '' });
    setExplain(false);
    setCheck({});
    replaceQuestion(drawn);
    setFocusText((n) => n + 1);
  }

  // After the new question is on the page. The pressed button has gone, so the focus is on the body, or in Safari on the page's main
  // element. In this exercise it can be in the answer field, which is empty now. A student in another exercise keeps it.
  useEffect(() => {
    const [at, question] = [document.activeElement, text.current];
    if (focusText > 0 && (at?.contains(question) || question?.closest('section')?.contains(at))) question?.focus();
  }, [focusText]);

  useEffect(() => clock.restart(), [draw]);

  useEffect(() => {
    if (opened > 0) newest.current?.focus();
  }, [opened]);

  function follow(attemptId: string) {
    polling.current?.abort();
    polled.current = attemptId;
    const controller = (polling.current = new AbortController());
    right.current ??= watchXp(owner);
    setCheck((c) => ({ ...c, stillGrading: false, problem: undefined }));
    void pollAttempt(attemptId, controller.signal).then((polled) => {
      if (controller.signal.aborted) return;
      // The solution from the submit stays on screen whatever the poll brings.
      if (polled?.ok && polled.body.correct) right.current?.();
      setCheck((c) => (polled === undefined ? { ...c, stillGrading: true } : polled.ok ? { shown: { ...c.shown, ...polled.body }, open: c.open } : { ...c, problem: polled.problem }));
    });
  }

  // The latest attempt from an earlier visit arrives after the list is on screen.
  useEffect(() => {
    const resumed = resume(latest, answered.current);
    if (resumed === undefined) return;
    const of = drawnOf(latest);
    // The attempt was at another question: with other numbers, or from before the exercise got or lost them.
    if (onScreen.current ? onScreen.current.draw !== of?.draw : random !== (of !== undefined)) return;
    if (of && !onScreen.current) {
      stopAsking();
      showQuestion(of);
    }
    // The student answered again in another tab: the grade of the answer before is not for this one.
    if (latest?.attemptId !== polled.current) polling.current?.abort();
    // Again after a change in another tab, while the student can be reading the solution.
    setCheck((c) => ({ shown: resumed.shown, stillGrading: resumed.stillGrading, resumed: true, open: c.open || opensAtOnce(exercise, c.shown) }));
    if (resumed.poll !== undefined) follow(resumed.poll);
  }, [latest]);

  useEffect(() => {
    if (random && ready && !onScreen.current) void load();
  }, [random, ready]);

  useEffect(() => {
    if (askAgain > 0 && check.shown?.attemptId && isGrading(check.shown.status)) follow(check.shown.attemptId);
  }, [askAgain]);

  /** Why the answer cannot be checked yet. Nothing while nothing is typed. */
  const faultIn = (d: Draft) => notSavedReason(exercise, d, false, false);

  function change(d: Draft) {
    asking?.ask.current();
    const now = performance.now();
    const anew = isEmpty(draft) || exercise.type === 'mc' || exercise.type === 'tf';
    if (anew || (asking?.left.current ?? 0) < wholeAt.current) wholeAt.current = now;
    typed.current = { ...d, draw, typedAt: Date.now() };
    setDraft(typed.current);
    keep.current(typed.current, false);
    if ([undefined, 'halfTyped'].includes(faultIn(d))) setExplain(false);
  }

  // "Check answer" has gone. A phone closes its keyboard, which would hide the result. Safari gives a pressed button no focus.
  useEffect(() => {
    const at = document.activeElement;
    if (arrived === 0 || !(at?.contains(form.current) || form.current?.contains(at))) return;
    const target = actions.current?.querySelector<HTMLElement>('.qm-button') ?? feedback.current;
    target?.focus({ preventScroll: true });
    // The result last: where a small screen has no room for both, it is the one to see.
    target?.scrollIntoView({ block: 'nearest' });
    feedback.current?.querySelector('.qm-exercise-result')?.scrollIntoView({ block: 'nearest' });
  }, [arrived]);

  useEffect(() => {
    if (again) form.current?.querySelector<HTMLElement>('input:checked, input, textarea, math-field')?.focus();
  }, [again]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (check.busy) return;
    const answer = toAnswer(exercise, draft);
    if (answer === undefined) return setExplain(faultIn(draft) !== undefined);
    answered.current = true;
    const typedBefore = typed.current;
    setAgain(false);
    polling.current?.abort();
    stopAsking();
    setCheck({ busy: true });
    const key = crypto.randomUUID();
    right.current = watchXp(owner);
    // Taken once: a retry with the same key must send the same body.
    // A zero is left out: the server takes a missing value as 0.
    const era = hintsEra.current;
    const [durationSec, hintsUsed] = [Math.min(3600, clock.read()), Math.min(3, Math.max(0, opened - hintsSent.current))];
    const used = { ...(durationSec > 0 && { durationSec }), ...(hintsUsed > 0 && { hintsUsed }) };
    const submitted = await withRetry(() => exercisesApi.submit(exercise.exerciseId, answer, key, draw, used));
    if (!submitted.ok) return refused(submitted.problem);
    sent.current = draft;
    if (era === hintsEra.current) hintsSent.current = opened;
    clock.restart();
    keep.current(draft, true);
    const shown = shownOf(submitted);
    setCheck({ shown });
    // Not when the student is typing the next answer already.
    if (typed.current === typedBefore) setArrived((n) => n + 1);
    onShown?.(shown);
    if (shown.correct) right.current?.();
    if (shown.attemptId !== undefined && isGrading(shown.status)) follow(shown.attemptId);
  }

  async function refused(problem: Problem) {
    const changed = changedQuestion(problem);
    const next = changed === 'ask' ? await ask() : changed;
    if (!next) return setCheck({ problem: changed === undefined ? problem : { status: 0 } });
    // What was typed stays, now as an answer to this question. Only the student sends it.
    typed.current = { ...(typed.current ?? draft), draw: next.draw };
    setDraft(typed.current);
    replaceQuestion(next);
    setCheck({ changed: true });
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
    if (event.detail > 1 && (pressed.current?.isConnected === false || pressed.current?.hidden)) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.type === 'click') pressed.current = (event.target as Element).closest('button');
  }

  /** A held Enter would send the answer again and again, or press what takes the focus next. In a text it makes lines. */
  function ignoreHeld(event: KeyboardEvent) {
    if (event.repeat && event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  }

  const look = shown && lookOf(shown);
  // The grader's own "Correct." or "Not correct." (exams/domain/grading.ts) would say the line above it again.
  // For an answer that could not be read it has one fixed sentence, which does the same.
  const bare = look === 'unread' || shown?.feedback === `${shown?.correct ? m.correct : m.incorrect}.`;
  // Nothing new to check: the result and what to do next take the place of "Check answer".
  const settled = shown !== undefined && !again && (isEmpty(draft) || draft === sent.current);
  const canRetry = settled && !isGrading(shown.status) && (shown.status === 'NOT_GRADED' || !opensAtOnce(exercise, shown));
  const retryFirst = canRetry && !open;

  // First in the page too when it is the main button. The key lets React move it, and keep the focus on it.
  const nextFirst = settled && !retryFirst;
  const nextButton = next ? (
    <button key="next" type="button" className={nextFirst ? 'qm-button' : undefined} onClick={next.go}>
      {next.text}
    </button>
  ) : null;

  const rejected = problem?.status === 400 || problem?.status === 413;
  // AnswerInput shows the refusal under a text field only; for options it is shown below with the other notices.
  const fieldRejected = rejected && exercise.type !== 'mc' && exercise.type !== 'tf';
  const stillGradingId = check.stillGrading ? shown?.attemptId : undefined;
  const id = `exercise-${exercise.exerciseId}`;
  return (
    <li>
      <section ref={shownAs} aria-labelledby={id} className="qm-exercise" data-result={settled ? look : undefined} onMouseDownCapture={ignoreSecond} onClickCapture={ignoreSecond} onKeyDownCapture={ignoreHeld}>
        <h3 id={id}>{m.exercise(n)}</h3>
        <div ref={text} tabIndex={-1} className="qm-exercise-text">
          {waiting ? null : <Markdown text={question?.stem ?? exercise.stem} />}
        </div>
        {waiting ? (
          <div role="status">
            <p>{drawing.problem ? problemText(m, locale, drawing.problem, m.loadOneFailed) : m.loadingOne}</p>
          </div>
        ) : null}
        {waiting && failed ? (
          <button type="button" aria-disabled={drawing.busy} onClick={() => void (drawing.busy || load(true))}>
            {e.retry}
          </button>
        ) : null}
        {waiting ? null : <Hints hints={hints} opened={opened} newest={newest} onOpen={() => setOpened((n) => n + 1)} m={m} />}
        {waiting ? null : (
        <form ref={form} onSubmit={(event) => void submit(event)} onBlur={() => ['unreadable', 'halfTyped'].includes(faultIn(draft) ?? '') && setExplain(true)}>
          <AnswerInput
            q={{ ...exercise, questionId: exercise.exerciseId }}
            draft={draft}
            onChange={change}
            rejected={fieldRejected && !explain}
            note={explain ? unreadableText({ ...m, box: e.box }, exercise, draft) : undefined}
            announceNote
            m={{ ...e, rejected: m.rejected }}
          />
          <button type="submit" hidden={settled} aria-disabled={check.busy} disabled={!check.busy && (toAnswer(exercise, draft) === undefined && !faultIn(draft))}>
            {m.check}
          </button>
        </form>
        )}
        <div ref={feedback} tabIndex={-1} aria-live={check.resumed ? 'off' : 'polite'} className="qm-exercise-feedback" data-result={check.busy ? 'waiting' : look}>
          {look ? <Pip pose={LOOKS[look].pose} size={64} /> : null}
          <div>
            {check.busy ? <p>{m.checking}</p> : null}
            {check.changed ? <p className="qm-notice">{m.changed}</p> : null}
            {problem && !fieldRejected ? <p className="qm-notice">{rejected ? m.rejected : problemText(m, locale, problem, m.checkFailed)}</p> : null}
            {shown && look ? (
              <p className="qm-exercise-result">
                {LOOKS[look].icon}
                <strong>{resultLine(m, e, shown)}</strong>
              </p>
            ) : null}
            {stillGradingId !== undefined ? (
              <p>
                {e.gradingGaveUp}{' '}
                <button
                  type="button"
                  onClick={() => {
                    feedback.current?.focus({ preventScroll: true });
                    follow(stillGradingId);
                  }}
                >
                  {e.refresh}
                </button>
              </p>
            ) : null}
            {shown?.feedback && !bare ? <Markdown text={shown.feedback} /> : null}
            {closed ? <p>{shown && isGrading(shown.status) ? m.whileGrading : look === 'unread' ? m.writeAnew : m.lookFirst}</p> : null}
          </div>
        </div>
        {/* "Show the solution" is outside the live region, where a set takes a button for "Refresh". */}
        <div ref={actions} className="qm-actions qm-exercise-actions">
          {nextFirst ? nextButton : null}
          {canRetry ? (
            <button type="button" className={retryFirst ? 'qm-button' : undefined} onClick={() => setAgain(true)}>
              {e.retry}
            </button>
          ) : null}
          {closed ? (
            <button type="button" onFocus={trackShow} onBlur={trackShow} onClick={show}>
              {e.showSolution}
            </button>
          ) : null}
          {draw !== undefined && !check.busy && (shown ? !isGrading(shown.status) : draw === first?.draw) ? (
            <button type="button" aria-disabled={drawing.busy} onClick={() => void (drawing.busy || newNumbers())}>
              {m.newNumbers}
            </button>
          ) : null}
          {nextFirst ? null : nextButton}
        </div>
        {waiting ? null : (
          <p role="status" className="qm-exercise-status">
            {drawing.problem ? problemText(m, locale, drawing.problem, m.newNumbersFailed) : null}
          </p>
        )}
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
        {/* ADR-0058: open at once, or after the button above. */}
        {open && shown?.solution ? (
          <div className="qm-exercise-solution">
            <h4 ref={solution} tabIndex={-1}>
              {m.solution}
            </h4>
            <Markdown text={shown.solution} />
          </div>
        ) : null}
      </section>
    </li>
  );
}

/** The hints that are open, and a button for the next one. Its key makes it a new button each time, so a double click opens one hint. */
function Hints({ hints, opened, newest, onOpen, m }: { hints: string[]; opened: number; newest: RefObject<HTMLDivElement | null>; onOpen: () => void; m: ExerciseMessages }) {
  return (
    <>
      {hints.slice(0, opened).map((hint, i) => (
        <div key={i} ref={i === opened - 1 ? newest : null} tabIndex={-1} className="qm-exercise-hint">
          <h4>{m.hint(i + 1)}</h4>
          <Markdown text={hint} />
        </div>
      ))}
      {opened >= hints.length ? null : (
        <button key={`next-${opened}`} type="button" onClick={onOpen}>
          {m.showHint(opened + 1, hints.length)}
        </button>
      )}
    </>
  );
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

/** How long an exercise with random numbers waits for the earlier results before it shows new numbers. */
const LATEST_MS = 5_000;

function ExerciseList({ locale, lessonId }: { locale: Locale; lessonId: string }) {
  const m = useSaleMessages(exerciseMessages(locale));
  const [list, setList] = useState<ApiResult<{ items: Exercise[] }>>();
  const [latest, setLatest] = useState<Map<string, Attempt>>();
  const [waited, setWaited] = useState(false);
  const [student, asking] = useStudent(list?.ok === true && list.body.items.length > 0);
  useEffect(() => {
    let live = true;
    let limit: ReturnType<typeof setTimeout> | undefined;
    void withRetry(() => exercisesApi.list(lessonId)).then((loaded) => {
      if (!live) return;
      setList(loaded);
      // Earlier results fill in after the list renders; without them each exercise simply starts empty.
      if (!loaded.ok || loaded.body.items.length === 0) return;
      limit = setTimeout(() => setWaited(true), LATEST_MS);
      void latestAttempts(lessonId).then((found) => {
        if (live) setLatest(found);
      });
    });
    return () => {
      live = false;
      clearTimeout(limit);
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
            <ExerciseItem key={exercise.exerciseId} student={student} asking={asking} exercise={exercise} n={i + 1} locale={locale} m={m} latest={latest?.get(exercise.exerciseId)} ready={latest !== undefined || waited} />
          ))}
        </ol>
      )}
    </section>
  );
}
