import { ProblemError, problems } from '@qmath/server';
import { createServerClient, parseCookieHeader, serializeCookieHeader, type CookieOptions } from '@supabase/ssr';

export interface SessionConfig {
  supabaseUrl: string;
  anonKey: string;
  /** False only for local http development. */
  secure?: boolean;
}

/** The part of Next's `cookies()` store the session needs. */
export interface CookieStore {
  getAll(): Array<{ name: string; value: string }>;
  set(name: string, value: string, options: CookieOptions): unknown;
}

function configFromEnv(): SessionConfig {
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const anonKey = process.env['SUPABASE_ANON_KEY'];
  if (supabaseUrl === undefined || anonKey === undefined) throw new Error('Supabase URL or anon key is not configured');
  return { supabaseUrl, anonKey, secure: supabaseUrl.startsWith('https://') };
}

/** Before a page or route starts. Lessons and the library are static and render with Auth down (CLAUDE.md §2.10). */
const MIDDLEWARE_WAIT_MS = 1_000;
/** In the route itself: with the wait above and the 5 s of the grader it stays inside the 10 s of api.md §2.8. */
const TOKEN_WAIT_MS = 2_000;

/**
 * supabase-js repeats a failed renewal for up to 30 s, also when nobody waits for it any more, and ends the session on a
 * 429. Here the renewals of one client (one request) stop after `TOKEN_WAIT_MS` or a 429, and both count as an outage,
 * which keeps the session. Any other refusal still ends it.
 */
function authFetch(): typeof fetch {
  let stopAt = Infinity;
  return async (input, init) => {
    if (!String(input).includes('grant_type=refresh_token')) return fetch(input, init);
    if (Date.now() < stopAt) {
      stopAt = Math.min(stopAt, Date.now() + TOKEN_WAIT_MS);
      const response = await fetch(input, init);
      if (response.status !== 429) return response;
      stopAt = 0;
    }
    return new Response(null, { status: 503 });
  };
}

/**
 * Server-side Supabase client whose session lives in `HttpOnly`, `SameSite=Lax` cookies (api.md §2.1). The browser
 * never holds the tokens: sign-in, callback and sign-out run on the server.
 */
export function createSessionClient(store: CookieStore, config: SessionConfig = configFromEnv()) {
  return createServerClient(config.supabaseUrl, config.anonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        for (const { name, value, options } of list) store.set(name, value, options);
      },
    },
    global: { fetch: authFetch() },
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: config.secure ?? true, path: '/' },
  });
}

export type SessionClient = ReturnType<typeof createSessionClient>;

const VERIFIER = /-code-verifier(\.\d+)?$/;

/**
 * Runs an Auth call that mails a link. Supabase replaces the PKCE verifier cookies before it knows whether the mail
 * will be sent, so a refused second press (rate limit) would break the link already in the inbox: the new verifier
 * cookies are written only when the call succeeds.
 */
export async function sendAuthLink<T extends { error: unknown }>(store: CookieStore, send: (auth: SessionClient['auth']) => Promise<T>, config?: SessionConfig): Promise<T> {
  const verifiers = new Map<string, { value: string; options: CookieOptions }>();
  const client = createSessionClient(
    { getAll: () => store.getAll(), set: (name, value, options) => (VERIFIER.test(name) ? verifiers.set(name, { value, options }) : store.set(name, value, options)) },
    config,
  );
  const result = await send(client.auth);
  if (result.error === null) for (const [name, { value, options }] of verifiers) store.set(name, value, options);
  return result;
}

/**
 * Waits for an Auth call, and throws `503 DEPENDENCY_UNAVAILABLE` when the answer takes too long. Giving up on a
 * renewal changes no cookie. When Auth did rotate the refresh token, the browser still has its parent, and Auth answers
 * the parent of the active token with the active one (https://supabase.com/docs/guides/auth/sessions). That ends when
 * the active token is itself renewed: from then on the old one works only for the 10 s reuse interval. So a client
 * stops its renewals soon after (`authFetch`).
 */
