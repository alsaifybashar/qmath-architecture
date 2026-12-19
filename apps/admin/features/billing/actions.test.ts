import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { ok: true; body: unknown; correlationId?: string } | { ok: false; status: number; code: string; correlationId?: string };
type Handler = (request: Request, args: { params: Promise<{ userId: string }> }) => Promise<Response>;

/** What reached each route: the path, the body and the `Idempotency-Key` header on the request. */
const sent: { path: string; body: unknown; key: string | null }[] = [];
const sections: string[] = [];
const revalidated: string[] = [];
const verified: string[] = [];
let results: Result[] = [];
let codeAccepted = true;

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
vi.mock('@qmath/authz', () => ({
  createSessionClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: [{ id: 'factor-1' }] }, error: null }),
        challengeAndVerify: async (p: { factorId: string; code: string }) => {
          verified.push(p.code);
          return { error: codeAccepted ? null : new Error('invalid') };
        },
      },
    },
  }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidated.push(path) }));
vi.mock('../../app/api/admin/v1/users/[userId]/refunds/route', () => ({ POST: async () => new Response('{}') }));
vi.mock('../../app/api/admin/v1/users/[userId]/subscription/cancel/route', () => ({ POST: async () => new Response('{}') }));

const { cancelAction, refundAction } = await import('./actions');
const USER = '01JTESTVSER00000000000000B1';
const KEY = '00000000-0000-4000-8000-000000000001';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BODY = { chargeId: 'ch_1', amount: 100, reason: 'r' };
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('userId', USER);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const send = (extra: Record<string, string> = {}) => form({ intent: 'send', code: '123 456', ...extra });

beforeEach(() => {
  sent.length = 0;
  sections.length = 0;
  revalidated.length = 0;
  verified.length = 0;
  results = [];
  codeAccepted = true;
});

