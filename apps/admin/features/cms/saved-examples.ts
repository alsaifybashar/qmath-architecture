import type { AdminComponents } from '@qmath/contracts/api';
import { questionExamples, type QuestionExample } from '@qmath/modules/content/admin';
import { ProblemError } from '@qmath/server';

/** Examples of a saved question with random numbers; none (an empty list) when its definition is refused today. */
export function savedExamples(q: AdminComponents['schemas']['Question']): { version: number; examples: QuestionExample[] } | undefined {
  if (q.variables === undefined) return undefined;
  try {
    return { version: q.version, examples: questionExamples(q) };
  } catch (error) {
    if (!(error instanceof ProblemError)) throw error;
    return { version: q.version, examples: [] };
  }
}
