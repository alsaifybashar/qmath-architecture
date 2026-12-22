'use client';

import { useCallback, useEffect, useState } from 'react';
import { SignInPrompt, loadFailure } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { plannerApi, sortItems, type ApiResult, type Habits, type PlannerItem } from './api';
import { ItemForm } from './item-form';
import { plannerMessages, type PlannerMessages } from './messages';

const CHAIN_DAYS = 28;

function HabitChain({ habits, locale, m }: { habits: Habits; locale: Locale; m: PlannerMessages }) {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <section aria-labelledby="qm-habits">
      <h2 id="qm-habits">{m.habitsHeading}</h2>
      <p>{habits.currentStreak > 0 ? m.streak(habits.currentStreak, habits.longestStreak) : m.noHabits}</p>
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

/** The study planner (FR-PLN-01..04): habit chain and streak, and planner items with create, edit, done and delete. */
export function PlannerView({ locale }: { locale: Locale }) {
  const m = plannerMessages(locale);
  const [items, setItems] = useState<PlannerItem[] | 'signedOut' | 'failed'>();
  const [habits, setHabits] = useState<Habits>();
  const [editing, setEditing] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState<string>();

  const load = useCallback(() => {
    void plannerApi.items().then((r) => setItems(!r.ok ? loadFailure(r.status) : Array.isArray(r.body?.items) ? r.body.items : 'failed'));
    void plannerApi.habits().then((r) => r.ok && setHabits(r.body));
  }, []);
  useEffect(load, [load]);

  function replace(next: PlannerItem) {
    setItems((list) => (Array.isArray(list) ? list.map((i) => (i.itemId === next.itemId ? next : i)) : list));
  }

  async function act<T>(result: Promise<ApiResult<T>>, apply: (body: T) => void, id?: string): Promise<boolean> {
    setPending(id);
    const r = await result;
    setPending(undefined);
    if (r.ok) {
      apply(r.body);
      setNotice(undefined);
    } else {
      setNotice(m.failed);
      if (r.status === 404) load();
    }
    return r.ok;
  }

  if (items === undefined) return <p role="status">{m.loading}</p>;
  if (items === 'signedOut') return <SignInPrompt locale={locale} />;
  if (items === 'failed') return <p className="qm-notice">{m.unavailable}</p>;
  const now = new Date().toISOString();
  const when = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="qm-planner">
      {habits ? <HabitChain habits={habits} locale={locale} m={m} /> : null}
      <section aria-labelledby="qm-items">
        <h2 id="qm-items">{m.itemsHeading}</h2>
        <p role="status">{notice}</p>
        {items.length === 0 ? <p>{m.noItems}</p> : null}
        <ul className="qm-planner-items">
          {sortItems(items).map((item) => (
            <li key={item.itemId} data-completed={item.completed}>
              {editing === item.itemId ? (
                <ItemForm
                  m={m}
                  item={item}
                  onCancel={() => setEditing(undefined)}
                  onSubmit={({ title, dueAt, reminders }) =>
                    act(plannerApi.update(item.itemId, { title, dueAt, reminders }), (next) => {
                      replace(next);
                      setEditing(undefined);
                    })
                  }
                />
              ) : (
                <>
                  <span className="qm-planner-type">{m.types[item.type]}</span>
                  <strong>{item.title}</strong>
                  <time dateTime={item.dueAt}>{when.format(new Date(item.dueAt))}</time>
                  {item.completed ? <span>{m.completed}</span> : item.dueAt < now ? <span className="qm-planner-overdue">{m.overdue}</span> : null}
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
                        <button type="button" aria-label={`${m.edit}: ${item.title}`} onClick={() => setEditing(item.itemId)}>
                          {m.edit}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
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
      <section aria-labelledby="qm-new-item">
        <h2 id="qm-new-item">{m.newItem}</h2>
        <ItemForm m={m} onSubmit={(body) => act(plannerApi.create(body), (created) => setItems((list) => (Array.isArray(list) ? [...list, created] : list)))} />
      </section>
    </div>
  );
}
