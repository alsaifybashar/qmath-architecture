import { describe, expect, it } from 'vitest';
import {
  requireRecentAuth,
  requireRole,
  requireScope,
  studentFromClaims,
  studentFromEvent,
} from '../src/index.js';
import { USER_ID, problemOf, studentClaims } from './helpers.js';

describe('studentFromClaims', () => {
  it('derives user id, tenant, tier, roles and scopes from the claims', () => {
    expect(studentFromClaims(studentClaims())).toEqual({
      qmathUserId: USER_ID,
      tenant: 'b2c',
      tier: 'premium',
      roles: ['student'],
      scopes: ['qmath.api/profile.read', 'qmath.api/profile.write'],
      authTime: 1_800_000_000,
    });
  });

  it('takes the user id from qm:uid and never from sub', () => {
    const identity = studentFromClaims(studentClaims({ sub: '01JFAAAAAAAAAAAAAAAAAAAAAA', 'custom:qmid': '01JFBBBBBBBBBBBBBBBBBBBBBB' }));
    expect(identity.qmathUserId).toBe(USER_ID);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a ULID', 'user-123'],
    ['a Cognito sub', '9b2f6a1e-0000-4000-8000-000000000001'],
    ['lower-case ULID', USER_ID.toLowerCase()],
    ['not a string', 42],
  ])('rejects a token whose qm:uid is %s with 401', (_label, value) => {
    const claims = studentClaims();
    const error = problemOf(() => studentFromClaims({ ...claims, 'qm:uid': value }));
    expect(error.status).toBe(401);
    expect(error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a token with only sub', () => {
    const { 'qm:uid': _uid, ...rest } = studentClaims() as Record<string, unknown>;
    expect(problemOf(() => studentFromClaims(rest)).status).toBe(401);
  });

  it('rejects ID tokens and tokens without token_use', () => {
    expect(problemOf(() => studentFromClaims(studentClaims({ token_use: 'id' }))).status).toBe(401);
    expect(problemOf(() => studentFromClaims(studentClaims({ token_use: undefined }))).status).toBe(401);
  });

  it('fails closed on a missing or malformed tenant', () => {
    expect(problemOf(() => studentFromClaims(studentClaims({ 'qm:tenant': undefined }))).status).toBe(401);
    expect(problemOf(() => studentFromClaims(studentClaims({ 'qm:tenant': 'B2C#x' }))).status).toBe(401);
  });

  it('accepts future tenant ids', () => {
    expect(studentFromClaims(studentClaims({ 'qm:tenant': 'uni-lund' })).tenant).toBe('uni-lund');
  });

  it('falls back to free and student when tier and roles are absent or unknown', () => {
    for (const overrides of [
      { 'qm:tier': undefined, 'qm:roles': undefined },
      { 'qm:tier': 'platinum', 'qm:roles': '[root]' },
      { 'qm:tier': 7, 'qm:roles': '[]' },
    ]) {
      const identity = studentFromClaims(studentClaims(overrides));
      expect(identity.tier).toBe('free');
      expect(identity.roles).toEqual(['student']);
    }
  });

  it('reads teacher roles and ignores unknown ones', () => {
    expect(studentFromClaims(studentClaims({ 'qm:roles': '[student teacher admin]' })).roles).toEqual(['student', 'teacher']);
  });

  it('omits authTime when the claim is absent or not a number', () => {
    expect('authTime' in studentFromClaims(studentClaims({ auth_time: undefined }))).toBe(false);
    expect('authTime' in studentFromClaims(studentClaims({ auth_time: null }))).toBe(false);
  });

  it('works from an HTTP API event', () => {
    const event = { requestContext: { authorizer: { jwt: { claims: studentClaims() } } } };
    expect(studentFromEvent(event).qmathUserId).toBe(USER_ID);
    expect(problemOf(() => studentFromEvent({})).status).toBe(401);
  });
});

describe('requireRecentAuth', () => {
  const nowMs = 1_800_000_100 * 1000;

  it('accepts a sign-in within five minutes', () => {
    expect(() => requireRecentAuth(studentClaims(), { nowMs })).not.toThrow();
  });

  it('answers 401 REAUTH_REQUIRED when stale, missing or in the future', () => {
    for (const claims of [
      studentClaims({ auth_time: 1_800_000_100 - 301 }),
      studentClaims({ auth_time: undefined }),
      studentClaims({ auth_time: 1_800_000_100 + 3600 }),
    ]) {
      const error = problemOf(() => requireRecentAuth(claims, { nowMs }));
      expect(error.status).toBe(401);
      expect(error.code).toBe('REAUTH_REQUIRED');
    }
  });

  it('accepts a numeric-string auth_time', () => {
    expect(() => requireRecentAuth(studentClaims({ auth_time: '1800000050' }), { nowMs })).not.toThrow();
  });
});

describe('requireRole and requireScope', () => {
  const identity = studentFromClaims(studentClaims());

  it('allow what the token has and answer 403 otherwise', () => {
    expect(() => requireRole(identity, 'student')).not.toThrow();
    expect(() => requireScope(identity, 'qmath.api/profile.read')).not.toThrow();
    expect(problemOf(() => requireRole(identity, 'teacher')).code).toBe('FORBIDDEN');
    expect(problemOf(() => requireScope(identity, 'qmath.api/exams.read')).status).toBe(403);
  });
});
