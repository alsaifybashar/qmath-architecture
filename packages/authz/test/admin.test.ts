import { describe, expect, it } from 'vitest';
import {
  adminFromClaims,
  adminFromEvent,
  authorizeAdmin,
  hasAdminGroup,
  requireAdminGroup,
  requireStepUp,
} from '../src/index.js';
import { adminClaims, problemOf, studentClaims } from './helpers.js';

const nowMs = 1_800_000_100 * 1000;

describe('adminFromClaims', () => {
  it('derives the actor and the known groups', () => {
    expect(adminFromClaims(adminClaims())).toEqual({ adminId: 'admin-user-1', groups: ['admin-support', 'cms-editor'] });
  });

  it('drops unknown groups and accepts array claims', () => {
    expect(adminFromClaims(adminClaims({ 'cognito:groups': ['auditor', 'root', 'grader'] })).groups).toEqual(['auditor', 'grader']);
  });

  it('rejects ID tokens and tokens without a username', () => {
    expect(problemOf(() => adminFromClaims(adminClaims({ token_use: 'id' }))).status).toBe(401);
    expect(problemOf(() => adminFromClaims(adminClaims({ username: undefined }))).status).toBe(401);
  });

  it('gives a student token no admin rights', () => {
    const claims = studentClaims();
    expect(() => adminFromClaims(claims)).toThrow();
    const withName = { ...claims, username: 'student-1' };
    const identity = adminFromClaims(withName);
    expect(identity.groups).toEqual([]);
    expect(problemOf(() => authorizeAdmin(withName, { groups: ['admin-support'] })).status).toBe(403);
  });

  it('works from an event', () => {
    const event = { requestContext: { authorizer: { jwt: { claims: adminClaims() } } } };
    expect(adminFromEvent(event).adminId).toBe('admin-user-1');
  });
});

describe('group checks', () => {
  it('grants a listed group and refuses others with 403', () => {
    const identity = adminFromClaims(adminClaims());
    expect(hasAdminGroup(identity, ['admin-support'])).toBe(true);
    expect(() => requireAdminGroup(identity, ['cms-reviewer', 'cms-editor'])).not.toThrow();
    expect(problemOf(() => requireAdminGroup(identity, ['admin-finance'])).code).toBe('FORBIDDEN');
  });

  it('lets admin-super satisfy any group', () => {
    const identity = adminFromClaims(adminClaims({ 'cognito:groups': '[admin-super]' }));
    expect(() => requireAdminGroup(identity, ['auditor'])).not.toThrow();
  });

  it('denies when no group is allowed, even for admin-super', () => {
    const identity = adminFromClaims(adminClaims({ 'cognito:groups': '[admin-super]' }));
    expect(problemOf(() => requireAdminGroup(identity, [])).status).toBe(403);
  });
});

describe('step-up', () => {
  it('accepts a sign-in within ten minutes', () => {
    expect(() => requireStepUp(adminClaims({ auth_time: 1_800_000_100 - 600 }), { nowMs })).not.toThrow();
  });

  it('answers 401 STEP_UP_REQUIRED when stale or missing', () => {
    for (const claims of [adminClaims({ auth_time: 1_800_000_100 - 601 }), adminClaims({ auth_time: undefined })]) {
      const error = problemOf(() => requireStepUp(claims, { nowMs }));
      expect(error.status).toBe(401);
      expect(error.code).toBe('STEP_UP_REQUIRED');
    }
  });

  it('is applied by authorizeAdmin only when asked, and after the group check', () => {
    const stale = adminClaims({ auth_time: 1_000 });
    expect(authorizeAdmin(stale, { groups: ['admin-support'], nowMs }).adminId).toBe('admin-user-1');
    expect(problemOf(() => authorizeAdmin(stale, { groups: ['admin-support'], stepUp: true, nowMs })).code).toBe('STEP_UP_REQUIRED');
    expect(problemOf(() => authorizeAdmin(stale, { groups: ['admin-finance'], stepUp: true, nowMs })).code).toBe('FORBIDDEN');
  });
});
