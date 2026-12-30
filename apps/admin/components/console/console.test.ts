import { ADMIN_GROUPS } from '@qmath/authz';
import { describe, expect, it } from 'vitest';
import { gateFromMe } from './gate';
import { NAV_GROUPS, SECTIONS, groupSections, isSectionKey, visibleSections } from './sections';

describe('gateFromMe', () => {
  it('lets in an admin with the roles from /me, dropping unknown names', () => {
    expect(gateFromMe(200, { adminId: '01J7TV0J000000000000000000', groups: ['admin-finance', 'root'], mfaMethod: 'totp' })).toEqual({
      kind: 'admin',
      adminId: '01J7TV0J000000000000000000',
      groups: ['admin-finance'],
    });
  });

  it.each([
    [401, { code: 'UNAUTHENTICATED' }, '/sign-in'],
    [401, undefined, '/sign-in'],
    [401, { code: 'STEP_UP_REQUIRED' }, '/mfa'],
    [403, { code: 'FORBIDDEN' }, '/no-access'],
  ])('sends %i %o to %s', (status, body, to) => {
    expect(gateFromMe(status, body)).toEqual({ kind: 'redirect', to });
  });

  it.each([[503], [500], [200]])('fails closed on %i without an identity', (status) => {
    expect(() => gateFromMe(status, { code: 'AUDIT_UNAVAILABLE' })).toThrow();
  });
});

describe('visibleSections', () => {
  it('follows the roles: each role sees overview plus its own sections', () => {
    expect(visibleSections(['admin-support'])).toEqual(['overview', 'users', 'gdpr', 'maintenance', 'health']);
    expect(visibleSections(['admin-finance'])).toEqual(['overview', 'billing']);
    expect(visibleSections(['cms-editor'])).toEqual(['overview', 'content']);
    expect(visibleSections(['cms-reviewer'])).toEqual(['overview', 'content']);
    expect(visibleSections(['cms-editor', 'admin-finance'])).toEqual(['overview', 'billing', 'content']);
  });

  it('shows admin-super every section', () => {
    expect(visibleSections(['admin-super'])).toEqual(SECTIONS.map((s) => s.key));
  });

  it('gives every role at least the overview, and nothing without a role', () => {
    for (const group of ADMIN_GROUPS) expect(visibleSections([group])).toContain('overview');
    expect(visibleSections([])).toEqual([]);
  });

  it('recognises only known section keys', () => {
    expect(isSectionKey('flags')).toBe(true);
    expect(isSectionKey('api')).toBe(false);
    expect(isSectionKey('grading')).toBe(false);
  });
});

describe('groupSections', () => {
  it('puts every section in exactly one group', () => {
    expect(NAV_GROUPS.flatMap((g) => g.sections).sort()).toEqual(SECTIONS.map((s) => s.key).sort());
  });

  it('keeps nav order and drops sections the admin may not open, and groups left empty', () => {
    expect(groupSections(visibleSections(['admin-finance']))).toEqual([
      { key: 'overview', sections: ['overview'] },
      { key: 'money', sections: ['billing'] },
    ]);
    expect(groupSections(visibleSections(['admin-support'])).map((g) => g.key)).toEqual(['overview', 'people', 'operations']);
  });

  it('shows nothing to an admin without a role', () => {
    expect(groupSections([])).toEqual([]);
  });
});
