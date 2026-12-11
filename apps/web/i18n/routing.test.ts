import { describe, expect, it } from 'vitest';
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
