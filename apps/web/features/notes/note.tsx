'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { Problem } from '../exams/api';
import { notesHref } from '../lessons/bundles';
import { notesApi, type Note } from './api';
import { clearDrafts, dropDraft, keepDraft, loadDraft, type Draft } from './drafts';
import { problemText, TextEditor } from './editor';
import { me } from '../lessons/save-queue';
import { noteMessages } from './messages';

/** `bookmarked` is undefined when only a draft in this tab is known. */
export type KnownNote = Pick<Note, 'lessonId' | 'text' | 'version'> & { bookmarked: boolean | undefined };
type SetNote = Dispatch<SetStateAction<KnownNote>>;

interface NoteProps {
  locale: Locale;
  owner: string;
  note: KnownNote;
  setNote: SetNote;
  /** Asked before the last thing that the student has in the lesson is removed. */
  mayRemoveLast?: () => boolean;
}

export function BookmarkButton({ locale, owner, note, setNote, mayRemoveLast = () => true, describedBy }: NoteProps & { describedBy: string }) {
  const m = noteMessages(locale);
  const [state, setState] = useState<'idle' | 'saving' | Problem>('idle');
  const { lessonId, bookmarked } = note;
  if (bookmarked === undefined) return null;
  const toggle = async () => {
    if (bookmarked && note.text === '' && !mayRemoveLast()) return;
    setState('saving');
    const got = await notesApi.bookmark(owner, lessonId, !bookmarked);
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
      {typeof state === 'object' && state.status === 401 ? <SignInPrompt locale={locale} message={m.bookmarkSignedOut} /> : null}
      <span role="status">{typeof state === 'object' && state.status !== 401 ? problemText(state, locale, state.status === 404 ? m.bookmarkNoLesson : m.bookmarkFailed) : null}</span>
    </div>
  );
}

/** The form for one note. */
export function NoteEditor({ locale, owner, note, setNote, mayRemoveLast = () => true }: NoteProps) {
  const { lessonId } = note;
  const store = { load: () => loadDraft(owner, lessonId), keep: (draft: Draft) => void keepDraft(owner, lessonId, draft), drop: () => void dropDraft(owner, lessonId), kept: () => loadDraft(owner, lessonId)?.text };
  return (
    <TextEditor
      locale={locale}
      m={noteMessages(locale)}
      saved={note}
      known={note.bookmarked !== undefined}
      drafts={store}
      save={(text, version) => notesApi.save(owner, lessonId, text, version)}
      reload={() => notesApi.get(owner, lessonId)}
      onSaved={({ text, version, bookmarked }) => setNote((n) => ({ ...n, text, version, bookmarked: n.bookmarked ?? bookmarked }))}
      mayEmpty={() => note.bookmarked === true || mayRemoveLast()}
    />
  );
}

function LoadedNote({ locale, owner, loaded }: { locale: Locale; owner: string; loaded: KnownNote }) {
  const [note, setNote] = useState(loaded);
  return (
    <>
      <BookmarkButton locale={locale} owner={owner} note={note} setNote={setNote} describedBy="qm-lesson-note" />
      <NoteEditor locale={locale} owner={owner} note={note} setNote={setNote} />
    </>
  );
}

/**
 * The student's bookmark and note, below the lesson. The page is static and the cookie is HttpOnly, so the student is asked for
 * after the page has been shown; a visitor (401) gets nothing here. A failure stays in this section (CLAUDE.md §2.10).
 */
export function LessonNote({ locale, lessonId }: { locale: Locale; lessonId: string }) {
  const m = noteMessages(locale);
  const [attempt, setAttempt] = useState(0);
  const [owner, setOwner] = useState<string>();
  const [visitor, setVisitor] = useState(false);
  const [loaded, setLoaded] = useState<KnownNote>();
  const [problem, setProblem] = useState<Problem>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const who = await me();
      if (!live) return;
      if (!who.ok || typeof who.body.userId !== 'string') {
        if (who.ok || who.problem.status === 401) return setVisitor(true);
        return setProblem(who.problem);
      }
      const owner = who.body.userId;
      setOwner(owner);
      clearDrafts(owner);
      const got = await notesApi.get(owner, lessonId);
      if (!live) return;
      setProblem(got.ok ? undefined : got.problem);
      if (got.ok) return setLoaded(got.body);
      // The text that waits in this tab is there also when the saved note is not; its version still guards the save.
      const draft = loadDraft(owner, lessonId);
      if (draft) setLoaded({ lessonId, text: '', version: draft.version, bookmarked: undefined });
    })();
    return () => {
      live = false;
    };
  }, [lessonId, attempt]);
  if (visitor) return null;
  return (
    <section className="qm-note" aria-labelledby="qm-lesson-note">
      <h2 ref={heading} id="qm-lesson-note" tabIndex={-1}>{m.lessonHeading}</h2>
      {loaded && owner ? <LoadedNote key={`${owner}:${lessonId}:${attempt}`} locale={locale} owner={owner} loaded={loaded} /> : null}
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
      <p className="qm-back">
        <a href={notesHref(locale)}>{m.pageLink}</a>
      </p>
    </section>
  );
}
