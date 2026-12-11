import { createHmac, timingSafeEqual } from 'node:crypto';

export type Tier = 'free' | 'premium';

export const ENTITLEMENT_COOKIE = '__Host-qm_ent';
export const ENTITLEMENT_TTL_SEC = 24 * 60 * 60;
const MIN_KEY_LENGTH = 32;
const PREMIUM_STATUSES: readonly string[] = ['active', 'trialing', 'past_due'];

/** Tier from the module's own entitlement copy (api.md §2.1). The JWT `qm:tier` claim is never consulted. */
export function tierOf(entitlement: { tier: string; status: string } | undefined): Tier {
  return entitlement?.tier === 'premium' && PREMIUM_STATUSES.includes(entitlement.status) ? 'premium' : 'free';
}

/** Signing keys shorter than this are a configuration error: health reports it and /access answers 503. */
export const usableEntitlementKey = (key: string | undefined): key is string => key !== undefined && key.length >= MIN_KEY_LENGTH;

function mac(payload: string, key: string): Buffer {
  if (key.length < MIN_KEY_LENGTH) throw new Error('entitlement signing key is too short');
  return createHmac('sha256', key).update(payload).digest();
}

/** `v1.<tier>.<expiresAtSec>.<hmac>`: carries no user identity, so the cookie is safe to verify at the edge without a database. */
export function signEntitlement(tier: Tier, key: string, nowMs: number): string {
  const payload = `v1.${tier}.${Math.floor(nowMs / 1000) + ENTITLEMENT_TTL_SEC}`;
  return `${payload}.${mac(payload, key).toString('base64url')}`;
}

/** The tier of a cookie signed with any of `keys` (rotation: first signs, all verify) that has not expired. */
export function verifyEntitlement(value: string | undefined, keys: readonly string[], nowMs: number): Tier | undefined {
  const match = /^(v1\.(free|premium)\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(value ?? '');
  if (!match) return undefined;
  const [, payload = '', tier = '', expires = '', signature = ''] = match;
  if (Number(expires) * 1000 <= nowMs) return undefined;
  const given = Buffer.from(signature, 'base64url');
  const valid = keys.some((key) => {
    const expected = mac(payload, key);
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
  return valid ? (tier as Tier) : undefined;
}

export function entitlementSetCookie(value: string): string {
  return `${ENTITLEMENT_COOKIE}=${value}; Path=/; Max-Age=${ENTITLEMENT_TTL_SEC}; Secure; HttpOnly; SameSite=Lax`;
}
