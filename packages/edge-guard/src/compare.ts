import { createHash, timingSafeEqual } from 'node:crypto';

export const ORIGIN_HEADER = 'x-qmath-origin';

/** Both values are hashed first, so the comparison time depends on neither length nor content. */
function digestEquals(a: string, b: string): boolean {
  const left = createHash('sha256').update(a, 'utf8').digest();
  const right = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(left, right);
}

export interface OriginSecrets {
  current: string;
  /** Present during the rotation window (Secrets Manager `AWSPREVIOUS`). */
  previous?: string | undefined;
}

/** True when `presented` equals the current or the previous secret. Every candidate is always compared. */
export function matchesOriginSecret(presented: string | undefined, secrets: OriginSecrets): boolean {
  if (presented === undefined || presented === '') return false;
  const currentMatches = digestEquals(presented, secrets.current);
  const previousMatches = secrets.previous === undefined ? false : digestEquals(presented, secrets.previous);
  return currentMatches || previousMatches;
}
