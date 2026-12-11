import { describe, expect, it } from 'vitest';
import { createSessionClient, safeNextPath } from '../src/index.js';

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
      { getAll: () => [{ name: 'sb-127-auth-token', value: JSON.stringify(session) }], setAll: (cookies) => void written.push(...cookies.map((c) => ({ name: c.name, options: c.options as Record<string, unknown> }))) },
      { supabaseUrl: 'http://127.0.0.1:54321', anonKey: 'anon-key-for-tests' },
    );
    await client.auth.signOut({ scope: 'local' });
    expect(written.length).toBeGreaterThan(0);
    for (const c of written) expect(c.options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax' });
  });
});
