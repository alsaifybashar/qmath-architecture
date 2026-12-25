/** The next workflow step of a version, and the status it has before that step. */
export const REVIEW_STEPS = { submit: 'draft', approve: 'review', publish: 'approved' } as const;
export type ReviewStep = keyof typeof REVIEW_STEPS;
