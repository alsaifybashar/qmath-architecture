// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Grid } from './grid';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));
const { AnswerInput } = await import('./attempt');

let root: Root;
let text: string;
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.qm-exam-grid input')];
const box = (i: number) => boxes()[i] as HTMLInputElement;
const at = () => boxes().indexOf(document.activeElement as HTMLInputElement);
const read = () => document.querySelector('.qm-exam-read');
const spoken = () => document.querySelector('.qm-exam-spoken')?.textContent;

const mount = (start: string, grid: Grid = { rows: 2, cols: 2 }, props: { note?: string; rejected?: boolean } = {}, locale: 'en' | 'sv' = 'en') => {
  function Field() {
    const [draft, setDraft] = useState({ text: start });
    text = draft.text;
    return <AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1, grid }} draft={draft} onChange={setDraft} rejected={props.rejected ?? false} note={props.note} m={examMessages(locale)} />;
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
  it.each([['en', 'Row 2, column 1', 'Your answer'], ['sv', 'Rad 2, kolumn 1', 'Ditt svar']] as const)('have a name each, in a named group (%s)', async (locale, name, label) => {
    await mount('1;2|3;4', undefined, {}, locale);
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

  it('mark only the box that the note is about, and all of a refused answer', async () => {
    await mount('1;2|;4', undefined, { note: 'Why' });
    expect(boxes().map((b) => b.getAttribute('aria-invalid'))).toEqual(['false', 'false', 'true', 'false']);
    expect(document.getElementById(box(2).getAttribute('aria-describedby') ?? '')?.textContent).toContain('Why');
    await act(async () => root.unmount());
    await mount('1;2|3;4', undefined, { rejected: true });
    expect(boxes().every((b) => b.getAttribute('aria-invalid') === 'true')).toBe(true);
  });

  it('show an answer of another size as text until something is typed', async () => {
    await mount('x+1');
    expect(document.body.textContent).toContain('does not fit these boxes: x+1');
    await type(0, '1');
    expect(document.body.textContent).not.toContain('does not fit');
    expect(text).toBe('1;|;');
  });
});
