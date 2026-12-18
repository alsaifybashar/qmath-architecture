import { problems, type ProblemError } from '@qmath/server';
import { ENTITLEMENT_COOKIE, usableEntitlementKey, verifyEntitlement } from '../domain/entitlement.js';

export { ENTITLEMENT_COOKIE };

export const PREMIUM_PREFIX = '/content/v1/premium/';
/** api.md §3: hashed premium bundles are immutable, but only for the browser that holds the entitlement cookie. */
export const PREMIUM_CACHE_CONTROL = 'private, max-age=31536000, immutable';

/** api.md §3: catalogue and outlines change on publish and are purged then; the CDN serves them stale while Storage is down. */
export const LISTING_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600, stale-if-error=86400';
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

// {contentHash}/{file path}. A segment cannot start with a dot, so no traversal.
const HASHED = '[0-9a-f]{64}\\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}\\/){0,4}[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}';
const COURSE = '(?:en|sv)\\/courses\\/[0-9A-HJKMNP-TV-Z]{26}';
const PREMIUM_PATH = new RegExp(`^\\/content\\/v1\\/premium\\/${COURSE}\\/${HASHED}$`);
const LISTING_PATH = new RegExp(`^\\/content\\/v1\\/(?:(?:en|sv)\\/catalog\\.json|${COURSE}\\/outline\\.json)$`);
const IMMUTABLE_PATH = new RegExp(`^\\/content\\/v1\\/${COURSE}\\/${HASHED}$`);

export interface BundleObject {
  /** The path inside the `content-published` bucket. */
  objectKey: string;
  cacheControl: string;
}

/**
 * Where a public `/content/v1/...` request lives in `content-published` and how long it may be cached (README §5.2,
 * api.md §3). Undefined for any other path, premium ones included: those go through `checkPremiumRequest`.
 */
export function publicBundle(pathname: string): BundleObject | undefined {
  const cacheControl = LISTING_PATH.test(pathname) ? LISTING_CACHE_CONTROL : IMMUTABLE_PATH.test(pathname) ? IMMUTABLE_CACHE_CONTROL : undefined;
  return cacheControl === undefined ? undefined : { objectKey: pathname.slice('/content/v1/'.length), cacheControl };
}

export type PremiumDecision =
  | ({ ok: true } & BundleObject)
  | { ok: false; problem: ProblemError };

/**
 * The edge check for premium bundles (README §5.2): a well-formed path and an unexpired `__Host-qm_ent` cookie for the
 * premium tier, signed with one of `keys` (rotation: all verify). No database call, so premium lessons keep working with
 * every backend down. `objectKey` is the path inside the `content-published` bucket.
 */
export function checkPremiumRequest(pathname: string, cookie: string | undefined, keys: readonly (string | undefined)[], nowMs: number): PremiumDecision {
  if (!PREMIUM_PATH.test(pathname)) return { ok: false, problem: problems.notFound() };
  const usable = keys.filter(usableEntitlementKey);
  if (usable.length === 0) return { ok: false, problem: problems.dependencyUnavailable({ detail: 'No usable entitlement key is configured.' }) };
  const tier = verifyEntitlement(cookie, usable, nowMs);
  if (tier === undefined) return { ok: false, problem: problems.unauthenticated({ detail: `Call GET /api/content/v1/access for a ${ENTITLEMENT_COOKIE} cookie.` }) };
  if (tier !== 'premium') return { ok: false, problem: problems.tierRequired() };
  return { ok: true, objectKey: pathname.slice('/content/v1/'.length), cacheControl: PREMIUM_CACHE_CONTROL };
}
