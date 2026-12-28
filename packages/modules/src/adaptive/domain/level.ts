import { DIFFICULTY_LEVELS, type Difficulty } from '@qmath/contracts/events/difficulty';

/** Two wrong first answers in a row on a topic. */
export const MISSES_FOR_EASIER = 2;

/** The level that fits a topic: below 0.4 easy, 0.4 to 0.7 medium, above 0.7 hard; easy after two misses in a row (LRN-60). */
export function targetLevel(mastery: number, misses: number): Difficulty {
  return misses >= MISSES_FOR_EASIER || mastery < 0.4 ? 'easy' : mastery > 0.7 ? 'hard' : 'medium';
}

/** 0 for the target level, then growing with the distance from it. An exercise without a level counts as medium. */
export const levelRank = (difficulty: Difficulty | null | undefined, target: Difficulty): number =>
  Math.abs(DIFFICULTY_LEVELS.indexOf(difficulty ?? 'medium') - DIFFICULTY_LEVELS.indexOf(target));
