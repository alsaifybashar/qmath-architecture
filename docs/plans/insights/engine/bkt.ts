/** Bayesian knowledge tracing (README §5.6). Mastery is P(known) for one topic, 0–1. */
export const BKT = { prior: 0.3, transit: 0.1, slip: 0.1, guess: 0.2 } as const;

/**
 * Evidence of a right answer by the hints used (0, 1, 2, 3 or more). A right answer found with help shows less
 * knowing than one found alone, but still shows some; the last step holds for more hints. A wrong answer is 0 whatever
 * the hints, and the time taken never changes evidence: a slow student is not a weak one.
 */
export const HINT_EVIDENCE = [1, 0.8, 0.6, 0.4] as const;

/** Part credit is not scaled, so with 3 hints a full-credit answer (0.4) can rate below part credit (task LRN-59, intended). */
/** Scales a fully right answer by the hints used; part credit and wrong answers stay as they are. */
export function hintedEvidence(evidence: number, hintsUsed = 0): number {
  if (round4(evidence) < 1) return evidence;
  return HINT_EVIDENCE[Math.min(Math.max(0, Math.floor(hintsUsed)), HINT_EVIDENCE.length - 1)] ?? 1;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * One observation of a topic. `evidence` is the share answered correctly (1 right, 0 wrong, a fraction for partial
 * credit): the posterior blends the right and wrong updates by it, then the student may learn the topic (transit).
 */
export function traceMastery(mastery: number, evidence: number): number {
  const p = Math.min(1, Math.max(0, mastery));
  const e = Math.min(1, Math.max(0, evidence));
  const { slip, guess, transit } = BKT;
  const right = (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * guess);
  const wrong = (p * slip) / (p * slip + (1 - p) * (1 - guess));
  const posterior = e * right + (1 - e) * wrong;
  return round4(posterior + (1 - posterior) * transit);
}
