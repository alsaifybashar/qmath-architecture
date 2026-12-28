// No imports: the CMS pages that run in the browser read this, and zod (via the rest of the events) would ship code that the CSP refuses.
/** The level of an exercise (LRN-57). */
export const DIFFICULTY_LEVELS = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTY_LEVELS)[number];
