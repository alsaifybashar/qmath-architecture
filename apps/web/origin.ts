import { bearerToken } from '@qmath/authz';
import { problems, type ProblemError } from '@qmath/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Not session-authenticated: jobs and consumers carry CONSUMER_SECRET tokens, provider webhooks are signed.
const EXEMPT = /^\/api\/(internal\/|[a-z]+\/v1\/webhooks\/)/;

function normalizeOrigin(value: string): string | undefined {
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? undefined : origin;
  } catch {
    return undefined;
  }
}

/** APP_BASE_URL, plus the deployment's own Vercel URLs so a preview deployment accepts its own pages. */
export function allowedOrigins(env: Record<string, string | undefined>): Set<string> {
  const candidates = [env['APP_BASE_URL'], env['VERCEL_URL'], env['VERCEL_BRANCH_URL']]
    .filter((v): v is string => v !== undefined && v.trim() !== '')
    .map((v) => (v.includes('://') ? v : `https://${v}`));
  return new Set(candidates.map(normalizeOrigin).filter((o): o is string => o !== undefined));
}

/**
 * CSRF check for student API writes, as the admin plane does (with-admin.ts): a mutating `/api/` request that
 * authenticates by session cookie must come from an allowed Origin; a missing or opaque Origin is refused too. A
 * request with a Bearer header is exempt, since a cross-site page cannot add one.
 */
export function originProblem(request: Request, allowed: ReadonlySet<string>): ProblemError | undefined {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return undefined;
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/') || EXEMPT.test(pathname)) return undefined;
  if (bearerToken(request.headers.get('authorization')) !== undefined) return undefined;
  const origin = request.headers.get('origin');
  const normalized = origin === null ? undefined : normalizeOrigin(origin);
  if (normalized !== undefined && allowed.has(normalized)) return undefined;
  return problems.forbidden({ detail: 'Origin is not allowed' });
}
