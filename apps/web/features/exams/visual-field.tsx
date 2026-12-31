'use client';

import { MathfieldElement, type VirtualKeyboardKeycap, type VirtualKeyboardLayout } from 'mathlive';
import { useEffect, useLayoutEffect, useRef, type DetailedHTMLProps, type FocusEventHandler, type HTMLAttributes } from 'react';
import { flushSync } from 'react-dom';
import { latexOf, shows, textOf } from './visual-latex';
import './visual-field.css';

// The formulas take the fonts of katex.min.css, which every page with a formula has. Nothing is asked of another site.
MathfieldElement.fontsDirectory = null;
MathfieldElement.soundsDirectory = null;
MathfieldElement.keypressSound = null;
MathfieldElement.plonkSound = null;
MathfieldElement.speakHook = () => undefined;

/** Names that turn into a function while they are typed. MathLive's own list makes "log(" a subscript, "xx" a × and "dx" a differential. */
const NAMES = ['sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'lg', 'log', 'exp', 'pi'];
const SHORTCUTS = { ...Object.fromEntries(NAMES.map((name) => [name, `\\${name}`])), asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan', sqrt: '\\sqrt{#?}', abs: '\\left|#?\\right|' };

const key = (latex: string, label?: string) => ({ latex, class: 'hide-shift', ...(label !== undefined && { label }) });
const call = (name: string) => ({ ...key(`\\${name}\\left(#0\\right)`, name), width: 1.5 as const });
/** Not MathLive's own keys: a long press on those opens signs that the grader cannot read. */
const press = (sign: string) => ({ key: sign, label: sign, class: 'hide-shift' });

const WORDS = {
  en: { comma: '.', toggle: 'Show or hide the keyboard', fraction: 'Fraction', power: 'To the power of', root: 'Square root', size: 'Absolute value |x|', left: 'Left', right: 'Right', back: 'Delete' },
  sv: { comma: ',', toggle: 'Visa eller dölj tangentbordet', fraction: 'Bråk', power: 'Upphöjt till', root: 'Kvadratroten ur', size: 'Absolutbelopp |x|', left: 'Vänster', right: 'Höger', back: 'Radera' },
};

/** Only what the grader reads. The point is beside ln, where a decimal comma is unclear. The arrows are on each page: they lead out of a fraction or a power. A tooltip is only the name for a screen reader. */
function layouts(w: (typeof WORDS)['en']): VirtualKeyboardLayout[] {
  const [left, right, back] = [{ label: '[left]', tooltip: w.left }, { label: '[right]', tooltip: w.right }, { label: '[backspace]', tooltip: w.back }];
  const page = (label: string, rows: (string | Partial<VirtualKeyboardKeycap>)[][]) => ({ label, displayEditToolbar: false, rows });
  return [
    page('123', [
      [key('x'), key('y'), key('7'), key('8'), key('9'), { ...key('\\frac{#@}{#0}', '÷'), tooltip: w.fraction }, back],
      [key('e'), key('\\pi', 'π'), key('4'), key('5'), key('6'), key('\\cdot', '×'), { ...key('#@^{#0}'), tooltip: w.power }],
      [press('('), press(')'), key('1'), key('2'), key('3'), key('-', '−'), { ...key('\\sqrt{#0}', '√'), tooltip: w.root }],
      [left, right, key('0'), press(w.comma), key('C'), key('+'), { ...key('\\left|#0\\right|', '|x|'), tooltip: w.size }],
    ]),
    page('sin', [['sin', 'cos', 'tan', 'cot'].map(call), ['arcsin', 'arccos', 'arctan', 'ln'].map(call), ['sinh', 'cosh', 'tanh', 'lg'].map(call), [left, right, key('x'), press('.'), back]]),
    page('abc', [...['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((row) => [...row].map((letter) => key(letter))), [left, right, ...[...'ABCDK'].map((letter) => key(letter)), back]]),
  ];
}

const keyboard = window.mathVirtualKeyboard;
const locale = () => (document.documentElement.lang === 'sv' ? 'sv' : 'en');

/** What MathLive says itself, in the language of the page. */
function speakAsPage() {
  if (keyboard.layouts.length === 3 && MathfieldElement.locale === locale()) return;
  const w = WORDS[locale()];
  MathfieldElement.strings = { [locale()]: { 'tooltip.toggle virtual keyboard': w.toggle } };
  MathfieldElement.locale = locale();
  MathfieldElement.decimalSeparator = w.comma as ',' | '.';
  keyboard.layouts = layouts(w);
}

const AROUND = '.qm-exercise form, .qm-exam-questions section';

/** Scrolls the field in use clear of the keyboard, with "Check answer" and the preview where there is room. */
function reveal() {
  const field = document.activeElement;
  if (!(field instanceof MathfieldElement) || !keyboard.visible) return;
  field.closest(AROUND)?.scrollIntoView({ block: 'nearest' });
  field.scrollIntoView({ block: 'nearest' });
}

keyboard.addEventListener('geometrychange', () => {
  // A name needs a role.
  document.querySelectorAll('.ML__keyboard :is(.MLK__keycap, .action)').forEach((each) => each.setAttribute('role', 'button'));
  const { height } = keyboard.boundingRect;
  document.documentElement.style.scrollPaddingBottom = height > 0 ? `${height + 16}px` : '';
  reveal();
});

/** The student hid the keyboard and is still in a field. MathLive opens it again 300 ms after each focus, also after the one that its own button causes. */
let hidden = false;
keyboard.addEventListener('before-virtual-keyboard-toggle', (e) => {
  if (hidden && (e as CustomEvent<{ visible: boolean }>).detail.visible) e.preventDefault();
});
// A box of a matrix is a plain input until it has the focus.
document.addEventListener(
  'pointerdown',
  ({ pointerType, target }) => {
    if (pointerType !== 'mouse' && (target as Element).closest('.qm-exam-grid input')) hidden = false;
  },
  { capture: true },
);
const inField = () => document.activeElement instanceof MathfieldElement;

/** What the editor showed for a draft when it was left, to show it again: also a formula that is not finished, or that cannot be read. */
const left = new Map<string, string>();

/** While Enter in a matrix or Tab moves the focus: what stands in the field is selected then, as in a text field. */
let arriving = false;
document.addEventListener(
  'keydown',
  ({ key, target }) => {
    if (key !== 'Tab' && !(key === 'Enter' && (target as Element).closest('.qm-exam-grid'))) return;
    arriving = true;
    setTimeout(() => (arriving = false));
  },
  { capture: true },
);

type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
const ARROWS: Record<string, Arrow> = { backward: 'ArrowLeft', forward: 'ArrowRight', upward: 'ArrowUp', downward: 'ArrowDown' };

interface Props {
  id: string;
  /** Its name for a screen reader. */
  label: string;
  /** The draft: the same text as in the text field. */
  text: string;
  onText: (text: string) => void;
  invalid: boolean;
  /** What a screen reader hears after the name: the help, the fault and the reading. An ID does not reach into the editor. */
  description: string;
  /** It cannot show the draft. */
  onRefuse: () => void;
  /** What was pasted cannot be read. */
  onPasteRefused: () => void;
  onFocus: FocusEventHandler<HTMLElement>;
  /** Enter, or an arrow key at the edge of the formula. When it is false, Enter does what it does in a text field. */
  onLeave?: (key: 'Enter' | Arrow) => boolean;
}

/** One formula in MathLive. What it shows goes out as the text that a student would have typed. */
export function VisualField({ id, label, text, onText, invalid, description, onRefuse, onPasteRefused, onFocus, onLeave }: Props) {
  const host = useRef<MathfieldElement>(null);
  /** The draft that is on screen. Any other one comes from outside: a stored answer, or an emptied field. */
  const own = useRef<string>(undefined);
  /** And its LaTeX. While that is the same, the student has typed nothing, and the draft stays as it was written. */
  const drawn = useRef<string>(undefined);

  // The listeners stay, and what they call is of the last render.
  const calls = useRef({ onText, onPasteRefused, onLeave });
  useLayoutEffect(() => void (calls.current = { onText, onPasteRefused, onLeave }));

  useLayoutEffect(() => {
    const field = host.current as MathfieldElement;
    speakAsPage();
    field.inlineShortcuts = SHORTCUTS;
    // Else x^10 is x¹0.
    field.smartSuperscript = false;
    // Tab is the browser's. The key for LaTeX mode is | on some keyboards.
    field.keybindings = field.keybindings.filter(({ key, ifMode, command }) => !/\[(?:Tab|Escape)\]/.test(key) && ifMode !== 'latex' && command[0] !== 'switchMode');
    field.menuItems = [];
    // MathLive's own waits 60 ms, and what is typed meanwhile is lost.
    field.focus = () => HTMLElement.prototype.focus.call(field);
    // Copied as the text of the draft, which both fields read.
    field.onExport = (_, latex) => textOf(latex);
    field.popoverPolicy = 'off';
    field.environmentPopoverPolicy = 'off';
    // Its own name is in English.
    const toggle = field.shadowRoot?.querySelector('[part=virtual-keyboard-toggle]');
    toggle?.setAttribute('aria-label', WORDS[locale()].toggle);
    // An editor that loads after the time is up.
    field.disabled = field.matches('fieldset:disabled *');
    const listening = new AbortController();
    const { signal } = listening;
    const tell = () => {
      if (field.value === drawn.current) return;
      drawn.current = field.value;
      own.current = textOf(field.value);
      calls.current.onText(own.current);
    };
    const leave = (to: 'Enter' | Arrow) => {
      flushSync(tell);
      // As the browser does for Enter in a text field.
      if (!calls.current.onLeave?.(to) && to === 'Enter') field.closest('form')?.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
    };
    // A space leads out of a fraction, a root or a power. MathLive leaves a bracket too, and 2(x + 1) is 2(x)+1) then.
    const stepOut = () => {
      const at = field.position;
      field.executeCommand('moveAfterParent');
      if (/\\right[)|]$/.test(field.getValue(0, field.position))) field.position = at;
    };
    field.addEventListener('mode-change', (e) => e.preventDefault(), { signal });
    field.addEventListener('input', tell, { signal });
    // MathLive's event comes a moment after the key, which is too late when the student has left by then.
    field.addEventListener('focusout', tell, { signal });
    // MathLive moves the focus out and back at once.
    field.addEventListener('focusout', () => void setTimeout(() => (hidden &&= inField())), { signal });
    // Before MathLive sees it: its button shows or hides, and a finger in the field shows.
    field.addEventListener(
      'pointerdown',
      (e) => {
        if (toggle && e.composedPath().includes(toggle)) hidden = keyboard.visible;
        else if (hidden && e.pointerType !== 'mouse') {
          hidden = false;
          keyboard.show({ animate: true });
        }
      },
      { signal, capture: true },
    );
    field.addEventListener('focus', () => (arriving && field.select(), reveal()), { signal });
    // It speaks English only. Our own words are in the description and beside the field.
    field.addEventListener('announce', (e) => e.preventDefault(), { signal });
    // Else MathLive goes to the next field of the page.
    field.addEventListener('move-out', (e) => (e.preventDefault(), leave(ARROWS[e.detail.direction] as Arrow)), { signal });
    // Before MathLive sees them.
    field.addEventListener(
      'keydown',
      (e) => {
        // MathLive's keys for its button.
        if (e.code === 'Space' && e.altKey && e.shiftKey) hidden = keyboard.visible;
        const space = e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
        if (e.key !== 'Enter' && !space) return;
        e.preventDefault();
        e.stopPropagation();
        if (space) stepOut();
        else if (!e.repeat) leave('Enter');
      },
      { signal, capture: true },
    );
    // MathLive reads ln(x)/x as ln(x/x).
    field.addEventListener(
      'paste',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const latex = latexOf(e.clipboardData?.getData('text/plain') ?? '');
        if (latex) field.insert(latex, { format: 'latex', focus: true });
        else if (latex === undefined) calls.current.onPasteRefused();
      },
      { signal, capture: true },
    );
    // The preview grows, and "Check answer" comes back at the first change to a checked answer.
    const growing = new ResizeObserver(() => {
      const { x, y, width, height } = field.getBoundingClientRect();
      // Not when the student scrolled away: nothing else covers the middle of the field in use.
      if (document.activeElement === field && document.elementFromPoint(x + width / 2, y + height / 2) === field) reveal();
    });
    const around = field.closest(AROUND);
    if (around) growing.observe(around);
    return () => {
      listening.abort();
      growing.disconnect();
      if (own.current) left.set(own.current, field.value);
    };
  }, []);

  useLayoutEffect(() => {
    const field = host.current as MathfieldElement;
    if (text === own.current) return;
    const latex = left.get(text) ?? latexOf(text);
    // Before the new value, or the first change to it cannot be undone. A new field has nothing to undo yet.
    if (own.current !== undefined) field.resetUndo();
    if (latex !== undefined) field.setValue(latex, { silenceNotifications: true });
    drawn.current = field.value;
    if (latex === undefined || !shows(field.value, text)) {
      // What the field shows now is not the draft before.
      own.current = undefined;
      return onRefuse();
    }
    own.current = text;
  }, [text]);

  useLayoutEffect(() => {
    const box = host.current?.shadowRoot?.querySelector('[role=textbox]');
    box?.setAttribute('aria-invalid', String(invalid));
    box?.setAttribute('aria-description', description);
  }, [invalid, description]);

  useEffect(
    () => () => {
      // Another box of the matrix can have the focus by now.
      if (inField()) return;
      hidden = false;
      keyboard.hide();
    },
    [],
  );

  return <math-field ref={host} onFocus={onFocus} id={id} aria-label={label} data-filled={text !== '' || undefined} data-invalid={invalid || undefined} />;
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'math-field': DetailedHTMLProps<HTMLAttributes<MathfieldElement>, MathfieldElement> & { [data: `data-${string}`]: unknown };
    }
  }
}
