/** Pure view helpers for the billing views, shared by the server pages and the client forms. */

/** Minor units (öre) as SEK in the admin's language. */
export const sek = (minor: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'SEK' }).format(minor / 100);

/** Kronor as typed ("49", "49.5", "49,50") to öre, in integers; null unless above 0 with at most 2 decimals. */
export function toMinor(text: string): number | null {
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (m === null) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return minor >= 1 ? minor : null;
}

/** A problem `code` as text; an unknown code (or `constructor`) is the generic failure. */
export const errorText = (m: { errors: Record<string, string>; failed: string }, code: string): string =>
  Object.hasOwn(m.errors, code) ? (m.errors[code] as string) : m.failed;
