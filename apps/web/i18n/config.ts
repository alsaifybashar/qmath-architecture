export const LOCALES = ['en', 'sv'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Set by the middleware on the forwarded request so the root layout can render `<html lang>`. */
export const LOCALE_HEADER = 'x-qmath-locale';

export function isLocale(value: string | null | undefined): value is Locale {
  return (LOCALES as readonly string[]).includes(value ?? '');
}

const LOCALE_PREFIX = new RegExp(`^/(?:${LOCALES.join('|')})(?=[/?#]|$)`);

/** The same page in `locale`, with its query. A page to return to (`next`) switches too, and "saved" is not said twice. */
export function switchLocale(pathname: string, search: string, locale: Locale): string {
  const swap = (path: string) => path.replace(LOCALE_PREFIX, `/${locale}`);
  const query = new URLSearchParams(search);
  const next = query.get('next');
  if (next !== null) query.set('next', swap(next));
  query.delete('saved');
  return `${swap(pathname)}${query.size > 0 ? `?${query.toString()}` : ''}`;
}
