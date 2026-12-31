'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from 'react';
import { MathsKeys } from './maths-keys';
import type { ExamMessages } from './messages';
import { MATHS_FIELD } from './reading';
import type { VisualField } from './visual-field';

/** On this device: whether the student chose the visual editor. Without it a formula is typed as text. */
const CHOICE = 'qm:visual-editor';

let state: 'text' | 'loading' | 'failed' | 'ready' = 'text';
let Editor: typeof VisualField | undefined;
let started = false;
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
  const [note, setNote] = useState<'editorRefused' | 'editorPaste'>();
  // Another box of a matrix is tried anew.
  useLayoutEffect(() => () => setNote(undefined), [field]);
  const Field = now === 'ready' && note !== 'editorRefused' ? Editor : undefined;

  /** The field that had the focus last. */
  const focused = useRef<string>(undefined);
  // Only the question whose button was pressed takes the focus and is read aloud.
  const [pressed, setPressed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const waiting = useRef(false);
  useLayoutEffect(() => {
    const at = document.activeElement;
    // The field that the student is in gave way to the editor, or the editor to the field.
    let lost = focused.current === field && at === document.body;
    if (waiting.current && now !== 'loading') {
      waiting.current = false;
      // Safari gives a pressed button no focus: it is on the body then, or on the main element.
      lost ||= now !== 'failed' && at?.contains(button.current) === true;
    }
    if (lost) document.getElementById(field)?.focus();
  }, [field, Field, now]);

  function toggle() {
    waiting.current = true;
    setPressed(true);
    setNote(undefined);
    choose(!Field);
    if (Field) set('text');
    else void load();
  }

  const why = now === 'loading' ? pressed && m.editorLoading : now === 'failed' ? m.editorFailed : now === 'ready' && note && (note === 'editorPaste' || text !== '') && m[note];
  return {
    Field,
    onRefuse: () => {
      waiting.current = false;
      setNote('editorRefused');
    },
    /** For every field that `field` can name. */
    onFocus: ({ currentTarget: { id } }: FocusEvent<HTMLElement>) => void (focused.current = id),
    onPasted: (read: boolean) => setNote(read ? undefined : 'editorPaste'),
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

interface Props {
  id: string;
  text: string;
  onText: (text: string) => void;
  invalid: boolean;
  describedBy: (string | undefined)[];
  m: ExamMessages;
}

/** The field for one formula, with its buttons. */
export function FormulaField({ id, text, onText, invalid, describedBy, m }: Props) {
  const { Field, onRefuse, onPasted, onFocus, why, button } = useVisualEditor(id, text, m);
  return (
    <>
      {Field ? (
        <Field id={id} label={m.answerLabel} {...{ text, onText, invalid, onRefuse, onPasted, onFocus }} />
      ) : (
        <>
          <input
            id={id}
            // No inputMode: the decimal keypad of an iPhone has no minus key.
            {...MATHS_FIELD}
            aria-invalid={invalid}
            aria-describedby={[...describedBy, why].filter(Boolean).join(' ') || undefined}
            value={text}
            onFocus={onFocus}
            onChange={(e) => onText(e.target.value)}
          />
          <MathsKeys field={id} />
        </>
      )}
      {button}
    </>
  );
}
