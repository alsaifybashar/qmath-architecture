'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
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
  const [editing, setEditing] = useState<string>();
  // The item itself, so that its panel and a running save stay on the page when the exam date is gone from the list.
  const [planning, setPlanning] = useState<PlannerItem>();
  // The exam date whose plan was closed without a change: its button gets the focus back.
  const [planClosed, setPlanClosed] = useState<string>();
  // Kept here, so that a plan that is opened again still knows what the last one saved.
  const made = useRef<Made>(new Map()).current;
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<string>();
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
    if (gone || !listed || saved.size + removed.size > 0) heading.current?.focus();
    else setPlanClosed(itemId);
    edits.current++;
    const added = [...saved.values()];
    setItems((list) => (Array.isArray(list) ? [...list.filter((i) => !added.some((a) => a.itemId === i.itemId)), ...added].filter((i) => !removed.has(i.itemId)) : list));
    // The planner may have more: a request without an answer, or a change in another tab that the plan found.
    void loadItems();
  }

  async function act<T>(result: Promise<ApiResult<T>>, apply: (body: T) => void, id?: string): Promise<boolean> {
    setPending(id);
    const r = await result;
    setPending(undefined);
    if (r.ok) {
      edits.current++;
      apply(r.body);
      setNotice(undefined);
    } else {
      setNotice(m.failed);
      if (r.status === 404) load();
    }
    return r.ok;
  }

  // Rows move and give way to a form or a plan, so the second click of a double click could hit another button, such as Delete.
  function ignoreSecondClick(event: MouseEvent) {
    if (event.detail < 2 || !(event.target as Element).closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
  }

  if (items === undefined) return <p role="status">{m.loading}</p>;
  if (items === 'signedOut') return <SignInPrompt locale={locale} />;
  if (items === 'failed') return <p className="qm-notice">{m.unavailable}</p>;
  const shown = planning && !items.some((i) => i.itemId === planning.itemId) ? [...items, planning] : items;
  const plan = studyPlanMessages(locale);
  const today = new Date();
  const now = today.toISOString();
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="qm-planner">
      {habits ? <HabitChain habits={habits} locale={locale} m={m} /> : null}
      <section aria-labelledby="qm-items" className="qm-panel qm-planner-panel">
        <div className="qm-planner-head">
          <h2 id="qm-items" ref={heading} tabIndex={-1}>
            {m.itemsHeading}
          </h2>
          {/* The form is below the list on a phone, and beside it on a wide screen. */}
          {items.length === 0 ? null : (
            <a className="qm-button qm-planner-jump" href="#qm-new-item">
              {m.newItem}
            </a>
          )}
        </div>
        <p role="status">{notice}</p>
        {partial ? (
          <p role="status" className="qm-notice">
            {m.partial}
          </p>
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
        <ul className="qm-planner-items" onClickCapture={ignoreSecondClick}>
          {sortItems(shown).map((item) => (
            <li key={item.itemId} data-completed={item.completed}>
              {editing === item.itemId ? (
                <ItemForm
                  m={m}
                  catalog={catalog}
                  item={item}
                  onCancel={() => setEditing(undefined)}
                  onSubmit={({ title, dueAt, reminders, courseId }) =>
                    act(plannerApi.update(item.itemId, { title, dueAt, reminders, ...(courseId === undefined ? {} : { courseId }) }), (next) => {
                      replace(next);
                      setEditing(undefined);
                    })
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
                  <span className="qm-planner-actions">
                    {item.completed ? null : (
                      <>
                        <button
                          type="button"
                          aria-label={`${m.complete}: ${item.title}`}
                          disabled={pending === item.itemId}
                          onClick={() => void act(plannerApi.complete(item.itemId), replace, item.itemId)}
                        >
                          {m.complete}
                        </button>
                        <button type="button" className="qm-planner-quiet" aria-label={`${m.edit}: ${item.title}`} onClick={() => setEditing(item.itemId)}>
                          {m.edit}
                        </button>
                        {item.type === 'examDate' && item.courseId !== undefined && isAhead(item, today) ? (
                          // One plan at a time: two could save sessions for the same days.
                          <button type="button" aria-label={`${plan.open}: ${item.title}`} autoFocus={planClosed === item.itemId} disabled={planning !== undefined} onClick={() => setPlanning(item)}>
                            {plan.open}
                          </button>
                        ) : null}
                      </>
                    )}
                    <button
                      type="button"
                      className="qm-planner-quiet"
                      aria-label={`${m.remove}: ${item.title}`}
                      disabled={pending === item.itemId}
                      onClick={() => void act(plannerApi.remove(item.itemId), () => setItems((list) => (Array.isArray(list) ? list.filter((i) => i.itemId !== item.itemId) : list)), item.itemId)}
                    >
                      {m.remove}
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
      <div className="qm-planner-side">
        <section aria-labelledby="qm-new-item" className="qm-panel qm-planner-panel">
          <h2 id="qm-new-item">{m.newItem}</h2>
          <ItemForm m={m} catalog={catalog} onSubmit={(body) => act(plannerApi.create(body), (created) => setItems((list) => (Array.isArray(list) ? [...list.filter((i) => i.itemId !== created.itemId), created] : list)))} />
        </section>
        <CalendarFeed m={m} locale={locale} />
      </div>
    </div>
  );
}
