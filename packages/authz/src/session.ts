import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';

export interface SessionConfig {
  supabaseUrl: string;
  anonKey: string;
  /** False only for local http development. */
  secure?: boolean;
}

/**
 * Server-side Supabase client whose session lives in `HttpOnly`, `SameSite=Lax` cookies (api.md §2.1). The browser
 * never holds the tokens: sign-in, callback and sign-out run on the server.
 */
export function createSessionClient(cookies: CookieMethodsServer, config: SessionConfig) {
  return createServerClient(config.supabaseUrl, config.anonKey, {
    cookies,
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: config.secure ?? true, path: '/' },
  });
}

/** The access token from the session cookies, still to be checked with `createTokenVerifier`. */
export async function sessionAccessToken(client: ReturnType<typeof createSessionClient>): Promise<string | undefined> {
  const { data } = await client.auth.getSession();
  return data.session?.access_token;
}

/** Only same-site relative paths, so `?next=` cannot redirect off-site. */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  return typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) ? next : fallback;
}
