export type Tier = 'free' | 'paid';
export type QuotaKind = 'question' | 'grading';
export type DegradedReason = 'cap85' | 'cap95' | 'pool85' | 'pool100' | 'userSoftCap';
export type GlobalState = 'normal' | 'cap70' | 'cap85' | 'cap95' | 'cap100';
export type PoolState = 'normal' | 'pool85' | 'pool100';

export interface Spend {
  capMicros: number;
  /** Spent plus reserved. */
  usedMicros: number;
}

export interface LadderInput {
  tier: Tier;
  kind: QuotaKind;
  global: Spend;
  pool: Spend;
  userSpendMicros: number;
  softCapMicros: number;
}

/** `noDeep` and `haikuOnly` have the shape of @qmath/ai-core's RouteOptions. */
export interface LadderStep {
  refuse: boolean;
  noDeep: boolean;
  haikuOnly: boolean;
  reason: DegradedReason | null;
  globalState: GlobalState;
  poolState: PoolState;
  spendSoftCapReached: boolean;
}

// A cap of 0 means nothing may be spent, so it counts as full.
const ratio = (s: Spend) => (s.capMicros > 0 ? s.usedMicros / s.capMicros : 1);

/** The degradation ladder (README §5.4, ADR-0015, ADR-0035): global on Σ pools, then the tier pool, then the user. */
export function ladder(input: LadderInput): LadderStep {
  const g = ratio(input.global);
  const p = ratio(input.pool);
  const free = input.tier === 'free';
  const globalState: GlobalState = g >= 1 ? 'cap100' : g >= 0.95 ? 'cap95' : g >= 0.85 ? 'cap85' : g >= 0.7 ? 'cap70' : 'normal';
  const poolState: PoolState = p >= 1 ? 'pool100' : p >= 0.85 ? 'pool85' : 'normal';
  const spendSoftCapReached = input.userSpendMicros >= input.softCapMicros;
  // At 95 % the free tutor pauses; AI grading keeps running until the hard cut-off.
  const refuse = g >= 1 || (free && g >= 0.95 && input.kind === 'question');

  const step = (reason: DegradedReason | null, haikuOnly: boolean, noDeep: boolean): LadderStep => ({
    refuse, noDeep, haikuOnly, reason, globalState, poolState, spendSoftCapReached,
  });
  if (g >= 0.95) return step('cap95', true, true);
  if (p >= 1) return step('pool100', true, true);
  if (spendSoftCapReached) return step('userSoftCap', true, true);
  if (free && g >= 0.85) return step('cap85', false, true);
  if (p >= 0.85) return step('pool85', false, true);
  return step(null, false, false);
}
