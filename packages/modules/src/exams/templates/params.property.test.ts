import { describe, expect, it } from 'vitest';
import { parseExpression } from '../../content/domain/expression.js';
import { decimal } from '../../content/domain/number.js';
import { variableErrors, type Variable } from '../../content/domain/variables.js';
import { checkAnswer } from '../domain/grading.js';
import { drawParams } from './params.js';
import { seededRandom } from './prng.js';

const NAMES = ['a', 'b', 'c'];

/** The value of a shown stem, read as a student would: the maths as typeset, with its brackets, commas and powers. */
function readAsShown(stem: string): ReturnType<ReturnType<typeof parseExpression>['evaluate']> {
  let typed = (/\$(.*)\$/.exec(stem)?.[1] ?? '').replaceAll('{,}', '.').replaceAll('\\cdot', '*');
  for (let last = ''; last !== typed; ) {
    last = typed;
    typed = typed
      // Braces are invisible, so they give a number no brackets of its own.
      .replace(/(?<!\\frac|\})\{([^{}]*)\}/g, '$1')
      .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))');
  }
  return parseExpression(typed, () => false).evaluate(new Map());
}

describe('questions that pass the publish check (LRN-04a)', () => {
  it('grade the answer to the question as shown as correct, for every seed tried', () => {
    const random = seededRandom('20270102');
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
    /** One random formula, as its key and as its LaTeX. */
    const formula = (depth: number): { key: string; tex: string } => {
      if (depth === 0) {
        const name = pick(NAMES);
        return random() < 0.8 ? { key: name, tex: `{{${name}}}` } : { key: '2', tex: '2' };
      }
      const [x, y] = [formula(depth - 1), formula(0)];
      switch (pick(['+', '-', '*', '/', '^'])) {
        case '+': return { key: `(${x.key}) + ${y.key}`, tex: `${x.tex} + ${y.tex}` };
        case '-': return { key: `(${x.key}) - ${y.key}`, tex: `${x.tex} - ${y.tex}` };
        case '*': return { key: `(${x.key}) * ${y.key}`, tex: `(${x.tex}) \\cdot ${y.tex}` };
        case '/': return { key: `(${x.key}) / ${y.key}`, tex: `\\frac{${x.tex}}{${y.tex}}` };
        default: return { key: `${y.key}^2 + (${x.key})`, tex: `${y.tex}^2 + ${x.tex}` };
      }
    };

    let accepted = 0;
    let refused = 0;
    for (let n = 0; n < 600; n++) {
      const variables: Variable[] = NAMES.map((name) => {
        const step = pick([1, 0.5, 0.1, 0.01, 7]);
        const min = pick([-3, -0.2, 0, 1, 99.9, 1000]);
        return { name, min, max: Number((min + pick([1, 2, 3]) * step).toFixed(6)), step, ...(random() < 0.5 ? { exclude: [0] } : {}) };
      });
      const { key, tex } = formula(pick([1, 2]));
      const stem = `Compute $${tex}$.`;
      const question = {
        type: 'numeric' as const, stem: { en: stem, sv: stem }, answer_key: key as unknown, symbolic_form: null, solution: null,
        tolerance: pick([null, null, '0.01']), units: null, options: null, rubric: null, variables,
      };
      if (variableErrors(variables, question).length > 0) {
        refused += 1;
        continue;
      }
      accepted += 1;
      for (let seed = 0; seed < 5; seed++) {
        const [drawn] = drawParams([question], String(seed));
        for (const locale of ['en', 'sv'] as const) {
          const tolerance = Number(question.tolerance ?? 0);
          const answer = readAsShown(drawn?.stem[locale] ?? '');
          const typed = answer && decimal(answer, tolerance);
          const graded = typed && checkAnswer({ type: 'numeric', answerKey: drawn?.answer_key, tolerance, units: null, symbolicForm: null, rubric: null }, Number(typed));
          expect(graded, `${key} as ${drawn?.stem[locale]}: ${typed} against ${String(drawn?.answer_key)}`).toMatchObject({ correct: true });
        }
      }
    }
    expect(accepted).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(50);
  }, 60_000);
});
