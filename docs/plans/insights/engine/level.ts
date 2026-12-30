// Prototype stand-in for the import from '@qmath/contracts/events/difficulty'; the rest is domain/level.ts from origin/main.
export type Difficulty = 'easy' | 'medium' | 'hard';
const DIFFICULTY_LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];

/** Below this a topic is weak; from `STRONG` up its review comes due (ranking.ts). */
export const WEAK = 0.4;
export const STRONG = 0.7;

/** Two wrong first answers in a row on a topic. */
export const MISSES_FOR_EASIER = 2;

/**
 * The level that fits a topic: easy below `WEAK`, medium from `WEAK` up to and including `STRONG`, hard above it; easy after two
 * misses in a row (LRN-60). Exactly `STRONG` is medium here, while a review is due from `STRONG` on.
 */
export function targetLevel(mastery: number, misses: number): Difficulty {
  return misses >= MISSES_FOR_EASIER || mastery < WEAK ? 'easy' : mastery > STRONG ? 'hard' : 'medium';
}

/** 0 for the target level, then growing with the distance from it. An exercise without a level counts as medium. */
export const levelRank = (difficulty: Difficulty | null | undefined, target: Difficulty): number =>
  Math.abs(DIFFICULTY_LEVELS.indexOf(difficulty ?? 'medium') - DIFFICULTY_LEVELS.indexOf(target));
