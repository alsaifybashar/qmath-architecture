import { problems } from '@qmath/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = {
  signInWithPassword: vi.fn(),
  signInWithOAuth: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  resend: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  mfa: { challengeAndVerify: vi.fn(), listFactors: vi.fn(), enroll: vi.fn(), unenroll: vi.fn(), getAuthenticatorAssuranceLevel: vi.fn() },
};
const route = { PATCH: vi.fn(), DELETE: vi.fn(), GET: vi.fn() };
const accessToken = vi.fn(async () => 'access-token');
const refreshSession = vi.fn();
const setCookie = vi.fn();
const deleteCookie = vi.fn();
const revalidatePath = vi.fn();
let themeCookie: string | undefined;
let origin: string | null = 'https://app.example';

vi.mock('@qmath/authz', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSessionClient: () => ({ auth }),
  sendAuthLink: (_store: unknown, send: (a: typeof auth) => unknown) => send(auth),
  sessionAccessToken: () => accessToken(),
  refreshSession: (request: Request) => refreshSession(request),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], get: () => (themeCookie === undefined ? undefined : { value: themeCookie }), set: setCookie, delete: deleteCookie }),
  headers: async () => new Headers(origin === null ? { 'x-correlation-id': 'corr-1' } : { origin, 'x-correlation-id': 'corr-1' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidatePath(path) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('../../app/api/profile/v1/me/route', () => route);
const exportsRoute = { POST: vi.fn(), GET: vi.fn() };
vi.mock('../../app/api/profile/v1/me/exports/route', () => exportsRoute);

const actions = await import('./actions');
const { accountMessages } = await import('./messages');
const { requireSignedIn, signInStep, totpStep } = await import('./session');
const { default: PostAuthPage } = await import('../../app/[locale]/(auth)/post-auth/page');
const { default: ResetPasswordPage } = await import('../../app/[locale]/(auth)/reset-password/page');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = { data: {}, error: null };
const DETAILS = { firstName: 'Ada', lastName: 'Lovelace', dateOfBirth: '2004-02-29', university: 'KTH', studyYear: 2, program: 'Technical Physics' };
const NEW = { ...DETAILS, studyYear: '2', password: 'long-enough-pass', repeat: 'long-enough-pass' };
const failed = { data: {}, error: { code: 'invalid_credentials' } };

const signedIn = (currentLevel: string | null, totp: { status: string }[] = []) => {
  auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel, nextLevel: totp.length > 0 ? 'aal2' : currentLevel }, error: null });
  auth.mfa.listFactors.mockResolvedValue({ data: { all: [], totp }, error: null });
};

beforeEach(() => {
  vi.clearAllMocks();
  origin = 'https://app.example';
  themeCookie = undefined;
  signedIn('aal1');
});

