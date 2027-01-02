import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { GET as callback } from './callback/route';
import { POST as signout } from './signout/route';

const exchangeCodeForSession = vi.fn(async (): Promise<{ error: unknown }> => ({ error: null }));

const updateUser = vi.fn(async () => ({ error: null }));
const token = vi.fn(() => 'access-token');
const patchMe = vi.fn(async () => Response.json({}));
vi.mock('@qmath/authz', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sessionAccessToken: async () => token(),
  createSessionClient: () => ({ auth: { exchangeCodeForSession, updateUser, signOut: async () => ({ error: null }) } }),
}));
const setCookie = vi.fn();
const getMe = vi.fn(async (): Promise<Response> => Response.json({ theme: 'system' }));
vi.mock('../api/profile/v1/me/route', () => ({ GET: () => getMe(), PATCH: () => patchMe() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], get: () => undefined, set: setCookie, delete: vi.fn() }), headers: async () => new Headers() }));

describe('auth redirects', () => {
  it('sends the callback to the next path on the host the browser used', async () => {
    const response = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=/sv/dashboard'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/sv/dashboard');
  });

  it('brings the saved theme with a provider or e-mail link sign-in, and not after a failed one', async () => {
    setCookie.mockClear();
    getMe.mockResolvedValueOnce(Response.json({ theme: 'light' }));
    exchangeCodeForSession.mockResolvedValueOnce({ error: { code: 'flow_state_not_found' } });
    await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=/sv/dashboard'));
    expect(setCookie).not.toHaveBeenCalled();
    await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=/sv/dashboard'));
    expect(setCookie).toHaveBeenCalledExactlyOnceWith('qm-theme', 'light', { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: true });
  });

  it('moves the details of sign-up to the profile when the confirmation link is opened', async () => {
    token.mockReturnValue(`h.${Buffer.from(JSON.stringify({ user_metadata: { details: { firstName: 'Ada' } } })).toString('base64url')}.s`);
    await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=/sv/dashboard'));
    token.mockReturnValue('access-token');
    expect(patchMe).toHaveBeenCalledOnce();
    expect(updateUser).toHaveBeenCalledExactlyOnceWith({ data: { details: null } });
  });

  it('signs in when the profile call fails', async () => {
    getMe.mockRejectedValueOnce(new Error('down'));
    const response = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=/sv/dashboard'));
    expect(response.headers.get('location')).toBe('/sv/dashboard');
  });

  it('never redirects the callback off-site', async () => {
    const response = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=//evil.example'));
    expect(response.headers.get('location')).toBe('/');
  });

  it('sends an expired or failed link to the sign-in page in the language of the link', async () => {
    const expired = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?next=%2Fsv%2Fdashboard&error=access_denied&error_code=otp_expired'));
    expect(expired.status).toBe(303);
    expect(expired.headers.get('location')).toBe('/sv/auth-link-error?kind=sign-in');
    exchangeCodeForSession.mockResolvedValueOnce({ error: { code: 'flow_state_not_found' } });
    const otherBrowser = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?code=c&next=%2Fen%2Faccount%23password'));
    expect(otherBrowser.headers.get('location')).toBe('/en/auth-link-error?kind=sign-in');
    const noLanguage = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?next=//evil.example'));
    expect(noLanguage.headers.get('location')).toBe('/auth-link-error?kind=sign-in');
    const recovery = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?next=%2Fen%2Freset-password'));
    expect(recovery.headers.get('location')).toBe('/en/auth-link-error?kind=reset');
    const confirmation = await callback(new NextRequest('http://127.0.0.1:3000/auth/callback?next=%2Fen%2Fpost-auth%3Fnext%3D%252Fen%252Fsetup-mfa'));
    expect(confirmation.headers.get('location')).toBe('/en/auth-link-error?kind=confirmation');
  });

  it('sends sign-out home on the same host', async () => {
    const response = await signout();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
  });
});
