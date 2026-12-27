// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n/config';
import type { ExamQuestion } from './api';
import { examMessages } from './messages';
import { insertion } from './maths-keys';
import { readTyped } from './typed-maths';

let locale: Locale;
vi.mock('next/navigation', () => ({ usePathname: () => `/${locale}/exams/A` }));
const { AnswerInput } = await import('./attempt');

/** As in a browser. The one of happy-dom writes through the setter of React, which then sees no change. */
function setRangeText(this: HTMLInputElement, text: string, from = 0, to = 0) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(this, this.value.slice(0, from) + text + this.value.slice(to));
  this.setSelectionRange(from + text.length, from + text.length);
}

/** The text with "|" at the cursor, or around what is selected. */
const split = (marked: string) => marked.split('|') as [string, string, string?];

describe('insertion', () => {
  const press = (types: string, marked: string) => {
    const [before, middle, end] = split(marked);
    const [selected, after] = end === undefined ? ['', middle] : [middle, end];
    const { text, behind } = insertion(types, before, selected, after);
    const all = before + text + after;
    const cursor = before.length + text.length - behind;
    return `${all.slice(0, cursor)}|${all.slice(cursor)}`;
  };

  it.each([
    ['^2', 'x|', 'x^2|', 'x^{2}'],
    ['^', 'x|n', 'x^|n', 'x^{n}'],
    ['sqrt()', '3*|2|', '3*sqrt(2)|', '3 \\sqrt{2}'],
    ['/', '1|x+1', '1/|x+1', '\\frac{1}{x} + 1'],
    ['*', 'x|y', 'x*|y', 'x \\cdot y'],
    ['(', '1/|x+1|', '1/(x+1)|', '\\frac{1}{x + 1}'],
    [')', '1/|x+1|', '1/(x+1)|', '\\frac{1}{x + 1}'],
    ['pi', '2|', '2pi|', '2 \\pi'],
    // Names and digits that would run together keep a space.
    ['pi', 'x|', 'x pi|', 'x \\cdot \\pi'],
    ['pi', 'sin|', 'sin pi|', '\\sin\\left(\\pi\\right)'],
    ['pi', '|x', 'pi| x', '\\pi \\cdot x'],
    ['pi', '|2', 'pi| 2', '\\pi \\cdot 2'],
    ['pi', 'x|y|z', 'x pi| z', 'x \\cdot \\pi \\cdot z'],
    ['^2', 'x|3', 'x^2| 3', 'x^{2} \\cdot 3'],
    ['sqrt()', 'x|2|', 'x sqrt(2)|', 'x \\cdot \\sqrt{2}'],
    ['^2', 'x|.5', 'x^2| .5', 'x^{2} \\cdot 0.5'],
    ['^2', 'log(x|,2)', 'log(x^2| ,2)', '\\log_{2}\\left(x^{2}\\right)'],
    ['^2', 'log(x|, 2)', 'log(x^2|, 2)', '\\log_{2}\\left(x^{2}\\right)'],
    // Steps over a bracket that is there already.
    [')', 'sqrt(x+1|)', 'sqrt(x+1)|', '\\sqrt{x + 1}'],
    [')', '((x+1|)/2)', '((x+1)|/2)', '\\frac{x + 1}{2}'],
    [')', '((x+1|)', '((x+1)|)', 'x + 1'],
    [')', 'sqrt(x| )', 'sqrt(x )|', '\\sqrt{x}'],
  ])('%s in %s gives %s, which is read', (types, from, to, latex) => {
    expect(press(types, from)).toBe(to);
    expect(readTyped(to.replace('|', ''))).toEqual({ latex });
  });

  it('steps over a bracket that closes one before the cursor, whatever stands further on', () => {
    expect(press(')', 'sqrt(x+1|))')).toBe('sqrt(x+1)|)');
    expect(press(')', 'sqrt(x+1|)*(')).toBe('sqrt(x+1)|*(');
    expect(press(')', '(x|(y)')).toBe('(x)|(y)');
  });

  it('stands between empty brackets after a root', () => {
    expect(press('sqrt()', '2*|+1')).toBe('2*sqrt(|)+1');
    expect(press('sqrt()', 'x|')).toBe('x sqrt(|)');
    expect(press('(', '|x')).toBe('(|x');
  });
});

