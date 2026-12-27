'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { Problem } from '../exams/api';
import { notesHref } from '../lessons/bundles';
import { MAX_NOTE_CHARS, notesApi, type Note } from './api';
import { clearDrafts, dropDraft, keepDraft, loadDraft } from './drafts';
import { noteMessages, type NoteMessages } from './messages';

/** `bookmarked` is undefined when only a draft in this tab is known. */
export type KnownNote = Pick<Note, 'lessonId' | 'text' | 'version'> & { bookmarked: boolean | undefined };
type SetNote = Dispatch<SetStateAction<KnownNote>>;
type SaveState = 'idle' | 'saving' | 'saved' | 'removed' | 'tooLong' | Problem;

/** The text of a maintenance answer, else `fallback`. */
const problemText = (p: Problem, locale: Locale, fallback: string) => (p.code === 'MAINTENANCE' ? p.message?.[locale] : undefined) ?? fallback;

export function BookmarkButton({ locale, note, setNote, describedBy }: { locale: Locale; note: KnownNote; setNote: SetNote; describedBy: string }) {
  const m = noteMessages(locale);
  const [state, setState] = useState<'idle' | 'saving' | Problem>('idle');
  const { lessonId, bookmarked } = note;
  if (bookmarked === undefined) return null;
  const toggle = async () => {
    setState('saving');
    const got = await notesApi.bookmark(lessonId, !bookmarked);
    if (got.ok) setNote((n) => ({ ...n, bookmarked: got.body.bookmarked }));
    setState(got.ok ? 'idle' : got.problem);
  };
  return (
    <div className="qm-actions">
      <button type="button" className="qm-bookmark" aria-pressed={bookmarked} aria-describedby={describedBy} aria-disabled={state === 'saving'} onClick={state === 'saving' ? undefined : () => void toggle()}>
        <svg aria-hidden="true" viewBox="0 0 20 20">
          <path d="M5 2.5h10v15l-5-4-5 4z" />
        </svg>
        {m.bookmark}
      </button>
      <span role="status">{typeof state === 'object' ? problemText(state, locale, state.status === 401 ? m.signedOut : m.bookmarkFailed) : null}</span>
    </div>
  );
}

function saveMessage(state: SaveState, text: string, unsaved: boolean, kept: boolean, locale: Locale, m: NoteMessages): string | null {
  if (state === 'saving') return m.saving;
  if (state === 'tooLong') return m.tooLong([...text].length.toLocaleString(locale), MAX_NOTE_CHARS.toLocaleString(locale));
  if (typeof state === 'object') {
    if (state.status === 401) return null;
    const why = state.status === 404 ? m.saveNoLesson : problemText(state, locale, m.saveFailed);
    return kept ? `${why} ${m.kept}` : why;
  }
  return unsaved ? m.unsaved : state === 'idle' ? null : m[state];
}

