import { describe, expect, it } from 'vitest';
import { parseExpression } from '../../content/domain/expression.js';
import { decimal, fromNumber, toFloat } from '../../content/domain/number.js';
import { variableErrors, type Variable } from '../../content/domain/variables.js';
import { checkAnswer } from '../domain/grading.js';
import { drawParams } from './params.js';
import { seededRandom } from './prng.js';

const NAMES = ['a', 'b', 'c'];

const X = new Map([['x', fromNumber(1.7)]]);

const MATHS_SQUARES = ['^2', '^{2}', '²', '\\,^2', '{}^2', '\\hspace{1pt}^2', '\\mkern1mu^2', '\\color{red}^2'];
const PLAIN_SQUARES = ['^2', '²', ' ²', '\\^2', '&sup2;', '**²'];

/** The value of a shown stem, read as a student would: as typeset, with its brackets, commas and powers. */
function readAsShown(stem: string): ReturnType<ReturnType<typeof parseExpression>['evaluate']> {
  let typed = (/^Compute: \$?(.*?)\$?\.$/.exec(stem)?.[1] ?? '')
    .replace(/\\hspace\{1pt\}|\\mkern1mu|\\color\{red\}|\\,|\*\*/g, '')
    .replaceAll('{,}', '.').replaceAll(',', '.').replaceAll('\\cdot', '*')
    .replace(/²|&sup2;|\\\^2/g, '^2');
  for (let last = ''; last !== typed; ) {
    last = typed;
    typed = typed
      // Braces are invisible, so they give a number no brackets of its own.
      .replace(/(?<!\\frac|\})\{([^{}]*)\}/g, '$1')
      .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))');
  }
  return parseExpression(typed, (name) => name === 'x').evaluate(X);
}

describe('questions that pass the publish check (LRN-04a)', () => {
  it('grade the answer to the question as shown as correct, for every seed tried', () => {
    const random = seededRandom('20270102');
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
    /** One random formula, as its key and as its LaTeX. */
    const formula = (depth: number, symbol: string, squares: readonly string[]): { key: string; tex: string } => {
      if (depth === 0) {
        if (symbol && random() < 0.3) return { key: symbol, tex: symbol };
        const name = pick(NAMES);
        return random() < 0.8 ? { key: name, tex: `{{${name}}}` } : { key: '2', tex: '2' };
      }
      const [x, y] = [formula(depth - 1, symbol, squares), formula(0, symbol, squares)];
      switch (pick(['+', '-', '*', '/', '^'])) {
        case '+': return { key: `(${x.key}) + ${y.key}`, tex: `${x.tex} + ${y.tex}` };
        case '-': return { key: `(${x.key}) - ${y.key}`, tex: `${x.tex} - ${y.tex}` };
        case '*': return { key: `(${x.key}) * ${y.key}`, tex: `(${x.tex}) \\cdot ${y.tex}` };
        case '/': return { key: `(${x.key}) / ${y.key}`, tex: `\\frac{${x.tex}}{${y.tex}}` };
        default: return { key: `${y.key}^2 + (${x.key})`, tex: `${y.tex}${pick(squares)} + ${x.tex}` };
      }
    };

    const accepted = { numeric: 0, symbolic: 0 };
    let refused = 0;
    for (let n = 0; n < 1500; n++) {
      const variables: Variable[] = NAMES.map((name) => {
        const step = pick([1, 0.5, 0.1, 0.01, 7]);
        const min = pick([-3, -0.2, 0, 1, 99.9, 1000]);
        return { name, min, max: Number((min + pick([1, 2, 3]) * step).toFixed(6)), step, ...(random() < 0.5 ? { exclude: [0] } : {}) };
      });
      const type = pick(['numeric', 'numeric', 'symbolic'] as const);
      const plain = random() < 0.3;
      const { key, tex } = formula(pick([1, 2]), type === 'symbolic' ? 'x' : '', plain ? PLAIN_SQUARES : MATHS_SQUARES);
      if (plain && /frac|cdot/.test(tex)) continue;
      const stem = plain ? `Compute: ${tex}.` : `Compute: $${tex}$.`;
      const question = {
        type, stem: { en: stem, sv: stem }, answer_key: key as unknown, symbolic_form: null, solution: null,
        tolerance: type === 'numeric' ? pick([null, null, '0.01']) : null, units: null, options: null, rubric: null, variables,
      };
      if (variableErrors(variables, question).length > 0) {
        refused += 1;
        continue;
      }
      accepted[type] += 1;
      for (let seed = 0; seed < 5; seed++) {
        const [drawn] = drawParams([question], String(seed));
        for (const locale of ['en', 'sv'] as const) {
          const tolerance = Number(question.tolerance ?? 0);
          const answer = readAsShown(drawn?.stem[locale] ?? '');
          if (type === 'symbolic') {
            // Not the SymPy grader itself: the filled key and the shown formula have the same value at a point.
            const key = parseExpression(String(drawn?.answer_key), (name) => name === 'x').evaluate(X);
            expect(answer && toFloat(answer).value, `${String(drawn?.answer_key)} as ${drawn?.stem[locale]}`).toBeCloseTo(key ? toFloat(key).value : NaN, 6);
            continue;
          }
          const typed = answer && decimal(answer, tolerance);
          const graded = typed && checkAnswer({ type: 'numeric', answerKey: drawn?.answer_key, tolerance, units: null, symbolicForm: null, rubric: null }, Number(typed));
          expect(graded, `${key} as ${drawn?.stem[locale]}: ${typed} against ${String(drawn?.answer_key)}`).toMatchObject({ correct: true });
        }
      }
    }
    expect(accepted.numeric).toBeGreaterThan(200);
    expect(accepted.symbolic).toBeGreaterThan(100);
    expect(refused).toBeGreaterThan(50);
  }, 60_000);
});
