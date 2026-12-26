import type { Locale } from './catalog.js';
import { variableErrors } from './variables.js';

/** Item types whose question the publisher puts in a grading pack (ADR-0047 point 1). */
export const GRADED_ITEM_TYPES: readonly string[] = ['exercise', 'examQuestion'];

/** A `content.questions` row as the publish check and the grading pack read it. */
export interface QuestionPackRow {
  type: string;
  stem: Record<Locale, string>;
  answer_key: unknown;
  solution: Record<Locale, string> | null;
  tolerance: string | null;
  units: string | null;
  symbolic_form: string | null;
  rubric: unknown;
  options: unknown;
  /** The random numbers of a question (`Variable[]`), checked by `variableErrors`; null when it has none. */
  variables?: unknown;
  /** An exercise item uses this question. */
  in_exercise?: boolean;
}

export const QUESTION_PACK_COLUMNS = `type, stem, answer_key, solution, tolerance::text as tolerance, units, symbolic_form, rubric, options, variables,
  exists (select 1 from content.items i where coalesce(i.question_id, i.id) = questions.question_id and i.item_type = 'exercise') as in_exercise`;

/**
 * What a question still needs before its item may be published (ADR-0047): an answer key and a non-blank solution in
 * each locale. A missing question lacks all of them. The names are api.md's `extra.missing[]` entries.
 * `variables`: a definition that some drawn numbers would break. `examOnly`: only timed exams draw numbers.
 * shortcut: a question that also backs an exercise cannot go live as an exam question either; LRN-04c lifts it.
 */
export function missingForPublish(q: QuestionPackRow | undefined): string[] {
  return [
    ...(q === undefined || q.answer_key === null ? ['answerKey'] : []),
    // An mc question saved before F-08 has no options, and students would see none.
    ...(q?.type === 'mc' && !q.options ? ['options'] : []),
    ...(['en', 'sv'] as const).filter((l) => !q?.solution?.[l]?.trim()).map((l) => `solution.${l}`),
    ...(q?.variables ? [...(variableErrors(q.variables, q).length > 0 ? ['variables'] : []), ...(q.in_exercise ? ['examOnly'] : [])] : []),
  ];
}
