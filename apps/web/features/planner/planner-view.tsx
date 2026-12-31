'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Pip } from '../../components/mascot/pip';
import '../../components/shell/pip-card.css';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { catalogPath, courseHref, isCatalog, type Catalog, type Loaded } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { isAhead } from '../readiness/api';
import { studyPlanMessages } from '../study-plan/messages';
import type { Made, Work } from '../study-plan/api';
import { StudyPlan } from '../study-plan/study-plan';
import { plannerApi, readItems, sortItems, type ApiResult, type Habits, type PlannerItem } from './api';
import { CalendarFeed } from './calendar-feed';
import { ItemForm } from './item-form';
import { plannerMessages, type PlannerMessages } from './messages';

const CHAIN_DAYS = 28;

function HabitChain({ habits, locale, m }: { habits: Habits; locale: Locale; m: PlannerMessages }) {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <section aria-labelledby="qm-habits" className="qm-card qm-planner-habits">
      <h2 id="qm-habits">{m.habitsHeading}</h2>
      <div>
        {habits.currentStreak > 0 ? (
          <p>
            <span className="qm-number">{habits.currentStreak}</span> {m.streak(habits.currentStreak)}
          </p>
        ) : (
          <p>{m.noHabits}</p>
        )}
        {habits.longestStreak > 0 ? <p className="qm-planner-meta">{m.longest(habits.longestStreak)}</p> : null}
      </div>
      <ol className="qm-habit-chain">
        {habits.days.slice(-CHAIN_DAYS).map((d) => {
          const label = format.format(new Date(`${d.date}T00:00:00Z`));
          return (
            <li key={d.date} data-active={d.active} title={label}>
              <span role="img" aria-label={d.active ? m.dayActive(label) : m.dayIdle(label)} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Its line is there before the catalogue is, so that the rows below do not move when the link arrives. */
function CourseLink({ catalog, courseId, locale }: { catalog: Loaded<Catalog>; courseId: string; locale: Locale }) {
  const course = catalog.state === 'ok' ? catalog.data.courses.find((c) => c.courseId === courseId) : undefined;
  return <div className="qm-planner-course">{course ? <a href={courseHref(locale, courseId)}>{course.title}</a> : null}</div>;
}

/** The study planner (FR-PLN-01..04): habit chain and streak, and planner items with create, edit, done and delete. */
export function PlannerView({ locale }: { locale: Locale }) {
  const m = plannerMessages(locale);
  const catalog = useBundle(catalogPath(locale), isCatalog);
  const [items, setItems] = useState<PlannerItem[] | 'signedOut' | 'failed'>();
  const [partial, setPartial] = useState(false);
  const [habits, setHabits] = useState<Habits>();
  // An object, so that a late answer to a Save knows its own form from a newer one of the same item.
  const [editing, setEditing] = useState<{ itemId: string }>();
  const openForm = useRef(editing);
  openForm.current = editing;
  // The item itself, so that its panel and a running save stay on the page when the exam date is gone from the list.
  const [planning, setPlanning] = useState<PlannerItem>();
  // The item whose plan or form was closed, and the button that opened it: that one gets the focus back.
  const [closed, setClosed] = useState<{ itemId: string; button: 'plan' | 'edit' }>();
  // Kept here, so that a plan that is opened again still knows what the last one saved.
  const made = useRef<Made>(new Map()).current;
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<string>();
  // By the form of a new item, which on a phone is far below the list.
  const [added, setAdded] = useState<string>();
  const [pending, setPending] = useState<string>();

  // Counts the changes made on this page: a list that was read before the last one is out of date.
  const edits = useRef(0);
  const listed = useRef(false);
  const loadItems = useCallback(async () => {
    for (;;) {
      const at = edits.current;
      const { items: read, whole, status } = await readItems();
      if (at !== edits.current) continue;
      const next = status !== undefined && read.length === 0 ? loadFailure(status) : read;
      // A list on the page is kept when the new one could not be read, or only in part.
      if (listed.current && status !== undefined && next !== 'signedOut') return;
      listed.current = Array.isArray(next);
      setPartial(!whole);
      return setItems(next);
    }
  }, []);
  const load = useCallback(() => {
    void loadItems();
    void plannerApi.habits().then((r) => r.ok && setHabits(r.body));
  }, [loadItems]);
  useEffect(load, [load]);

  function replace(next: PlannerItem) {
    setItems((list) => (Array.isArray(list) ? list.map((i) => (i.itemId === next.itemId ? next : i)) : list));
  }

  function closePlan(itemId: string, { saved, removed }: Work, gone: boolean) {
    setPlanning(undefined);
    const listed = Array.isArray(items) && items.some((i) => i.itemId === itemId);
    const toHeading = gone || !listed || saved.size + removed.size > 0;
    if (toHeading) heading.current?.focus();
    setClosed(toHeading ? undefined : { itemId, button: 'plan' });
    edits.current++;
    const added = [...saved.values()];
    setItems((list) => (Array.isArray(list) ? [...list.filter((i) => !added.some((a) => a.itemId === i.itemId)), ...added].filter((i) => !removed.has(i.itemId)) : list));
    // The planner may have more: a request without an answer, or a change in another tab that the plan found.
    void loadItems();
  }

  async function act<T>(result: Promise<ApiResult<T>>, said: string, apply: (body: T) => void, id?: string, form?: typeof editing): Promise<boolean> {
    // Emptied first: the same words twice are not announced again.
    setNotice(undefined);
    setAdded(undefined);
    setPending(id);
    const r = await result;
    setPending(undefined);
    if (r.ok) {
      edits.current++;
      apply(r.body);
      (id === undefined ? setAdded : setNotice)(said);
    } else {
      const gone = r.status === 404;
      // A form that stays open says it itself. That of a new item has no ID, and always stays.
      if (id !== undefined && (gone || form === undefined || form !== openForm.current)) setNotice(m.failed);
      if (gone) {
        if (id !== undefined) leaveRow(id);
        setEditing((open) => (open === form ? undefined : open));
        load();
      }
    }
    return r.ok;
  }

  /** The row in which the student still is: a slow answer must not take the focus from elsewhere. */
  function rowInUse(id: string): HTMLElement | null {
    const row = document.getElementById(`qm-item-${id}`);
    const at = document.activeElement;
    return at === null || at === document.body || row?.contains(at) ? row : null;
  }

  /** Before a row goes or moves. To a row and not to its button, which a held Enter would press. */
  function leaveRow(id: string) {
    const row = rowInUse(id);
    const next = row?.nextElementSibling ?? row?.previousElementSibling ?? heading.current;
    if (row && next instanceof HTMLElement) next.focus();
  }

  function closeForm(form: { itemId: string }) {
    if (openForm.current !== form) return;
    setClosed(rowInUse(form.itemId) ? { ...form, button: 'edit' } : undefined);
    setEditing(undefined);
  }

  // Rows move and give way to a form or a plan, so the second click of a double click, or a held Enter, could hit another button, such as Delete.
  function ignoreRepeat(event: KeyboardEvent | MouseEvent) {
    if (!('repeat' in event ? event.repeat && event.key === 'Enter' : event.detail > 1 && (event.target as Element).closest('button'))) return;
    event.preventDefault();
    event.stopPropagation();
  }

  if (items === undefined) return <p role="status">{m.loading}</p>;
  if (items === 'signedOut') return <SignInPrompt locale={locale} page />;
  if (items === 'failed') {
    return (
      <div className="qm-notice">
        <p>{m.unavailable}</p>
      </div>
    );
  }
  const shown = planning && !items.some((i) => i.itemId === planning.itemId) ? [...items, planning] : items;
  const plan = studyPlanMessages(locale);
  const today = new Date();
  const now = today.toISOString();
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="qm-columns qm-planner">
      {habits ? <HabitChain habits={habits} locale={locale} m={m} /> : null}
      <section aria-labelledby="qm-items" className="qm-card">
        <div className="qm-planner-head">
          <h2 id="qm-items" ref={heading} tabIndex={-1}>
            {m.itemsHeading}
          </h2>
          {/* The form is below the list on a phone, and beside it on a wide screen. */}
          {items.length === 0 ? null : (
            <a className="qm-button qm-button-secondary qm-planner-jump" href="#qm-new-item" aria-label={m.newItem}>
              {m.add}
            </a>
          )}
        </div>
        <p role="status">{notice}</p>
        {partial ? (
          <div role="status" className="qm-notice">
            <p>{m.partial}</p>
          </div>
        ) : null}
        {items.length === 0 ? (
          <div className="qm-pip-card">
            <Pip size={96} />
            <p>{m.noItems}</p>
            <a className="qm-button qm-button-secondary" href="#qm-new-item">
              {m.newItem}
            </a>
          </div>
        ) : null}
        <ul className="qm-planner-items" onClickCapture={ignoreRepeat} onKeyDownCapture={ignoreRepeat}>
          {sortItems(shown).map((item) => (
            <li key={item.itemId} id={`qm-item-${item.itemId}`} tabIndex={-1} data-completed={item.completed}>
              {editing?.itemId === item.itemId ? (
                <ItemForm
                  m={m}
                  catalog={catalog}
                  item={item}
                  onCancel={() => closeForm(editing)}
                  onSubmit={({ title, dueAt, reminders, courseId }) =>
                    act(plannerApi.update(item.itemId, { title, dueAt, reminders, ...(courseId === undefined ? {} : { courseId }) }), m.did.saved(title), (next) => {
                      closeForm(editing);
                      replace(next);
                    }, item.itemId, editing)
                  }
                />
              ) : planning?.itemId === item.itemId ? (
                <StudyPlan locale={locale} exam={item} made={made} onClose={(work, gone) => closePlan(item.itemId, work, gone)} />
              ) : (
                <>
                  <div className="qm-planner-what">
                    <strong>{item.title}</strong>
                    <div className="qm-planner-meta">
                      <span>{m.types[item.type]}</span>
                      <time dateTime={item.dueAt}>{when.format(new Date(item.dueAt))}</time>
                      {item.completed ? <span className="qm-planner-done">{m.completed}</span> : item.dueAt < now ? <span className="qm-planner-overdue">{m.overdue}</span> : null}
                    </div>
                    {item.courseId === undefined ? null : <CourseLink catalog={catalog} courseId={item.courseId} locale={locale} />}
                  </div>
                  <span className="qm-actions qm-planner-actions">
                    {item.completed ? null : (
                      <>
                        <button
                          type="button"
                          aria-label={`${m.complete}: ${item.title}`}
                          aria-disabled={pending === item.itemId}
                          onClick={() =>
                            void (
                              pending === item.itemId ||
                              act(
                                plannerApi.complete(item.itemId),
                                m.did.done(item.title),
                                (next) => {
                                  leaveRow(item.itemId);
                                  replace(next);
                                },
                                item.itemId,
                              )
                            )
                          }
                        >
                          {m.complete}
                        </button>
                        <button type="button" className="qm-button-quiet" aria-label={`${m.edit}: ${item.title}`} autoFocus={closed?.itemId === item.itemId && closed.button === 'edit'} onClick={() => {
                            setClosed(undefined);
                            setEditing({ itemId: item.itemId });
                          }}>
                          {m.edit}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="qm-button-quiet"
                      aria-label={`${m.remove}: ${item.title}`}
                      aria-disabled={pending === item.itemId}
                      onClick={() =>
                        void (
                          pending === item.itemId ||
                          act(
                            plannerApi.remove(item.itemId),
                            m.did.deleted(item.title),
                            () => {
                              leaveRow(item.itemId);
                              setItems((list) => (Array.isArray(list) ? list.filter((i) => i.itemId !== item.itemId) : list));
                            },
                            item.itemId,
                          )
                        )
                      }
                    >
                      {m.remove}
                    </button>
                  </span>
                  {!item.completed && item.type === 'examDate' && item.courseId !== undefined && isAhead(item, today) ? (
                    <div className="qm-planner-plan">
                      {/* One plan at a time: two could save sessions for the same days. */}
                      <button type="button" aria-label={`${plan.open}: ${item.title}`} autoFocus={closed?.itemId === item.itemId && closed.button === 'plan'} disabled={planning !== undefined} onClick={() => {
                          setClosed(undefined);
                          setPlanning(item);
                        }}>
                        {plan.open}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
      <div className="qm-planner-side">
        <section aria-labelledby="qm-new-item" className="qm-card">
          <h2 id="qm-new-item" tabIndex={-1}>{m.newItem}</h2>
          <ItemForm m={m} catalog={catalog} said={added} onSubmit={(body) => act(plannerApi.create(body), m.did.added(body.title), (created) => setItems((list) => (Array.isArray(list) ? [...list.filter((i) => i.itemId !== created.itemId), created] : list)))} />
        </section>
        <CalendarFeed m={m} locale={locale} />
      </div>
    </div>
  );
}
