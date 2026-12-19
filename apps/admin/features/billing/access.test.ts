import { describe, expect, it, vi } from 'vitest';

let groups: string[] = [];

vi.mock('../../components/console/require-admin', () => ({
  requireAdmin: async () => ({ kind: 'admin', adminId: '01JTESTADM000000000000000A1', groups }),
}));
vi.mock('../../components/console/messages', () => ({ requestMessages: async () => ({ m: { sections: { billing: 'Billing', users: 'Users' } } }) }));
vi.mock('../../components/console/session', () => ({ pageSessionClient: async () => ({}) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

const { visibleSections } = await import('../../components/console/sections');
const { requireSection } = await import('../ops/admin-call');

/** Both billing pages (`/billing` and `/users/{userId}/billing`) and the billing actions open with `requireSection('billing')`. */
describe('finance-only access to billing', () => {
  it('shows admin-finance Billing in the nav and opens the billing views, but not Users or its account actions', async () => {
    groups = ['admin-finance'];
    expect(visibleSections(['admin-finance'])).toEqual(['overview', 'billing']);
    await expect(requireSection('billing')).resolves.toMatchObject({ title: 'Billing' });
    await expect(requireSection('users')).rejects.toThrow('NOT_FOUND');
  });

  it('keeps the billing views from admin-support without admin-finance', async () => {
    groups = ['admin-support'];
    await expect(requireSection('billing')).rejects.toThrow('NOT_FOUND');
  });
});
