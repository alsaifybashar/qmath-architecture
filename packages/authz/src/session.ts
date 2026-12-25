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

/** The access token from the session cookies, still to be checked with `createTokenVerifier`. */
export async function sessionAccessToken(client: SessionClient): Promise<string | undefined> {
  const { data } = await client.auth.getSession();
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
 * when there is no session cookie or nothing changed. Nothing here is trusted: handlers still verify the token.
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
  await client.auth.getSession();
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
