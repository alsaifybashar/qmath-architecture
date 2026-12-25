import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void (value === '' ? jar.delete(name) : jar.set(name, value)),
  }),
  headers: async () => new Headers({ origin: 'https://admin.example' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('./require-admin', () => ({ requireStepUpPending: vi.fn() }));
const { requestSignInLink } = await import('./actions');

beforeEach(() => {
  jar.clear();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon-key-for-tests');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps the first sign-in link working when a second press is refused, and answers the same', async () => {
  const fetch = vi
    .fn<(url: unknown, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ error_code: 'over_email_send_rate_limit', msg: 'wait' }, { status: 429 }));
  vi.stubGlobal('fetch', fetch);
  const form = new FormData();
  form.set('email', ' admin@example.test ');

  await expect(requestSignInLink(form)).rejects.toThrow('REDIRECT /sign-in?sent=1');
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toMatchObject({ email: 'admin@example.test', create_user: false });
  expect(String(fetch.mock.calls[0]?.[0])).toContain(encodeURIComponent('https://admin.example/auth/callback?next=/mfa'));
  const first = [...jar];
  expect(first.some(([name]) => name.endsWith('-code-verifier'))).toBe(true);

  await expect(requestSignInLink(form)).rejects.toThrow('REDIRECT /sign-in?sent=1');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect([...jar]).toEqual(first);
});
