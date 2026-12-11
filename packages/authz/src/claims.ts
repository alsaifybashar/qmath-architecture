import { problems } from '@qmath/server';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export type Claims = Readonly<Record<string, unknown>>;

export type TokenVerifier = (token: string | undefined) => Promise<Claims>;

/**
 * Verifies a Supabase access token (api.md §2.1): signature against the project JWKS, `iss`, `aud = authenticated`,
 * `exp`, and `role = authenticated`. Any failure is `401 UNAUTHENTICATED`. `keys` is for tests.
 */
export function createTokenVerifier(options: { supabaseUrl: string; keys?: JWTVerifyGetKey }): TokenVerifier {
  const issuer = `${options.supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return async (token) => {
    if (token === undefined || token === '') throw problems.unauthenticated();
    let claims: Claims;
    try {
      ({ payload: claims } = await jwtVerify(token, keys, { issuer, audience: 'authenticated', algorithms: ['ES256', 'RS256'] }));
    } catch {
      throw problems.unauthenticated();
    }
    if (claims['role'] !== 'authenticated') throw problems.unauthenticated();
    return claims;
  };
}

/** The token from `Authorization: Bearer <token>`, if present. */
export function bearerToken(authorization: string | null | undefined): string | undefined {
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(authorization ?? '');
  return match?.[1];
}

export function stringClaim(claims: Claims, name: string): string | undefined {
  const value = claims[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export function listClaim(claims: Claims, name: string): string[] {
  const value = claims[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}

/** Latest `amr` timestamp (epoch seconds), optionally for one method such as `totp`. */
export function lastAuthAt(claims: Claims, method?: string): number | undefined {
  const amr = Array.isArray(claims['amr']) ? (claims['amr'] as unknown[]) : [];
  const times = amr
    .filter((e): e is { method: unknown; timestamp: unknown } => typeof e === 'object' && e !== null)
    .filter((e) => method === undefined || e.method === method)
    .map((e) => e.timestamp)
    .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
  return times.length > 0 ? Math.max(...times) : undefined;
}

const MAX_FUTURE_SKEW_SEC = 60;

/** Throws `error()` unless the session authenticated (with `method`, if given) within `maxAgeSec`. */
export function assertAuthenticatedWithin(
  claims: Claims,
  maxAgeSec: number,
  nowMs: number,
  error: () => Error,
  method?: string,
): void {
  const at = lastAuthAt(claims, method);
  if (at === undefined) throw error();
  const ageSec = nowMs / 1000 - at;
  if (ageSec > maxAgeSec || ageSec < -MAX_FUTURE_SKEW_SEC) throw error();
}
