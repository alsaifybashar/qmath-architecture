import { describe, expect, it, vi } from 'vitest';

let language = 'sv';
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': language }) }));

const { billingMessages } = await import('./messages');
const { errorText, mayStartNew, sek, toMinor } = await import('./format');

describe('billing messages', () => {
  it.each(['en', 'sv'])('maps each route refusal to its own text in %s, anything else to the generic failure', async (lang) => {
    language = lang;
    const m = await billingMessages();
    const codes = ['FORBIDDEN', 'STEP_UP_REQUIRED', 'CODE_REJECTED', 'UNAUTHENTICATED', 'IDEMPOTENCY_KEY_REUSED', 'BILLING_UNAVAILABLE', 'CONFLICT', 'NOT_FOUND', 'VALIDATION_FAILED'];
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

describe('mayStartNew', () => {
  it('allows a new key before a send, after a success, and after a refusal before any Stripe write', () => {
    expect(mayStartNew({})).toBe(true);
    expect(mayStartNew({ code: 'CODE_REJECTED' })).toBe(true);
    expect(mayStartNew({ ok: true })).toBe(true);
    for (const code of ['VALIDATION_FAILED', 'UNAUTHENTICATED', 'STEP_UP_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'AUDIT_UNAVAILABLE', 'DEPENDENCY_UNAVAILABLE']) {
      expect(mayStartNew({ ok: false, code })).toBe(true);
    }
  });

  it.each(['BILLING_UNAVAILABLE', 'INTERNAL_ERROR', 'INTERNAL', 'CONFLICT', 'IDEMPOTENCY_KEY_REUSED', 'CODE_REJECTED', 'REAUTH_REQUIRED', 'constructor'])(
    'keeps the key after a failed send with %s',
    (code) => {
      expect(mayStartNew({ ok: false, code })).toBe(false);
    },
  );
});
