import { describe, expect, it } from 'vitest';
import { readOwner } from './owner';

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const session = (claims: object) => `base64-${b64({ access_token: `h.${b64(claims)}.s` })}`;

describe('readOwner', () => {
  it('reads qm:uid from the sign-in cookie, also when it is split in parts', () => {
    const value = session({ 'qm:uid': 'U1', name: 'Åsa' });
    expect(readOwner(`a=1; sb-p-auth-token=${value}`)).toBe('U1');
    expect(readOwner(`sb-p-auth-token.1=${value.slice(10)}; sb-p-auth-token.0=${value.slice(0, 10)}`)).toBe('U1');
  });

  it('is undefined without a cookie, a claim or a readable token', () => {
    expect(readOwner('')).toBeUndefined();
    expect(readOwner('a=1')).toBeUndefined();
    expect(readOwner(`sb-p-auth-token=${session({ sub: 'x' })}`)).toBeUndefined();
    expect(readOwner('sb-p-auth-token=base64-%%%')).toBeUndefined();
  });
});
