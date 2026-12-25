/**
 * One press runs at most a page of the review list. Measured locally: about 15 ms and 25 queries per step, so 40 steps
 * take about 10 s at 10 ms per query. No step starts after the budget, which leaves 10 s of the 25 s of an admin route.
 */
export const BATCH_MAX = 40;
export const BATCH_BUDGET_MS = 15_000;
