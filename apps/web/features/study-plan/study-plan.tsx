'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { practiceHref } from '../lessons/bundles';
import type { PlannerItem } from '../planner/api';
import { daysLeft } from '../readiness/api';
import { inTurn, isJustSaved, loadBasis, savePlan, type Basis, type Made, type Work } from './api';
import { studyPlanMessages } from './messages';
import { isAfterExam, makePlan, studyDays, type Session } from './plan';

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

/** Plans the lessons left before an exam. The student sees the plan first, and only "Save plan" stores it. */
export function StudyPlan({ locale, exam, made, onClose }: { locale: Locale; exam: PlannerItem; made: Made; onClose: (work: Work, gone: boolean) => void }) {
  const m = studyPlanMessages(locale);
  const [now, setNow] = useState(() => new Date());
  const [basis, setBasis] = useState<Basis>();
  const [planAll, setPlanAll] = useState(false);
  const [weekdays, setWeekdays] = useState<readonly number[]>([1, 2, 3, 4, 5]);
  const [time, setTime] = useState('17:00');
  const [replace, setReplace] = useState(false);
  const [notice, setNotice] = useState<'changed' | 'late'>();
  // Set by "Save plan". From then on the plan is fixed, because a request without an answer may have been saved.
  const [run, setRun] = useState<{ sessions: readonly Session[]; old: readonly PlannerItem[]; state: 'waiting' | 'busy' | 'failed' | 'signedOut' | 'done' }>();
  const [, setSteps] = useState(0);
  const work = useRef<Work>({ saved: new Map(), sent: new Set(), removed: new Set(), made }).current;
  const busy = useRef(false);
  // Set while this tab waits for another one, which the student can leave.
  const waiting = useRef<AbortController>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  // The date from the planner, not from the list on the page, which another tab may have changed.
  const examAt = basis?.state === 'ready' ? basis.exam.dueAt : undefined;
  const noDay = examAt !== undefined && daysLeft(examAt, now) <= 1;
  const loading = basis === undefined;

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => () => waiting.current?.abort(), []);
  useEffect(() => {
    if (!loading) return;
    let live = true;
    void loadBasis(locale, exam.itemId).then((loaded) => {
      if (!live) return;
      setNow(new Date());
      setBasis(loaded);
    });
    return () => {
      live = false;
    };
  }, [loading, locale, exam.itemId]);

  const lessons = basis?.state === 'ready' && (basis.progressKnown || planAll) ? basis.lessons : undefined;
  const plan = useMemo(
    () => (lessons === undefined || examAt === undefined || time === '' ? undefined : makePlan(lessons, studyDays(examAt, weekdays, now), time, m.more)),
    [lessons, examAt, weekdays, now, time, m],
  );
  const sessions = run?.sessions ?? plan?.sessions ?? [];

  async function save(seen: Extract<Basis, { state: 'ready' }>) {
    if (busy.current || run?.state === 'done') return;
    busy.current = true;
    const next = run ?? { sessions, old: replace ? seen.old : [] };
    const leave = new AbortController();
    waiting.current = leave;
    const result = await inTurn(
      seen.exam.courseId,
      () => savePlan(next, seen, work, () => setSteps((n) => n + 1)),
      (state) => {
        waiting.current = state === 'waiting' ? leave : undefined;
        setNotice(undefined);
        setRun({ ...next, state });
      },
      leave.signal,
    );
    if (result === 'left') return;
    busy.current = false;
    if (result === 'late') {
      setNotice('late');
      return setRun(run);
    }
    if (result === 'changed') {
      setRun(undefined);
      setReplace(false);
      setNotice('changed');
      return again();
    }
    setRun({ ...next, state: result === 'ok' ? 'done' : result === 401 ? 'signedOut' : 'failed' });
    status.current?.focus();
  }

  const before = notice === undefined ? '' : `${m[notice]} `;

  function runMessage({ sessions, old, state }: NonNullable<typeof run>): string {
    const saved = sessions.filter((s) => work.saved.has(s.key)).length;
    const removed = old.filter((i) => work.removed.has(i.itemId)).length;
    const allSaved = saved === sessions.length;
    if (state === 'waiting') return m.waiting;
    if (state === 'busy') return allSaved && old.length > 0 ? m.removing(removed, old.length) : m.progress(saved, sessions.length);
    if (state === 'done') return `${m.done(saved)}${old.length > 0 ? ` ${m.removed(removed)}` : ''}`;
    const soFar = allSaved ? m.removedSoFar(removed, old.length) : m.savedSoFar(saved, sessions.length);
    return `${before}${soFar} ${state === 'signedOut' ? m.signIn : allSaved ? m.deleteRest : m.addRest}`;
  }

  function planMessage(): string {
    if (basis === undefined) return m.loading;
    if (basis.state === 'signedOut') return '';
    if (basis.state === 'gone' || noDay) return `${noDay ? m.noDay : m.gone}${work.saved.size > 0 ? ` ${m.done(work.saved.size)}` : ''}`;
    if (basis.state !== 'ready') return m[basis.state];
    if (basis.lessons.length === 0) return (basis.closed > 0 ? m.noneOpen : m.allDone)(basis.course);
    if (lessons === undefined) return m.noProgress;
    if (weekdays.length === 0) return m.chooseWeekday;
    if (time === '') return m.chooseTime;
    if (sessions.length === 0) return m.noChosenDay;
    return `${before}${m.summary(sessions.length, lessons.length)}`;
  }

  function close() {
    if (busy.current && waiting.current === undefined) return;
    waiting.current?.abort();
    onClose(work, basis?.state === 'gone');
  }

  const choose = (set: () => void) => {
    setNotice(undefined);
    set();
  };
  function again() {
    setBasis(undefined);
    heading.current?.focus();
  }
  const notesOf = (i: PlannerItem, { dueAt }: PlannerItem) => [...(isJustSaved(i, made, now) ? [m.justSaved] : []), ...(isAfterExam(i.dueAt, dueAt) ? [m.afterExam] : [])];
  const signedOut = run?.state === 'signedOut' || (run === undefined && basis?.state === 'signedOut');
  const ready = !noDay && basis?.state === 'ready' ? basis : undefined;
  const allDone = ready?.lessons.length === 0;
  const form = lessons !== undefined && !allDone;
  const noProgress = lessons === undefined && !allDone;

  return (
    <section aria-labelledby="qm-study-plan" className="qm-study-plan">
      <h3 id="qm-study-plan" ref={heading} tabIndex={-1}>
        {m.heading(exam.title)}
      </h3>
      {ready && form ? (
        <>
          <p>
            {(ready.progressKnown ? m.intro : m.introAll)(lessons.length, ready.course)} {ready.closed > 0 ? m.closed(ready.closed) : null} {ready.unchecked > 0 ? m.unchecked(ready.unchecked) : null}
          </p>
          <fieldset disabled={run !== undefined}>
            <legend>{m.weekdays}</legend>
            {MONDAY_FIRST.map((day) => (
              <label key={day}>
                <input type="checkbox" checked={weekdays.includes(day)} onChange={(e) => choose(() => setWeekdays(e.target.checked ? [...weekdays, day] : weekdays.filter((d) => d !== day)))} />{' '}
                {/* 7 January 2024 was a Sunday. */}
                {new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(2024, 0, 7 + day))}
              </label>
            ))}
          </fieldset>
          <label className="qm-study-plan-time">
            {m.time}
            <input type="time" value={time} disabled={run !== undefined} onChange={(e) => choose(() => setTime(e.target.value))} />
          </label>
          <Dated items={sessions.map((s) => ({ id: s.key, dueAt: s.dueAt, text: s.lessons.join(', ') }))} locale={locale} />
          {plan?.practice && sessions.length > 0 ? <p>{m.practiceDay(new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(plan.practice))}</p> : null}
          {ready.old.length > 0 && sessions.length > 0 ? (
            <fieldset disabled={run !== undefined}>
              <legend>{m.oldHeading(ready.old.length)}</legend>
              <p>{m.oldIntro}</p>
              <Dated items={ready.old.map((i) => ({ id: i.itemId, dueAt: i.dueAt, text: i.title, notes: notesOf(i, ready.exam) }))} locale={locale} />
              <label>
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> {m.replace(ready.old.length)}
              </label>
              <p>{m.keep}</p>
            </fieldset>
          ) : null}
        </>
      ) : null}
      <p role="status" ref={status} tabIndex={-1}>
        {run ? runMessage(run) : planMessage()}
      </p>
      {signedOut ? <SignInPrompt locale={locale} /> : null}
      <p className="qm-actions">
        {/* aria-disabled, not disabled: the button keeps the keyboard focus while the plan is saved. */}
        {ready && form && !signedOut && run?.state !== 'done' ? (
          <button type="button" className="qm-button" aria-disabled={sessions.length === 0 || run?.state === 'busy' || run?.state === 'waiting'} onClick={() => (sessions.length === 0 ? undefined : void save(ready))}>
            {run?.state === 'failed' ? m.retry : m.save}
          </button>
        ) : null}
        {(!noDay && basis?.state === 'failed') || (ready && noProgress) ? (
          <button type="button" onClick={again}>
            {m.retry}
          </button>
        ) : null}
        {ready && noProgress ? (
          <button
            type="button"
            onClick={() => {
              setPlanAll(true);
              heading.current?.focus();
            }}
          >
            {m.planAll}
          </button>
        ) : null}
        {allDone ? <a className="qm-button" href={practiceHref(locale, ready.exam.courseId)}>{m.practise}</a> : null}
        <button type="button" className="qm-button-quiet" aria-disabled={run?.state === 'busy'} onClick={close}>
          {run === undefined && ready && form ? m.cancel : m.close}
        </button>
      </p>
    </section>
  );
}

function Dated({ items, locale }: { items: { id: string; dueAt: string; text: string; notes?: string[] }[]; locale: Locale }) {
  const when = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <ul className="qm-study-plan-list">
      {items.map((i) => (
        <li key={i.id}>
          <time dateTime={i.dueAt}>{when.format(new Date(i.dueAt))}</time>
          <span>
            {i.text}
            {i.notes?.length ? <b> ({i.notes.join(', ')})</b> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
