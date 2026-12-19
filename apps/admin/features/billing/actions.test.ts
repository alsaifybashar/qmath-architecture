import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { ok: true; body: unknown; correlationId?: string } | { ok: false; status: number; code: string; correlationId?: string };
type Handler = (request: Request, args: { params: Promise<{ userId: string }> }) => Promise<Response>;

/** What reached each route: the path, the body and the `Idempotency-Key` header on the request. */
const sent: { path: string; body: unknown; key: string | null }[] = [];
const sections: string[] = [];
const revalidated: string[] = [];
let results: Result[] = [];

vi.mock('../ops/admin-call', () => ({
  requireSection: async (key: string) => {
    sections.push(key);
    return { admin: { kind: 'admin', adminId: 'A', groups: ['admin-finance'] }, title: 'Billing' };
  },
  callAdmin: async (handler: Handler, path: string, init: { method?: string; body?: unknown }, args: { params: Promise<{ userId: string }> }) => {
    const request = new Request(`http://admin.internal/api/admin/v1${path}`, { method: 'POST', body: JSON.stringify(init.body) });
    await handler(request, args);
    sent.push({ path, body: init.body, key: request.headers.get('idempotency-key') });
    return results.shift() ?? { ok: true, body: {}, correlationId: 'corr-ok' };
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock('../../app/api/admin/v1/users/[userId]/refunds/route', () => ({ POST: async () => new Response('{}') }));
vi.mock('../../app/api/admin/v1/users/[userId]/subscription/cancel/route', () => ({ POST: async () => new Response('{}') }));

const { cancelAction, refundAction } = await import('./actions');
const USER = '01JTESTVSER00000000000000B1';
const KEY = '00000000-0000-4000-8000-000000000001';
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('userId', USER);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('refundAction', () => {
  beforeEach(() => {
    sent.length = 0;
    sections.length = 0;
    revalidated.length = 0;
    results = [];
  });

  it.each([
    [{ chargeId: 'ch_1', reason: '' }],
    [{ chargeId: 'ch_1', reason: '   ' }],
    [{ chargeId: 'ch_1', reason: 'x'.repeat(501) }],
    [{ chargeId: 'ch_1' }],
    [{ chargeId: '', reason: 'double charge' }],
    [{ chargeId: 'ch_1', reason: 'double charge', amount: '0' }],
    [{ chargeId: 'ch_1', reason: 'double charge', amount: '1.234' }],
    [{ chargeId: 'ch_1', reason: 'double charge', amount: '-5' }],
  ])('refuses %o at review without calling the route', async (fields) => {
    expect(await refundAction({ key: KEY }, form({ intent: 'review', ...fields }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
    expect(sections).toEqual(['billing']);
  });

  it('reviews without sending, then sends the reviewed body; every retry reuses the key and body, a new refund a new key', async () => {
    const reviewed = await refundAction({ key: KEY }, form({ intent: 'review', chargeId: 'ch_1', amount: '12,50', reason: ' double charge ' }));
    const body = { chargeId: 'ch_1', amount: 1250, reason: 'double charge' };
    expect(reviewed).toEqual({ key: KEY, body });
    expect(sent).toEqual([]);

    // A double click on Review must not send.
    expect(await refundAction(reviewed, form({ intent: 'review', chargeId: 'ch_1', reason: 'double charge' }))).toBe(reviewed);
    expect(sent).toEqual([]);

    results = [{ ok: false, status: 503, code: 'BILLING_UNAVAILABLE', correlationId: 'corr-1' }];
    const failed = await refundAction(reviewed, form({ intent: 'send' }));
    expect(failed).toEqual({ key: KEY, body, ok: false, code: 'BILLING_UNAVAILABLE', ref: 'corr-1' });

    // A retry sends the stored request, whatever the posted form holds.
    results = [{ ok: true, body: {}, correlationId: 'corr-2' }];
    const done = await refundAction(failed, form({ intent: 'send', chargeId: 'ch_9', amount: '999', reason: 'other' }));
    expect(done).toEqual({ key: KEY, body, ok: true, ref: 'corr-2' });
    expect(sent).toEqual([
      { path: `/users/${USER}/refunds`, body, key: KEY },
      { path: `/users/${USER}/refunds`, body, key: KEY },
    ]);
    expect(revalidated).toEqual([`/users/${USER}/billing`, `/users/${USER}/billing`]);

    const fresh = await refundAction(done, form({ intent: 'new' }));
    expect(fresh.body).toBeUndefined();
    expect(fresh.key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(fresh.key).not.toBe(KEY);
    const next = await refundAction(await refundAction(fresh, form({ intent: 'review', chargeId: 'ch_2', reason: 'goodwill' })), form({ intent: 'send' }));
    expect(next.ok).toBe(true);
    expect(sent[2]).toEqual({ path: `/users/${USER}/refunds`, body: { chargeId: 'ch_2', reason: 'goodwill' }, key: fresh.key });
  });

  it('a send before review sends nothing', async () => {
    expect(await refundAction({ key: KEY }, form({ intent: 'send', chargeId: 'ch_1', reason: 'x' }))).toEqual({ key: KEY });
    expect(sent).toEqual([]);
  });

  it.each([
    [403, 'FORBIDDEN'],
    [401, 'STEP_UP_REQUIRED'],
    [409, 'IDEMPOTENCY_KEY_REUSED'],
    [503, 'BILLING_UNAVAILABLE'],
  ])('keeps a %i %s with the audit reference and the same key', async (status, code) => {
    results = [{ ok: false, status, code, correlationId: 'corr-err' }];
    const state = await refundAction({ key: KEY, body: { chargeId: 'ch_1', reason: 'r' } }, form({ intent: 'send' }));
    expect(state).toEqual({ key: KEY, body: { chargeId: 'ch_1', reason: 'r' }, ok: false, code, ref: 'corr-err' });
  });

  it('shows no audit reference when the route sent none', async () => {
    results = [{ ok: false, status: 500, code: 'INTERNAL' }];
    expect((await refundAction({ key: KEY, body: { chargeId: 'ch_1', reason: 'r' } }, form({ intent: 'send' }))).ref).toBeUndefined();
  });
});

describe('cancelAction', () => {
  beforeEach(() => {
    sent.length = 0;
    results = [];
  });

  it('requires a reason and a known time, though the route would accept no reason', async () => {
    expect(await cancelAction({ key: KEY }, form({ intent: 'review', at: 'now' }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(await cancelAction({ key: KEY }, form({ intent: 'review', at: 'tomorrow', reason: 'r' }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('sends the reviewed cancel with its key and returns the audit reference', async () => {
    const reviewed = await cancelAction({ key: KEY }, form({ intent: 'review', at: 'period_end', reason: 'customer asked' }));
    results = [{ ok: true, body: {}, correlationId: 'corr-c' }];
    expect(await cancelAction(reviewed, form({ intent: 'send' }))).toEqual({
      key: KEY,
      body: { at: 'period_end', reason: 'customer asked' },
      ok: true,
      ref: 'corr-c',
    });
    expect(sent).toEqual([{ path: `/users/${USER}/subscription/cancel`, body: { at: 'period_end', reason: 'customer asked' }, key: KEY }]);
  });
});
