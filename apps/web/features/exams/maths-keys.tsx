'use client';

import { usePathname } from 'next/navigation';
import { memo, useEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../../i18n/config';
import './maths-keys.css';

const ROW: Record<Locale, string> = { en: 'Maths symbols', sv: 'Matematiska tecken' };
const FOR: Record<Locale, string> = { en: 'for', sv: 'för' };

/** `types`: only what the grader reads (typed-maths.ts). The same for every question, so that it gives no hint. */
const KEYS: readonly ({ shows: string; types: string } & Record<Locale, string>)[] = [
  { shows: 'x²', types: '^2', en: 'Squared', sv: 'Upphöjt till 2' },
  { shows: 'xⁿ', types: '^', en: 'To the power of', sv: 'Upphöjt till' },
  { shows: '√', types: 'sqrt()', en: 'Square root', sv: 'Kvadratroten ur' },
  { shows: '/', types: '/', en: 'Divided by', sv: 'Delat med' },
  { shows: '*', types: '*', en: 'Times', sv: 'Gånger' },
  { shows: '(', types: '(', en: 'Left bracket', sv: 'Vänsterparentes' },
  { shows: ')', types: ')', en: 'Right bracket', sv: 'Högerparentes' },
  { shows: 'π', types: 'pi', en: 'Pi', sv: 'Pi' },
];

/** What a button writes between `before` and `after`, and how many characters of it stay behind the cursor (below 0: it steps over them). */
export function insertion(types: string, before: string, selected: string, after: string): { text: string; behind: number } {
  // The bracket that √ closed already: one more would make the formula unreadable.
  const next = /^\s*\)/.exec(after);
  if (types === ')' && selected === '' && next) {
    let open = before.split('(').length - before.split(')').length;
    for (const sign of after) if (open > 0) open += sign === '(' ? 1 : sign === ')' ? -1 : 0;
    if (open <= 0) return { text: '', behind: -next[0].length };
  }
  const brackets = types === '(' || types === ')';
  const text = types === 'sqrt()' ? `sqrt(${selected})` : brackets && selected !== '' ? `(${selected})` : types;
  // The grader reads "x pi", "sin pi" and "pi x", but not "xpi", "sinpi" and "pix"; and "x^2" before 3, .5 or ,2 must not become x^23 or x^2.5.
  const lead = /[a-z]$/i.test(before) && /^[a-z]/.test(text) ? ' ' : '';
  const tail = /[a-z\d]$/.test(text) && /^(?:[a-z\d]|[.,]\d)/i.test(after) ? ' ' : '';
  return { text: lead + text + tail, behind: tail.length + (text === 'sqrt()' ? 1 : 0) };
}

/** Moving between the field and its buttons is not leaving the field: the form shows a note when the student does. */
export function stayInside(e: ReactFocusEvent<HTMLElement>) {
  if (e.currentTarget.contains(e.relatedTarget)) e.stopPropagation();
}

