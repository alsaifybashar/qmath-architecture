import { problems } from '@qmath/server';

export type Claims = Readonly<Record<string, unknown>>;

/** The part of a request that carries already-verified token claims. */
export interface AuthorizedEvent {
  requestContext?: { authorizer?: unknown } | undefined;
}

/**
 * Claims verified by the API Gateway JWT authorizer (HTTP API: `authorizer.jwt.claims`) or the Cognito authorizer
 * (REST API: `authorizer.claims`). The token itself is never parsed here: signature, issuer, audience and expiry are the
 * authorizer's job, so a request without authorizer claims is simply unauthenticated.
 */
export function claimsFromEvent(event: AuthorizedEvent): Claims {
  const authorizer = event.requestContext?.authorizer as
    | { jwt?: { claims?: unknown }; claims?: unknown }
    | null
    | undefined;
  const claims = authorizer?.jwt?.claims ?? authorizer?.claims;
  if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) throw problems.unauthenticated();
  return claims as Claims;
}

export function stringClaim(claims: Claims, name: string): string | undefined {
  const value = claims[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Reads a list claim. API Gateway HTTP APIs hand arrays to Lambda as the string `"[a b]"`, Cognito `scope` is
 * space-separated, and REST authorizers may deliver real arrays or JSON; all of them are accepted.
 */
export function listClaim(claims: Claims, name: string): string[] {
  const value = claims[name];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item !== '');
  if (typeof value !== 'string') return [];
  let text = value.trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string' && item !== '');
    } catch {
      text = text.slice(1, -1);
    }
  }
  return text
    .split(/[\s,]+/)
    .map((item) => item.replace(/^["']|["']$/g, ''))
    .filter((item) => item !== '');
}

/** `auth_time` in epoch seconds, as a number or a numeric string. */
export function authTimeClaim(claims: Claims): number | undefined {
  const value = claims['auth_time'];
  const seconds = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(seconds) ? seconds : undefined;
}

/** Both pools issue access tokens for the APIs (api.md §2.1); an ID token is never accepted. */
export function requireAccessToken(claims: Claims): void {
  if (claims['token_use'] !== 'access') throw problems.unauthenticated();
}

const MAX_FUTURE_SKEW_SEC = 60;

/** Throws `error()` unless the user authenticated within `maxAgeSec`. A missing or future `auth_time` counts as stale. */
export function assertAuthenticatedWithin(
  claims: Claims,
  maxAgeSec: number,
  nowMs: number,
  error: () => Error,
): void {
  const authTime = authTimeClaim(claims);
  if (authTime === undefined) throw error();
  const ageSec = nowMs / 1000 - authTime;
  if (ageSec > maxAgeSec || ageSec < -MAX_FUTURE_SKEW_SEC) throw error();
}
