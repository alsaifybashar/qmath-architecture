import { z } from 'zod';
import type { Locale } from './catalog.js';
import { parseExpression } from './expression.js';
import { toFloat } from './number.js';
import type { QuestionPackRow } from './question.js';
import type { Variable } from './variables.js';

/** When an answer to a symbolic question equals the key (ADR-0064); without one, when it has the same value. */
export type AnswerRule = { kind: 'antiderivative'; variable: string } | { kind: 'matrix' } | { kind: 'basis' };

/** A wrong answer that the author expects: an option of an mc question, a number, or a formula in the form of the key. */
export interface TypicalError {
  answer: string | number;
  feedback: Record<Locale, string>;
}

const MAX_CELLS = 5;
/** As long as a symbolic form: five of them and the key stay far below the 16 KB the grader reads. */
const MAX_FORMULA = 500;

const RULE_FORM = 'Must be an antiderivative with a variable of one letter other than e, a matrix or a basis';
// e is the number, for the grader too.
export const ruleSchema = z.union(
  [z.strictObject({ kind: z.literal('antiderivative'), variable: z.string().regex(/^[A-Za-df-z]$/) }), z.strictObject({ kind: z.enum(['matrix', 'basis']) })],
  RULE_FORM,
);
const text = z.string().max(500).regex(/\S/, 'A typical error needs a text in both languages');
export const errorsSchema = z.array(z.strictObject({ answer: z.union([z.string(), z.number()]), feedback: z.strictObject({ en: text, sv: text }) })).min(1).max(5);

/** The cells of a matrix or basis key: `;` separates cells and `|` rows, as in the grader. */
const cellsOf = (key: string): string[][] => key.split('|').map((row) => row.split(';'));

/** How large the answer to a matrix or basis question is; all that a student learns about its rule. */
export function gridOf(rule: AnswerRule | null | undefined, key: unknown): { rows: number; cols: number } | undefined {
  if (!rule || rule.kind === 'antiderivative' || typeof key !== 'string') return undefined;
  const cells = cellsOf(key);
  return { rows: cells.length, cols: cells[0]?.length ?? 0 };
}

/** The cells, when every row is as long as the first and no cell is empty. */
function matrixOf(text: unknown): string[][] | undefined {
  const cells = typeof text === 'string' ? cellsOf(text) : [];
  const cols = cells[0]?.length ?? 0;
  const fits = cols > 0 && cols <= MAX_CELLS && cells.length <= MAX_CELLS && cells.every((row) => row.length === cols && row.every((cell) => cell.trim() !== ''));
  return fits ? cells : undefined;
}

/** Names what is wrong, so that the console can say it in its own language; `value` is the part that is wrong. */
export type RuleProblem =
  | 'ruleForm' | 'ruleType' | 'ruleAlone' | 'ruleRandomVariable' | 'ruleNoVariable' | 'ruleNoRandom' | 'matrixForm' | 'basisNumber' | 'basisDependent'
  | 'typicalForm' | 'typicalType' | 'typicalNoRandom' | 'typicalNumber' | 'typicalText' | 'typicalOption' | 'typicalIsKey';
export interface RuleError {
  path: string;
  message: string;
  problem: RuleProblem;
  value?: string;
}
type Problem = Omit<RuleError, 'path'>;

/** What makes a basis key or typical error useless: the grader could not compare any answer with it (basis_verdict in services/grader). */
function basisProblem(cells: string[][]): Problem | undefined {
  const rows: number[][] = [];
  for (const row of cells) {
    const numbers: number[] = [];
    for (const cell of row) {
      try {
        const value = parseExpression(cell.replace(/(\d),(\d)/g, '$1.$2'), () => false).evaluate(new Map());
        if (!value) throw new Error('has no real value');
        numbers.push(toFloat(value).value);
      } catch (error) {
        return { problem: 'basisNumber', value: cell.trim(), message: `Each cell of a basis is a number, such as 1/2 or 2*sqrt(3): ${(error as Error).message}` };
      }
    }
    rows.push(numbers);
  }
  const base: number[][] = [];
  for (let col = 0; col < (rows[0]?.length ?? 0); col++) {
    let vector = rows.map((row) => row[col] ?? 0);
    const length = Math.hypot(...vector) || 1;
    vector = vector.map((v) => v / length);
    // What is left of it without the vectors before it; twice, against rounding.
    for (const b of [...base, ...base]) {
      const part = vector.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
      vector = vector.map((v, i) => v - part * (b[i] ?? 0));
    }
    const rest = Math.hypot(...vector);
    if (rest < 1e-9) return { problem: 'basisDependent', message: 'The vectors of a basis cannot be zero or depend on each other' };
    base.push(vector.map((v) => v / rest));
  }
  return undefined;
}

