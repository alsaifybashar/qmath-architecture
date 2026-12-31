import { describe, expect, it } from 'vitest';
import { faultyBox, notSavedReason, toAnswer, toDraft } from './answers';
import { boxesOf, joinBoxes } from './grid';
import { matrixLatex } from './grid-input';
import { examMessages, unreadableText } from './messages';

const grid = { rows: 2, cols: 2 };
const q = { type: 'symbolic', grid };

describe('the text of a matrix', () => {
  it.each([
    [['1', '2', '3', '4'], '1;2|3;4'],
    [['1', '', '', '4'], '1;|;4'],
    [['', ' ', '', ''], ''],
  ])('of %j is "%s", and gives the boxes back', (boxes, text) => {
    expect(joinBoxes(boxes, grid)).toBe(text);
    if (text !== '') expect(boxesOf(text, grid)).toEqual(boxes);
  });

  it.each(['|x|', '1;2', ';', '\\left|x', '||'])('never moves a value to another box when one holds %s', (typed) => {
    for (let i = 0; i < 4; i++) {
      const boxes = ['1', '2', '3', '4'].map((box, at) => (at === i ? typed : box));
      expect(boxesOf(joinBoxes(boxes, grid), grid)).toEqual(boxes);
      const sent = String(toAnswer(q, { text: joinBoxes(boxes, grid) }));
      expect(sent.split('|').map((row) => row.split(';').length)).toEqual([2, 2]);
      expect(boxesOf(sent, grid)).toEqual(boxes);
    }
  });

  it('does not fit another size', () => {
    for (const text of ['x', '1;2', '1;2|3', '1|2|3|4', '1;2|3;4|5;6']) expect(boxesOf(text, grid)).toBeUndefined();
  });
});

describe('the answer of a matrix', () => {
  it('converts each box by itself, and stays the same after a reload', () => {
    const text = joinBoxes(['\\left|x\\right|', '√2', '2,5', 'sin^2(x)'], grid);
    const sent = toAnswer(q, { text });
    expect(sent).toBe('abs(x);sqrt(2)|2,5;sin(x)^2');
    expect(toAnswer(q, toDraft(sent))).toBe(sent);
  });

  it.each([
    ['an empty box', '1;2|;4', { index: 2, reason: 'unfinished' }, 'Saved when every box is filled. Row 2, column 1 is empty.'],
    ['an unclear comma', '1;1,2,3|3;4', { index: 1, reason: 'unreadable' }, 'Row 1, column 2. This answer is not saved: the comma'],
    ['an empty box before an unclear comma', ';1,2,3|3;4', { index: 1, reason: 'unreadable' }, 'Row 1, column 2. This answer is not saved: the comma'],
    ['a decimal comma without digits', '1;2,|3;4', { index: 1, reason: 'halfTyped' }, 'Row 1, column 2. Saved when the digits after the comma are there.'],
    ['an empty place in a formula', '1;1/□|3;4', { index: 1, reason: 'halfTyped' }, 'Row 1, column 2. Saved when the empty place in the formula is filled.'],
    ['an empty box after such a comma', '1;2,|;4', { index: 2, reason: 'unfinished' }, 'Row 2, column 1 is empty.'],
    ['another size', '1;2', { index: 0, reason: 'unfinished' }, 'Row 1, column 1 is empty'],
  ])('is none with %s, and names the box', (_, text, faulty, words) => {
    expect(toAnswer(q, { text })).toBeUndefined();
    expect(notSavedReason(q, { text }, false, false)).toBe(faulty.reason);
    expect(faultyBox(text, grid)).toEqual(faulty);
    expect(unreadableText(examMessages('en'), q, { text })).toContain(words);
  });

  it('is empty when all boxes are', () => {
    expect(notSavedReason(q, { text: '' }, false, false)).toBeUndefined();
    expect(notSavedReason(q, { text: '' }, true, false)).toBe('empty');
  });

  it('leaves a question without a grid as it was', () => {
    expect(toAnswer({ type: 'symbolic' }, { text: '1;|x|' })).toBe('1;|x|');
  });

  it('is drawn with open places for boxes that are empty or not read', () => {
    expect(matrixLatex(['1/2', '', 'x^', '='], 2)).toBe('\\begin{pmatrix}\\frac{1}{2} & \\square \\\\ \\ldots & \\ldots\\end{pmatrix}');
  });
});
