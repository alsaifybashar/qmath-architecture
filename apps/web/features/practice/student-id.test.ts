import { createSessionClient, sessionAccessToken } from '@qmath/authz';
import { afterEach, expect, it, vi } from 'vitest';
import { studentId } from './student-id';

let jar: { name: string; value: string }[] = [];
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => jar }) }));
afterEach(() => vi.unstubAllGlobals());

const NAME = 'sb-db-auth-token';
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenOf = (claims: object) => `${b64({ alg: 'HS256' })}.${b64({ sub: 'S', ...claims })}.s`;
const cookie = (claims: object, expiresAt = 4e9) => `base64-${b64({ access_token: tokenOf(claims), refresh_token: 'r', expires_at: expiresAt, token_type: 'bearer', user: { id: 'S' } })}`;

it('reads the student from the cookie that the session client reads, in one piece or in several', async () => {
  const value = cookie({ 'qm:uid': 'U' });
  const pieces = Array.from({ length: 11 }, (_, i) => ({ name: `${NAME}.${i}`, value: value.slice(i * 40, i === 10 ? undefined : (i + 1) * 40) }));
  for (const stored of [[{ name: NAME, value }], [...pieces].sort((a, b) => (a.name < b.name ? -1 : 1))]) {
    jar = [{ name: `${NAME}-code-verifier`, value: 'x' }, ...stored];
    expect(await studentId()).toBe('U');
    const client = createSessionClient({ getAll: () => jar, set: () => {} }, { supabaseUrl: 'https://db.example', anonKey: 'k' });
    expect(await sessionAccessToken(client)).toBe(tokenOf({ 'qm:uid': 'U' }));
  }
});

it('asks nobody when the session has expired', async () => {
  const fetchImpl = vi.fn();
  vi.stubGlobal('fetch', fetchImpl);
  jar = [{ name: NAME, value: cookie({ 'qm:uid': 'U' }, 1) }];
  expect(await studentId()).toBe('U');
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('names nobody without a session, without the claim, or from a broken cookie', async () => {
  for (const value of [undefined, 'base64-broken', '', cookie({}), cookie({ 'qm:uid': 5 })]) {
    jar = value === undefined ? [] : [{ name: NAME, value }];
    expect(await studentId()).toBeUndefined();
  }
});
