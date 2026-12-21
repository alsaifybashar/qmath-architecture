import { bearerToken } from '@qmath/authz';
import { problems, type ProblemError } from '@qmath/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Not session-authenticated: jobs and consumers carry CONSUMER_SECRET tokens, provider webhooks are signed, and RFC 8058
// one-click unsubscribe is a mail provider's server-side POST with no Origin, authenticated by its HMAC token.
const EXEMPT = /^\/api\/(internal\/|[a-z]+\/v1\/webhooks\/|notifications\/v1\/unsubscribe$)/;

function normalizeOrigin(value: string): string | undefined {
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? undefined : origin;
  } catch {
    return undefined;
  }
}

/**
 * APP_BASE_URL, plus the deployment's own Vercel URLs so a preview deployment accepts its own pages. In development
 * also localhost, since a page opened there instead of 127.0.0.1 sends that origin.
 */
export function allowedOrigins(env: Record<string, string | undefined>): Set<string> {
  const dev = env['NODE_ENV'] === 'development' ? ['http://localhost:3000'] : [];
  const candidates = [env['APP_BASE_URL'], env['VERCEL_URL'], env['VERCEL_BRANCH_URL'], ...dev]
    .filter((v): v is string => v !== undefined && v.trim() !== '')
    .map((v) => (v.includes('://') ? v : `https://${v}`));
  return new Set(candidates.map(normalizeOrigin).filter((o): o is string => o !== undefined));
}

/**
 * CSRF check for student API writes, as the admin plane does (with-admin.ts): a mutating `/api/` or sign-out request that
 * authenticates by session cookie must come from an allowed Origin; a missing or opaque Origin is refused too. A
 * request with a Bearer header is exempt, since a cross-site page cannot add one.
 */
export function originProblem(request: Request, allowed: ReadonlySet<string>): ProblemError | undefined {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return undefined;
  const { pathname } = new URL(request.url);
  if (!(pathname.startsWith('/api/') || pathname === '/auth/signout') || EXEMPT.test(pathname)) return undefined;
  if (bearerToken(request.headers.get('authorization')) !== undefined) return undefined;
  const origin = request.headers.get('origin');
  const normalized = origin === null ? undefined : normalizeOrigin(origin);
  if (normalized !== undefined && allowed.has(normalized)) return undefined;
  return problems.forbidden({ detail: 'Origin is not allowed' });
}
