import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearerToken, createTokenVerifier, lastAuthAt, type TokenVerifier } from '../src/index.js';
import { problemOf, studentClaims } from './helpers.js';

const URL_ = 'http://127.0.0.1:54321';
let sign: (claims: Record<string, unknown>, opts?: { iss?: string; aud?: string; exp?: string; alg?: string }) => Promise<string>;
let verify: TokenVerifier;
let otherKeyToken: string;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' };
  verify = createTokenVerifier({ supabaseUrl: `${URL_}/`, keys: createLocalJWKSet({ keys: [jwk] }) });
  sign = (claims, opts = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer(opts.iss ?? `${URL_}/auth/v1`)
      .setAudience(opts.aud ?? 'authenticated')
      .setExpirationTime(opts.exp ?? '1h')
      .sign(privateKey);
  const other = await generateKeyPair('ES256');
  otherKeyToken = await new SignJWT(studentClaims()).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setIssuer(`${URL_}/auth/v1`).setAudience('authenticated').setExpirationTime('1h').sign(other.privateKey);
});

describe('createTokenVerifier', () => {
  it('returns the claims of a valid Supabase access token', async () => {
    const claims = await verify(await sign({ ...studentClaims(), aud: undefined }));
    expect(claims['qm:uid']).toBe(studentClaims()['qm:uid']);
  });

  it('rejects missing, forged, expired, wrong-issuer, wrong-audience and anon tokens with 401', async () => {
    const { aud: _aud, ...base } = studentClaims();
    const bad = [
      undefined,
      '',
      'not.a.jwt',
      otherKeyToken,
      await sign(base, { exp: '-1m' }),
      await sign(base, { iss: 'https://evil.example/auth/v1' }),
      await sign(base, { aud: 'anon' }),
      await sign({ ...base, role: 'anon' }),
    ];
    for (const token of bad) expect((await problemOf(() => verify(token))).code).toBe('UNAUTHENTICATED');
  });
});

describe('claim helpers', () => {
  it('reads the bearer token', () => {
    expect(bearerToken('Bearer a.b.c')).toBe('a.b.c');
    for (const h of [undefined, null, '', 'Basic a.b.c', 'Bearer ', 'Bearer a b']) expect(bearerToken(h)).toBeUndefined();
  });

  it('takes the latest amr timestamp, optionally per method', () => {
    const claims = { amr: [{ method: 'password', timestamp: 10 }, { method: 'totp', timestamp: 30 }, { method: 'oauth', timestamp: 20 }, 'junk'] };
    expect(lastAuthAt(claims)).toBe(30);
    expect(lastAuthAt(claims, 'password')).toBe(10);
    expect(lastAuthAt(claims, 'otp')).toBeUndefined();
    expect(lastAuthAt({})).toBeUndefined();
  });
});
