import type { Locale } from './problem.js';

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'sv'];

function isSupported(tag: string): tag is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(tag);
}

/** Returns the best supported locale from an Accept-Language header, or undefined when none matches. */
export function parseAcceptLanguage(header: string | undefined | null): Locale | undefined {
  if (!header) return undefined;
  let best: Locale | undefined;
  let bestQ = 0;
  for (const part of header.split(',')) {
    const [tag, ...params] = part.trim().split(';');
    const primary = tag?.trim().toLowerCase().split('-')[0];
    if (!primary || !isSupported(primary)) continue;
    let q = 1;
    for (const param of params) {
      const trimmed = param.trim();
      if (!/^q\s*=/i.test(trimmed)) continue;
      const match = /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.exec(trimmed);
      q = match ? Number(match[1]) : 0;
    }
    if (q <= 0) continue;
    if (q > bestQ) {
      best = primary;
      bestQ = q;
    }
  }
  return best;
}

/** Accept-Language first, then the profile locale, then `en`. */
export function resolveLocale(header: string | undefined | null, profileLocale?: Locale): Locale {
  return parseAcceptLanguage(header) ?? profileLocale ?? 'en';
}
