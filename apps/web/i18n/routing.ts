import { resolveLocale } from '@qmath/server';
import { DEFAULT_LOCALE, isLocale } from './config';
import type { Locale } from './config';

export function localeFromPath(pathname: string): Locale | undefined {
  const first = pathname.split('/')[1];
  return isLocale(first) ? first : undefined;
}

/**
 * Returns the locale-prefixed path to redirect to, or undefined when the path needs no redirect: it already has a
 * locale, it is an API route, or it names a file.
 */
export function localeRedirectPath(pathname: string, search: string, acceptLanguage: string | null): string | undefined {
  if (localeFromPath(pathname) !== undefined) return undefined;
  if (pathname === '/api' || pathname.startsWith('/api/')) return undefined;
  const last = pathname.split('/').pop() ?? '';
  if (last.includes('.')) return undefined;
  const locale = resolveLocale(acceptLanguage);
  return `/${locale}${pathname === '/' ? '' : pathname}${search}`;
}

export function requestLocale(pathname: string): Locale {
  return localeFromPath(pathname) ?? DEFAULT_LOCALE;
}
