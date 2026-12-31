// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExamQuestion } from './api';
import { confirmText, examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));
const { AnswerInput, ExamAttempt } = await import('./attempt');

const m = examMessages('en');
const render = (type: ExamQuestion['type'], text = '', props: { note?: string; announceNote?: boolean } = {}) =>
  renderToStaticMarkup(<AnswerInput q={{ questionId: 'Q', type, stem: '', maxScore: 1 }} draft={{ text }} onChange={() => undefined} rejected={false} m={m} {...props} />);

describe('AnswerInput', () => {
  it.each([['numeric', 2], ['symbolic', 1]] as const)('lets a phone neither change nor limit what is typed in a %s answer', (type, fields) => {
    const html = render(type);
    for (const attribute of ['autoCapitalize="none"', 'autoCorrect="off"', 'spellCheck="false"']) {
      expect(html.toLowerCase().split(attribute.toLowerCase())).toHaveLength(fields + 1);
    }
    expect(html.toLowerCase()).not.toContain('inputmode');
  });

  it('leaves the keyboard help on for free text', () => {
    expect(render('aiGraded').toLowerCase()).not.toMatch(/autocapitalize|autocorrect|spellcheck/);
  });

  it('says how a comma or a space in a number is read', () => {
    expect(render('numeric', '7 000')).toContain('Read as 7000');
    expect(render('numeric', '1,000')).toContain('Read as 1<');
    expect(render('numeric', '7 00')).not.toContain('Read as');
  });

  it('ties a note to the field, and announces it only when asked to', () => {
    const html = render('numeric', '14/2', { note: 'Why' });
    expect(html).toMatch(/aria-invalid="true" aria-describedby="answer-Q-help answer-Q-error"/);
    expect(html).not.toContain('role="alert"');
    expect(render('numeric', '14/2', { note: 'Why', announceNote: true })).toContain('<span id="answer-Q-error" role="alert"');
  });

  it('marks no fault at "2," on the way to "2,5" in an exam', () => {
    const waits = render('symbolic', '2,', { note: 'Why' });
    expect(waits).toContain('aria-invalid="false" aria-describedby="answer-Q-help answer-Q-error"');
    expect(waits).toContain('<span id="answer-Q-error" class="qm-exam-help">');
    for (const html of [render('symbolic', '1,2,3', { note: 'Why' }), render('symbolic', '2,', { note: 'Why', announceNote: true })]) expect(html).toMatch(/aria-invalid="true".*qm-exam-problem/);
  });
});

describe('the reading of a formula', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each(['en', 'sv'] as const)('draws 1/2x as one half times x, below the field (%s)', (locale) => {
    const messages = examMessages(locale);
    const html = renderToStaticMarkup(<AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1 }} draft={{ text: '1/2x' }} onChange={() => undefined} rejected={false} m={messages} />);
    const [, below = ''] = html.split('<input');
    expect(below).toContain(`${messages.readFormula('').split(' $')[0]} <span class="katex">`);
    expect(below).toContain('<mfrac><mn>1</mn><mn>2</mn></mfrac><mo>⋅</mo><mi>x</mi>');
  });

  it.each([['\\frac{x^{2}}{2}+C', '<mfrac>'], ['√2', '<msqrt>'], ['sin^2(x)', '<mi>sin</mi>'], ['x⁴', '<msup>']])('draws %s as the text that is sent, and keeps it in the field', (text, drawn) => {
    const [, below = ''] = render('symbolic', text).split('<input');
    expect(below).toContain(drawn);
    expect(below).toContain(`value="${text}"`);
  });

  it('names the box that a long formula makes a Tab stop, and does not hide it', () => {
    expect(render('symbolic', 'x')).toContain('class="qm-exam-read" role="group" aria-label="How the formula is read"');
    expect(render('symbolic', 'x')).not.toMatch(/qm-exam-read"[^>]*aria-hidden/);
    for (const { readingLabel, answerLabel } of [examMessages('en'), examMessages('sv')]) expect(readingLabel.toLowerCase()).not.toContain(answerLabel.toLowerCase());
  });

  it('names what cannot be read as plain text, and marks no error', () => {
    const html = render('symbolic', '2x = <b>');
    expect(html).toContain('“=” cannot be read.');
    expect(html).toContain('aria-invalid="false"');
    expect(html).not.toContain('role="alert"');
    expect(render('symbolic', 'x^')).not.toMatch(/Read as|cannot be read/);
  });

  it('says what to write instead, in both languages, and nothing about half a formula', () => {
    const shown = (locale: 'en' | 'sv', text: string) =>
      renderToStaticMarkup(<AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1 }} draft={{ text }} onChange={() => undefined} rejected={false} m={examMessages(locale)} />).split('qm-exam-read')[1];
    expect(shown('en', '√2x')).toContain('Use brackets to show what belongs together, such as √(2x) or √(2)x.');
    expect(shown('sv', '√2x')).toContain('Sätt parenteser som visar vad som hör ihop, till exempel √(2x) eller √(2)x.');
    expect(shown('en', '\\sin^{-1} x')).toContain('Write arcsin(x) or 1/sin(x) instead of sin^-1(x).');
    expect(shown('sv', '\\sin^{-1} x')).toContain('Skriv arcsin(x) eller 1/sin(x) i stället för sin^-1(x).');
    for (const text of ['\\frac{x', '√', '\\frac{1}']) expect(shown('en', text)).toBe(shown('en', ''));
  });

  it('leaves an answer that is not sent to its note, and other types without a preview', () => {
    expect(render('symbolic', 'log(8,2)')).not.toMatch(/Read as|cannot be read/);
    expect(render('symbolic', 'log(8, 2)')).toContain('Read as');
    for (const type of ['numeric', 'aiGraded'] as const) expect(render(type, 'xy')).not.toContain('qm-exam-read');
  });

  it('shows the reading at once, and speaks it only after a pause', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const box = document.createElement('div');
    const root = createRoot(box);
    const type = (text: string) =>
      act(async () => root.render(<AnswerInput q={{ questionId: 'Q', type: 'symbolic', stem: '', maxScore: 1 }} draft={{ text }} onChange={() => undefined} rejected={false} m={m} />));
    const spoken = () => box.querySelector('[aria-live=polite].qm-exam-spoken')?.innerHTML;
    await type('');
    await type('xy');
    await act(async () => vi.advanceTimersByTime(900));
    await type('x*y');
    await act(async () => vi.advanceTimersByTime(900));
    expect(box.querySelector('.qm-exam-read')?.innerHTML).toContain('Read as');
    expect(spoken()).toBe('');
    await act(async () => vi.advanceTimersByTime(100));
    expect(spoken()).toContain('Read as');
    await act(async () => root.unmount());
  });
});

