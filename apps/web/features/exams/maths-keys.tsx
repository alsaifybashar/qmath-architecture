'use client';

import { usePathname } from 'next/navigation';
import { memo, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../../i18n/config';
import './maths-keys.css';

const ROW: Record<Locale, string> = { en: 'Maths symbols', sv: 'Matematiska tecken' };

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

const count = (text: string, sign: string) => text.split(sign).length;

/** What a button writes between `before` and `after`, and how many characters of it stay behind the cursor (-1: it steps over the next one). */
export function insertion(types: string, before: string, selected: string, after: string): { text: string; behind: number } {
  // The bracket that √ closed already: one more would make the formula unreadable.
  if (types === ')' && selected === '' && after.startsWith(')') && count(before + after, '(') === count(before + after, ')')) return { text: '', behind: -1 };
  const brackets = types === '(' || types === ')';
  const text = types === 'sqrt()' ? `sqrt(${selected})` : brackets && selected !== '' ? `(${selected})` : types;
  // The grader reads "x pi", "sin pi" and "pi x", but not "xpi", "sinpi" and "pix"; and "x^2" before 3, .5 or ,2 must not become x^23 or x^2.5.
  const lead = /[a-z]$/i.test(before) && /^[a-z]/.test(text) ? ' ' : '';
  const tail = /[a-z\d]$/.test(text) && /^(?:[a-z\d]|[.,]\d)/i.test(after) ? ' ' : '';
  return { text: lead + text + tail, behind: tail.length + (text === 'sqrt()' ? 1 : 0) };
}

/** Moving between the field and its buttons is not leaving the field: the form shows a note when the student does. */
export function stayInside(e: FocusEvent<HTMLElement>) {
  if (e.currentTarget.contains(e.relatedTarget)) e.stopPropagation();
}

/** Buttons that type into the field with the ID `field`. One Tab stop with arrow keys (the toolbar pattern of ARIA). */
export const MathsKeys = memo(function MathsKeys({ field: id }: { field: string }) {
  const first = usePathname().split('/')[1];
  const locale = isLocale(first) ? first : DEFAULT_LOCALE;
  const [stop, setStop] = useState(0);
  const composing = useRef(false);
  /** Whether the student selected something since coming here. A browser selects the whole text when Tab enters the field. */
  const selecting = useRef(false);
  /** The cursor when the student last left, and the text then. */
  const left = useRef({ at: 0, value: '' });
  useEffect(() => {
    const field = document.getElementById(id) as HTMLInputElement | null;
    if (!field) return;
    const listening = new AbortController();
    const { signal } = listening;
    field.addEventListener('compositionstart', () => (composing.current = true), { signal });
    field.addEventListener('compositionend', () => (composing.current = false), { signal });
    field.addEventListener('pointerdown', () => (selecting.current = true), { signal });
    field.addEventListener(
      'keydown',
      (e) => {
        if (e.shiftKey ? /^(?:Arrow|Home|End|Page)/.test(e.key) : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') selecting.current = true;
      },
      { signal },
    );
    const answer = field.parentElement;
    answer?.addEventListener(
      'focusout',
      (e) => {
        // Another window: the browser brings the focus and the selection back as they were.
        if (e.target === document.activeElement || answer.contains(e.relatedTarget as Node | null)) return;
        const { selectionStart, selectionEnd, value } = field;
        if (selecting.current || selectionStart === selectionEnd) left.current = { at: selectionEnd ?? value.length, value };
        selecting.current = false;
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
    const { value, selectionStart, selectionEnd, maxLength } = field;
    let from = selectionStart ?? value.length;
    let to = selectionEnd ?? from;
    if (from !== to && !selecting.current) {
      from = to = left.current.value === value ? left.current.at : value.length;
      field.setSelectionRange(from, to);
    }
    const { text, behind } = insertion(types, value.slice(0, from), value.slice(from, to), value.slice(to));
    if (value.length - (to - from) + text.length <= maxLength) {
      // Deprecated, but the only way to write that the browser's undo knows. Without it everything works except undo.
      if (text !== '' && !document.execCommand?.('insertText', false, text)) {
        field.setRangeText(text, from, to, 'end');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const cursor = from + text.length - behind;
      field.setSelectionRange(cursor, cursor);
    }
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
    <span role="toolbar" aria-label={ROW[locale]} className="qm-maths-keys" onMouseDown={(e) => e.preventDefault()} onKeyDown={move}>
      {KEYS.map(({ shows, types, [locale]: name }, i) => (
        <button key={types} type="button" aria-label={name} tabIndex={i === stop ? 0 : -1} onFocus={() => setStop(i)} onClick={(e) => press(e, types)}>
          {shows}
        </button>
      ))}
    </span>
  );
});
