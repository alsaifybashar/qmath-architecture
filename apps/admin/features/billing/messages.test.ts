import { describe, expect, it, vi } from 'vitest';

let language = 'sv';
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': language }) }));

const { billingMessages } = await import('./messages');
const { errorText, keepOnThrow, leftOf, mayStartNew, refundedText, sek, toMinor } = await import('./format');
const { redirect } = await import('next/navigation');

describe('billing messages', () => {
  it.each(['en', 'sv'])('maps each route refusal to its own text in %s, anything else to the generic failure', async (lang) => {
    language = lang;
    const m = await billingMessages();
    const codes = ['NETWORK_ERROR', 'FORBIDDEN', 'STEP_UP_REQUIRED', 'CODE_REJECTED', 'UNAUTHENTICATED', 'IDEMPOTENCY_KEY_REUSED', 'BILLING_UNAVAILABLE', 'CONFLICT', 'NOT_FOUND', 'VALIDATION_FAILED'];
    const texts = codes.map((c) => errorText(m, c));
    expect(new Set([...texts, m.failed]).size).toBe(codes.length + 1);
    expect(errorText(m, 'WHATEVER')).toBe(m.failed);
    expect(errorText(m, 'constructor')).toBe(m.failed);
    expect(m.locale).toBe(lang);
  });

  it('has the same keys in both languages', async () => {
    language = 'en';
    const en = await billingMessages();
    language = 'sv';
    const sv = await billingMessages();
    expect(Object.keys(sv.errors).sort()).toEqual(Object.keys(en.errors).sort());
    expect(sv.review).not.toBe(en.review);
  });
});

describe('amounts', () => {
  it.each([
    ['49', 4900],
    ['49.5', 4950],
    ['49,50', 4950],
    [' 0.01 ', 1],
    ['0,29', 29],
  ])('reads %o kronor as %i öre', (text, minor) => {
    expect(toMinor(text)).toBe(minor);
  });

  it.each(['', '0', '0.00', '1.234', '-1', '1e3', '12 000', 'abc', '12345678'])('refuses %o', (text) => {
    expect(toMinor(text)).toBeNull();
  });

  it('formats öre as SEK', () => {
    expect(sek(4950, 'sv').replace(/\s/g, ' ')).toBe('49,50 kr');
    expect(sek(4950, 'en').replace(/\s/g, ' ')).toBe('SEK 49.50');
  });
});

describe('refunded so far', () => {
  const charge = (amountRefunded: number, refunded = false) => ({ amount: 9900, amountRefunded, refunded });

  it.each([
    [charge(0), 9900],
    [charge(900), 9000],
    [charge(9900, true), 0],
    [charge(9000, true), 0],
    [charge(12000), 0],
  ])('leaves %o with %i öre to refund', (c, left) => {
    expect(leftOf(c)).toBe(left);
  });

  it.each([
    ['en', charge(900), 'Refunded SEK 9.00 of SEK 99.00'],
    ['sv', charge(900), 'Återbetalt 9,00 kr av 99,00 kr'],
    ['en', charge(9900, true), 'Fully refunded'],
    ['sv', charge(9900, true), 'Helt återbetald'],
    ['en', charge(0), undefined],
  ])('in %s shows %o as %o', async (lang, c, text) => {
    language = lang;
    expect(refundedText(c, await billingMessages())?.replace(/\s/g, ' ')).toBe(text);
  });
});

describe('mayStartNew', () => {
  it('allows a new key before a send, after a success, and after a refusal before any Stripe write', () => {
    expect(mayStartNew({})).toBe(true);
    expect(mayStartNew({ code: 'CODE_REJECTED' })).toBe(true);
    expect(mayStartNew({ ok: true })).toBe(true);
    for (const code of ['VALIDATION_FAILED', 'UNAUTHENTICATED', 'STEP_UP_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'AUDIT_UNAVAILABLE', 'DEPENDENCY_UNAVAILABLE']) {
      expect(mayStartNew({ ok: false, code })).toBe(true);
    }
  });

  it.each(['NETWORK_ERROR', 'BILLING_UNAVAILABLE', 'INTERNAL_ERROR', 'INTERNAL', 'CONFLICT', 'IDEMPOTENCY_KEY_REUSED', 'CODE_REJECTED', 'REAUTH_REQUIRED', 'constructor'])(
    'keeps the key after a failed send with %s',
    (code) => {
      expect(mayStartNew({ ok: false, code })).toBe(false);
    },
  );
});

describe('keepOnThrow', () => {
  const KEY = '00000000-0000-4000-8000-000000000001';
  type State = { key: string; body?: unknown; ok?: boolean; code?: string; ref?: string };
  const sent: State = { key: KEY, body: { chargeId: 'ch_1', reason: 'r' }, ok: false, code: 'BILLING_UNAVAILABLE', ref: 'corr-1' };
  const intent = (value: string) => {
    const f = new FormData();
    f.set('intent', value);
    return f;
  };
  const dropped = async (): Promise<State> => {
    throw new TypeError('Failed to fetch');
  };

  it('turns a dropped retry into a failed send with the same key, body and ref, so only Retry is offered', async () => {
    const state = await keepOnThrow(dropped)(sent, intent('send'));
    expect(state).toEqual({ ...sent, code: 'NETWORK_ERROR' });
    expect(mayStartNew(state)).toBe(false);
  });

  it('turns a dropped first confirm into a failed send', async () => {
    const reviewed: State = { key: KEY, body: { chargeId: 'ch_1', reason: 'r' } };
    expect(await keepOnThrow(async (): Promise<State> => Promise.reject(new Error('offline')))(reviewed, intent('send'))).toEqual({
      ...reviewed,
      ok: false,
      code: 'NETWORK_ERROR',
    });
  });

  it('marks nothing as sent when a review drops', async () => {
    const state = await keepOnThrow(async (): Promise<State> => Promise.reject(new Error('offline')))({ key: KEY }, intent('review'));
    expect(state).toEqual({ key: KEY, code: 'NETWORK_ERROR' });
    expect(mayStartNew(state)).toBe(true);
  });

  it("passes results through and rethrows Next's redirects", async () => {
    expect(await keepOnThrow(async (): Promise<State> => ({ ...sent, ok: true }))(sent, intent('send'))).toEqual({ ...sent, ok: true });
    const redirecting = async (): Promise<State> => redirect('/sign-in');
    await expect(keepOnThrow(redirecting)(sent, intent('send'))).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
  });
});
