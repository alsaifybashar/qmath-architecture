import { createServerClient, type CookieOptions } from '@supabase/ssr';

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

/** The access token from the session cookies, still to be checked with `createTokenVerifier`. */
export async function sessionAccessToken(client: SessionClient): Promise<string | undefined> {
  const { data } = await client.auth.getSession();
  return data.session?.access_token;
}

/** Only same-site relative paths, so `?next=` cannot redirect off-site. */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  return typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) ? next : fallback;
}

export const SIGN_IN_FAILED_PATH = '/?auth=failed';

/** `/auth/callback`: exchanges the PKCE `code` for session cookies and returns where to redirect. */
export async function completeSignIn(
  client: Pick<SessionClient, 'auth'>,
  params: URLSearchParams,
): Promise<string> {
  const code = params.get('code');
  if (code === null || code === '') return SIGN_IN_FAILED_PATH;
  const { error } = await client.auth.exchangeCodeForSession(code);
  return error === null ? safeNextPath(params.get('next')) : SIGN_IN_FAILED_PATH;
}
