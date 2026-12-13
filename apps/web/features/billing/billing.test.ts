import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { call, formatPrice, hostedUrl, isSubscribed, type Plan, type Subscription } from './api';
import { billingMessages } from './messages';

describe('call', () => {
  it('posts checkout same-origin with the idempotency key and never throws', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"url":"https://checkout.stripe.com/c/pay/cs_test"}', { status: 200 }));
    const init = { method: 'POST', headers: { 'idempotency-key': 'k1' }, body: '{"priceId":"price_1","locale":"sv"}' };
    expect(await call('/checkout-session', init, fetchImpl)).toEqual({ ok: true, body: { url: 'https://checkout.stripe.com/c/pay/cs_test' } });
    const [url, sent] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/billing/v1/checkout-session');
    expect(sent?.headers).toEqual({ accept: 'application/json', 'idempotency-key': 'k1' });
    expect(sent?.credentials).toBe('same-origin');
    expect(await call('/portal-session', {}, vi.fn<typeof fetch>(async () => new Response(null, { status: 503 })))).toEqual({ ok: false, status: 503 });
    expect(await call('/plans', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });
});

describe('hostedUrl', () => {
  it('follows only https URLs from a successful call', () => {
    expect(hostedUrl({ ok: true, body: { url: 'https://billing.stripe.com/p/session/x' } })).toBe('https://billing.stripe.com/p/session/x');
    expect(hostedUrl({ ok: true, body: { url: 'javascript:alert(1)' } })).toBeUndefined();
    expect(hostedUrl({ ok: true, body: { url: 'http://checkout.stripe.com/' } })).toBeUndefined();
    expect(hostedUrl({ ok: true, body: { url: 'not a url' } })).toBeUndefined();
    expect(hostedUrl({ ok: false, status: 409 })).toBeUndefined();
  });
});

describe('formatPrice', () => {
  it('formats öre as SEK in each locale', () => {
    const plan: Plan = { priceId: 'price_1', tier: 'premium', amount: 9900, currency: 'SEK', interval: 'month' };
    expect(formatPrice(plan, 'sv').replace(/\s/g, ' ')).toBe('99,00 kr');
    expect(formatPrice(plan, 'en')).toContain('99.00');
  });
});

describe('isSubscribed', () => {
  const sub = (status: string): Subscription => ({ tier: 'premium', status, currentPeriodEnd: null, cancelAtPeriodEnd: false });
  it('is true only while Stripe still bills', () => {
    expect(['active', 'trialing', 'past_due'].every((s) => isSubscribed(sub(s)))).toBe(true);
    expect(['none', 'canceled', 'incomplete_expired'].some((s) => isSubscribed(sub(s)))).toBe(false);
  });
});

describe('billing messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(billingMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  });
});
