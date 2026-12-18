import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init: { method?: string; body?: unknown } }[] = [];
vi.mock('../ops/admin-call', () => ({
  callAdmin: async (_handler: unknown, path: string, init: { method?: string; body?: unknown }) => {
    calls.push({ path, init });
    return { ok: true, body: {}, correlationId: 'corr-12345678' };
  },
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock('../../app/api/admin/v1/users/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/exports/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/complimentary/revoke/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/reinstate/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/suspend/route', () => ({ POST: vi.fn() }));

const { userAction } = await import('./actions');
const USER = '01JTESTVSER00000000000000A1';
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('userAction', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('sends each action to its route with the right body and redirects with the audit reference', async () => {
    await expect(userAction(form({ userId: USER, action: 'suspend', reason: ' abuse ' }))).rejects.toThrow(
      `redirect:/users/${USER}?done=suspend&ref=corr-12345678`,
    );
    await expect(userAction(form({ userId: USER, action: 'reinstate', reason: '' }))).rejects.toThrow('done=reinstate');
    await expect(userAction(form({ userId: USER, action: 'export' }))).rejects.toThrow('done=export');
    await expect(userAction(form({ userId: USER, action: 'complimentary/revoke', reason: 'ticket 4711' }))).rejects.toThrow(
      'done=complimentary/revoke',
    );
    expect(calls).toEqual([
      { path: `/users/${USER}/suspend`, init: { method: 'POST', body: { reason: 'abuse' } } },
      { path: `/users/${USER}/reinstate`, init: { method: 'POST' } },
      { path: `/users/${USER}/exports`, init: { method: 'POST' } },
      { path: `/users/${USER}/complimentary/revoke`, init: { method: 'POST', body: { reason: 'ticket 4711' } } },
    ]);
  });

  it.each(['constructor', 'toString', 'delete', ''])('refuses the unknown action %o without calling a route', async (action) => {
    await expect(userAction(form({ userId: USER, action }))).rejects.toThrow('redirect:/users');
    expect(calls).toEqual([]);
  });
});
