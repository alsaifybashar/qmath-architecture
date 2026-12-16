import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init: { method?: string; body?: unknown }; params: unknown }[] = [];
const verified: { factorId: string; code: string }[] = [];
let codeAccepted = true;
let factors: { id: string }[] = [{ id: 'factor-1' }];

vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { kind: 'admin', adminId: 'A', groups: ['admin-super'] }, title: 'GDPR' }),
  callAdmin: async (_handler: unknown, path: string, init: { method?: string; body?: unknown }, args: { params: Promise<unknown> }) => {
    calls.push({ path, init, params: await args.params });
    return path.includes('approve')
      ? { ok: false, status: 403, code: 'FORBIDDEN', correlationId: 'corr-1' }
      : { ok: true, body: {}, correlationId: 'corr-1' };
  },
}));
vi.mock('@qmath/authz', () => ({
  createSessionClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: factors }, error: null }),
        challengeAndVerify: async (p: { factorId: string; code: string }) => {
          verified.push(p);
          return { error: codeAccepted ? null : new Error('invalid') };
        },
      },
    },
  }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock('../../app/api/admin/v1/gdpr/requests/[requestId]/approve/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/gdpr/requests/[requestId]/cancel/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/gdpr/requests/[requestId]/redrive/route', () => ({ POST: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/route', () => ({ DELETE: vi.fn() }));
vi.mock('../../app/api/admin/v1/users/[userId]/exports/route', () => ({ POST: vi.fn() }));

const { gdprAction } = await import('./actions');
const ID = '01JTESTGDPR0000000000000A1';
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('gdprAction', () => {
  beforeEach(() => {
    calls.length = 0;
    verified.length = 0;
    codeAccepted = true;
    factors = [{ id: 'factor-1' }];
  });

  it('verifies the TOTP code before each step-up action, then calls its route', async () => {
    await expect(gdprAction(form({ action: 'erase', id: ID, reason: ' user asked ', code: '123 456' }))).rejects.toThrow(
      'redirect:/gdpr?done=erase&ref=corr-1',
    );
    await expect(gdprAction(form({ action: 'export', id: ID, code: '123456' }))).rejects.toThrow('done=export');
    await expect(gdprAction(form({ action: 'cancel', id: ID, code: '123456' }))).rejects.toThrow('done=cancel');
    expect(verified).toEqual([
      { factorId: 'factor-1', code: '123456' },
      { factorId: 'factor-1', code: '123456' },
      { factorId: 'factor-1', code: '123456' },
    ]);
    expect(calls).toEqual([
      { path: `/users/${ID}`, init: { method: 'DELETE', body: { reason: 'user asked' } }, params: { userId: ID } },
      { path: `/users/${ID}/exports`, init: { method: 'POST' }, params: { userId: ID } },
      { path: `/gdpr/requests/${ID}/cancel`, init: { method: 'POST' }, params: { requestId: ID } },
    ]);
  });

  it('shows the route refusal of a self-approval (two-person rule) as an error with the audit reference', async () => {
    await expect(gdprAction(form({ action: 'approve', id: ID, code: '123456' }))).rejects.toThrow('redirect:/gdpr?error=FORBIDDEN&ref=corr-1');
    expect(calls.map((c) => c.path)).toEqual([`/gdpr/requests/${ID}/approve`]);
  });

  it.each([
    ['a wrong code', { code: '123456' }, false, [{ id: 'factor-1' }]],
    ['a malformed code', { code: '12ab56' }, true, [{ id: 'factor-1' }]],
    ['no code', {}, true, [{ id: 'factor-1' }]],
    ['no verified factor', { code: '123456' }, true, []],
  ])('refuses %s without calling the route', async (_label, extra, accepted, list) => {
    codeAccepted = accepted;
    factors = list;
    await expect(gdprAction(form({ action: 'approve', id: ID, ...extra }))).rejects.toThrow('redirect:/gdpr?error=CODE_REJECTED');
    expect(calls).toEqual([]);
  });

  it('re-sends without a code (the route needs no step-up)', async () => {
    await expect(gdprAction(form({ action: 'redrive', id: ID }))).rejects.toThrow('done=redrive');
    expect(verified).toEqual([]);
    expect(calls.map((c) => c.path)).toEqual([`/gdpr/requests/${ID}/redrive`]);
  });

  it.each(['constructor', 'toString', 'delete', ''])('refuses the unknown action %o', async (action) => {
    await expect(gdprAction(form({ action, id: ID, code: '123456' }))).rejects.toThrow('redirect:/gdpr');
    expect(calls).toEqual([]);
  });

  it.each(['', '../users', 'not-a-ulid'])('refuses the malformed ID %o before verifying a code', async (id) => {
    await expect(gdprAction(form({ action: 'approve', id, code: '123456' }))).rejects.toThrow('error=VALIDATION_FAILED');
    expect(verified).toEqual([]);
    expect(calls).toEqual([]);
  });
});