export async function authAnswer<T>(call: Promise<T>, waitMs = TOKEN_WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(problems.dependencyUnavailable()), waitMs);
  });
  try {
    return await Promise.race([call, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether the account behind an access token has a verified second factor. The token does not say, so Auth is asked.
 * `503 DEPENDENCY_UNAVAILABLE` when it does not answer: the caller must not go on without knowing.
 */
export function createFactorCheck(config: Pick<SessionConfig, 'supabaseUrl' | 'anonKey'> = configFromEnv()) {
  const url = `${config.supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`;
  return async (token: string): Promise<boolean> => {
    let user: { factors?: Array<{ status?: string }> };
    try {
      const response = await fetch(url, {
        headers: { apikey: config.anonKey, authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TOKEN_WAIT_MS),
      });
      if (response.status === 401 || response.status === 403) throw problems.unauthenticated();
      if (!response.ok) throw problems.dependencyUnavailable();
      user = (await response.json()) as typeof user;
    } catch (error) {
      if (error instanceof ProblemError) throw error;
      throw problems.dependencyUnavailable();
    }
    return user.factors?.some((factor) => factor.status === 'verified') ?? false;
  };
}

/**
 * The access token from the session cookies, still to be checked with `createTokenVerifier`. Throws
 * `503 DEPENDENCY_UNAVAILABLE` when Auth does not renew an expired one in time: the student is not signed out.
 */
export async function sessionAccessToken(client: SessionClient): Promise<string | undefined> {
  const { data } = await authAnswer(client.auth.getSession());
  return data.session?.access_token;
}

export interface SessionRefresh {
  /** The request's `Cookie` header with the refreshed session, for the page or route handler that runs next. */
  cookie: string;
  /** `Set-Cookie` values for the response, so the browser keeps the rotated refresh token. */
  setCookie: string[];
}

/**
 * Supabase's SSR middleware refresh. A page cannot write cookies, so a token refreshed while it renders is lost and the
 * old refresh token is reused, which Supabase's reuse detection answers by revoking the session. Returns `undefined`
 * when there is no session cookie or nothing changed, and rejects when Auth does not answer within a second. Nothing
 * here is trusted: handlers still verify the token.
 */
export async function refreshSession(request: Request, config?: SessionConfig): Promise<SessionRefresh | undefined> {
  const header = request.headers.get('cookie') ?? '';
  if (!header.includes('sb-')) return undefined;
  const jar = new Map(parseCookieHeader(header).map(({ name, value }) => [name, value ?? '']));
  const setCookie: string[] = [];
  const client = createSessionClient(
    {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      set: (name, value, options) => {
        if (value === '') jar.delete(name);
        else jar.set(name, value);
        setCookie.push(serializeCookieHeader(name, value, options));
      },
    },
    config ?? configFromEnv(),
  );
  // getSession refreshes an expired access token without a network call for a valid one; the result is not trusted.
  await authAnswer(client.auth.getSession(), MIDDLEWARE_WAIT_MS);
  if (setCookie.length === 0) return undefined;
  return { cookie: [...jar].map(([name, value]) => serializeCookieHeader(name, value, {})).join('; '), setCookie };
}

/** Only same-site relative paths, so `?next=` cannot redirect off-site. */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  return typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) ? next : fallback;
}

export const SIGN_IN_FAILED_PATH = '/?auth=failed';

/** `/auth/callback`: exchanges the PKCE `code` for session cookies and returns where to redirect, `failedPath` on failure. */
export async function completeSignIn(
  client: Pick<SessionClient, 'auth'>,
  params: URLSearchParams,
  failedPath = SIGN_IN_FAILED_PATH,
): Promise<string> {
  const code = params.get('code');
  if (code === null || code === '') return failedPath;
  const { error } = await client.auth.exchangeCodeForSession(code);
  return error === null ? safeNextPath(params.get('next')) : failedPath;
}
