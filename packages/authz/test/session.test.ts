import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_FAILED_PATH, completeSignIn, createSessionClient, refreshSession, safeNextPath } from '../src/index.js';

describe('safeNextPath', () => {
  it('keeps same-site paths and replaces anything else', () => {
    expect(safeNextPath('/sv/lessons?x=1')).toBe('/sv/lessons?x=1');
    for (const bad of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'sv', '/a b']) {
      expect(safeNextPath(bad, '/en')).toBe('/en');
    }
  });
});

describe('createSessionClient', () => {
  it('writes session cookies HttpOnly, Secure and SameSite=Lax', async () => {
    const session = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4_000_000_000, user: { id: 'u' } };
    const written: Array<{ name: string; options: Record<string, unknown> }> = [];
    const client = createSessionClient(
      { getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }], set: (name, _v, options) => void written.push({ name, options: options as Record<string, unknown> }) },
      { supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon-key-for-tests' },
    );
    await client.auth.signOut({ scope: 'local' });
    expect(written.length).toBeGreaterThan(0);
    for (const c of written) expect(c.options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
  });
});

describe('completeSignIn', () => {
  const client = (error: unknown) => {
    const calls: string[] = [];
    return { calls, auth: { exchangeCodeForSession: async (code: string) => (calls.push(code), { error }) } } as never as { calls: string[] } & Parameters<typeof completeSignIn>[0];
  };

  it('exchanges the code and redirects only to a same-site next path', async () => {
    const ok = client(null);
    expect(await completeSignIn(ok, new URLSearchParams('code=c1&next=/sv/start'))).toBe('/sv/start');
    expect(await completeSignIn(ok, new URLSearchParams('code=c2&next=//evil.example'))).toBe('/');
    expect(ok.calls).toEqual(['c1', 'c2']);
  });

  it('fails without a code or when the exchange fails', async () => {
    const ok = client(null);
    expect(await completeSignIn(ok, new URLSearchParams('next=/sv'))).toBe(SIGN_IN_FAILED_PATH);
    expect(ok.calls).toEqual([]);
    expect(await completeSignIn(client(new Error('bad code')), new URLSearchParams('code=c&next=/sv'))).toBe(SIGN_IN_FAILED_PATH);
    expect(await completeSignIn(ok, new URLSearchParams(''), '/sv/sign-in?auth=failed')).toBe('/sv/sign-in?auth=failed');
  });
});

describe('refreshSession', () => {
  const config = { supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon-key-for-tests' };
  const session = (access: string, expiresAt: number) => ({
    access_token: access, refresh_token: `r-${access}`, token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, user: { id: 'u' },
  });
  const request = (cookie?: string) => new Request('https://admin.example/overview', cookie === undefined ? {} : { headers: { cookie } });
  const authCookie = (value: unknown) => `other=1; sb-127-auth-token=${encodeURIComponent(JSON.stringify(value))}`;

  afterEach(() => vi.unstubAllGlobals());

  it('does nothing without a session cookie or with a fresh token', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await refreshSession(request(), config)).toBeUndefined();
    expect(await refreshSession(request(authCookie(session('fresh', 4_000_000_000))), config)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refreshes an expired token into the request cookie and Set-Cookie', async () => {
    const fetch = vi.fn(async () => Response.json(session('new', 4_000_000_000)));
    vi.stubGlobal('fetch', fetch);
    const result = await refreshSession(request(authCookie(session('old', 1_000))), config);
    expect(String(fetch.mock.calls[0]?.[0 as never])).toContain('grant_type=refresh_token');
    expect(result?.cookie).toContain('other=1');
    expect(result?.cookie).toContain('sb-127-auth-token=');
    expect(result?.setCookie.join('\n')).toMatch(/sb-127-auth-token=.*HttpOnly.*SameSite=Lax/s);
  });
});