describe('email sign-in, sign-up and password reset', () => {
  it('signs in with email and password, then passes the TOTP step with the safe next path', async () => {
    auth.signInWithPassword.mockResolvedValue(ok);
    await expect(actions.signInWithPassword({}, form({ locale: 'sv', email: 'a@example.test', password: 'pw', next: '/sv/account' }))).rejects.toThrow(
      'REDIRECT /sv/post-auth?next=%2Fsv%2Faccount',
    );
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.test', password: 'pw' });
  });

  it.each([
    ['a dark profile', async () => json(200, { theme: 'dark' }), [['qm-theme', 'dark', { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: true }]]],
    ['a profile where nothing was chosen', async () => json(200, { theme: 'system' }), []],
    ['a module in maintenance', async () => json(503, { code: 'MAINTENANCE', theme: 'dark' }), []],
    ['a failing call', () => Promise.reject(new Error('down')), []],
    ['a call that never answers', () => new Promise<Response>(() => undefined), []],
  ])('sets the saved theme at password sign-in, which goes on after %s', async (_, answer, cookies) => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      auth.signInWithPassword.mockResolvedValue(ok);
      route.GET.mockImplementation(answer);
      const signIn = expect(actions.signInWithPassword({}, form({ locale: 'en' }))).rejects.toThrow('REDIRECT /en/post-auth');
      await vi.advanceTimersByTimeAsync(2_000);
      await signIn;
      expect(setCookie.mock.calls).toEqual(cookies);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['light', 200, 1],
    ['dark', 200, 1],
    ['system', 200, 0],
    [undefined, 200, 0],
    ['light', 503, 0],
  ])('a student whose profile says system, on a browser with the theme %s (profile answers %i), removes %i cookies', async (cookie, status, removed) => {
    themeCookie = cookie;
    auth.signInWithPassword.mockResolvedValue(ok);
    route.GET.mockResolvedValue(json(status, { theme: 'system' }));
    await expect(actions.signInWithPassword({}, form({ locale: 'en' }))).rejects.toThrow('REDIRECT');
    expect(deleteCookie.mock.calls).toEqual(Array(removed).fill(['qm-theme']));
    expect(setCookie).not.toHaveBeenCalled();
  });

  it('never redirects off-site after sign-in', async () => {
    auth.signInWithPassword.mockResolvedValue(ok);
    await expect(actions.signInWithPassword({}, form({ locale: 'en', next: '//evil.example' }))).rejects.toThrow(
      'REDIRECT /en/post-auth?next=%2Fen%2Fdashboard',
    );
  });

  it('moves the details of sign-up from Auth to the profile at the first sign-in, and never over newer ones', async () => {
    auth.signInWithPassword.mockResolvedValue(ok);
    accessToken.mockResolvedValue(`h.${Buffer.from(JSON.stringify({ user_metadata: { details: DETAILS } })).toString('base64url')}.s`);
    auth.updateUser.mockResolvedValue(ok);
    const signIn = () => expect(actions.signInWithPassword({}, form({ locale: 'en' }))).rejects.toThrow('REDIRECT');
    route.GET.mockImplementation(async () => json(200, { theme: 'system' }));
    route.PATCH.mockResolvedValueOnce(json(503, {}));
    await signIn();
    expect(auth.updateUser).not.toHaveBeenCalled();
    route.PATCH.mockResolvedValueOnce(json(200, {}));
    await signIn();
    expect(await (route.PATCH.mock.lastCall?.[0] as Request).json()).toEqual(DETAILS);
    expect(auth.updateUser).toHaveBeenCalledExactlyOnceWith({ data: { details: null } });
    route.PATCH.mockClear();
    route.GET.mockImplementation(async () => json(200, { theme: 'system', firstName: 'Augusta' }));
    await signIn();
    expect(route.PATCH).not.toHaveBeenCalled();
    expect(auth.updateUser).toHaveBeenCalledTimes(2);
    accessToken.mockResolvedValue('access-token');
  });

  it('reports a failed sign-in without saying which part was wrong', async () => {
    auth.signInWithPassword.mockResolvedValue(failed);
    expect(await actions.signInWithPassword({}, form({ email: 'a@example.test', password: 'x' }))).toEqual({ result: 'signInFailed' });
  });

  it('signs up with a confirmation link through /auth/callback, and rejects short passwords before calling Auth', async () => {
    expect(await actions.signUp({}, form({ email: 'a@example.test', password: 'short' }))).toEqual({ result: 'passwordTooShort' });
    expect(auth.signUp).not.toHaveBeenCalled();
    expect(await actions.signUp({}, form({ email: 'a@example.test', ...NEW, firstName: '   ' }))).toEqual({ result: 'detailsInvalid' });
    expect(await actions.signUp({}, form({ email: 'a@example.test', ...NEW, repeat: 'another-password' }))).toEqual({ result: 'passwordsDiffer' });
    expect(auth.signUp).not.toHaveBeenCalled();
    auth.signUp.mockResolvedValue(ok);
    await expect(actions.signUp({}, form({ locale: 'sv', email: 'a@example.test', ...NEW }))).rejects.toThrow('REDIRECT /sv/check-email');
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'a@example.test',
      password: 'long-enough-pass',
      options: { emailRedirectTo: expect.stringContaining('setup-mfa'), data: { locale: 'sv', displayName: 'Ada', details: DETAILS } },
    });
    await expect(actions.signUp({}, form({ locale: 'en', email: 'a@example.test', ...NEW }))).rejects.toThrow('REDIRECT /en/check-email');
    expect(auth.signUp).toHaveBeenLastCalledWith(expect.objectContaining({ options: expect.objectContaining({ data: { locale: 'en', displayName: 'Ada', details: DETAILS } }) }));
    auth.signUp.mockResolvedValue({ data: {}, error: { code: 'over_email_send_rate_limit' } });
    expect(await actions.signUp({}, form({ ...NEW }))).toEqual({ result: 'failed' });
  });

  it('answers a reset request the same way whatever happens, and links back to the password form', async () => {
    auth.resetPasswordForEmail.mockResolvedValue(failed);
    expect(await actions.requestPasswordReset({}, form({ locale: 'en', email: 'nobody@example.test' }))).toEqual({ result: 'resetSent' });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('nobody@example.test', {
      redirectTo: 'https://app.example/auth/callback?next=%2Fen%2Freset-password',
    });
  });

  it('keeps a safe requested destination through signup and the check-email page', async () => {
    auth.signUp.mockResolvedValue(ok);
    await expect(actions.signUp({}, form({ locale: 'en', email: 'a@example.test', ...NEW, next: '/en/courses' })))
      .rejects.toThrow('REDIRECT /en/check-email?next=%2Fen%2Fcourses');
    expect(auth.signUp).toHaveBeenLastCalledWith(expect.objectContaining({
      options: expect.objectContaining({ emailRedirectTo: expect.stringContaining('courses') }),
    }));
    await expect(actions.signUp({}, form({ locale: 'en', email: 'a@example.test', ...NEW, next: '//evil.example' })))
      .rejects.toThrow('REDIRECT /en/check-email?next=%2Fen%2Fdashboard');
  });

  it('answers a resend request the same way whatever happens, and links back through /auth/callback', async () => {
    auth.resend.mockResolvedValueOnce(ok).mockResolvedValueOnce({ data: {}, error: { code: 'over_email_send_rate_limit' } });
    for (let i = 0; i < 2; i++) expect(await actions.resendConfirmation({}, form({ locale: 'sv', email: ' a@example.test' }))).toEqual({ result: 'confirmationSent' });
    expect(auth.resend).toHaveBeenLastCalledWith({
      type: 'signup',
      email: 'a@example.test',
      options: { emailRedirectTo: expect.stringContaining('setup-mfa') },
    });
    origin = null;
    expect(await actions.resendConfirmation({}, form({ email: 'a@example.test' }))).toEqual({ result: 'confirmationSent' });
    expect(auth.resend).toHaveBeenCalledTimes(2);
  });

  it('changes the password only when it is long enough', async () => {
    expect(await actions.changePassword({}, form({ password: 'short' }))).toEqual({ result: 'passwordTooShort' });
    auth.updateUser.mockResolvedValue(ok);
    expect(await actions.changePassword({}, form({ password: 'long-enough-pass', repeat: 'long-enough-pass' }))).toEqual({ result: 'passwordChanged' });
  });
});

