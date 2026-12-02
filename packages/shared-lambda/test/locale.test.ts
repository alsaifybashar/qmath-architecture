import { describe, expect, it } from 'vitest';
import { parseAcceptLanguage, resolveLocale } from '../src/locale.js';

describe('Accept-Language', () => {
  it.each([
    ['sv', 'sv'],
    ['en', 'en'],
    ['sv-SE,sv;q=0.9,en;q=0.8', 'sv'],
    ['en-GB;q=0.5, sv;q=0.9', 'sv'],
    ['de, fr;q=0.9, en;q=0.2', 'en'],
    ['SV', 'sv'],
  ])('parses %s as %s', (header, expected) => {
    expect(parseAcceptLanguage(header)).toBe(expected);
  });

  it.each([undefined, null, '', '*', 'de-DE,fr;q=0.8', 'sv;q=0', 'sv;q=abc', 'sv;q=2', 'sv;q=1.5'])('returns undefined for %s', (header) => {
    expect(parseAcceptLanguage(header)).toBeUndefined();
  });

  it('falls back to the profile locale and then en', () => {
    expect(resolveLocale('de', 'sv')).toBe('sv');
    expect(resolveLocale(undefined)).toBe('en');
    expect(resolveLocale('en', 'sv')).toBe('en');
  });
});
