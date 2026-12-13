/** Bayesian knowledge tracing (README §5.6). Mastery is P(known) for one topic, 0–1. */
export const BKT = { prior: 0.3, transit: 0.1, slip: 0.1, guess: 0.2 } as const;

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
