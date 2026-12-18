import { signEntitlement } from '@qmath/modules/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { middleware } from '../../../middleware';
import { GET } from './[...path]/route';
import { serveBundle } from './bundles';

const KEY = 'k'.repeat(32);
const COURSE = '01JTESTC0VRSE0000000000000';
const HASH = 'a'.repeat(64);
const LESSON = `${COURSE}/${HASH}/01JTEST1TEM00000000000000A.json`;
const PREMIUM = `/content/v1/premium/en/courses/${LESSON}`;
const BUCKET = 'https://db.example/storage/v1/object/public/content-published/';

const get = (path: string, cookie?: string) => new Request(`https://app.example${path}`, cookie ? { headers: { cookie } } : {});
const ent = (tier: 'free' | 'premium') => `sb-x=1; __Host-qm_ent=${signEntitlement(tier, KEY, Date.now())}`;

function storage(response: Response | Error) {
  return vi.fn<typeof fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example');
  vi.stubEnv('CONTENT_ENTITLEMENT_KEYS', KEY);
});
afterEach(() => vi.unstubAllEnvs());

describe('/content/v1/[...path]', () => {
  it.each([
    ['/content/v1/en/catalog.json', 'public, s-maxage=300, stale-while-revalidate=600, stale-if-error=86400'],
    [`/content/v1/sv/courses/${COURSE}/outline.json`, 'public, s-maxage=300, stale-while-revalidate=600, stale-if-error=86400'],
    [`/content/v1/en/courses/${LESSON}`, 'public, max-age=31536000, immutable'],
  ])('serves %s from the public bucket with %s', async (path, cacheControl) => {
    const fetchImpl = storage(new Response('{"a":1}'));
    const response = await serveBundle(get(path), fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(BUCKET + path.slice('/content/v1/'.length));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(cacheControl);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.text()).toBe('{"a":1}');
  });

  it('serves a premium bundle privately to an entitled browser', async () => {
    const fetchImpl = storage(new Response('{}'));
    const response = await serveBundle(get(PREMIUM, ent('premium')), fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${BUCKET}premium/en/courses/${LESSON}`);
    expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  });

  it.each([
    ['no cookie', undefined, 401, 'UNAUTHENTICATED'],
    ['a forged cookie', `__Host-qm_ent=v1.premium.9999999999.${'A'.repeat(43)}`, 401, 'UNAUTHENTICATED'],
    ['a free-tier cookie', ent('free'), 403, 'TIER_REQUIRED'],
  ])('refuses a premium bundle with %s, without reading Storage', async (_name, cookie, status, code) => {
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchImpl);
    const response = await GET(get(PREMIUM, cookie));
    vi.unstubAllGlobals();
    expect(response.status).toBe(status);
    expect(((await response.json()) as { code: string }).code).toBe(code);
    expect(response.headers.get('x-correlation-id')).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([400, 404])('answers 404 when Storage has no such bundle (%i)', async (status) => {
    await expect(serveBundle(get('/content/v1/en/catalog.json'), storage(new Response('{}', { status })))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('answers 404 for a path that is no bundle, without reading Storage', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    for (const path of ['/content/v1/en/x.json', '/content/v1/context-packs/a/1.json', `/content/v1/en/courses/${COURSE}/${HASH}/../x.json`]) {
      await expect(serveBundle(get(path), fetchImpl)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['a Storage error', new Response('', { status: 502 })],
    ['a timeout', new DOMException('timeout', 'TimeoutError')],
  ])('answers 503 on %s, so the CDN serves its stale copy', async (_name, response) => {
    await expect(serveBundle(get('/content/v1/en/catalog.json'), storage(response))).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });

  it('answers 503 without a Supabase URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    await expect(serveBundle(get('/content/v1/en/catalog.json'), vi.fn<typeof fetch>())).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});

describe('premium entitlement in the middleware', () => {
  it('passes an entitled request on without a session refresh', async () => {
    const response = await middleware(get(PREMIUM, ent('premium')) as never);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-request-x-correlation-id')).toBe(response.headers.get('x-correlation-id'));
  });

  it.each([
    [undefined, 401],
    [ent('free'), 403],
  ])('refuses %s with problem+json', async (cookie, status) => {
    const response = await middleware(get(PREMIUM, cookie) as never);
    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    const body = (await response.json()) as { correlationId: string };
    expect(body.correlationId).toBe(response.headers.get('x-correlation-id'));
  });
});
