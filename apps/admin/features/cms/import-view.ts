import type { ImportQuestion } from './import-file';
import type { PlannedFile } from './import-plan';

export type Verdict = 'ready' | 'errors' | 'refused' | 'imported' | 'waiting';

export const QUESTION_TYPES = ['mc', 'tf', 'numeric', 'symbolic', 'aiGraded'] as const;

/** Per type, in a fixed order, only the types that occur. */
export function typeCounts(questions: readonly Pick<ImportQuestion, 'type'>[] = []): { type: string; count: number }[] {
  const seen = new Map<string, number>();
  for (const { type } of questions) seen.set(type, (seen.get(type) ?? 0) + 1);
  const known: string[] = [...QUESTION_TYPES];
  const rest = [...seen.keys()].filter((t) => !known.includes(t));
  return [...known, ...rest].flatMap((type) => (seen.has(type) ? [{ type, count: seen.get(type) as number }] : []));
}

/**
 * What a chosen file is: its own errors first, then the server's refusal, then whether an earlier file stops it.
 * A file without errors after the first one with errors, or after a refusal, is not imported yet.
 */
export function verdicts(plan: readonly PlannedFile[], refusedName?: string): Verdict[] {
  const firstStop = plan.findIndex((p) => p.problems.length > 0 || p.name === refusedName);
  return plan.map((p, i) => {
    if (p.name === refusedName) return 'refused';
    if (p.problems.length > 0) return 'errors';
    return firstStop !== -1 && i > firstStop ? 'waiting' : 'ready';
  });
}

export interface Totals {
  files: number;
  ready: number;
  errorFiles: number;
  errors: number;
  exercises: number;
  examQuestions: number;
  newChapters: number;
  newTopics: number;
}

/** Counts of what the import would create: only files with the verdict `ready`, which are the ones it reaches. */
export function totals(plan: readonly PlannedFile[], states: readonly Verdict[]): Totals {
  const ok = plan.filter((_, i) => states[i] === 'ready');
  return {
    files: plan.length,
    ready: ok.length,
    errorFiles: plan.filter((p) => p.problems.length > 0).length,
    errors: plan.reduce((n, p) => n + p.problems.length, 0),
    exercises: ok.reduce((n, p) => n + (p.file?.exercises?.length ?? 0), 0),
    examQuestions: ok.reduce((n, p) => n + (p.file?.examQuestions?.length ?? 0), 0),
    newChapters: ok.filter((p) => p.newChapter).length,
    newTopics: ok.reduce((n, p) => n + p.newTopics.length, 0),
  };
}

/** 1 choose, 2 read the list, 3 fix errors, 4 import. */
export function currentStep(chosen: number, errors: number, ran: boolean): 1 | 2 | 3 | 4 {
  if (ran) return 4;
  if (chosen === 0) return 1;
  return errors > 0 ? 3 : 2;
}

export const formatSize = (bytes: number): string => (bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} kB`);
