'use client';

import { useEffect, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import '../../components/shell/pip-card.css';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { Problem } from '../exams/api';
import { coursesHref, lessonHref } from '../lessons/bundles';
import { BookMarks } from '../library/marks/book-marks';
import { notesApi, type ListedNote } from './api';
import { clearDrafts, loadDraft } from './drafts';
import { noteMessages } from './messages';
import { BookmarkButton, NoteEditor, type KnownNote } from './note';

const headingId = (lessonId: string) => `qm-note-lesson-${lessonId}`;

/**
 * A removed note or bookmark stays in the list until the page loads again, so the student can take it back. Not when it was
 * the last one in a lesson that is not published: the server takes no new one there, so the page asks first.
 */
function Item({ locale, owner, item }: { locale: Locale; owner: string; item: ListedNote }) {
  const m = noteMessages(locale);
  const [note, setNote] = useState<KnownNote>(item);
  const [open] = useState(() => loadDraft(owner, item.lessonId) !== undefined);
  const heading = headingId(item.lessonId);
  const mayRemoveLast = () => item.lessonTitle !== null || window.confirm(m.confirmLast);
  return (
    <li className="qm-card">
      <div>
        <h3 id={heading} tabIndex={-1}>
          {item.lessonTitle === null ? m.noLesson : <a href={lessonHref(locale, item.courseId, item.lessonId)}>{item.lessonTitle}</a>}
        </h3>
        {item.courseTitle === null ? null : <p>{item.courseTitle}</p>}
        {note.text === '' ? null : <p className="qm-note-text">{note.text}</p>}
      </div>
      <div>
        <BookmarkButton locale={locale} owner={owner} note={note} setNote={setNote} mayRemoveLast={mayRemoveLast} describedBy={heading} />
        <details open={open}>
          <summary aria-describedby={heading}>{note.text === '' ? m.write : m.edit}</summary>
          <NoteEditor locale={locale} owner={owner} note={note} setNote={setNote} mayRemoveLast={mayRemoveLast} />
        </details>
      </div>
    </li>
  );
}

function List({ locale, owner }: { locale: Locale; owner: string }) {
  const m = noteMessages(locale);
  const [items, setItems] = useState<ListedNote[]>([]);
  // The cursor of the next page: undefined before the first one, null after the last.
  const [cursor, setCursor] = useState<string | null>();
  const [state, setState] = useState<'loading' | 'idle' | Problem>('loading');
  const [focus, setFocus] = useState<string>();

  const load = async (from: string | undefined, live: () => boolean = () => true) => {
    const got = await notesApi.list(owner, from);
    if (!live()) return;
    if (!got.ok) return setState(got.problem);
    // A note that changed meanwhile has moved to the front, so a later page can hold one that is shown already.
    const known = new Set(items.map((i) => i.lessonId));
    const fresh = got.body.items.filter((i) => !known.has(i.lessonId));
    setItems([...items, ...fresh]);
    setCursor(got.body.nextCursor);
    setState('idle');
    if (from !== undefined) setFocus(fresh[0]?.lessonId);
  };
  useEffect(() => {
    let live = true;
    clearDrafts(owner);
    void load(undefined, () => live);
    return () => {
      live = false;
    };
  }, [owner]);
  // The button can be gone after the last page, so the focus goes to the first new note.
  useEffect(() => {
    if (focus !== undefined) document.getElementById(headingId(focus))?.focus();
  }, [focus]);

  const loadAgain = () => {
    if (state === 'loading') return;
    setState('loading');
    void load(cursor ?? undefined);
  };
  // Below the list, so that a text that is not saved stays on the screen.
  const signedOut = typeof state === 'object' && state.status === 401;
  return (
    <>
      <ul className="qm-columns qm-note-list">
        {items.map((item) => (
          <Item key={item.lessonId} locale={locale} owner={owner} item={item} />
        ))}
      </ul>
      {state === 'idle' && items.length === 0 && cursor === null ? (
        <div className="qm-card qm-pip-card">
          <Pip pose="sleeping" size={96} />
          <p>{m.empty}</p>
          <a className="qm-button" href={coursesHref(locale)}>
            {m.toCourses}
          </a>
        </div>
      ) : null}
      {signedOut ? <SignInPrompt locale={locale} page={items.length === 0} /> : null}
      {typeof state === 'object' && !signedOut ? (
        <div role="alert" className="qm-notice">
          <p>{(state.code === 'MAINTENANCE' ? state.message?.[locale] : undefined) ?? m.loadFailed}</p>
        </div>
      ) : null}
      <p role="status">{state === 'loading' ? m.loading : null}</p>
      {!signedOut && (typeof state === 'object' || typeof cursor === 'string') ? (
        <button type="button" aria-disabled={state === 'loading'} onClick={loadAgain}>
          {typeof state === 'object' ? m.retry : m.more}
        </button>
      ) : null}
    </>
  );
}

/** Notes in lessons, then marks in books. `owner` comes from the session on the server; without one nothing is asked for. */
export function NotesView({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = noteMessages(locale);
  if (owner === undefined) return <SignInPrompt locale={locale} page />;
  return (
    <>
      <p>{m.intro}</p>
      <h2>{m.lessons}</h2>
      <List locale={locale} owner={owner} />
      <BookMarks locale={locale} owner={owner} />
    </>
  );
}
