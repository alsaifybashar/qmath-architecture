import { drawValues, fillQuestion } from '../../content/exam-source/index.js';
import type { Variable, VariableQuestion } from '../../content/exam-source/index.js';
import { seededRandom } from './prng.js';

type Source = VariableQuestion & { options?: unknown; units: unknown; rubric: unknown; variables: Variable[] | null };

/** What an attempt keeps of `question_bank`: all that decides what the student sees and how the answer is graded. */
export const KEPT_COLUMNS = ['stem', 'options', 'answer_key', 'symbolic_form', 'solution', 'tolerance', 'units', 'rubric'] as const;

/**
 * Draws the numbers of an attempt's questions, in exam order, from the attempt's seed. `params` is what the item stores:
 * the `question_bank` columns as this attempt has them, so every later read, grade and review sees the same text, key
 * and solution, also after the question is published again. It holds the key and never leaves the module.
 */
export function drawParams<Q extends Source>(questions: readonly Q[], seed: string): (Q & { params: object })[] {
  // Not the sequence that picked the questions, which starts at the seed itself.
  const random = seededRandom(BigInt(seed) + 1n);
  return questions.map((q) => {
    const drawn = q.variables ? { ...q, ...fillQuestion(q, drawValues(q.variables, random)) } : q;
    return { ...drawn, params: Object.fromEntries(KEPT_COLUMNS.map((column) => [column, drawn[column]])) };
  });
}
