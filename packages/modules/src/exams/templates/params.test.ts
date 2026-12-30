import { describe, expect, it } from 'vitest';
import { drawParams, nextDraw } from './params.js';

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
    expect(drawn?.params).toEqual({ stem: drawn?.stem, answer_key: sum, symbolic_form: null, solution: drawn?.solution, tolerance: '0.01', units: 'm', options: null, rubric: null, answer_rule: null, typical_errors: null });
  });

  it('keeps a question without variables exactly as it is, braces included, and stores it for the attempt', () => {
    const { type: _type, variables: _variables, ...kept } = fixed;
    expect(drawParams([fixed], '1')).toEqual([{ ...fixed, params: { ...kept, answer_rule: null, typical_errors: null } }]);
  });
});

describe('nextDraw', () => {
  const exercise = { ...question, item_id: '01JF9A00000000000000000003', version: 2, lastDraw: null, lastStem: null };
  const stemOf = (userId: string, over: object = {}) => nextDraw(userId, { ...exercise, ...over }).params.stem;

  it('repeats for the same student, exercise, version and number, and changes with each of them', () => {
    expect(nextDraw('A', exercise)).toEqual(nextDraw('A', exercise));
    expect(nextDraw('A', exercise)).toMatchObject({ version: 2, draw: 1 });
    expect(nextDraw('A', { ...exercise, lastDraw: 1 })).toMatchObject({ draw: 2 });
    const stems = [stemOf('A'), stemOf('B'), stemOf('A', { item_id: '01JF9A00000000000000000004' }), stemOf('A', { version: 3 }), stemOf('A', { lastDraw: 1 })];
    expect(new Set(stems.map((s) => s.en)).size).toBe(5);
  });

  it('never gives the same draw other numbers, whatever the newest draw showed', () => {
    const few = { ...exercise, variables: [{ name: 'a', min: 1, max: 2, step: 1 }, { name: 'b', min: 1, max: 1, step: 1 }] };
    const texts = [null, 'What is 1 + 1?', 'What is 2 + 1?'].map((en) => (en === null ? null : { en, sv: en.replace('What is', 'Vad är') }));
    const seen = new Map<number | null, string>();
    for (let lastDraw = 0; lastDraw < 50; lastDraw++) {
      for (const lastStem of texts) {
        const { draw, params } = nextDraw('A', { ...few, lastDraw, lastStem });
        expect(seen.get(draw) ?? params.stem.en).toBe(params.stem.en);
        seen.set(draw, params.stem.en);
      }
    }
    expect(new Set(seen.values()).size).toBe(2);
  });

  it('draws again when the text is the same as before, and gives up when there is no other', () => {
    const two = { variables: [{ name: 'a', min: 1, max: 2, step: 1 }, { name: 'b', min: 1, max: 1, step: 1 }] };
    let repeats = 0;
    for (let n = 1; n <= 100; n++) {
      const lastStem = stemOf('A', { ...two, lastDraw: n });
      if (stemOf('A', { ...two, lastDraw: n, lastStem }).en === lastStem.en) repeats += 1;
    }
    // Five tries at two texts: about 1 of 16 still repeats.
    expect(repeats).toBeLessThan(20);
    const one = { variables: [{ name: 'a', min: 1, max: 1, step: 1 }, { name: 'b', min: 1, max: 1, step: 1 }] };
    expect(stemOf('A', { ...one, lastDraw: 1, lastStem: stemOf('A', one) })).toEqual(stemOf('A', one));
  });

  it('gives an exercise without variables its own question and no draw', () => {
    expect(nextDraw('A', { ...exercise, ...fixed })).toMatchObject({ draw: null, params: { stem: fixed.stem, answer_key: 4 } });
  });
});
