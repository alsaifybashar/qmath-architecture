import { problems } from '@qmath/server';
import type { QuestionType } from '../domain/grading.js';
import { seededRandom, shuffle } from './prng.js';

/** `exams.templates.selection`: which published questions of the course may be drawn. Empty means all of them. */
export interface Selection {
  topicIds?: string[];
  types?: QuestionType[];
}

export interface Candidate {
  questionId: string;
  version: number;
  type: QuestionType;
  topicIds: string[];
}

export interface DrawnItem {
  questionId: string;
  questionVersion: number;
  position: number;
}

const TYPES: readonly QuestionType[] = ['mc', 'tf', 'numeric', 'symbolic', 'aiGraded'];
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Validates selection JSON from the content projection; unknown keys are rejected so a typo cannot widen the pool. */
export function parseSelection(input: unknown): Selection {
  if (input === null || input === undefined) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('selection must be an object');
  const { topicIds, types, ...rest } = input as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw new Error(`selection has unknown keys: ${Object.keys(rest).join(', ')}`);
  if (topicIds !== undefined && !isStringArray(topicIds)) throw new Error('selection.topicIds must be strings');
  if (types !== undefined && !(isStringArray(types) && types.every((t) => TYPES.includes(t as QuestionType)))) {
    throw new Error('selection.types has an unknown question type');
  }
  return { ...(topicIds && { topicIds }), ...(types && { types: types as QuestionType[] }) };
}

/**
 * Draws `count` questions from the candidates, in a seeded random order. Candidates are sorted by ID first, so the
 * draw depends only on the seed and the pool, never on the order Postgres returned rows in.
 */
export function drawExam(
  candidates: readonly Candidate[],
  selection: Selection,
  count: number,
  seed: string | bigint,
  /** Practice, weakest first: questions of the first topic come first, then those of the next, then the rest, each in the seeded order. */
  leadTopics: readonly string[] = [],
): DrawnItem[] {
  const topics = selection.topicIds && new Set(selection.topicIds);
  const pool = candidates
    .filter((c) => !selection.types || selection.types.includes(c.type))
    .filter((c) => !topics || c.topicIds.some((t) => topics.has(t)))
    .sort((a, b) => (a.questionId < b.questionId ? -1 : a.questionId > b.questionId ? 1 : 0));
  if (pool.length < count) {
    throw problems.conflict({ detail: `The template needs ${count} published questions; ${pool.length} are available.` });
  }
  // Stable sort: by the weakest lead topic a question covers (the list is weakest first), then the seeded order.
  const rank = (c: Candidate) => Math.min(...c.topicIds.map((t) => leadTopics.indexOf(t) + 1 || Infinity));
  const ordered = shuffle(pool, seededRandom(seed)).sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
  return ordered
    .slice(0, count)
    .map((c, position) => ({ questionId: c.questionId, questionVersion: c.version, position }));
}