describe('the maths buttons in an exam', () => {
  it('save what they write, and are off once the time is up', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear();
    // Writes past the setter of React, as a browser does.
    Object.assign(document, {
      execCommand: (_command: string, _ui: boolean, text: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field(), field().value + text);
        return field().dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
    const saves: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.includes('/answers/')) return (saves.push((JSON.parse(String(init?.body)) as { answer: unknown }).answer), new Response(null, { status: 204 }));
      if (url.endsWith('/submit')) return new Response('{}', { status: 500 });
      return Response.json({ attemptId: 'A', status: 'ACTIVE', remainingSec: 5, questions: [{ questionId: 'Q', type: 'symbolic', stem: 'Stem', maxScore: 1 }], answers: { Q: 'x' } });
    });
    const box = document.body.appendChild(document.createElement('div'));
    const root = createRoot(box);
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const field = () => box.querySelector('#answer-Q') as HTMLInputElement;
    const square = () => box.querySelector('[role=toolbar] button') as HTMLButtonElement;
    await act(async () => root.render(<ExamAttempt locale="en" attemptId="A" />));
    await wait(0);
    field().setSelectionRange(1, 1);
    await act(async () => square().click());
    await wait(1_000);
    expect(saves).toEqual(['x^2']);
    expect(square().closest('fieldset:disabled')).toBeNull();
    await wait(5_000);
    // A browser gives no press to a button in there.
    expect(square().closest('fieldset:disabled')).toBe(field().closest('fieldset'));
    await act(async () => root.unmount());
    box.remove();
    Reflect.deleteProperty(document, 'execCommand');
  });
});

describe('a matrix in an exam', () => {
  it('is not saved yet while a box is empty, without a word of failure, and is asked about at the submit', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.clear();
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('/answers/')
        ? new Response(null, { status: 204 })
        : Response.json({ attemptId: 'A', status: 'ACTIVE', remainingSec: 600, questions: [{ questionId: 'Q', type: 'symbolic', stem: 'Stem', maxScore: 1, grid: { rows: 2, cols: 1 } }], answers: {} }),
    );
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    const box = document.body.appendChild(document.createElement('div'));
    const root = createRoot(box);
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const type = async (i: number, text: string) => {
      const field = box.querySelector(`#answer-Q-${i}`) as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await wait(1_000);
    };
    const bar = () => box.querySelector('.qm-exam-bar [role=status]')?.textContent;
    await act(async () => root.render(<ExamAttempt locale="en" attemptId="A" />));
    await wait(0);
    expect(bar()).toBe(m.saved);
    await type(0, '1');
    expect(bar()).toBe(m.notYetSaved);
    expect(box.querySelector('.qm-exam-problem')).toBeNull();
    expect(box.textContent).toContain('Saved when every box is filled. Row 2, column 1 is empty.');
    await act(async () => box.querySelector<HTMLButtonElement>('button[type=submit]')?.click());
    expect(ask).toHaveBeenCalledWith(confirmText(m, 'notSaved', 1));
    await type(1, '2,');
    expect(bar()).toBe(m.notYetSaved);
    expect(box.querySelector('.qm-exam-problem, [aria-invalid=true]')).toBeNull();
    expect(box.textContent).toContain(`Row 2, column 1. ${m.halfTyped}`);
    await type(1, '1,2,3');
    expect(bar()).toBe(m.notAllSaved);
    expect(box.querySelector('.qm-exam-problem')).not.toBeNull();
    await type(1, '2');
    expect(bar()).toBe(m.saved);
    await act(async () => root.unmount());
    box.remove();
  });
});