/** The form for one note. What is typed is kept in this tab until it is saved. */
export function NoteEditor({ locale, owner, note, setNote }: { locale: Locale; owner: string; note: KnownNote; setNote: SetNote }) {
  const m = noteMessages(locale);
  const { lessonId } = note;
  const [start] = useState(() => {
    const draft = loadDraft(owner, lessonId);
    if (draft?.text !== note.text) return draft ?? note;
    dropDraft(owner, lessonId);
    return note;
  });
  const [text, setText] = useState(start.text);
  const [state, setState] = useState<SaveState>('idle');
  const [other, setOther] = useState<Note>();
  // The version that `text` was written on, and the newest text while a request is under way.
  const version = useRef(start.version);
  const newest = useRef(text);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = `qm-note-${lessonId}`;

  const write = (value: string) => {
    newest.current = value;
    setText(value);
    setState((s) => (s === 'saving' ? s : 'idle'));
    if (value === note.text && version.current === note.version) dropDraft(owner, lessonId);
    else keepDraft(owner, lessonId, { text: value, version: version.current });
  };

  const save = async () => {
    const sent = newest.current;
    if ([...sent].length > MAX_NOTE_CHARS) {
      setState('tooLong');
      return;
    }
    setState('saving');
    const got = await notesApi.save(lessonId, sent, version.current);
    if (got.ok) {
      const { text: stored, version: next, bookmarked } = got.body;
      version.current = next;
      setNote((n) => ({ ...n, text: stored, version: next, bookmarked: n.bookmarked ?? bookmarked }));
      // The student may have typed on while the note was being saved.
      if (newest.current === sent) {
        newest.current = stored;
        setText(stored);
        dropDraft(owner, lessonId);
      } else keepDraft(owner, lessonId, { text: newest.current, version: next });
      setState(stored === '' ? 'removed' : 'saved');
      return;
    }
    if (got.problem.status === 409) {
      const now = await notesApi.get(lessonId);
      if (now.ok) setOther(now.body);
      setState(now.ok ? 'idle' : now.problem);
      return;
    }
    setState(got.problem);
  };

  /** The student has seen the other text and chooses. The buttons go away, so the focus moves to the text. */
  const settle = (seen: Note, mine: boolean) => {
    version.current = seen.version;
    setOther(undefined);
    field.current?.focus();
    if (mine) return void save();
    newest.current = seen.text;
    setText(seen.text);
    setNote((n) => ({ ...n, text: seen.text, version: seen.version }));
    dropDraft(owner, lessonId);
  };

  const signedOut = typeof state === 'object' && state.status === 401;
  const kept = typeof state === 'object' && loadDraft(owner, lessonId) !== undefined;
  const inert = state === 'saving' || other !== undefined;
  return (
    <form
      className="qm-note-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!inert) void save();
      }}
    >
      <label htmlFor={id}>{m.label}</label>
      {/* No maxLength: it would cut a pasted text without a word. */}
      <textarea ref={field} id={id} rows={5} autoComplete="off" aria-invalid={state === 'tooLong'} aria-describedby={`${id}-hint ${id}-state`} value={text} onChange={(e) => write(e.target.value)} />
      <p id={`${id}-hint`}>{m.hint}</p>
      {other ? (
        <div role="alert" className="qm-notice">
          <p>{other.text === '' ? m.conflictRemoved : m.conflict}</p>
          {other.text === '' ? null : <p className="qm-note-text">{other.text}</p>}
          <p className="qm-actions">
            <button type="button" onClick={() => settle(other, true)}>
              {m.keepMine}
            </button>
            <button type="button" onClick={() => settle(other, false)}>
              {m.useOther}
            </button>
          </p>
        </div>
      ) : null}
      <div className="qm-actions">
        <button type="submit" aria-disabled={inert}>
          {m.save}
        </button>
        <span role="status" id={`${id}-state`}>
          {saveMessage(state, text, text !== note.text, kept, locale, m)}
        </span>
      </div>
      {signedOut ? <SignInPrompt locale={locale} message={kept ? `${m.signedOut} ${m.kept}` : m.signedOut} /> : null}
    </form>
  );
}

function LoadedNote({ locale, owner, loaded }: { locale: Locale; owner: string; loaded: KnownNote }) {
  const [note, setNote] = useState(loaded);
  return (
    <>
      <BookmarkButton locale={locale} note={note} setNote={setNote} describedBy="qm-lesson-note" />
      <NoteEditor locale={locale} owner={owner} note={note} setNote={setNote} />
    </>
  );
}

/** The student's bookmark and note, below the lesson. It loads after the lesson, and a failure stays in this section (CLAUDE.md §2.10). */
export function LessonNote({ locale, owner, lessonId }: { locale: Locale; owner: string; lessonId: string }) {
  const m = noteMessages(locale);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<KnownNote>();
  const [problem, setProblem] = useState<Problem>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let live = true;
    clearDrafts(owner);
    void notesApi.get(lessonId).then((got) => {
      if (!live) return;
      setProblem(got.ok ? undefined : got.problem);
      if (got.ok) return setLoaded(got.body);
      // The text that waits in this tab is there also when the saved note is not; its version still guards the save.
      const draft = loadDraft(owner, lessonId);
      if (draft) setLoaded({ lessonId, text: '', version: draft.version, bookmarked: undefined });
    });
    return () => {
      live = false;
    };
  }, [owner, lessonId, attempt]);
  return (
    <section className="qm-note" aria-labelledby="qm-lesson-note">
      <h2 ref={heading} id="qm-lesson-note" tabIndex={-1}>{m.pageTitle}</h2>
      {loaded ? <LoadedNote key={attempt} locale={locale} owner={owner} loaded={loaded} /> : null}
      {problem === undefined ? (
        loaded ? null : <p role="status">{m.loading}</p>
      ) : problem.status === 401 ? (
        <SignInPrompt locale={locale} />
      ) : (
        <div role="alert" className="qm-notice">
          <p>{problemText(problem, locale, m.loadFailed)}</p>
          <button
            type="button"
            onClick={() => {
              // This button goes away.
              heading.current?.focus();
              setLoaded(undefined);
              setProblem(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            {m.retry}
          </button>
        </div>
      )}
      <p>
        <a href={notesHref(locale)}>{m.pageLink}</a>
      </p>
    </section>
  );
}
