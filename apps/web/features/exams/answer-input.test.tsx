// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExamQuestion } from './api';
import { examMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/exams/A' }));
const { AnswerInput } = await import('./attempt');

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
