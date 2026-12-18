import { describe, expect, it } from 'vitest';
import { authorizeAdmin } from '../src/index.js';
import { NOW_SEC, USER_ID, adminClaims, problemOf, studentClaims } from './helpers.js';

const nowMs = NOW_SEC * 1000;

describe('authorizeAdmin', () => {
  it('grants an aal2 session with a matching admin.admins role', () => {
    expect(authorizeAdmin(adminClaims(), ['admin-support', 'bogus'], { groups: ['admin-support'] })).toEqual({
      adminId: USER_ID,
      groups: ['admin-support'],
    });
    expect(authorizeAdmin(adminClaims(), ['admin-super'], { groups: ['auditor'] }).groups).toEqual(['admin-super']);
  });

  it('never passes a student token, and never asks a student for step-up', async () => {
    expect((await problemOf(() => authorizeAdmin(studentClaims(), undefined, { groups: ['auditor'] }))).code).toBe('FORBIDDEN');
    expect((await problemOf(() => authorizeAdmin(studentClaims(), ['bogus'], { groups: ['auditor'] }))).code).toBe('FORBIDDEN');
    expect((await problemOf(() => authorizeAdmin(studentClaims({ aal: 'aal2' }), undefined, { groups: ['auditor'] }))).code).toBe('FORBIDDEN');
    expect((await problemOf(() => authorizeAdmin(studentClaims({ 'qm:roles': ['admin-super'], aal: 'aal2' }), [], { groups: ['auditor'] }))).code).toBe('FORBIDDEN');
  });

  it('needs aal2 even with an admin row', async () => {
    expect((await problemOf(() => authorizeAdmin(adminClaims({ aal: 'aal1' }), ['admin-super'], { groups: ['auditor'] }))).code).toBe('STEP_UP_REQUIRED');
  });

  it('needs a valid qm:uid first', async () => {
    expect((await problemOf(() => authorizeAdmin(adminClaims({ 'qm:uid': undefined }), ['admin-super'], { groups: ['auditor'] }))).code).toBe('UNAUTHENTICATED');
  });

  it('forbids a role outside the route groups and an empty requirement', async () => {
    expect((await problemOf(() => authorizeAdmin(adminClaims(), ['cms-editor'], { groups: ['admin-finance'] }))).code).toBe('FORBIDDEN');
    expect((await problemOf(() => authorizeAdmin(adminClaims(), ['admin-super'], { groups: [] }))).code).toBe('FORBIDDEN');
  });

  it('no longer recognises the retired grader role (ADR-0047), even on a route that still names it', async () => {
    expect((await problemOf(() => authorizeAdmin(adminClaims(), ['grader'], { groups: ['grader'] }))).code).toBe('FORBIDDEN');
    expect(authorizeAdmin(adminClaims(), ['grader', 'admin-support'], { groups: ['admin-support'] }).groups).toEqual(['admin-support']);
  });

  it('step-up needs a TOTP verification within 10 minutes; a recent password sign-in does not count', async () => {
    expect(() => authorizeAdmin(adminClaims(), ['admin-finance'], { groups: ['admin-finance'], stepUp: true, nowMs })).not.toThrow();
    const oldTotp = adminClaims({ amr: [{ method: 'password', timestamp: NOW_SEC - 5 }, { method: 'totp', timestamp: NOW_SEC - 601 }] });
    expect((await problemOf(() => authorizeAdmin(oldTotp, ['admin-finance'], { groups: ['admin-finance'], stepUp: true, nowMs }))).code).toBe('STEP_UP_REQUIRED');
  });

  it('checks the role before step-up, so a wrong role never learns about step-up', async () => {
    const oldTotp = adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 9999 }] });
    expect((await problemOf(() => authorizeAdmin(oldTotp, ['auditor'], { groups: ['admin-finance'], stepUp: true, nowMs }))).code).toBe('FORBIDDEN');
  });
});
