'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from 'react';
import { readingOf } from './answers';
import { MathsKeys } from './maths-keys';
import type { ExamMessages } from './messages';
import { MATHS_FIELD, unreadablePart } from './reading';
import type { VisualField } from './visual-field';

/** On this device: whether the student chose the visual editor. Without it a formula is typed as text. */
const CHOICE = 'qm:visual-editor';

let state: 'text' | 'loading' | 'failed' | 'ready' = 'text';
let Editor: typeof VisualField | undefined;
let started = false;
/** The formula field that had the focus last, since a button of an editor was pressed. */
let focused: string | undefined;
const listeners = new Set<() => void>();

function set(next: typeof state) {
  state = next;
  for (const listener of listeners) listener();
}

/** Keeps the choice, when the browser lets us. */
function choose(visual: boolean) {
  started = true;
  try {
    if (visual) localStorage.setItem(CHOICE, '1');
    else localStorage.removeItem(CHOICE);
  } catch {
    /* storage is blocked: the choice is for this page */
  }
}

/** The only place that loads the library, a chunk of its own. A second try asks for it again. */
async function load() {
  set(Editor ? 'ready' : 'loading');
  if (Editor) return;
  // Only for the browser: MathLive has no version for the server, and the build stops when it looks for one.
  const loaded = typeof window === 'undefined' ? undefined : await import('./visual-field').catch(() => undefined);
  Editor = loaded?.VisualField;
  // The student can have gone back to text meanwhile.
  if (state === 'loading') set(Editor ? 'ready' : 'failed');
}

/** For the first formula on a page: the editor, when the student chose it before. */
function start() {
  if (started) return;
  started = true;
  try {
    if (localStorage.getItem(CHOICE) !== null) void load();
  } catch {
    /* storage is blocked: text */
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

type EditorMessages = Pick<ExamMessages, 'openEditor' | 'closeEditor' | 'editorHint' | 'editorLoading' | 'editorFailed' | 'editorRefused' | 'editorPaste'>;

/**
 * How the field with the ID `field` is written: with `Field`, or without it as text. `button` changes that for every formula on the
 * page. A field whose text the editor cannot show stays a text field, and `why` says so.
 */
export function useVisualEditor(field: string, text: string, m: EditorMessages) {
  const now = useSyncExternalStore(subscribe, () => state, () => 'text' as const);
  useEffect(start, []);
  const [note, setNote] = useState<{ kind: 'editorRefused' | 'editorPaste' | 'typing'; field: string; text: string }>();
  // It is about that text in that field. Another one is tried anew.
  const kind = note?.field === field && note.text === text ? note.kind : undefined;
  const Field = now === 'ready' && kind !== 'editorRefused' && kind !== 'typing' ? Editor : undefined;

  // Only the question whose button was pressed takes the focus, unless the student went on to another field, and is read aloud.
  const [pressed, setPressed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const waiting = useRef(false);
  useLayoutEffect(() => {
    const at = document.activeElement;
    // The field that the student is in gave way to the editor, or the editor to the field.
    let lost = focused === field && at === document.body;
    if (waiting.current && now !== 'loading') {
      waiting.current = false;
      // Safari gives a pressed button no focus: it is on the body then, or on the main element.
      lost ||= focused === undefined && now !== 'failed' && at?.contains(button.current) === true;
    }
    if (lost) document.getElementById(field)?.focus();
  }, [field, Field, now]);
  // The field with this ID on the next page has not had the focus.
  useEffect(
    () => () => {
      if (focused === field) focused = undefined;
    },
    [field],
  );

  function toggle() {
    waiting.current = true;
    focused = undefined;
    setPressed(true);
    setNote(undefined);
    choose(!Field);
    if (Field) set('text');
    else void load();
  }

  const why = now === 'loading' ? pressed && m.editorLoading : now === 'failed' ? m.editorFailed : now === 'ready' && kind && kind !== 'typing' && (kind === 'editorPaste' || text !== '') && m[kind];
  return {
    Field,
    onRefuse: () => {
      waiting.current = false;
      setNote({ kind: 'editorRefused', field, text });
    },
    /** For every field that `field` can name. */
    onFocus: ({ currentTarget: { id } }: FocusEvent<HTMLElement>) => void (focused = id),
    onPasteRefused: () => setNote({ kind: 'editorPaste', field, text }),
    /** After a refusal the student goes on in the text field, and the editor does not take it from them. */
    onTyped: (typed: string) => kind && setNote({ kind: 'typing', field, text: typed }),
    /** The ID of the reason, for the text field that it is about. */
    why: why && !Field ? `${field}-editor` : undefined,
    button: (
      <span className="qm-editor-switch">
        <button ref={button} type="button" className="qm-button-quiet" onClick={toggle}>
          {Field ? m.closeEditor : m.openEditor}
        </button>
        <span id={`${field}-editor`} className="qm-exam-help">
          <span role="status">{pressed ? why : null}</span>
          {why ? !pressed && why : Field && m.editorHint}
        </span>
      </span>
    ),
  };
}

/** For the editor, as one text: how to use it, what is wrong, and how the formula is read. */
export const describe = (m: ExamMessages, text: string, fault: string | undefined) => {
  const reading = readingOf(text);
  const unreadable = unreadablePart(text);
  return [m.editorHint, fault, reading && 'latex' in reading ? m.readAs(text) : unreadable && m.cannotRead(unreadable.part, unreadable.hint)].filter(Boolean).join(' ');
};

interface Props {
  id: string;
  text: string;
  onText: (text: string) => void;
  invalid: boolean;
  /** The ID and the text of what is wrong with the answer. */
  error: string | undefined;
  fault: string | undefined;
  /** In an exam Enter does not hand it in. */
  exam: boolean;
  m: ExamMessages;
}

/** The field for one formula, with its buttons. */
export function FormulaField({ id, text, onText, invalid, error, fault, exam, m }: Props) {
  const { Field, onRefuse, onPasteRefused, onTyped, onFocus, why, button } = useVisualEditor(id, text, m);
  return (
    <>
      {Field ? (
        <Field id={id} label={m.answerLabel} description={describe(m, text, fault)} onLeave={() => exam} {...{ text, onText, invalid, onRefuse, onPasteRefused, onFocus }} />
      ) : (
        <>
          <span id={`${id}-help`} className="qm-exam-help">
            {m.typing.symbolic}
          </span>
          <input
            id={id}
            // No inputMode: the decimal keypad of an iPhone has no minus key.
            {...MATHS_FIELD}
            aria-invalid={invalid}
            aria-describedby={[`${id}-help`, error, why].filter(Boolean).join(' ')}
            value={text}
            onFocus={onFocus}
            onChange={(e) => {
              onTyped(e.target.value);
              onText(e.target.value);
            }}
          />
          <MathsKeys field={id} />
        </>
      )}
      {button}
    </>
  );
}
