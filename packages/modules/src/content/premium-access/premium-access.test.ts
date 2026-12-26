import { describe, expect, it } from 'vitest';
import { signEntitlement } from '../domain/entitlement.js';
import { checkPremiumRequest, premiumReadTokenProblem, publicBundle } from './index.js';

const KEY = 'k'.repeat(32);
const OLD_KEY = 'o'.repeat(32);
const NOW = Date.parse('2026-12-12T12:00:00Z');
const HASH = 'a'.repeat(64);
const PATH = `/content/v1/premium/sv/courses/01JTESTC0VRSE0000000000000/${HASH}/lessons/01JTEST1TEM00000000000000A.json`;
const premium = signEntitlement('premium', KEY, NOW);

const code = (d: ReturnType<typeof checkPremiumRequest>) => (d.ok ? 'OK' : d.problem.code);

describe('premium access gate', () => {
  it('serves a premium cookie the content-premium key with a private immutable cache', () => {
    expect(checkPremiumRequest(PATH, premium, [KEY], NOW)).toEqual({
      ok: true,
      objectKey: `sv/courses/01JTESTC0VRSE0000000000000/${HASH}/lessons/01JTEST1TEM00000000000000A.json`,
      cacheControl: 'private, max-age=31536000, immutable',
    });
  });

  it('accepts a cookie signed with an older key during rotation', () => {
    expect(code(checkPremiumRequest(PATH, signEntitlement('premium', OLD_KEY, NOW), [KEY, OLD_KEY], NOW))).toBe('OK');
  });

  it('sends a free-tier cookie TIER_REQUIRED', () => {
    expect(code(checkPremiumRequest(PATH, signEntitlement('free', KEY, NOW), [KEY], NOW))).toBe('TIER_REQUIRED');
  });

  it('treats a missing, forged, expired or foreign-key cookie as unauthenticated', () => {
    const tampered = premium.slice(0, -2) + (premium.endsWith('AA') ? 'BB' : 'AA');
    for (const cookie of [undefined, '', 'v1.premium.9999999999.x', tampered, signEntitlement('premium', OLD_KEY, NOW)]) {
      expect(code(checkPremiumRequest(PATH, cookie, [KEY], NOW))).toBe('UNAUTHENTICATED');
    }
    expect(code(checkPremiumRequest(PATH, premium, [KEY], NOW + 24 * 3600 * 1000))).toBe('UNAUTHENTICATED');
  });

  it('404s anything that is not a premium bundle path, before looking at the cookie', () => {
    for (const path of [
      '/content/v1/premium/de/courses/01JTESTC0VRSE0000000000000/' + HASH + '/a.json',
      '/content/v1/premium/sv/courses/not-a-ulid/' + HASH + '/a.json',
      '/content/v1/premium/sv/courses/01JTESTC0VRSE0000000000000/short/a.json',
      '/content/v1/premium/sv/courses/01JTESTC0VRSE0000000000000/' + HASH + '/../../catalog.json',
      '/content/v1/premium/sv/courses/01JTESTC0VRSE0000000000000/' + HASH + '/a/../b.json',
      '/content/v1/premium/sv/courses/01JTESTC0VRSE0000000000000/' + HASH + '/',
      '/content/v1/sv/catalog.json',
    ]) {
      expect(code(checkPremiumRequest(path, undefined, [KEY], NOW))).toBe('NOT_FOUND');
    }
  });

  it('fails closed with 503 when no usable key is configured', () => {
    expect(code(checkPremiumRequest(PATH, premium, [undefined, 'short'], NOW))).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

describe('public bundle paths', () => {
  const COURSE = '01JTESTC0VRSE0000000000000';

  it('gives the catalogue, search file, outlines and formula sheets a short shared cache that outlives a Storage outage', () => {
    for (const key of ['en/catalog.json', 'sv/search.json', `sv/courses/${COURSE}/outline.json`, `en/courses/${COURSE}/formulas.json`]) {
      expect(publicBundle(`/content/v1/${key}`)).toEqual({
        objectKey: key,
        cacheControl: 'public, s-maxage=300, stale-while-revalidate=600, stale-if-error=86400',
      });
    }
  });

  it('caches content-hashed bundles forever', () => {
    const key = `en/courses/${COURSE}/${HASH}/01JTEST1TEM00000000000000A.json`;
    expect(publicBundle(`/content/v1/${key}`)).toEqual({ objectKey: key, cacheControl: 'public, max-age=31536000, immutable' });
  });

  it('knows nothing else, premium bundles included', () => {
    for (const path of [
      PATH,
      '/content/v1/de/catalog.json',
      '/content/v1/en/catalog.json.bak',
      '/content/v1/de/search.json',
      '/content/v1/premium/en/search.json',
      `/content/v1/premium/en/courses/${COURSE}/formulas.json`,
      '/content/v1/en/formulas.json',
      '/content/v1/en/courses/not-a-ulid/outline.json',
      `/content/v1/en/courses/${COURSE}/${HASH}/../../catalog.json`,
      `/content/v1/en/courses/${COURSE}/${HASH}/`,
      `/content/v1/en/courses/${COURSE}/notahash/a.json`,
      '/content/v1/context-packs/01JTEST1TEM00000000000000A/1.json',
    ]) {
      expect(publicBundle(path)).toBeUndefined();
    }
  });
});

describe('premium read token', () => {
  const jwt = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

  it('accepts an unexpired token', () => {
    expect(premiumReadTokenProblem(jwt({ role: 'qm_content_premium_reader', exp: NOW / 1000 + 60 }), NOW)).toBeUndefined();
  });

  it('fails closed on a missing, expired or malformed token', () => {
    expect(premiumReadTokenProblem(undefined, NOW)).toBe('missing');
    expect(premiumReadTokenProblem('', NOW)).toBe('missing');
    expect(premiumReadTokenProblem(jwt({ exp: NOW / 1000 }), NOW)).toBe('expired');
    expect(premiumReadTokenProblem(jwt({ role: 'x' }), NOW)).toBe('malformed');
    expect(premiumReadTokenProblem('not-a-jwt', NOW)).toBe('malformed');
  });
});