/** Buttons that type into the field with the ID `field`, which is one box of a matrix when it has the name `box`. One Tab stop with arrow keys (the toolbar pattern of ARIA). */
export const MathsKeys = memo(function MathsKeys({ field: id, box }: { field: string; box?: string }) {
  const first = usePathname().split('/')[1];
  const locale = isLocale(first) ? first : DEFAULT_LOCALE;
  const [stop, setStop] = useState(0);
  const composing = useRef(false);
  /** Whether a selection is the student's own. A browser selects the whole text when Tab enters the field. */
  const own = useRef(false);
  /** The cursor when the student last left, and the text then. */
  const left = useRef({ at: 0, value: '' });
  useEffect(() => {
    const field = document.getElementById(id) as HTMLInputElement | null;
    if (!field) return;
    // A matrix has a field for each box, and what is known is of the one before.
    own.current = false;
    left.current = { at: 0, value: '' };
    const listening = new AbortController();
    const { signal } = listening;
    field.addEventListener('compositionstart', () => (composing.current = true), { signal });
    field.addEventListener('compositionend', () => (composing.current = false), { signal });
    // Whoever selects all of it by hand has a cursor or a part of it first, seen at the next event. Not so with Ctrl+A.
    const look = () => {
      if (document.activeElement === field && (field.selectionEnd ?? 0) - (field.selectionStart ?? 0) < field.value.length) own.current = true;
    };
    document.addEventListener('selectionchange', look, { signal });
    for (const event of ['keydown', 'pointermove', 'pointerup']) field.addEventListener(event, look, { signal });
    field.addEventListener('keydown', (e) => (own.current ||= (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a'), { signal });
    // A typed ")" steps over the bracket that √ closed already, as the button does.
    field.addEventListener(
      'beforeinput',
      (e) => {
        const { selectionStart: at, selectionEnd, value } = field;
        if (e.data !== ')' || e.inputType !== 'insertText' || e.isComposing || at === null || at !== selectionEnd) return;
        const { text, behind } = insertion(')', value.slice(0, at), '', value.slice(at));
        if (text !== '') return;
        e.preventDefault();
        field.setSelectionRange(at - behind, at - behind);
      },
      { signal },
    );
    // Undo brings back the selection of the browser too.
    field.addEventListener('input', (e) => (own.current &&= !(e as InputEvent).inputType?.startsWith('history')), { signal });
    const answer = field.closest<HTMLElement>('.qm-exam-answer');
    const outside = (e: FocusEvent) => !answer?.contains(e.relatedTarget as Node | null);
    let otherWindow = false;
    answer?.addEventListener(
      'focusin',
      (e) => {
        // From another window the selection comes back as it was.
        if (outside(e) && !otherWindow) own.current = false;
        otherWindow = false;
      },
      { signal },
    );
    document.addEventListener('focusin', (e) => (otherWindow &&= answer?.contains(e.target as Node) ?? false), { signal });
    answer?.addEventListener(
      'focusout',
      (e) => {
        otherWindow = e.target === document.activeElement;
        const { selectionStart, selectionEnd, value } = field;
        if (outside(e) && (own.current || selectionStart === selectionEnd)) left.current = { at: selectionEnd ?? value.length, value };
      },
      { signal },
    );
    return () => listening.abort();
  }, [id]);

  function press({ currentTarget: button }: MouseEvent<HTMLButtonElement>, types: string) {
    const field = document.getElementById(id) as HTMLInputElement;
    // Only the keyboard gives a button the focus (onMouseDown).
    const byKeyboard = document.activeElement === button;
    // Leaving the field ends the composition, so the browser keeps a waiting ^ and does not write over the insertion later.
    if (composing.current) button.focus({ preventScroll: true });
    field.focus({ preventScroll: true });
    const { value, selectionStart, selectionEnd } = field;
    let from = selectionStart ?? value.length;
    let to = selectionEnd ?? from;
    if (from !== to && !own.current) {
      from = to = left.current.value === value ? left.current.at : value.length;
      field.setSelectionRange(from, to);
    }
    const { text, behind } = insertion(types, value.slice(0, from), value.slice(from, to), value.slice(to));
    // Deprecated, but the only way to write that the browser's undo knows. Without it everything works except undo.
    if (text !== '' && !document.execCommand?.('insertText', false, text)) {
      field.setRangeText(text, from, to, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const cursor = from + text.length - behind;
    field.setSelectionRange(cursor, cursor);
    if (byKeyboard) button.focus({ preventScroll: true });
  }

  function move(e: KeyboardEvent<HTMLElement>) {
    // Alt and an arrow is the browser's Back.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Tab' && e.shiftKey) {
      // The browser would select the whole formula, and the next key would replace it.
      e.preventDefault();
      document.getElementById(id)?.focus();
    }
    const to = { ArrowRight: stop + 1, ArrowLeft: stop - 1, Home: 0, End: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    (e.currentTarget.children[(to + KEYS.length) % KEYS.length] as HTMLElement).focus();
  }

  return (
    // A press must not take the focus from the field, or a phone closes its keyboard. Spans, because the row stands in a paragraph.
    <span role="toolbar" aria-label={box === undefined ? ROW[locale] : `${ROW[locale]}, ${FOR[locale]} ${box.toLowerCase()}`} className="qm-maths-keys" onMouseDown={(e) => e.preventDefault()} onKeyDown={move}>
      {KEYS.map(({ shows, types, [locale]: name }, i) => (
        <button key={types} type="button" aria-label={name} tabIndex={i === stop ? 0 : -1} onFocus={() => setStop(i)} onClick={(e) => press(e, types)}>
          {shows}
        </button>
      ))}
    </span>
  );
});
