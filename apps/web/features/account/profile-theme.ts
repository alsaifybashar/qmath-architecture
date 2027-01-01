import { cookies } from 'next/headers';
import { GET as getMe } from '../../app/api/profile/v1/me/route';
import { THEME_COOKIE, parseTheme, type Theme } from '../../design/theme';
import { callRoute } from './session';

const PROFILE_WAIT_MS = 2_000;

/** The theme this browser shows. */
export async function shownTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

export async function setThemeCookie(theme: Theme): Promise<void> {
  (await cookies()).set(THEME_COOKIE, theme, { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: true });
}

/** The signed-in student's profile. Rejects when it takes too long. */
export const readMe = () =>
  Promise.race([
    callRoute(getMe, 'GET', '/api/profile/v1/me'),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('profile too slow')), PROFILE_WAIT_MS)),
  ]);

/**
 * Brings the student's theme to a browser they just signed in on. Called where a session starts (password sign-in and
 * `/auth/callback`); a TOTP code always comes after one of those. A failed or slow profile call changes nothing.
 * `system` is also the stored value of a student who never chose, and those get DEFAULT_THEME: it sets no cookie, and
 * only removes a light or dark one, which an earlier student left on a shared computer.
 */
export async function applySavedTheme(): Promise<void> {
  try {
    const { status, body } = await readMe();
    const theme = body?.['theme'];
    if (status !== 200) return;
    if (theme === 'light' || theme === 'dark') await setThemeCookie(theme);
    else if (theme === 'system') {
      const store = await cookies();
      const left = store.get(THEME_COOKIE);
      if (left !== undefined && left.value !== 'system') store.delete(THEME_COOKIE);
    }
  } catch {
    // Signing in matters more than the colours.
  }
}