describe('the buttons below a formula', () => {
  let box: HTMLElement;
  let root: Root;
  let submits: number;
  let blurs: number;
  let draft: string;

  function Host({ start, type }: { start: string; type: ExamQuestion['type'] }) {
    const [typed, setTyped] = useState({ text: start });
    draft = typed.text;
    return (
      <form onSubmit={() => (submits += 1)} onBlur={() => (blurs += 1)}>
        <AnswerInput q={{ questionId: 'Q', type, stem: '', maxScore: 1 }} draft={typed} onChange={setTyped} rejected={false} m={examMessages(locale)} />
        <button type="submit">Check</button>
      </form>
    );
  }

  const field = () => box.querySelector('#answer-Q') as HTMLInputElement;
  const buttons = () => [...box.querySelectorAll<HTMLButtonElement>('[role=toolbar] button')];
  const button = (name: string) => buttons().find((b) => b.getAttribute('aria-label') === name) as HTMLButtonElement;
  /** As a browser does it: the press takes the focus unless the page prevents it. */
  const press = (name: string) =>
    act(async () => {
      if (button(name).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))) button(name).focus();
      button(name).click();
    });
  const key = (name: string, init: KeyboardEventInit = {}) =>
    act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })));
  /** What the page holds, with "|" at the cursor. */
  const shown = () => (expect(draft).toBe(field().value), `${field().value.slice(0, field().selectionStart ?? 0)}|${field().value.slice(field().selectionEnd ?? 0)}`);

  async function open(marked: string, type: ExamQuestion['type'] = 'symbolic') {
    const [before, middle = '', after] = split(marked);
    await act(async () => root.render(<Host start={marked.replaceAll('|', '')} type={type} />));
    if (type === 'mc' || type === 'tf') return;
    field().focus();
    field().setSelectionRange?.(before.length, before.length);
    document.dispatchEvent(new Event('selectionchange'));
    field().setSelectionRange?.(before.length, before.length + (after === undefined ? 0 : middle.length));
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    locale = 'en';
    submits = blurs = 0;
    vi.spyOn(HTMLInputElement.prototype, 'setRangeText').mockImplementation(setRangeText);
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    Reflect.deleteProperty(document, 'execCommand');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['|x+1', 'Left bracket', '(|x+1'],
    ['3*x|+1', 'Squared', '3*x^2|+1'],
    ['3*|x+1|/2', 'Square root', '3*sqrt(x+1)|/2'],
    ['3|+|x', 'Divided by', '3/|x'],
  ])('writes at the cursor of %s with %s', async (from, name, to) => {
    await open(from);
    await press(name);
    expect(shown()).toBe(to);
    expect(document.activeElement).toBe(field());
    expect([submits, blurs]).toEqual([0, 0]);
  });

  it('writes twice for two presses, and shows how the formula is read', async () => {
    await open('x|');
    await press('Squared');
    await press('Pi');
    await press('Square root');
    expect(shown()).toBe('x^2pi sqrt(|)');
    await press('Left bracket');
    await press('Left bracket');
    expect(shown()).toBe('x^2pi sqrt(((|)');
    await press('Pi');
    for (let i = 0; i < 3; i++) await press('Right bracket');
    expect(box.querySelector('.qm-exam-read annotation')?.textContent).toContain('x^{2} \\cdot \\pi \\cdot \\sqrt{\\pi}');
  });

  it('writes a whole formula with the buttons and letters only', async () => {
    await open('');
    const type = (letters: string) =>
      act(async () => {
        setRangeText.call(field(), letters, field().selectionStart ?? 0, field().selectionEnd ?? 0);
        field().dispatchEvent(new Event('input', { bubbles: true }));
      });
    await type('3');
    await press('Times');
    await type('x');
    for (const name of ['Squared', 'Times', 'Square root']) await press(name);
    await type('x+1');
    for (const name of ['Right bracket', 'Divided by', 'Pi']) await press(name);
    expect(shown()).toBe('3*x^2*sqrt(x+1)/pi|');
  });

  /** As a browser does it: the key asks first, and writes when nobody objects. */
  const typeBracket = (init: InputEventInit = {}) =>
    act(async () => {
      const event = new InputEvent('beforeinput', { data: ')', inputType: 'insertText', bubbles: true, cancelable: true, ...init });
      if (!field().dispatchEvent(event)) return;
      setRangeText.call(field(), ')', field().selectionStart ?? 0, field().selectionEnd ?? 0);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });

  it.each([
    ['at the end', 'sqrt(x+1|)', 'sqrt(x+1)|'],
    ['before a space', 'sqrt(x| )', 'sqrt(x )|'],
    ['inside nested brackets', '((x+1|)/2)', '((x+1)|/2)'],
    ['where a bracket is missing', '((x+1|)', '((x+1)|)'],
    ['without a bracket after it', '(x+1|', '(x+1)|'],
    ['over a selection', '(|x+1|)', '()|)'],
  ])('a typed ) %s: %s gives %s', async (_, from, to) => {
    await open(from);
    await typeBracket();
    expect(shown()).toBe(to);
  });

  it('a ) typed after the button for the root leaves a formula that is read', async () => {
    await open('');
    await press('Square root');
    await press('Pi');
    await typeBracket();
    await press('Squared');
    expect(shown()).toBe('sqrt(pi)^2|');
    expect(readTyped(draft)).toEqual({ latex: '\\left(\\sqrt{\\pi}\\right)^{2}' });
  });

  it.each<[string, InputEventInit, ExamQuestion['type']]>([
    ['written by composition', { inputType: 'insertCompositionText', isComposing: true }, 'symbolic'],
    ['pasted', { inputType: 'insertFromPaste' }, 'symbolic'],
    ['typed in a number', {}, 'numeric'],
  ])('leaves a ) alone that is %s', async (_, init, type) => {
    await open('(2|)', type);
    await typeBracket(init);
    expect(shown()).toBe('(2)|)');
  });

  it('keeps an answer that the browser selected when Tab entered the field', async () => {
    const leave = () => act(async () => box.querySelector<HTMLButtonElement>('[type=submit]')?.focus());
    await open('3*x|+1');
    await leave();
    await tab();
    await act(async () => buttons()[0]?.focus());
    await act(async () => button('Squared').click());
    expect(shown()).toBe('3*x^2|+1');
    // Left without a change, twice: still the same place.
    await leave();
    for (let i = 0; i < 2; i++) {
      await tab();
      await leave();
    }
    await tab();
    await press('Times');
    expect(shown()).toBe('3*x^2*|+1');
  });

  it('goes to the end of an answer whose cursor is not known', async () => {
    await act(async () => root.render(<Host start="3*x+1" type="symbolic" />));
    await tab();
    await press('Squared');
    expect(shown()).toBe('3*x+1^2|');
  });

  it.each([
    ['Ctrl+A', () => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))],
    ['a cursor first, as by mouse or Shift+Home', () => (field().setSelectionRange(3, 3), document.dispatchEvent(new Event('selectionchange')))],
    ['two quick clicks', () => (field().setSelectionRange(3, 3), touch('pointerup'))],
  ])('writes over all of it when the student selected it with %s', async (_, select) => {
    await enter();
    select();
    field().select();
    document.dispatchEvent(new Event('selectionchange'));
    await press('Square root');
    expect(shown()).toBe('sqrt(x+1)|');
  });

  /** Tab into "x+1", whose cursor was last at the end. */
  async function enter() {
    await open('x+1|');
    await act(async () => box.querySelector<HTMLButtonElement>('[type=submit]')?.focus());
    await tab();
  }
  const tab = () =>
    act(async () => {
      field().focus();
      field().select();
      document.dispatchEvent(new Event('selectionchange'));
    });
  const touch = (...types: string[]) => types.forEach((type) => field().dispatchEvent(new Event(type, { bubbles: true })));

  it.each([
    ['a swipe before Tab', async () => (await open('x+1|'), box.querySelector<HTMLButtonElement>('[type=submit]')?.focus(), touch('pointerdown', 'pointermove', 'pointercancel'), tab())],
    ['a swipe after Tab', async () => (await enter(), touch('pointerdown', 'pointermove', 'pointercancel'))],
    ['a right click after Tab', async () => (await enter(), touch('pointerdown', 'mousedown', 'contextmenu', 'pointerup'))],
  ])('keeps the answer after %s', async (_, come) => {
    await come();
    await press('Squared');
    expect(shown()).toBe('x+1^2|');
  });

  it('keeps the answer after an undo, but not once the student selects it', async () => {
    const undone = async () => {
      await enter();
      // The typed letter left a cursor behind it.
      field().setSelectionRange(1, 1);
      document.dispatchEvent(new Event('selectionchange'));
      field().select();
      field().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'historyUndo' }));
      document.dispatchEvent(new Event('selectionchange'));
    };
    await undone();
    await press('Pi');
    expect(shown()).toBe('x+1pi|');
    await act(async () => root.render(null));
    await undone();
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }));
    await press('Square root');
    expect(shown()).toBe('sqrt(x+1)|');
  });

  it('keeps the answer when the field was switched off while it had the focus', async () => {
    await open('x+1|');
    field().disabled = true;
    field().disabled = false;
    // A browser says nothing when it takes the focus, only when Tab comes back.
    field().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    field().select();
    await press('Squared');
    expect(shown()).toBe('x+1^2|');
  });

  it('keeps a selection of the student while another window is in front', async () => {
    await open('|x+1|');
    // The browser sends this with the field still active, and gives the focus back later.
    field().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    field().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await press('Square root');
    expect(shown()).toBe('sqrt(x+1)|');
  });

  it('writes with the command that the browser can undo, over what is selected', async () => {
    const commands: unknown[][] = [];
    Object.assign(document, {
      execCommand: (...command: unknown[]) => {
        commands.push([document.activeElement?.id, ...command]);
        setRangeText.call(field(), String(command[2]), field().selectionStart ?? 0, field().selectionEnd ?? 0);
        return field().dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
    await open('1/|x+1|');
    await press('Left bracket');
    expect(commands).toEqual([['answer-Q', 'insertText', false, '(x+1)']]);
    expect(shown()).toBe('1/(x+1)|');
  });

  it('does nothing when the insertion does not fit', async () => {
    const full = 'x'.repeat(2047);
    await open(`${full}|`);
    await press('Squared');
    expect(shown()).toBe(`${full}|`);
    await press('To the power of');
    expect(shown()).toBe(`${full}^|`);
    await press('Times');
    expect(field().value).toHaveLength(2048);
  });

  it('is one Tab stop with arrow keys, and keeps the focus on the button', async () => {
    await open('x|');
    const stops = () => buttons().filter((b) => b.tabIndex === 0).map((b) => b.getAttribute('aria-label'));
    expect(stops()).toEqual(['Squared']);
    await act(async () => buttons()[0]?.focus());
    for (const [name, init, on] of [['ArrowRight', {}, 'To the power of'], ['ArrowLeft', {}, 'Squared'], ['ArrowLeft', {}, 'Pi'], ['ArrowRight', {}, 'Squared'], ['End', {}, 'Pi'], ['ArrowLeft', { altKey: true }, 'Pi'], ['Home', {}, 'Squared']] as const) {
      await key(name, init);
      expect(document.activeElement).toBe(button(on));
      expect(stops()).toEqual([on]);
    }
    await act(async () => button('Squared').click());
    expect(shown()).toBe('x^2|');
    expect(document.activeElement).toBe(button('Squared'));
    await key('Tab', { shiftKey: true });
    expect([document.activeElement, shown()]).toEqual([field(), 'x^2|']);
    await act(async () => button('Squared').focus());
    // The form hears that the student left only now.
    expect(blurs).toBe(0);
    await act(async () => box.querySelector<HTMLButtonElement>('[type=submit]')?.focus());
    expect(blurs).toBe(1);
  });

  it('ends a composition before it writes', async () => {
    await open('x|');
    const left = vi.fn();
    field().addEventListener('blur', left);
    field().dispatchEvent(new Event('compositionstart'));
    await press('Squared');
    expect(left).toHaveBeenCalledTimes(1);
    expect([blurs, document.activeElement]).toEqual([0, field()]);
    field().dispatchEvent(new Event('compositionend'));
    await press('Squared');
    expect(left).toHaveBeenCalledTimes(1);
  });

  it.each(['en', 'sv'] as const)('names each button in words (%s)', async (l) => {
    locale = l;
    await open('');
    const names = buttons().map((b) => b.getAttribute('aria-label') ?? '');
    expect(new Set(names).size).toBe(8);
    for (const name of names) expect(name).toMatch(/^\p{Lu}[\p{L} ]+2?$/u);
    expect(box.querySelector('[role=toolbar]')?.getAttribute('aria-label')).toBe({ en: 'Maths symbols', sv: 'Matematiska tecken' }[l]);
    expect(buttons().every((b) => b.type === 'button')).toBe(true);
  });

  it.each(['numeric', 'mc', 'tf', 'aiGraded'])('are not there for %s', async (type) => {
    await open('', type);
    expect(buttons()).toEqual([]);
  });
});
