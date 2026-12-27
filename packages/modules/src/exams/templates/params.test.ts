import { describe, expect, it } from 'vitest';
import { drawParams } from './params.js';

const question = {
  type: 'numeric', stem: { en: 'What is {{a}} + {{b}}?', sv: 'Vad är {{a}} + {{b}}?' }, answer_key: 'a + b' as unknown, symbolic_form: null,
  solution: { en: '{{a}} + {{b}} = {{a + b}}', sv: '{{a}} + {{b}} = {{a + b}}' }, tolerance: '0.01', units: 'm', options: null, rubric: null,
  variables: [{ name: 'a', min: 1, max: 100, step: 1 }, { name: 'b', min: 1, max: 100, step: 1 }],
};
const fixed = { ...question, stem: { en: '{{a}}', sv: '{{a}}' }, answer_key: 4, variables: null };

describe('drawParams', () => {
  it('repeats for the same seed and differs for another', () => {
    const one = drawParams([question, question], '99');
    expect(drawParams([question, question], '99')).toEqual(one);
    expect(drawParams([question, question], '100')[0]?.stem).not.toEqual(one[0]?.stem);
    expect(one[1]?.stem).not.toEqual(one[0]?.stem);
  });

  it.each(['1', '-42', '9223372036854775807'])('keeps text, key and solution in agreement (seed %s)', (seed) => {
    const [drawn] = drawParams([question], seed);
    const [, a, b] = /What is (\d+) \+ (\d+)\?/.exec(drawn?.stem.en as string) as RegExpExecArray;
    const sum = Number(a) + Number(b);
    expect(drawn?.answer_key).toBe(sum);
    expect(drawn?.solution?.sv).toBe(`${a} + ${b} = ${sum}`);
    expect(drawn?.params).toEqual({ stem: drawn?.stem, answer_key: sum, symbolic_form: null, solution: drawn?.solution, tolerance: '0.01', units: 'm', options: null, rubric: null });
  });

  it('keeps a question without variables exactly as it is, braces included, and stores it for the attempt', () => {
    const { type: _type, variables: _variables, ...kept } = fixed;
    expect(drawParams([fixed], '1')).toEqual([{ ...fixed, params: kept }]);
  });
});
