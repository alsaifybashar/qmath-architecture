import { ENTITLEMENT_COOKIE, checkPremiumRequest, type PremiumDecision } from '@qmath/modules/content/premium-access';

/** `CONTENT_ENTITLEMENT_KEYS`: comma-separated; the first signs, all verify (key rotation). */
export function entitlementKeys(): string[] {
  return (process.env['CONTENT_ENTITLEMENT_KEYS'] ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key !== '');
}

const COOKIE = new RegExp(`(?:^|;\\s*)${ENTITLEMENT_COOKIE}=([^;]*)`);

/** The entitlement check for `/content/v1/premium/*`: signature and expiry only, no database (README §5.2). */
export function premiumDecision(request: Request, nowMs = Date.now()): PremiumDecision {
  const cookie = COOKIE.exec(request.headers.get('cookie') ?? '')?.[1];
  return checkPremiumRequest(new URL(request.url).pathname, cookie, entitlementKeys(), nowMs);
}