describe('social sign-in', () => {
  beforeEach(() => vi.stubEnv('AUTH_PROVIDERS', 'google,azure,apple'));
  afterEach(() => vi.unstubAllEnvs());

  it('refuses a provider that is not listed in AUTH_PROVIDERS, without calling Auth', async () => {
    vi.stubEnv('AUTH_PROVIDERS', 'google');
    expect(await actions.signInWithProvider({}, form({ provider: 'apple' }))).toEqual({ result: 'signInFailed' });
    vi.stubEnv('AUTH_PROVIDERS', undefined);
    expect(await actions.signInWithProvider({}, form({ provider: 'google' }))).toEqual({ result: 'signInFailed' });
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
  });

  it.each([
    ['google', undefined],
    ['azure', 'email'],
    ['apple', undefined],
  ])('starts the %s PKCE flow on the server and redirects to the provider', async (provider, scopes) => {
    auth.signInWithOAuth.mockResolvedValue({ data: { url: `https://idp.example/${provider}` }, error: null });
    await expect(actions.signInWithProvider({}, form({ locale: 'sv', provider }))).rejects.toThrow(`REDIRECT https://idp.example/${provider}`);
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider,
      options: {
        redirectTo: `https://app.example/auth/callback?next=${encodeURIComponent('/sv/post-auth?next=%2Fsv%2Fdashboard')}`,
        skipBrowserRedirect: true,
        ...(scopes === undefined ? {} : { scopes }),
      },
    });
  });

  it('rejects an unknown provider, a missing origin and an Auth error', async () => {
    expect(await actions.signInWithProvider({}, form({ provider: 'github' }))).toEqual({ result: 'signInFailed' });
    auth.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { code: 'provider_disabled' } });
    expect(await actions.signInWithProvider({}, form({ provider: 'google' }))).toEqual({ result: 'signInFailed' });
    origin = null;
    expect(await actions.signInWithProvider({}, form({ provider: 'apple' }))).toEqual({ result: 'signInFailed' });
    expect(auth.signInWithOAuth).toHaveBeenCalledTimes(1);
  });
});

