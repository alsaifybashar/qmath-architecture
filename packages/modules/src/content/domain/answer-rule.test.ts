import { describe, expect, it } from 'vitest';
import { answerRuleErrors, gridOf } from './answer-rule.js';
import { missingForPublish, type QuestionPackRow } from './question.js';

const both = (text: string) => ({ en: text, sv: text });
const question = (over: Partial<QuestionPackRow> = {}): QuestionPackRow => ({
  type: 'symbolic', stem: both('?'), answer_key: 'x^2/2 + C', symbolic_form: null, solution: both('!'), tolerance: null, units: null, rubric: null, options: null, variables: null, ...over,
});
const X = { kind: 'antiderivative', variable: 'x' };
const MATRIX = { kind: 'matrix' };
const BASIS = { kind: 'basis' };
const variables = [{ name: 'a', min: 1, max: 3, step: 1 }];
const error = (answer: unknown, feedback: unknown = both('Look again.')) => ({ answer, feedback });
const paths = (over: Partial<QuestionPackRow>) => answerRuleErrors(question(over)).map((e) => e.path);

describe('answerRuleErrors', () => {
  it.each<[string, Partial<QuestionPackRow>]>([
    ['a question without either', {}],
    ['an antiderivative', { answer_rule: X }],
    ['an antiderivative with random numbers', { answer_rule: X, answer_key: 'a*x + C', variables }],
    ['a matrix with decimal commas', { answer_rule: MATRIX, answer_key: '1;2,5|3;4' }],
    ['the largest matrix', { answer_rule: MATRIX, answer_key: Array(5).fill('1;2;3;4;5').join('|') }],
    ['a vector as a basis', { answer_rule: BASIS, answer_key: '1|1' }],
    ['a basis of a plane, with fractions, roots and decimal commas', { answer_rule: BASIS, answer_key: '-1/2;0|2*sqrt(3);0,5|0;1' }],
    ['a typical error of another size', { answer_rule: MATRIX, answer_key: '1|2', typical_errors: [error('1;2')] }],
    ['the variable in a product with a number', { answer_rule: { kind: 'antiderivative', variable: 't' }, answer_key: 'sqrt(3)*2t + C' }],
    ['typical errors of a rule', { answer_rule: X, typical_errors: [error('x^2 + C')] }],
    ['typical errors of a number', { type: 'numeric', answer_key: 4, tolerance: '0.1', units: 'm', typical_errors: [error(-4), error(0)] }],
    ['typical errors of options', { type: 'mc', answer_key: ['A'], options: ['A', 'B'], typical_errors: [error('B')] }],
  ])('accepts %s', (_name, over) => {
    expect(answerRuleErrors(question(over))).toEqual([]);
  });

  it.each<[string, Partial<QuestionPackRow>, string]>([
    ['an unknown rule', { answer_rule: { kind: 'set' } }, 'answerRule'],
    ['a rule that is a text', { answer_rule: 'matrix' }, 'answerRule'],
    ['an antiderivative without a variable', { answer_rule: { kind: 'antiderivative' } }, 'answerRule'],
    ['the variable e', { answer_rule: { kind: 'antiderivative', variable: 'e' } }, 'answerRule'],
    ['an unknown field', { answer_rule: { ...MATRIX, rows: 2 }, answer_key: '1|2' }, 'answerRule'],
    ['a rule on a number', { type: 'numeric', answer_key: 4, answer_rule: MATRIX }, 'answerRule'],
    ['a variable that the key has only inside a name', { answer_rule: { kind: 'antiderivative', variable: 't' }, answer_key: 'sqrt(x) + C' }, 'answerRule'],
    ['a tolerance', { answer_rule: X, tolerance: '0' }, 'answerRule'],
    ['units', { answer_rule: X, units: 'm' }, 'answerRule'],
    ['a symbolic form', { answer_rule: X, symbolic_form: 'x' }, 'answerRule'],
    ['a random number as the variable', { answer_rule: { kind: 'antiderivative', variable: 'a' }, answer_key: 'a*x + C', variables }, 'answerRule'],
    ['a matrix with random numbers', { answer_rule: MATRIX, answer_key: 'a|1', variables }, 'answerRule'],
    ['uneven rows', { answer_rule: MATRIX, answer_key: '1;2|3' }, 'answerKey'],
    ['an empty cell', { answer_rule: MATRIX, answer_key: '1; |3;4' }, 'answerKey'],
    ['six rows', { answer_rule: MATRIX, answer_key: '1|2|3|4|5|6' }, 'answerKey'],
    ['six columns', { answer_rule: MATRIX, answer_key: '1;2;3;4;5;6' }, 'answerKey'],
    ['a letter in a basis', { answer_rule: BASIS, answer_key: 'a|1' }, 'answerKey'],
    ['the zero vector as a basis', { answer_rule: BASIS, answer_key: '0|0' }, 'answerKey'],
    ['a basis of vectors that depend on each other', { answer_rule: BASIS, answer_key: '1;2|2;4' }, 'answerKey'],
    ['a basis with more vectors than rows', { answer_rule: BASIS, answer_key: '1;2' }, 'answerKey'],
    ['a basis with an undefined number', { answer_rule: BASIS, answer_key: '1/0|1' }, 'answerKey'],
    ['a typical error of a matrix with uneven rows', { answer_rule: MATRIX, answer_key: '1|2', typical_errors: [error('1;2|3')] }, 'typicalErrors.0.answer'],
    ['the zero vector as a typical error of a basis, which never matches', { answer_rule: BASIS, answer_key: '1|2', typical_errors: [error('0|0')] }, 'typicalErrors.0.answer'],
    ['no typical error', { typical_errors: [] }, 'typicalErrors'],
    ['six typical errors', { typical_errors: Array(6).fill(error('x')) }, 'typicalErrors'],
    ['a text in one language', { typical_errors: [error('x', { en: 'a' })] }, 'typicalErrors'],
    ['a blank text', { typical_errors: [error('x', { en: 'a', sv: ' ' })] }, 'typicalErrors'],
    ['typical errors of true/false', { type: 'tf', answer_key: true, typical_errors: [error('false')] }, 'typicalErrors'],
    ['typical errors with random numbers', { answer_key: 'a*x', variables, typical_errors: [error('x')] }, 'typicalErrors'],
    ['a number as a formula', { typical_errors: [error('x'), error(4)] }, 'typicalErrors.1.answer'],
    ['a blank formula', { typical_errors: [error(' ')] }, 'typicalErrors.0.answer'],
    ['a formula that is too long', { typical_errors: [error('x'.repeat(501))] }, 'typicalErrors.0.answer'],
    ['a text as a number', { type: 'numeric', answer_key: 4, typical_errors: [error('4')] }, 'typicalErrors.0.answer'],
    ['a formula written as the key is', { typical_errors: [error('x^2/2+C')] }, 'typicalErrors.0.answer'],
    ['the right number', { type: 'numeric', answer_key: 4, typical_errors: [error(5), error(4.0)] }, 'typicalErrors.1.answer'],
    ['a matrix written as the key is', { answer_rule: MATRIX, answer_key: '1|2', typical_errors: [error('1 | 2')] }, 'typicalErrors.0.answer'],
    ['an option when the key is no list', { type: 'mc', answer_key: 3, options: ['A', 'B'], typical_errors: [error('C')] }, 'typicalErrors.0.answer'],
    ['the right option', { type: 'mc', answer_key: ['A'], options: ['A', 'B'], typical_errors: [error('A')] }, 'typicalErrors.0.answer'],
    ['no option at all', { type: 'mc', answer_key: ['A'], options: ['A', 'B'], typical_errors: [error('C')] }, 'typicalErrors.0.answer'],
  ])('refuses %s', (_name, over, path) => {
    expect(paths(over)).toEqual([path]);
  });

  it('names the problem and the part that is wrong, for the console', () => {
    expect(answerRuleErrors(question({ answer_rule: BASIS, answer_key: '1;0| 2sqrt(3);1', typical_errors: [error('6;1|a;2')] }))).toMatchObject([
      { path: 'answerKey', problem: 'basisNumber', value: '2sqrt(3)' },
      { path: 'typicalErrors.0.answer', problem: 'basisNumber', value: 'a' },
    ]);
  });

  it('keeps a faulty rule or typical error from being published, each named once', () => {
    expect(missingForPublish(question({ answer_rule: X, typical_errors: [error('x')] }))).toEqual([]);
    expect(missingForPublish(question({ answer_rule: { ...MATRIX }, answer_key: '1;2|3', tolerance: '1', typical_errors: [error(1), error(2)] }))).toEqual(['answerRule', 'typicalErrors']);
  });
});

describe('gridOf', () => {
  it('gives the size of a matrix, a vector and a basis, and of nothing else', () => {
    expect(gridOf({ kind: 'matrix' }, '1;2;3|4;5;6')).toEqual({ rows: 2, cols: 3 });
    expect(gridOf({ kind: 'matrix' }, '1|2|3')).toEqual({ rows: 3, cols: 1 });
    expect(gridOf({ kind: 'basis' }, '1;0|0;1|0;0')).toEqual({ rows: 3, cols: 2 });
    expect(gridOf({ kind: 'antiderivative', variable: 'x' }, 'x')).toBeUndefined();
    expect(gridOf(null, '1;2')).toBeUndefined();
    expect(gridOf(undefined, 4)).toBeUndefined();
  });
});
