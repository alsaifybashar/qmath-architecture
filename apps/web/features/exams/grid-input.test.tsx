// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Grid } from './grid';
import { examMessages } from './messages';

let locale: 'en' | 'sv' = 'en';
vi.mock('next/navigation', () => ({ usePathname: () => `/${locale}/exams/A` }));
const { AnswerInput } = await import('./attempt');

let root: Root;
let text: string;
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.qm-exam-grid input')];
const box = (i: number) => boxes()[i] as HTMLInputElement;
const at = () => boxes().indexOf(document.activeElement as HTMLInputElement);
const read = () => document.querySelector('.qm-exam-read');
const spoken = () => document.querySelector('.qm-exam-spoken')?.textContent;

const mount = (start: string, grid: Grid = { rows: 2, cols: 2 }, props: { note?: string; rejected?: boolean; announceNote?: boolean } = {}, lang: 'en' | 'sv' = 'en') => {
  function Field() {
    const [draft, setDraft] = useState({ text: start });
    text = draft.text;
    return <AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1, grid }} draft={draft} onChange={setDraft} rejected={props.rejected ?? false} note={props.note} announceNote={props.announceNote ?? false} m={examMessages(lang)} />;
  }
  root = createRoot(document.body.appendChild(document.createElement('div')));
  return act(async () => root.render(<Field />));
};
const type = (i: number, value: string) =>
  act(async () => {
    box(i).focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box(i), value);
    box(i).dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = async (key: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
  await act(async () => void document.activeElement?.dispatchEvent(event));
  return event.defaultPrevented;
};
const cursor = (i: number, from: number, to = from) => act(async () => (box(i).focus(), box(i).setSelectionRange(from, to)));

beforeEach(() => {
  locale = 'en';
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the boxes of a matrix', () => {
  it.each([['en', 'Row 2, column 1', 'Your answer'], ['sv', 'Rad 2, kolumn 1', 'Ditt svar']] as const)('have a name each, in a named group (%s)', async (lang, name, label) => {
    await mount('1;2|3;4', undefined, {}, lang);
    expect(boxes().map((b) => b.value)).toEqual(['1', '2', '3', '4']);
    expect(box(2).getAttribute('aria-label')).toBe(name);
    const group = box(0).closest('[role=group]');
    expect(document.getElementById(group?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(label);
  });

  it('write one text, also with a sign that separates', async () => {
    await mount('');
    await type(3, '4');
    expect(text).toBe(';|;4');
    await type(0, '|x|');
    expect(boxes().map((b) => b.value)).toEqual(['|x|', '', '', '4']);
    expect(read()?.textContent).toContain('Row 1, column 1: “|” cannot be read.');
    await type(0, '');
    await type(3, '');
    expect(text).toBe('');
  });

  it('move with the arrow keys only from the edge of the text', async () => {
    await mount('12;34|56;78');
    await cursor(0, 1);
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) expect(await press(key)).toBe(false);
    await cursor(0, 0, 2);
    expect(await press('ArrowRight')).toBe(false);
    await cursor(0, 2);
    expect(await press('ArrowRight', { shiftKey: true })).toBe(false);
    expect(await press('ArrowRight')).toBe(true);
    expect([at(), box(1).selectionStart]).toEqual([1, 0]);
    // No box to the right of the last, nor above the first.
    await cursor(1, 2);
    expect(await press('ArrowRight')).toBe(false);
    expect(await press('ArrowUp')).toBe(false);
    await press('ArrowDown');
    expect(at()).toBe(3);
    await cursor(3, 0);
    await press('ArrowLeft');
    expect([at(), box(2).selectionStart]).toEqual([2, 2]);
    expect(await press('ArrowLeft')).toBe(false);
    await press('ArrowUp');
    expect(at()).toBe(0);
  });

  it('get what the maths buttons write in the box used last', async () => {
    Object.assign(HTMLInputElement.prototype, {
      setRangeText(this: HTMLInputElement, added: string, from = 0, to = 0) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(this, this.value.slice(0, from) + added + this.value.slice(to));
      },
    });
    await mount('1;2|x;4');
    await cursor(2, 1);
    await act(async () => document.querySelector<HTMLButtonElement>('[role=toolbar] button')?.click());
    expect(text).toBe('1;2|x^2;4');
    expect(at()).toBe(2);
    Reflect.deleteProperty(HTMLInputElement.prototype, 'setRangeText');
  });

  it('are drawn as one matrix, while only the changed box is read aloud, after a pause', async () => {
    await mount('1;2|3;');
    expect(read()?.querySelectorAll('mtr')).toHaveLength(2);
    expect(spoken()).toBe('');
    await type(3, '1/2');
    await act(async () => vi.advanceTimersByTime(900));
    expect(spoken()).toBe('');
    await act(async () => vi.advanceTimersByTime(100));
    expect(spoken()).toContain('Row 2, column 2: Read as');
    expect(document.querySelector('.qm-exam-spoken')?.innerHTML).toContain('<mfrac>');
  });

  it('go on with Enter, which never hands an exam in, and checks an exercise only from the last box', async () => {
    for (const exam of [true, false]) {
      await mount('1;2|3;4', undefined, { announceNote: !exam });
      expect(boxes().map((b) => b.getAttribute('enterkeyhint'))).toEqual(['next', 'next', 'next', null]);
      await cursor(0, 1);
      expect(await press('Enter', { repeat: true })).toBe(true);
      expect(at()).toBe(0);
      expect(await press('Enter')).toBe(true);
      expect([at(), box(1).selectionStart, box(1).selectionEnd]).toEqual([1, 0, 1]);
      await cursor(3, 1);
      expect(await press('Enter')).toBe(exam);
      expect(at()).toBe(3);
      await act(async () => root.unmount());
    }
    await mount('');
  });

  it('wait calmly for an empty box in an exam, and mark it in an exercise', async () => {
    const note = () => document.getElementById('answer-Q-error');
    await mount('1;2|;4', undefined, { note: 'Why' });
    expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(Array(4).fill('false'));
    expect([note()?.className, note()?.getAttribute('role'), note()?.textContent?.trim()]).toEqual(['qm-exam-help', null, 'Why']);
    await act(async () => root.unmount());
    await mount('1;2|;4', undefined, { note: 'Why', announceNote: true });
    expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(['false', 'false', 'true', 'false']);
    expect([note()?.className, note()?.getAttribute('role')]).toEqual(['qm-exam-problem', 'alert']);
    expect(box(2).getAttribute('aria-describedby')).toBe('answer-Q-error');
  });

  it('are marked where an answer is refused, unclear or cannot be read, each with its reason', async () => {
    const why = (i: number) => document.getElementById(box(i).getAttribute('aria-describedby') ?? '')?.textContent;
    await mount('1;=|x^;1,2,3', undefined, { note: 'Comma' });
    // "x^" is half-typed.
    expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(['false', 'true', 'false', 'true']);
    expect(why(1)).toContain('“=” cannot be read');
    expect(why(3)).toContain('Comma');
    expect(document.getElementById('answer-Q-error')?.className).toBe('qm-exam-problem');
    await act(async () => root.unmount());
    await mount('1;2|3;4', undefined, { rejected: true });
    expect(boxes().every((b) => b.getAttribute('aria-invalid') === 'true')).toBe(true);
  });

  it('never read an old value aloud, and still say what cannot be read when the student has gone on', async () => {
    await mount('');
    await type(0, '7');
    await act(async () => vi.advanceTimersByTime(1000));
    expect(spoken()).toContain('Row 1, column 1: Read as 7');
    await type(0, '75');
    expect(spoken()?.trim()).toBe('');
    await type(1, '=');
    await act(async () => vi.advanceTimersByTime(500));
    await type(2, '3');
    await act(async () => vi.advanceTimersByTime(900));
    expect(spoken()?.trim()).toBe('');
    await act(async () => vi.advanceTimersByTime(100));
    expect(spoken()).toContain('Row 1, column 2: “=” cannot be read');
    expect(spoken()).toContain('Row 2, column 1: Read as 3');
    expect(spoken()).not.toContain('Row 1, column 1');
  });

  it.each([['en', 'Maths symbols, for row 2, column 1'], ['sv', 'Matematiska tecken, för rad 2, kolumn 1']] as const)('say on their buttons and in the grid where these write (%s)', async (lang, name) => {
    locale = lang;
    await mount('', undefined, {}, lang);
    await cursor(2, 0);
    expect(document.querySelector('[role=toolbar]')?.getAttribute('aria-label')).toBe(name);
    expect(boxes().map((b) => b.dataset['used'])).toEqual([undefined, undefined, 'true', undefined]);
  });

  it('show an answer of another size as text until something is typed', async () => {
    await mount('x+1');
    expect(document.body.textContent).toContain('does not fit these boxes: x+1');
    await type(0, '1');
    expect(document.body.textContent).not.toContain('does not fit');
    expect(text).toBe('1;|;');
  });
});
