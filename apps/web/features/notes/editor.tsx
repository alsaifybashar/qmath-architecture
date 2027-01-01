'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import type { ApiResult, Problem } from '../exams/api';
import { MAX_NOTE_CHARS } from './api';
import type { Draft } from './drafts';
import type { EditorMessages } from './messages';

type SaveState = 'idle' | 'saving' | 'saved' | 'removed' | 'tooLong' | Problem;

/** The text of a maintenance answer or a limit, else `fallback`. */
export const problemText = (p: Problem, locale: Locale, fallback: string) => (p.code === 'MAINTENANCE' || p.extra?.['limit'] !== undefined ? p.message?.[locale] : undefined) ?? fallback;

/** `kept` is undefined when there is nothing to keep. */
function saveMessage(state: SaveState, text: string, kept: boolean | undefined, locale: Locale, m: EditorMessages): string | null {
  if (state === 'saving') return m.saving;
  const warned = (message: string) => (kept === false ? `${message} ${m.notKept}` : message);
  if (state === 'tooLong') return warned(m.tooLong([...text].length.toLocaleString(locale), MAX_NOTE_CHARS.toLocaleString(locale)));
  if (typeof state === 'object') {
    if (state.status === 401) return null;
    const why = state.status === 404 ? m.saveGone : problemText(state, locale, m.saveFailed);
    return kept ? `${why} ${m.kept}` : warned(why);
  }
  return kept !== undefined ? warned(m.unsaved) : state === 'idle' ? null : m[state];
}

/** Where a text that is not saved waits. */
export interface DraftStore {
  load: () => Draft | undefined;
  keep: (draft: Draft) => void;
  drop: () => void;
  /** The text that a reload of the page brings back. */
  kept: () => string | undefined;
}

interface TextEditorProps<T extends Draft> {
  locale: Locale;
  m: EditorMessages;
  /** The text on the server. `known` is false when it could not be loaded: then nothing shows that a text is saved, not even an empty one, which removes it. */
  saved: Draft;
  known?: boolean;
  drafts: DraftStore;
  save: (text: string, version: string | null) => Promise<ApiResult<T>>;
  /** Reads the text on the server again, after a `409`. */
  reload: () => Promise<ApiResult<T>>;
  /** `done` is false when the student has typed on meanwhile. */
  onSaved: (now: T, done: boolean) => void;
  /** Asked before an empty text is saved. */
  mayEmpty?: () => boolean;
  rows?: number;
  autoFocus?: boolean;
  /** Buttons beside "Save". */
  children?: ReactNode;
}

/** A form for one text of the student. What is typed is kept in this tab until it is saved. */
export function TextEditor<T extends Draft>({ locale, m, saved, known = true, drafts, save: send, reload, onSaved, mayEmpty = () => true, rows = 5, autoFocus = false, children }: TextEditorProps<T>) {
  const isSaved = (value: string) => known && value === saved.text;
  const [start] = useState(() => {
    const draft = drafts.load();
    if (!draft || !isSaved(draft.text)) return draft ?? saved;
    drafts.drop();
    return saved;
  });
  const [text, setText] = useState(start.text);
  const [state, setState] = useState<SaveState>('idle');
  const [other, setOther] = useState<T>();
  // The version that `text` was written on, and the newest text while a request is under way.
  const version = useRef(start.version);
  const newest = useRef(text);
  const field = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  // In the press itself: a phone opens its keyboard only then.
  useLayoutEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);
  const unsaved = !isSaved(text);
  // The stored draft can be an older text: the storage may be full or blocked.
  const kept = unsaved ? drafts.kept() === text : undefined;
  useEffect(() => {
    if (kept !== false) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [kept]);
  const id = useId();

  const write = (value: string) => {
    newest.current = value;
    setText(value);
    setState((s) => (s === 'saving' ? s : 'idle'));
    if (isSaved(value) && version.current === saved.version) drafts.drop();
    else drafts.keep({ text: value, version: version.current });
  };

  const save = async () => {
    const sent = newest.current;
    if ([...sent].length > MAX_NOTE_CHARS) {
      setState('tooLong');
      return;
    }
    if (sent.trim() === '' && saved.text !== '' && !mayEmpty()) return;
    setState('saving');
    const was = version.current;
    const got = await send(sent, was);
    if (got.ok) {
      const { text: stored, version: next } = got.body;
      version.current = next;
      const done = newest.current === sent;
      // After "Try again" another form has the draft, and perhaps a newer text in it.
      const mine = mounted.current || drafts.load()?.text === newest.current;
      // The student may have typed on while the text was being saved.
      if (done) {
        newest.current = stored;
        setText(stored);
        if (mine) drafts.drop();
      } else if (mine) drafts.keep({ text: newest.current, version: next });
      setState(stored === '' ? (was === null ? 'idle' : 'removed') : 'saved');
      if (mounted.current) onSaved(got.body, done);
      return;
    }
    if (got.problem.status === 409 && got.problem.extra?.['limit'] === undefined) {
      const now = await reload();
      if (now.ok) setOther(now.body);
      setState(now.ok ? 'idle' : now.problem);
      return;
    }
    setState(got.problem);
  };

  /** The student has seen the other text and chooses. The buttons go away, so the focus moves to the text. */
  const settle = (seen: T, mine: boolean) => {
    version.current = seen.version;
    setOther(undefined);
    field.current?.focus();
    if (mine) return void save();
    newest.current = seen.text;
    setText(seen.text);
    drafts.drop();
    onSaved(seen, false);
  };

  const signedOut = typeof state === 'object' && state.status === 401;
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
      <textarea ref={field} id={id} rows={rows} autoComplete="off" aria-invalid={state === 'tooLong'} aria-describedby={`${m.hint ? `${id}-hint ` : ''}${id}-state`} value={text} onChange={(e) => write(e.target.value)} />
      {m.hint ? <p id={`${id}-hint`}>{m.hint}</p> : null}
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
        {children}
        <span role="status" id={`${id}-state`}>
          {saveMessage(state, text, kept, locale, m)}
        </span>
      </div>
      {signedOut ? <SignInPrompt locale={locale} message={kept === undefined ? m.signedOut : `${m.signedOut} ${kept ? m.kept : m.notKept}`} /> : null}
    </form>
  );
}