describe('TOTP', () => {
  it('enrols after removing a stale unverified factor', async () => {
    auth.mfa.listFactors.mockResolvedValue({ data: { all: [{ id: 'old', factor_type: 'totp', status: 'unverified' }], totp: [] }, error: null });
    auth.mfa.unenroll.mockResolvedValue(ok);
    auth.mfa.enroll.mockResolvedValue({ data: { id: 'f1', totp: { qr_code: 'data:image/svg+xml;x', secret: 'S3CR3T' } }, error: null });
    expect(await actions.enrolTotp('en')).toEqual({ factorId: 'f1', qrCode: 'data:image/svg+xml;x', secret: 'S3CR3T' });
    expect(auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
  });

  it('reports a failed enrolment', async () => {
    auth.mfa.listFactors.mockResolvedValueOnce({ data: { all: [], totp: [] }, error: null }).mockResolvedValueOnce({ data: null, error: { code: 'x' } });
    expect(await actions.enrolTotp('en')).toEqual({ failed: true });
  });

  it('verifies a 6-digit code and continues; malformed or wrong codes are rejected', async () => {
    expect(await actions.verifyTotp({}, form({ factorId: 'f1', code: '12a456' }))).toEqual({ result: 'codeRejected' });
    expect(auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
    auth.mfa.challengeAndVerify.mockResolvedValue(failed);
    expect(await actions.verifyTotp({}, form({ factorId: 'f1', code: '123456' }))).toEqual({ result: 'codeRejected' });
    auth.mfa.challengeAndVerify.mockResolvedValue(ok);
    await expect(actions.verifyTotp({}, form({ locale: 'sv', factorId: 'f1', code: '123 456', next: '/sv/account' }))).rejects.toThrow('REDIRECT /sv/account');
    expect(auth.mfa.challengeAndVerify).toHaveBeenLastCalledWith({ factorId: 'f1', code: '123456' });
  });

  it.each([
    [null, [], 'sign-in'],
    [{ currentLevel: null, nextLevel: null }, [], 'sign-in'],
    [{ currentLevel: 'aal1', nextLevel: 'aal1' }, [], 'continue'],
    [{ currentLevel: 'aal1', nextLevel: 'aal2' }, [{ status: 'verified' }], 'verify'],
    [{ currentLevel: 'aal1', nextLevel: 'aal1' }, [{ status: 'verified' }], 'verify'],
    [{ currentLevel: 'aal1', nextLevel: 'aal2' }, [{ status: 'unverified' }], 'continue'],
    [{ currentLevel: 'aal2', nextLevel: 'aal2' }, [{ status: 'verified' }], 'continue'],
  ])('sign-in step for %o with factors %o is %s', (level, factors, step) => {
    expect(totpStep(level, factors)).toBe(step);
  });
});

describe('the gate of the account page with Auth down', () => {
  const unavailable = { code: 'DEPENDENCY_UNAVAILABLE' };

  it('throws and redirects nowhere when the session cannot be renewed', async () => {
    accessToken.mockRejectedValueOnce(problems.dependencyUnavailable());
    await expect(requireSignedIn('en')).rejects.toMatchObject(unavailable);
    expect(auth.mfa.listFactors).not.toHaveBeenCalled();
  });

  it('stops waiting for the factors', async () => {
    vi.useFakeTimers();
    try {
      auth.mfa.listFactors.mockReturnValue(new Promise(() => {}));
      const gate = expect(requireSignedIn('en')).rejects.toMatchObject(unavailable);
      await vi.advanceTimersByTimeAsync(2_000);
      await gate;
    } finally {
      vi.useRealTimers();
    }
  });

  it('never takes unreadable factors for none, on the sign-in step too', async () => {
    auth.mfa.listFactors.mockResolvedValue({ data: null, error: { name: 'AuthRetryableFetchError' } });
    await expect(requireSignedIn('en')).rejects.toMatchObject(unavailable);
    await expect(signInStep({ auth } as never)).rejects.toMatchObject(unavailable);
  });

  it.each([{ name: 'AuthSessionMissingError', status: 400 }, { name: 'AuthApiError', status: 401 }, { name: 'AuthApiError', status: 403 }])('asks for a new sign-in when Auth answers %o', async (error) => {
    auth.mfa.listFactors.mockResolvedValue({ data: null, error });
    await expect(requireSignedIn('en')).rejects.toThrow('REDIRECT /en/sign-in?next=%2Fen%2Faccount');
  });
});

describe('first session routing', () => {
  it('lets a student without a name reach the account page at once', async () => {
    await expect(PostAuthPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next: '/en/account' }) }))
      .rejects.toThrow(/^REDIRECT \/en\/account$/);
  });

  it('continues when a profile has a name, and completes a blank provider profile', async () => {
    route.GET.mockResolvedValue(json(200, { firstName: 'Ada' }));
    await expect(PostAuthPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next: '/en/courses' }) }))
      .rejects.toThrow('REDIRECT /en/courses');
    route.GET.mockResolvedValue(json(200, { displayName: 'Ada' }));
    await expect(PostAuthPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next: '/en/courses' }) }))
      .rejects.toThrow('REDIRECT /en/complete-profile?next=%2Fen%2Fcourses');
  });

  it.each([
    ['in maintenance', async () => json(503, { code: 'MAINTENANCE' })],
    ['failing', () => Promise.reject(new Error('down'))],
  ])('lets the student in with the profile module %s', async (_, answer) => {
    route.GET.mockImplementation(answer);
    await expect(PostAuthPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next: '/en/courses' }) }))
      .rejects.toThrow('REDIRECT /en/courses');
  });

  it('requires an enrolled second factor before continuing or changing a recovered password', async () => {
    signedIn('aal1', [{ status: 'verified' }]);
    await expect(PostAuthPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next: '/en/dashboard' }) }))
      .rejects.toThrow('REDIRECT /en/sign-in/mfa?next=');
    await expect(ResetPasswordPage({ params: Promise.resolve({ locale: 'en' }) }))
      .rejects.toThrow('REDIRECT /en/sign-in/mfa?next=%2Fen%2Freset-password');
    expect(route.GET).not.toHaveBeenCalled();
  });
});

