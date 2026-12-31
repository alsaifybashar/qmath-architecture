import { describe, expect, it } from 'vitest';
import { notSavedReason, toAnswer } from './answers';
import { latexOf, shows, textOf } from './visual-latex';

describe('the text for what the visual editor shows', () => {
  it.each([
    ['', ''],
    ['x^2', 'x^2'],
    ['\\frac{x^2}{2}+C', 'x^2/2+C'],
    ['\\frac{1}{\\sqrt2}', '1/sqrt(2)'],
    // MathLive leaves the braces around one digit out.
    ['\\frac12x', '1/2*x'],
    ['\\sqrt2x', 'sqrt(2)*x'],
    ['x^2y', 'x^2*y'],
    ['x^{10}', 'x^10'],
    // The text field would take xy for a word.
    ['xy', 'x*y'],
    ['\\exponentialE^{2x}', 'e^(2*x)'],
    ['\\mathrm{e}^{x}', 'e^x'],
    ['2{,}5', '2.5'],
    ['1{,}125', '1.125'],
    ['\\left|x\\right|', 'abs(x)'],
    ['\\sin\\left(2x\\right)', 'sin(2*x)'],
    ['2\\cdot3', '2*3'],
  ])('%s is %s', (latex, text) => expect(textOf(latex)).toBe(text));

  it.each(['\\frac{1}{\\sqrt{\\placeholder{}}}', '\\frac{\\placeholder{}}{2}', 'x^{\\placeholder{}}+1', '\\sin\\left(\\placeholder[p]{}\\right)', '\\placeholder{}', '\\frac12\\frac{\\placeholder{}}{3}'])('%s is no answer yet, and no fault', (latex) => {
    const draft = { text: textOf(latex) };
    expect(draft.text).toContain('□');
    for (const [q, text] of [[{ type: 'symbolic' }, draft.text], [{ type: 'symbolic', grid: { rows: 1, cols: 2 } }, `1;${draft.text}`]] as const) {
      expect(toAnswer(q, { text })).toBeUndefined();
      expect(notSavedReason(q, { text }, false, false)).toBe('halfTyped');
    }
    expect(latexOf(draft.text)).toBeUndefined();
  });

  // Two readings, or a product without its sign: the grader must refuse it.
  it.each(['x^23', '\\sin x\\cdot e^{x}', '1\\frac12', '\\log_2(8)', '1,000'])('%s is not read as something else', (latex) => {
    expect(textOf(latex)).toMatch(/^\$.*\$$/);
    expect(latexOf(textOf(latex))).toBeUndefined();
  });
});

describe('a comma', () => {
  it.each(['\\log\\left(8{,}2\\right)', '\\ln\\left(8{,}2\\right)', '\\log\\left(8,2\\right)', '2+\\log\\left(\\left(1{,}5\\right)+x{,}2\\right)'])('in %s is unclear, as in the text field', (latex) => {
    expect(notSavedReason({ type: 'symbolic' }, { text: textOf(latex) }, false, false)).toBe('unreadable');
  });

  it.each([
    ['\\lg\\left(2{,}5\\right)', 'lg(2.5)'],
    ['\\log\\left(x\\right)+2{,}5', 'log(x)+2.5'],
    ['\\log\\left(\\left(1{,}5\\right)\\right)', 'log((1.5))'],
  ])('in %s is a decimal comma', (latex, text) => expect(toAnswer({ type: 'symbolic' }, { text: textOf(latex) })).toBe(toAnswer({ type: 'symbolic' }, { text })));

  it.each([
    ['2{,}', '2.□'],
    ['2.', '2.□'],
    ['\\ln\\left(2.\\right)', 'ln(2.□)'],
    ['\\frac{2.}{x}', '2.□/x'],
    ['2{,}+x', '2.□+x'],
  ])('or a point in %s waits for its digits', (latex, text) => {
    expect(textOf(latex)).toBe(text);
    expect(toAnswer({ type: 'symbolic' }, { text })).toBeUndefined();
    expect(notSavedReason({ type: 'symbolic' }, { text: textOf(latex) }, false, false)).toBe('halfTyped');
  });
  it('or a point before its digits does not', () => expect([textOf('.5'), textOf('\\ln\\left(2.5\\right)')]).toEqual(['.5', 'ln(2.5)']));
});

describe('a draft in the visual editor', () => {
  it.each(['', 'x^2/2+C', '1/2x', '2,5', 'sin 2x', '-(x+1)/(x-1)', '1.5e-3', 'exp(2x)', 'abs(x)', 'x^(-1)', '√2', '$\\frac{1}{2}$', 'pi/2'])('%s is the same formula there', (text) => {
    expect(shows(latexOf(text) ?? '\\alpha', text)).toBe(true);
  });

  it.each(['xy', '√2x', 'x+', '2x =', '1/', '500 cm'])('%s is not shown', (text) => expect(latexOf(text)).toBeUndefined());

  it('is not shown when the editor makes another formula of it', () => {
    expect(shows(latexOf('log(8, 2)') ?? '', 'log(8, 2)')).toBe(false);
    expect(shows('\\ln\\frac{x}{x}', 'ln(x)/x')).toBe(false);
    expect(shows('', 'x')).toBe(false);
  });
});
