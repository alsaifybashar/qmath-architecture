import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { GET as callback } from './callback/route';
import { POST as signout } from './signout/route';

const exchangeCodeForSession = vi.fn(async () => ({ error: null }));

vi.mock('@qmath/authz', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSessionClient: () => ({ auth: { exchangeCodeForSession, signOut: async () => ({ error: null }) } }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));

describe('auth redirects', () => {
  it('sends the callback to the next path on the host the browser used', async () => {
    const response = await callback(new NextRequest('http://127.0.0.1:3001/auth/callback?code=c&next=/sv/dashboard'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/sv/dashboard');
  });

  it('never redirects the callback off-site', async () => {
    const response = await callback(new NextRequest('http://127.0.0.1:3001/auth/callback?code=c&next=//evil.example'));
    expect(response.headers.get('location')).toBe('/');
  });

  it('sends sign-out home on the same host', async () => {
    const response = await signout();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
  });
});