function matrixProblem(text: unknown, kind: 'matrix' | 'basis'): Problem | undefined {
  const cells = matrixOf(text);
  if (!cells) return { problem: 'matrixForm', message: `Must be a matrix of at most ${MAX_CELLS} rows and ${MAX_CELLS} columns, such as 1;2|3;4` };
  return kind === 'basis' ? basisProblem(cells) : undefined;
}

export type RuleQuestion = Pick<QuestionPackRow, 'type' | 'answer_key' | 'symbolic_form' | 'tolerance' | 'units' | 'options' | 'variables' | 'answer_rule' | 'typical_errors'>;

const written = (answer: unknown) => String(answer).replace(/\s/g, '');

/** Everything wrong with a question's rule and typical errors; nothing for a question without them. */
export function answerRuleErrors(q: RuleQuestion): RuleError[] {
  const errors: RuleError[] = [];
  const refuse = (path: string, problem: RuleProblem, message: string, value?: string) => void errors.push({ path, message, problem, ...(value === undefined ? {} : { value }) });

  if (q.answer_rule) {
    const { data: rule } = ruleSchema.safeParse(q.answer_rule);
    if (!rule) refuse('answerRule', 'ruleForm', RULE_FORM);
    else if (q.type !== 'symbolic') refuse('answerRule', 'ruleType', 'Only a symbolic question has an answer rule');
    else {
      if (q.tolerance !== null || q.units !== null || q.symbolic_form !== null) refuse('answerRule', 'ruleAlone', 'Cannot be combined with a tolerance, units or a symbolic form');
      if (rule.kind === 'antiderivative') {
        if ((q.variables as Variable[] | null | undefined)?.some((v) => v.name === rule.variable)) refuse('answerRule', 'ruleRandomVariable', `${rule.variable} is a random number of the question`, rule.variable);
        // Without it every answer has the slope of the key, 0, and any letter would be right.
        if (!String(q.answer_key).match(/[A-Za-z]+/g)?.includes(rule.variable)) refuse('answerRule', 'ruleNoVariable', `The answer key has no ${rule.variable}`, rule.variable);
      } else {
        if (q.variables) refuse('answerRule', 'ruleNoRandom', 'A question with random numbers can only have the rule antiderivative');
        const problem = q.variables ? undefined : matrixProblem(q.answer_key, rule.kind);
        if (problem) errors.push({ path: 'answerKey', ...problem });
      }
    }
  }

  const kind = (q.answer_rule as AnswerRule | null | undefined)?.kind;
  if (q.typical_errors) {
    const { data: typical } = errorsSchema.safeParse(q.typical_errors);
    if (!typical) refuse('typicalErrors', 'typicalForm', 'Must be a list of 1 to 5 answers, each with a text in both languages');
    else if (q.type !== 'mc' && q.type !== 'numeric' && q.type !== 'symbolic') refuse('typicalErrors', 'typicalType', 'Only a multiple-choice, numeric or symbolic question has typical errors');
    else if (q.variables) refuse('typicalErrors', 'typicalNoRandom', 'A question with random numbers has no typical errors');
    else {
      const isKey = (answer: string | number) => (Array.isArray(q.answer_key) ? q.answer_key.includes(answer) : written(answer) === written(q.answer_key));
      typical.forEach(({ answer }, i) => {
        const path = `typicalErrors.${i}.answer`;
        if (isKey(answer)) {
          refuse(path, 'typicalIsKey', 'Is written as the answer key is');
        } else if (q.type === 'numeric') {
          if (typeof answer !== 'number') refuse(path, 'typicalNumber', 'Must be a number', answer);
        } else if (typeof answer !== 'string' || answer.trim() === '' || answer.length > MAX_FORMULA) {
          refuse(path, 'typicalText', `Must be a text of at most ${MAX_FORMULA} characters`);
        } else if (q.type === 'mc' && !(q.options as string[] | null)?.includes(answer)) {
          refuse(path, 'typicalOption', 'Must be one of the wrong options', answer);
        } else if (kind === 'matrix' || kind === 'basis') {
          const problem = matrixProblem(answer, kind);
          if (problem) errors.push({ path, ...problem });
        }
      });
    }
  }
  return errors;
}
