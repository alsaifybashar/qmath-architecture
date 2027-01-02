import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_FAILED_PATH, completeSignIn, createFactorCheck, createSessionClient, refreshSession, safeNextPath, sendAuthLink, sessionAccessToken } from '../src/index.js';

describe('safeNextPath', () => {
  it('keeps same-site paths and replaces anything else', () => {
    expect(safeNextPath('/sv/lessons?x=1')).toBe('/sv/lessons?x=1');
    for (const bad of [null, undefined, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'sv', '/a b']) {
      expect(safeNextPath(bad, '/en')).toBe('/en');
    }
  });
});

describe('createSessionClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('writes session cookies HttpOnly, Secure and SameSite=Lax', async () => {
    const session = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4_000_000_000, user: { id: 'u' } };
    const written: Array<{ name: string; options: Record<string, unknown> }> = [];
    const client = createSessionClient(
      { getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }], set: (name, _v, options) => void written.push({ name, options: options as Record<string, unknown> }) },
      { supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon-key-for-tests' },
    );
    vi.stubGlobal('fetch', async () => Response.json({}));
    await client.auth.signOut({ scope: 'local' });
    expect(written.length).toBeGreaterThan(0);
    for (const c of written) expect(c.options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
  });
});

describe('sendAuthLink', () => {
  const config = { supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon-key-for-tests' };
  const emailRedirectTo = 'https://app.example/auth/callback';
  type Auth = ReturnType<typeof createSessionClient>['auth'];
  const calls: Record<string, (auth: Auth) => Promise<{ error: unknown }>> = {
    signUp: (auth) => auth.signUp({ email: 'a@example.test', password: 'long-enough-pass', options: { emailRedirectTo } }),
    resend: (auth) => auth.resend({ type: 'signup', email: 'a@example.test', options: { emailRedirectTo } }),
    reset: (auth) => auth.resetPasswordForEmail('a@example.test', { redirectTo: emailRedirectTo }),
  };
  const browser = () => {
    const jar = new Map<string, string>();
    return { jar, getAll: () => [...jar].map(([name, value]) => ({ name, value })), set: (name: string, value: string) => void (value === '' ? jar.delete(name) : jar.set(name, value)) };
  };
  const challenge = async (verifier: string) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');

  afterEach(() => vi.unstubAllGlobals());

  it.each(Object.entries(calls))('%s: a refused second press leaves the first link working', async (_, send) => {
    const bodies: Record<string, string>[] = [];
    const answers = [Response.json({ id: 'u', email: 'a@example.test' }), Response.json({ code: 429, error_code: 'over_email_send_rate_limit', msg: 'wait' }, { status: 429 }), Response.json({}, { status: 400 })];
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => (bodies.push(JSON.parse(String(init.body))), answers[bodies.length - 1]));
    const store = browser();
    expect((await sendAuthLink(store, send, config)).error).toBeNull();
    const first = [...store.jar];
    expect(first.length).toBeGreaterThan(0);
    expect((await sendAuthLink(store, send, config)).error).toMatchObject({ code: 'over_email_send_rate_limit' });
    expect([...store.jar]).toEqual(first);

    await createSessionClient(store, config).auth.exchangeCodeForSession('code-1');
    expect(await challenge(bodies[2]?.['code_verifier'] ?? '')).toBe(bodies[0]?.['code_challenge']);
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

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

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

  const down: Record<string, () => Promise<Response>> = {
    refuses: () => Promise.reject(new TypeError('fetch failed')),
    'never answers': () => new Promise(() => {}),
  };

  it.each(Object.entries(down))('lets the page go after a second when Auth %s, and keeps the session', async (_, auth) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(auth));
    const refresh = expect(refreshSession(request(authCookie(session('old', 1_000))), config)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(1_000);
    await refresh;
  });

  it.each(Object.entries(down))('a route answers 503, not 401, when Auth %s, and deletes no cookie', async (_, auth) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(auth));
    const set = vi.fn();
    const client = createSessionClient({ getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session('old', 1_000)) }], set }, config);
    const token = expect(sessionAccessToken(client)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(2_000);
    await token;
    expect(set).not.toHaveBeenCalled();
  });

  it.each(Object.entries(down))('stops calling Auth soon after giving up when it %s', async (_, auth) => {
    vi.useFakeTimers();
    const fetch = vi.fn(auth);
    vi.stubGlobal('fetch', fetch);
    const refresh = expect(refreshSession(request(authCookie(session('old', 1_000))), config)).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(2_000);
    await refresh;
    const calls = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it('keeps the session on a 429 and does not ask again', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => Response.json({ code: 429, error_code: 'over_request_rate_limit', msg: 'wait' }, { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const set = vi.fn();
    const client = createSessionClient({ getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session('old', 1_000)) }], set }, config);
    const token = expect(sessionAccessToken(client)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    await vi.advanceTimersByTimeAsync(60_000);
    await token;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
  });

  it('ends a session whose refresh token Auth rejects', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ code: 400, error_code: 'refresh_token_not_found', msg: 'gone' }, { status: 400 }));
    const result = await refreshSession(request(authCookie(session('old', 1_000))), config);
    expect(result?.cookie).toBe('other=1');
    expect(result?.setCookie.join()).toContain('Max-Age=0');
  });
});

describe('createFactorCheck', () => {
  const check = createFactorCheck({ supabaseUrl: 'https://auth.test/', anonKey: 'anon' });
  const answer = (response: () => Response | Promise<Response>) => vi.stubGlobal('fetch', vi.fn(async () => response()));
  const codeOf = (promise: Promise<unknown>) => promise.then(() => 'none', (e: { code?: string }) => e.code);

  afterEach(() => vi.unstubAllGlobals());

  it('is true only for a verified factor', async () => {
    answer(() => Response.json({ factors: [{ status: 'unverified' }] }));
    expect(await check('t')).toBe(false);
    answer(() => Response.json({}));
    expect(await check('t')).toBe(false);
    answer(() => Response.json({ factors: [{ status: 'verified' }] }));
    expect(await check('t')).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('https://auth.test/auth/v1/user');
  });

  it('does not guess when Auth refuses or does not answer', async () => {
    answer(() => new Response(null, { status: 403 }));
    expect(await codeOf(check('t'))).toBe('UNAUTHENTICATED');
    answer(() => new Response(null, { status: 429 }));
    expect(await codeOf(check('t'))).toBe('DEPENDENCY_UNAVAILABLE');
    answer(() => Promise.reject(new Error('down')));
    expect(await codeOf(check('t'))).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
