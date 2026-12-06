import { createHash, timingSafeEqual } from 'node:crypto';

/** Both values are hashed first, so the comparison time depends on neither length nor content. */
function digestEquals(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right);
}

export interface SharedSecrets {
  current: string;
  /** Present during a rotation window. */
  previous?: string | undefined;
}

/**
 * True when `presented` equals the current or the previous secret, compared in constant time. Every candidate is
 * always compared. Use for shared secrets such as cron or internal webhook tokens.
 */
export function matchesSecret(presented: string | undefined, secrets: SharedSecrets): boolean {
  if (presented === undefined || presented === '') return false;
  const currentMatches = digestEquals(presented, secrets.current);
  const previousMatches = secrets.previous === undefined ? false : digestEquals(presented, secrets.previous);
  return currentMatches || previousMatches;
}
