import { authAnswer, createSessionClient, safeNextPath, sendAuthLink, sessionAccessToken, type CookieStore, type SessionClient } from '@qmath/authz';
import { problems } from '@qmath/server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../../i18n/config';

/** Usable while rendering (cookies are read-only there, so a refreshed token lives for this request only) and in Server Actions. */
export const sessionClient = async () => createSessionClient(await cookieStore());

/** For the Server Actions that mail a link: a refused one keeps the earlier link working. */
export const mailLink = async <T extends { error: unknown }>(send: (auth: SessionClient['auth']) => Promise<T>) => sendAuthLink(await cookieStore(), send);

async function cookieStore(): Promise<CookieStore> {
  const store = await cookies();
  return {
    getAll: () => store.getAll(),
    set: (name, value, options) => {
      try {
        store.set(name, value, options);
      } catch {
        // Read-only during render; the middleware stores refreshed tokens.
      }
    },
  };
}

export function formLocale(formData: FormData): Locale {
  const value = formData.get('locale');
  return typeof value === 'string' && isLocale(value) ? value : DEFAULT_LOCALE;
}

export const homePath = (locale: Locale) => `/${locale}/dashboard`;
export const signInPath = (locale: Locale, next?: string) => `/${locale}/sign-in${next === undefined ? '' : `?next=${encodeURIComponent(next)}`}`;
export const accountPath = (locale: Locale) => `/${locale}/account`;
export const completeProfilePath = (locale: Locale, next: string) => `/${locale}/complete-profile?next=${encodeURIComponent(safeNextPath(next, homePath(locale)))}`;
export const postAuthPath = (locale: Locale, next: string) => `/${locale}/post-auth?next=${encodeURIComponent(safeNextPath(next, homePath(locale)))}`;
export const setupMfaPath = (locale: Locale, next: string) => `/${locale}/setup-mfa?next=${encodeURIComponent(safeNextPath(next, homePath(locale)))}`;

/** Every sign-in passes the TOTP page, which forwards at once when the account has no verified factor. */
export function mfaPath(locale: Locale, next: string | null | undefined): string {
  return `/${locale}/sign-in/mfa?next=${encodeURIComponent(safeNextPath(next, homePath(locale)))}`;
}

const FORWARDED = ['x-correlation-id', 'x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for', 'accept-language'];

export interface RouteAnswer {
  status: number;
  body: Record<string, unknown> | undefined;
}

/**
 * Runs a profile route handler in-process with the session's token, so the page gets exactly the checks the API makes
 * (token, `qm:uid`, recent auth, maintenance) without a network hop.
 */
export async function callRoute(
  handler: (request: Request) => Promise<Response>,
  method: string,
  path: string,
  body?: unknown,
): Promise<RouteAnswer> {
  const [token, incoming] = await Promise.all([sessionClient().then(sessionAccessToken), headers()]);
  const forward = new Headers();
  for (const name of FORWARDED) {
    const value = incoming.get(name);
    if (value !== null) forward.set(name, value);
  }
  if (token !== undefined) forward.set('authorization', `Bearer ${token}`);
  if (body !== undefined) forward.set('content-type', 'application/json');
  const response = await handler(
    new Request(`http://web.internal${path}`, { method, headers: forward, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
  );
  const parsed: unknown = await response.json().catch(() => undefined);
  return { status: response.status, body: typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : undefined };
}

/**
 * Where the sign-in TOTP page sends the visitor: `sign-in` without a session, `continue` when no code is needed, else
 * `verify`. The step follows the level in the session's token and the factors that Auth returns in this request.
 */
export function totpStep(level: { currentLevel: string | null } | null, factors: { status: string }[] | undefined): 'sign-in' | 'continue' | 'verify' {
  if (level === null || level.currentLevel === null) return 'sign-in';
  const verified = factors?.some((f) => f.status === 'verified') ?? false;
  return level.currentLevel !== 'aal2' && verified ? 'verify' : 'continue';
}

/**
 * The step for this session, with its verified TOTP factors. Throws `503 DEPENDENCY_UNAVAILABLE` when Auth does not
 * return the factors.
 */
export async function signInStep(client: SessionClient) {
  await sessionAccessToken(client);
  const { mfa } = client.auth;
  const [{ data: level }, { data: factors, error }] = await authAnswer(Promise.all([mfa.getAuthenticatorAssuranceLevel(), mfa.listFactors()]));
  const totp = factors?.totp ?? [];
  // Auth ended the session (a sign-out on another device) or does not accept its token (a deleted account).
  const ended = error?.name === 'AuthSessionMissingError' || error?.status === 401 || error?.status === 403;
  const step = ended ? 'sign-in' : totpStep(level, totp);
  if (error !== null && step !== 'sign-in') throw problems.dependencyUnavailable();
  return { step, totp };
}

/**
 * Gate for the account page and its actions: no session goes to sign-in, and a session that still owes its TOTP code
 * goes to the TOTP step, so a password alone cannot change or delete an account that has a second factor.
 */
export async function requireSignedIn(locale: Locale, next = accountPath(locale)) {
  const { step, totp } = await signInStep(await sessionClient());
  if (step === 'sign-in') redirect(signInPath(locale, next));
  if (step === 'verify') redirect(mfaPath(locale, next));
  return totp;
}
