import { problems, type ProblemError } from '@qmath/server';
import { ENTITLEMENT_COOKIE, usableEntitlementKey, verifyEntitlement } from '../domain/entitlement.js';

export const PREMIUM_PREFIX = '/content/v1/premium/';
/** api.md §3: hashed premium bundles are immutable, but only for the browser that holds the entitlement cookie. */
export const PREMIUM_CACHE_CONTROL = 'private, max-age=31536000, immutable';

// /content/v1/premium/{locale}/courses/{courseId}/{contentHash}/{file path}; no dot-only segments, so no traversal.
const PREMIUM_PATH =
  /^\/content\/v1\/premium\/(en|sv)\/courses\/([0-9A-HJKMNP-TV-Z]{26})\/([0-9a-f]{64})\/((?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}\/){0,4}[A-Za-z0-9_-][A-Za-z0-9._-]{0,127})$/;

export type PremiumDecision =
  | { ok: true; objectKey: string; cacheControl: string }
  | { ok: false; problem: ProblemError };

/**
 * The edge check for premium bundles (README §5.2): a well-formed path and an unexpired `__Host-qm_ent` cookie for the
 * premium tier, signed with one of `keys` (rotation: all verify). No database call, so premium lessons keep working with
 * every backend down. `objectKey` is the path inside the `content-published` bucket.
 */
export function checkPremiumRequest(pathname: string, cookie: string | undefined, keys: readonly (string | undefined)[], nowMs: number): PremiumDecision {
  const match = PREMIUM_PATH.exec(pathname);
  if (!match || match[4]?.split('/').some((segment) => /^\.+$/.test(segment))) return { ok: false, problem: problems.notFound() };
  const usable = keys.filter(usableEntitlementKey);
  if (usable.length === 0) return { ok: false, problem: problems.dependencyUnavailable({ detail: 'No usable entitlement key is configured.' }) };
  const tier = verifyEntitlement(cookie, usable, nowMs);
  if (tier === undefined) return { ok: false, problem: problems.unauthenticated({ detail: `Call GET /api/content/v1/access for a ${ENTITLEMENT_COOKIE} cookie.` }) };
  if (tier !== 'premium') return { ok: false, problem: problems.tierRequired() };
  return { ok: true, objectKey: pathname.slice('/content/v1/'.length), cacheControl: PREMIUM_CACHE_CONTROL };
}
