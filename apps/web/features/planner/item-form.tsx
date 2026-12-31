'use client';

import { useId, useState, type FormEvent } from 'react';
import type { Catalog, Loaded } from '../lessons/bundles';
import { hasTopics } from '../readiness/api';
import { fromLocalInput, ITEM_TYPES, toLocalInput, type ItemCreate, type ItemType, type PlannerItem } from './api';
import type { PlannerMessages } from './messages';

type Offset = 'none' | '60' | '1440';

/** Create or edit form; `onSubmit` returns false when the server refused, so the form keeps its values. */
export function ItemForm({ m, catalog, item, said, onSubmit, onCancel }: { m: PlannerMessages; catalog: Loaded<Catalog>; item?: PlannerItem; said?: string | undefined; onSubmit: (body: ItemCreate) => Promise<boolean>; onCancel?: () => void }) {
  const id = useId();
  const first = item?.reminders[0];
  const [type, setType] = useState<ItemType>(item?.type ?? 'task');
  const [title, setTitle] = useState(item?.title ?? '');
  const [due, setDue] = useState(item ? toLocalInput(item.dueAt) : '');
  // Only the student's own choice: the item can get another course while the form is open, when the list loads again.
  const [chosen, setChosen] = useState<string>();
  const known = first && (first.offsetMin === 60 || first.offsetMin === 1440);
  const [offset, setOffset] = useState<Offset>(known ? (String(first.offsetMin) as Offset) : 'none');
  const [email, setEmail] = useState(first?.channels.includes('email') ?? false);
  // Reminders this form cannot show (several, or other offsets) are kept unless the student changes the choice.
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const saved = item?.courseId;
  const courseId = chosen || saved || '';
  // The same courses as on the readiness card, and the saved one.
  const courses = type === 'examDate' && catalog.state === 'ok' ? catalog.data.courses.filter((c) => c.courseId === saved || hasTopics(c)) : [];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const dueAt = fromLocalInput(due);
    if (title.trim() === '' || dueAt === undefined) return setError(m.invalid);
    const reminders = item && !touched ? item.reminders : offset === 'none' ? [] : [{ offsetMin: Number(offset), channels: email ? (['inapp', 'email'] as const).slice() : ['inapp' as const] }];
    setBusy(true);
    const ok = await onSubmit({ type, title: title.trim(), dueAt, reminders, ...(type === 'examDate' && courseId !== '' && courseId !== saved ? { courseId } : {}) });
    setBusy(false);
    setError(ok ? undefined : m.failed);
    if (ok && !item) {
      setTitle('');
      setDue('');
      setChosen(undefined);
    }
  }

  return (
    <form className="qm-planner-form" onSubmit={(e) => void submit(e)} aria-describedby={error ? `${id}-error` : undefined}>
      {item ? null : (
        <label>
          {m.type}
          <select value={type} onChange={(e) => setType(e.target.value as ItemType)}>
            {ITEM_TYPES.map((t) => (
              <option key={t} value={t}>
                {m.types[t]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {m.title}
        <input value={title} maxLength={200} required autoFocus={item !== undefined} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        {m.due}
        <input type="datetime-local" value={due} required onChange={(e) => setDue(e.target.value)} />
      </label>
      {courses.length === 0 ? null : (
        <label>
          {m.course}
          <select value={courseId} onChange={(e) => setChosen(e.target.value === saved ? undefined : e.target.value)}>
            {/* The API cannot clear a saved course, and one that is not listed stays until the student changes it. */}
            {saved === undefined ? <option value="">{m.noCourse}</option> : courses.some((c) => c.courseId === saved) ? null : <option value={saved}>{m.unlistedCourse}</option>}
            {courses.map((c) => (
              <option key={c.courseId} value={c.courseId}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {m.reminder}
        <select
          value={offset}
          onChange={(e) => {
            setOffset(e.target.value as Offset);
            setTouched(true);
          }}
        >
          {(Object.keys(m.reminders) as Offset[]).map((o) => (
            <option key={o} value={o}>
              {m.reminders[o]}
            </option>
          ))}
        </select>
      </label>
      {offset === 'none' ? null : (
        <label>
          <input
            type="checkbox"
            checked={email}
            onChange={(e) => {
              setEmail(e.target.checked);
              setTouched(true);
            }}
          /> {m.byEmail}
        </label>
      )}
      <p className="qm-actions">
        <button type="submit" aria-disabled={busy}>
          {item ? m.save : m.add}
        </button>
        {onCancel ? (
          <button type="button" className="qm-button-quiet" onClick={onCancel}>
            {m.cancel}
          </button>
        ) : (
          <span role="status">{said}</span>
        )}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="qm-planner-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
