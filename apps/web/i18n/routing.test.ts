import { describe, expect, it } from 'vitest';
import { switchLocale } from './config';
import { localeFromPath, localeRedirectPath, requestLocale } from './routing';

describe('locale routing', () => {
  it('reads the locale prefix', () => {
    expect(localeFromPath('/sv/courses')).toBe('sv');
    expect(localeFromPath('/en')).toBe('en');
    expect(localeFromPath('/fr')).toBeUndefined();
    expect(localeFromPath('/')).toBeUndefined();
  });

  it('redirects unprefixed pages using Accept-Language, defaulting to en', () => {
    expect(localeRedirectPath('/', '', 'sv-SE,sv;q=0.9,en;q=0.5')).toBe('/sv');
    expect(localeRedirectPath('/', '', null)).toBe('/en');
    expect(localeRedirectPath('/', '', 'de-DE')).toBe('/en');
    expect(localeRedirectPath('/courses/algebra', '?tab=1', 'sv')).toBe('/sv/courses/algebra?tab=1');
  });

  it('leaves prefixed paths, API routes and files alone', () => {
    expect(localeRedirectPath('/sv/courses', '', 'en')).toBeUndefined();
    expect(localeRedirectPath('/api/exams/v1/exams', '', 'sv')).toBeUndefined();
    expect(localeRedirectPath('/auth/callback', '?code=x', 'sv')).toBeUndefined();
    expect(localeRedirectPath('/authors', '', 'sv')).toBe('/sv/authors');
    expect(localeRedirectPath('/api', '', 'sv')).toBeUndefined();
    expect(localeRedirectPath('/sitemap.xml', '', 'sv')).toBeUndefined();
  });

  it('falls back to the default locale for the request header', () => {
    expect(requestLocale('/sv')).toBe('sv');
    expect(requestLocale('/api/exams/v1/x')).toBe('en');
  });
});

describe('switchLocale', () => {
  it.each([
    ['/sv', '', '/en'],
    ['/sv/courses/algebra/lessons/L1', '', '/en/courses/algebra/lessons/L1'],
    ['/sv/exams/01J', '', '/en/exams/01J'],
    ['/en/tutor', 'contextType=lesson&contextId=L1', '/en/tutor?contextType=lesson&contextId=L1'],
    ['/sv/svenska/sv', '', '/en/svenska/sv'],
    ['/sv/sign-in', 'next=%2Fsv%2Fexams%2F01J%3Fa%3D1&reauth=1', '/en/sign-in?next=%2Fen%2Fexams%2F01J%3Fa%3D1&reauth=1'],
    ['/sv/sign-in', 'next=%2Fsvenska', '/en/sign-in?next=%2Fsvenska'],
    ['/sv/account', 'saved=1', '/en/account'],
  ])('keeps the page: %s?%s in English is %s', (pathname, search, expected) => {
    expect(switchLocale(pathname, search, 'en')).toBe(expected);
  });
});