describe('profile settings and account deletion', () => {
  it('completes a provider profile through the profile API before continuing', async () => {
    expect(await actions.completeProfile({}, form({ locale: 'en', ...NEW, program: '   ', next: '/en/dashboard' }))).toEqual({ result: 'detailsInvalid' });
    expect(route.PATCH).not.toHaveBeenCalled();
    route.PATCH.mockResolvedValue(json(200, {}));
    await expect(actions.completeProfile({}, form({ locale: 'en', ...NEW, firstName: ' Ada  Maria ', next: '//evil.example' }))).rejects.toThrow('REDIRECT /en/setup-mfa?next=%2Fen%2Fdashboard');
    const request = route.PATCH.mock.calls[0]?.[0] as Request;
    expect(await request.json()).toEqual({ ...DETAILS, firstName: 'Ada Maria', displayName: 'Ada Maria' });
  });
  it('saves settings through PATCH /api/profile/v1/me with the session token, omitting an empty name', async () => {
    route.PATCH.mockResolvedValue(json(200, {}));
    expect(await actions.saveProfile({}, form({ locale: 'sv', displayName: '', language: 'sv', timezone: 'Europe/Stockholm' }))).toEqual({ result: 'saved' });
    const request = route.PATCH.mock.calls[0]?.[0] as Request;
    expect(request.method).toBe('PATCH');
    expect(new URL(request.url).pathname).toBe('/api/profile/v1/me');
    expect(request.headers.get('authorization')).toBe('Bearer access-token');
    expect(request.headers.get('x-correlation-id')).toBe('corr-1');
    expect(await request.json()).toEqual({ locale: 'sv', timezone: 'Europe/Stockholm' });
    route.PATCH.mockResolvedValue(json(503, { code: 'MAINTENANCE' }));
    expect(await actions.saveProfile({}, form({ locale: 'sv', language: 'en', timezone: 'UTC' }))).toEqual({ result: 'unavailable' });
  });

  it('refuses a name of only spaces, which would not be saved', async () => {
    expect(await actions.saveProfile({}, form({ locale: 'sv', displayName: '  ', language: 'sv', timezone: 'UTC' }))).toEqual({ result: 'nameBlank' });
    expect(await actions.saveProfile({}, form({ locale: 'sv', language: 'sv', timezone: 'UTC', firstName: 'Ada' }))).toEqual({ result: 'detailsInvalid' });
    expect(route.PATCH).not.toHaveBeenCalled();
  });

  it('sends a known theme with the profile and ignores an unknown one', async () => {
    route.PATCH.mockResolvedValue(json(200, {}));
    await actions.saveProfile({}, form({ locale: 'sv', language: 'sv', timezone: 'UTC', theme: 'dark' }));
    expect(await (route.PATCH.mock.calls.at(-1)?.[0] as Request).json()).toMatchObject({ theme: 'dark' });
    await actions.saveProfile({}, form({ locale: 'sv', language: 'sv', timezone: 'UTC', theme: 'neon' }));
    expect(await (route.PATCH.mock.calls.at(-1)?.[0] as Request).json()).not.toHaveProperty('theme');
    expect(setCookie).toHaveBeenCalledTimes(1);
    expect(setCookie).toHaveBeenCalledWith('qm-theme', 'dark', expect.objectContaining({ path: '/', maxAge: 31_536_000 }));
    setCookie.mockClear();
    route.PATCH.mockResolvedValue(json(503, { code: 'MAINTENANCE' }));
    await actions.saveProfile({}, form({ locale: 'sv', language: 'sv', timezone: 'UTC', theme: 'dark' }));
    expect(setCookie).not.toHaveBeenCalled();
  });

  it('leaves the stored theme alone when the student did not change the one shown', async () => {
    route.PATCH.mockImplementation(async () => json(200, {}));
    const save = async (theme: string) => {
      await actions.saveProfile({}, form({ locale: 'sv', language: 'sv', timezone: 'UTC', theme }));
      return (route.PATCH.mock.calls.at(-1)?.[0] as Request).json();
    };
    expect(await save('light')).not.toHaveProperty('theme');
    themeCookie = 'dark';
    expect(await save('dark')).not.toHaveProperty('theme');
    expect(setCookie).not.toHaveBeenCalled();
    expect(await save('light')).toMatchObject({ theme: 'light' });
    expect(setCookie).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith('/sv/account');
  });

  it('opens the account page in the language just saved, still saying that it was saved', async () => {
    route.PATCH.mockResolvedValue(json(200, {}));
    await expect(actions.saveProfile({}, form({ locale: 'sv', language: 'en', timezone: 'UTC' }))).rejects.toThrow('REDIRECT /en/account?saved=1');
  });

  it('sends a session without one to sign in, and a session that still owes its TOTP code to the TOTP step', async () => {
    signedIn(null);
    await expect(actions.deleteAccount({}, form({ locale: 'sv', confirm: 'DELETE' }))).rejects.toThrow('REDIRECT /sv/sign-in?next=%2Fsv%2Faccount');
    signedIn('aal1', [{ status: 'verified' }]);
    await expect(actions.deleteAccount({}, form({ locale: 'sv', confirm: 'DELETE' }))).rejects.toThrow('REDIRECT /sv/sign-in/mfa?next=%2Fsv%2Faccount');
    await expect(actions.changePassword({}, form({ locale: 'sv', password: 'long-enough-pass' }))).rejects.toThrow('REDIRECT /sv/sign-in/mfa');
    await expect(actions.removeTotp({}, form({ locale: 'sv', factorId: 'f1' }))).rejects.toThrow('REDIRECT /sv/sign-in/mfa');
    await expect(actions.saveProfile({}, form({ locale: 'sv', language: 'sv' }))).rejects.toThrow('REDIRECT /sv/sign-in/mfa');
    expect(route.DELETE).not.toHaveBeenCalled();
    expect(route.PATCH).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(auth.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('needs the typed confirmation before calling the API', async () => {
    expect(await actions.deleteAccount({}, form({ confirm: 'delete' }))).toEqual({ result: 'confirmMismatch' });
    expect(route.DELETE).not.toHaveBeenCalled();
  });

  it('sends the student to sign in again when the API asks for recent authentication', async () => {
    route.DELETE.mockResolvedValue(json(401, { code: 'REAUTH_REQUIRED' }));
    await expect(actions.deleteAccount({}, form({ locale: 'sv', confirm: 'DELETE' }))).rejects.toThrow(
      'REDIRECT /sv/sign-in?next=%2Fsv%2Faccount&reauth=1',
    );
    expect(auth.signOut).not.toHaveBeenCalled();
    route.DELETE.mockResolvedValue(json(401, { code: 'UNAUTHENTICATED' }));
    await expect(actions.deleteAccount({}, form({ locale: 'sv', confirm: 'DELETE' }))).rejects.toThrow(/REDIRECT \/sv\/sign-in\?next=%2Fsv%2Faccount$/);
  });

  it('schedules the erasure, signs out locally and shows the execution date', async () => {
    route.DELETE.mockResolvedValue(json(202, { erasureRequestId: '01J7TV0J000000000000000000', executeAt: '2026-12-19T10:00:00Z' }));
    expect(await actions.deleteAccount({}, form({ locale: 'en', confirm: 'DELETE' }))).toEqual({ result: 'deletionScheduled', detail: 'December 19, 2026' });
    const request = route.DELETE.mock.calls[0]?.[0] as Request;
    expect(await request.json()).toEqual({ confirm: 'DELETE' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('reports maintenance and other failures without signing out', async () => {
    route.DELETE.mockResolvedValue(json(503, { code: 'MAINTENANCE' }));
    expect(await actions.deleteAccount({}, form({ confirm: 'DELETE' }))).toEqual({ result: 'unavailable' });
    route.DELETE.mockResolvedValue(json(500, { code: 'INTERNAL' }));
    expect(await actions.deleteAccount({}, form({ confirm: 'DELETE' }))).toEqual({ result: 'failed' });
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe('data export request', () => {
  it('queues an export and returns its ID', async () => {
    exportsRoute.POST.mockResolvedValue(json(202, { exportRequestId: '01J7TV0J000000000000000000' }));
    expect(await actions.requestDataExport({}, form({ locale: 'en' }))).toEqual({ result: 'exportRequested', exportRequestId: '01J7TV0J000000000000000000' });
    const request = exportsRoute.POST.mock.calls[0]?.[0] as Request;
    expect(request.method).toBe('POST');
    expect(new URL(request.url).pathname).toBe('/api/profile/v1/me/exports');
    expect(request.headers.get('authorization')).toBe('Bearer access-token');
  });

  it('sends the student to sign in again when the API asks for recent authentication', async () => {
    exportsRoute.POST.mockResolvedValue(json(401, { code: 'REAUTH_REQUIRED' }));
    await expect(actions.requestDataExport({}, form({ locale: 'sv' }))).rejects.toThrow('REDIRECT /sv/sign-in?next=%2Fsv%2Faccount&reauth=1');
  });

  it('says an export is already in progress on 429, and reports maintenance and other failures', async () => {
    exportsRoute.POST.mockResolvedValue(json(429, { code: 'RATE_LIMITED' }));
    expect(await actions.requestDataExport({}, form({}))).toEqual({ result: 'exportInProgress' });
    exportsRoute.POST.mockResolvedValue(json(503, { code: 'MAINTENANCE' }));
    expect(await actions.requestDataExport({}, form({}))).toEqual({ result: 'unavailable' });
    exportsRoute.POST.mockResolvedValue(json(202, {}));
    expect(await actions.requestDataExport({}, form({}))).toEqual({ result: 'failed' });
  });

  it('needs a full sign-in first', async () => {
    signedIn('aal1', [{ status: 'verified' }]);
    await expect(actions.requestDataExport({}, form({ locale: 'en' }))).rejects.toThrow('REDIRECT /en/sign-in/mfa');
    expect(exportsRoute.POST).not.toHaveBeenCalled();
  });
});

describe('server-side session refresh', () => {
  it('stores a refreshed session in HttpOnly cookies on the page response', async () => {
    refreshSession.mockResolvedValue({ cookie: 'sb-x=new', setCookie: ['sb-x=new; Path=/; HttpOnly; Secure; SameSite=Lax'] });
    const { middleware } = await import('../../middleware');
    const response = await middleware(new NextRequest('https://app.example/sv/account', { headers: { cookie: 'sb-x=old' } }));
    expect(refreshSession).toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
  });
});

describe('account messages', () => {
  it('have the same keys and no empty strings in both locales', () => {
    const flat = (o: object, prefix = ''): [string, unknown][] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));
    const en = flat(accountMessages('en'));
    const sv = flat(accountMessages('sv'));
    expect(sv.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const [, v] of [...en, ...sv]) expect(v).toMatch(/\S/);
  });
});
