import { describe, expect, it } from 'vitest';
import { requireRecentAuth, requireRole, studentFromClaims } from '../src/index.js';
import { NOW_SEC, USER_ID, problemOf, studentClaims } from './helpers.js';

describe('studentFromClaims', () => {
  it('takes the user ID from qm:uid only', () => {
    expect(studentFromClaims(studentClaims())).toEqual({ qmathUserId: USER_ID, tenant: 'b2c', tier: 'free', roles: ['student'] });
  });

  it('rejects a token without a valid qm:uid, never falling back to sub', async () => {
    for (const uid of [undefined, '', 'not-a-ulid', '9b2f6a1e-0000-4000-8000-000000000001']) {
      expect((await problemOf(() => studentFromClaims(studentClaims({ 'qm:uid': uid })))).code).toBe('UNAUTHENTICATED');
    }
    expect((await problemOf(() => studentFromClaims(studentClaims({ 'qm:tenant': undefined })))).code).toBe('UNAUTHENTICATED');
  });

  it('falls back only for tier and roles', () => {
    const s = studentFromClaims(studentClaims({ 'qm:tier': 'gold', 'qm:roles': ['admin-super'] }));
    expect(s.tier).toBe('free');
    expect(s.roles).toEqual(['student']);
  });
});

describe('requireRecentAuth', () => {
  const nowMs = NOW_SEC * 1000;
  it('passes within 5 minutes of the last amr entry and fails after', async () => {
    expect(() => requireRecentAuth(studentClaims(), { nowMs })).not.toThrow();
    const stale = studentClaims({ amr: [{ method: 'password', timestamp: NOW_SEC - 301 }] });
    expect((await problemOf(() => requireRecentAuth(stale, { nowMs }))).code).toBe('REAUTH_REQUIRED');
    expect((await problemOf(() => requireRecentAuth(studentClaims({ amr: undefined }), { nowMs }))).code).toBe('REAUTH_REQUIRED');
  });
});

describe('requireRole', () => {
  it('forbids a missing role', async () => {
    expect((await problemOf(() => requireRole(studentFromClaims(studentClaims()), 'teacher'))).code).toBe('FORBIDDEN');
  });
});