describe('refundAction', () => {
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
    expect(await refundAction({ key: KEY }, form({ intent: 'review', 'left.ch_1': '9900', ...fields }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
    expect(sections).toEqual(['billing']);
  });

  it('reviews without sending, then sends the reviewed body; every retry reuses the key and body, a new refund a new key', async () => {
    const reviewed = await refundAction({ key: KEY }, form({ intent: 'review', chargeId: 'ch_1', 'left.ch_1': '9900', amount: '12,50', reason: ' double charge ' }));
    const body = { chargeId: 'ch_1', amount: 1250, reason: 'double charge' };
    expect(reviewed).toEqual({ key: KEY, body });
    expect(sent).toEqual([]);

    // A double click on Review must not send.
    expect(await refundAction(reviewed, form({ intent: 'review', chargeId: 'ch_1', reason: 'double charge' }))).toBe(reviewed);
    expect(sent).toEqual([]);

    results = [{ ok: false, status: 503, code: 'BILLING_UNAVAILABLE', correlationId: 'corr-1' }];
    const failed = await refundAction(reviewed, send());
    expect(failed).toEqual({ key: KEY, body, ok: false, code: 'BILLING_UNAVAILABLE', ref: 'corr-1' });

    // A retry sends the stored request, whatever the posted form holds.
    results = [{ ok: true, body: {}, correlationId: 'corr-2' }];
    const done = await refundAction(failed, send({ chargeId: 'ch_9', amount: '999', reason: 'other' }));
    expect(done).toEqual({ key: KEY, body, ok: true, ref: 'corr-2' });
    expect(sent).toEqual([
      { path: `/users/${USER}/refunds`, body, key: KEY },
      { path: `/users/${USER}/refunds`, body, key: KEY },
    ]);
    expect(verified).toEqual(['123456', '123456']);
    expect(revalidated).toEqual([`/users/${USER}/billing`]);

    const fresh = await refundAction(done, form({ intent: 'new' }));
    expect(fresh.body).toBeUndefined();
    expect(fresh.key).toMatch(UUID_V4);
    expect(fresh.key).not.toBe(KEY);
    const next = await refundAction(await refundAction(fresh, form({ intent: 'review', chargeId: 'ch_2', 'left.ch_2': '4900', reason: 'goodwill' })), send());
    expect(next.ok).toBe(true);
    expect(sent[2]).toEqual({ path: `/users/${USER}/refunds`, body: { chargeId: 'ch_2', amount: 4900, reason: 'goodwill' }, key: fresh.key });
  });

  it('uses what is left of the charge: an empty amount refunds exactly that, more is refused at review', async () => {
    const review = (fields: Record<string, string>) => refundAction({ key: KEY }, form({ intent: 'review', chargeId: 'ch_A', reason: 'r', ...fields }));
    expect(await review({ 'left.ch_A': '9000' })).toEqual({ key: KEY, body: { chargeId: 'ch_A', amount: 9000, reason: 'r' } });
    expect(await review({ 'left.ch_A': '9000', amount: '90' })).toEqual({ key: KEY, body: { chargeId: 'ch_A', amount: 9000, reason: 'r' } });
    expect(await review({ 'left.ch_A': '9000', amount: '90,01' })).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    // Without what is left of this charge (missing, another charge's, malformed) there is no cap, so no refund.
    for (const fields of [{}, { 'left.ch_B': '9000' }, { 'left.ch_A': '9e3' }, { 'left.ch_A': '-1' }, { 'left.ch_A': '' }]) {
      expect(await review({ amount: '10', ...fields })).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    }
    expect(sent).toEqual([]);
  });

  it.each([[''], ['5']])('refuses a charge with nothing left (amount %o) at review', async (amount) => {
    expect(await refundAction({ key: KEY }, form({ intent: 'review', chargeId: 'ch_A', reason: 'r', 'left.ch_A': '0', amount }))).toEqual({
      key: KEY,
      code: 'VALIDATION_FAILED',
    });
    expect(sent).toEqual([]);
  });

  it('a send before review sends nothing', async () => {
    expect(await refundAction({ key: KEY }, send({ chargeId: 'ch_1', reason: 'x' }))).toEqual({ key: KEY });
    expect(sent).toEqual([]);
  });

  it.each([
    [403, 'FORBIDDEN'],
    [401, 'STEP_UP_REQUIRED'],
    [409, 'IDEMPOTENCY_KEY_REUSED'],
    [503, 'BILLING_UNAVAILABLE'],
  ])('keeps a %i %s with the audit reference and the same key', async (status, code) => {
    results = [{ ok: false, status, code, correlationId: 'corr-err' }];
    expect(await refundAction({ key: KEY, body: BODY }, send())).toEqual({ key: KEY, body: BODY, ok: false, code, ref: 'corr-err' });
  });

  it('shows no audit reference when the route sent none', async () => {
    results = [{ ok: false, status: 500, code: 'INTERNAL_ERROR' }];
    expect((await refundAction({ key: KEY, body: BODY }, send())).ref).toBeUndefined();
  });

  it.each(['BILLING_UNAVAILABLE', 'INTERNAL_ERROR', 'CONFLICT', 'IDEMPOTENCY_KEY_REUSED', 'CODE_REJECTED'])(
    'keeps the key after %s, where Stripe may already have refunded',
    async (code) => {
      const unknown = { key: KEY, body: BODY, ok: false, code, ref: 'corr-1' };
      expect(await refundAction(unknown, form({ intent: 'new' }))).toBe(unknown);
    },
  );

  it.each([
    ['a success', { ok: true }],
    ['a refusal before Stripe', { ok: false, code: 'VALIDATION_FAILED' }],
    ['a failed review', { code: 'VALIDATION_FAILED' }],
  ])('mints a new key after %s', async (_name, outcome) => {
    const fresh = await refundAction({ key: KEY, body: BODY, ...outcome }, form({ intent: 'new' }));
    expect(fresh.key).toMatch(UUID_V4);
    expect(fresh.key).not.toBe(KEY);
    expect(fresh.body).toBeUndefined();
  });

  it.each([['000000'], [''], ['12345']])('a rejected step-up code %o sends nothing and keeps key, body and outcome', async (code) => {
    codeAccepted = code !== '000000';
    const unknown = { key: KEY, body: BODY, ok: false, code: 'BILLING_UNAVAILABLE', ref: 'corr-1' };
    expect(await refundAction(unknown, send({ code }))).toEqual({ ...unknown, code: 'CODE_REJECTED' });
    expect(sent).toEqual([]);
  });
});

describe('cancelAction', () => {
  it('requires a reason and a known time, though the route would accept no reason', async () => {
    expect(await cancelAction({ key: KEY }, form({ intent: 'review', at: 'now' }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(await cancelAction({ key: KEY }, form({ intent: 'review', at: 'tomorrow', reason: 'r' }))).toEqual({ key: KEY, code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('sends the reviewed cancel with its key after step-up and returns the audit reference', async () => {
    const reviewed = await cancelAction({ key: KEY }, form({ intent: 'review', at: 'period_end', reason: 'customer asked' }));
    results = [{ ok: true, body: {}, correlationId: 'corr-c' }];
    expect(await cancelAction(reviewed, send())).toEqual({
      key: KEY,
      body: { at: 'period_end', reason: 'customer asked' },
      ok: true,
      ref: 'corr-c',
    });
    expect(sent).toEqual([{ path: `/users/${USER}/subscription/cancel`, body: { at: 'period_end', reason: 'customer asked' }, key: KEY }]);
  });
});
