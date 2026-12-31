// @vitest-environment happy-dom
import { act, useLayoutEffect, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Grid } from './grid';
import { examMessages } from './messages';
import type { VisualField } from './visual-field';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));

const m = examMessages('en');
const CHOICE = 'qm:visual-editor';
let root: Root;
let text: string;
/** How often the library was asked for, and whether it comes. */
let asked: number;
let comes: boolean;

/** In the place of MathLive, which needs a real browser: tests/e2e/journeys/question-types.spec.ts has that. */
function Editor({ id, label, text, onText, onRefuse, onFocus, onLeave }: ComponentProps<typeof VisualField>) {
  useLayoutEffect(() => {
    if (text === 'xy') onRefuse();
  }, [text]);
  return <textarea id={id} aria-label={label} value={text} onFocus={onFocus} onChange={(e) => onText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onLeave?.('Enter')} />;
}

/** A page of its own each time: the module keeps the choice for the page. */
async function open(start: string, grid?: Grid) {
  vi.resetModules();
  vi.doMock('./visual-field', () => {
    asked++;
    if (!comes) throw new Error('blocked');
    return { VisualField: Editor };
  });
  const { AnswerInput } = await import('./attempt');
  function Page() {
    const [draft, setDraft] = useState({ text: start });
    text = draft.text;
    return <AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1, ...(grid && { grid }) }} draft={draft} onChange={setDraft} rejected={false} note={undefined} m={m} />;
  }
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<Page />));
  await act(() => vi.dynamicImportSettled());
}

const field = (i?: number) => document.getElementById(i === undefined ? 'answer-Q' : `answer-Q-${i}`) as HTMLInputElement;
const button = () => document.querySelector('.qm-editor-switch button') as HTMLButtonElement;
const press = async () => {
  await act(async () => (button().focus(), button().click()));
  await act(() => vi.dynamicImportSettled());
};
const said = () => document.querySelector('.qm-editor-switch [role=status]')?.textContent;

beforeEach(() => {
  [asked, comes] = [0, true];
  localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.doUnmock('./visual-field');
  vi.unstubAllGlobals();
});

describe('the visual editor', () => {
  it('is asked for only when the student chooses it, takes the focus, and gives the same text back', async () => {
    await open('x^2');
    expect([field().tagName, asked, button().textContent]).toEqual(['INPUT', 0, m.openEditor]);
    await press();
    expect([field().tagName, asked, document.activeElement, localStorage.getItem(CHOICE)]).toEqual(['TEXTAREA', 1, field(), '1']);
    await press();
    expect([field().tagName, field().value, text, document.activeElement, localStorage.getItem(CHOICE)]).toEqual(['INPUT', 'x^2', 'x^2', field(), null]);
  });

  it('opens by itself when the student chose it before, without the focus', async () => {
    localStorage.setItem(CHOICE, '1');
    await open('x^2');
    expect([field().tagName, document.activeElement]).toEqual(['TEXTAREA', document.body]);
  });

  it('leaves the text field and its focus when it cannot be loaded, says so, and is asked for again', async () => {
    comes = false;
    await open('x^2');
    await press();
    expect([field().tagName, said(), document.activeElement]).toEqual(['INPUT', m.editorFailed, button()]);
    expect(document.getElementById(field().getAttribute('aria-describedby')?.split(' ').at(-1) ?? '')?.textContent).toContain(m.editorFailed);
    comes = true;
    vi.resetModules();
    await press();
    expect([field().tagName, asked]).toEqual(['TEXTAREA', 2]);
  });

  it('leaves a text that it cannot show in the text field, and says so', async () => {
    await open('xy');
    await press();
    expect([field().tagName, field().value, text, said()]).toEqual(['INPUT', 'xy', 'xy', m.editorRefused]);
  });

  it('stands in the place of one box of a matrix: the one in use', async () => {
    await open('1;xy|3;4', { rows: 2, cols: 2 });
    const tags = () => [0, 1, 2, 3].map((i) => field(i).tagName[0]).join('');
    await press();
    expect([tags(), document.activeElement]).toEqual(['TIII', field(0)]);
    await act(async () => void field(0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    // This box cannot be shown. The next one is tried anew.
    expect([tags(), document.activeElement, said()]).toEqual(['IIII', field(1), m.editorRefused]);
    await act(async () => field(2).focus());
    expect([tags(), document.activeElement, said()]).toEqual(['IITI', field(2), '']);
    expect(text).toBe('1;xy|3;4');
  });
});
