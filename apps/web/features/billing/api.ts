import type { BillingComponents } from '@qmath/contracts/api';
import type { Locale } from '../../i18n/config';

export type Plan = BillingComponents['schemas']['Plan'];
export type Subscription = BillingComponents['schemas']['Subscription'];

export type ApiResult<T> = { ok: true; body: T } | { ok: false; status: number };

/** One same-origin call to the billing module. Never throws: a network failure is status 0. */
export async function call<T>(path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchImpl(`/api/billing/v1${path}`, {
      ...init,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', ...init.headers },
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json().catch(() => undefined)) as T };
  } catch {
    return { ok: false, status: 0 };
  }
}

export const billingApi = {
  plans: () => call<{ plans: Plan[] }>('/plans'),
  subscription: () => call<Subscription>('/subscription'),
  checkout: (priceId: string, locale: Locale, idempotencyKey: string) =>
    call<{ url: string }>('/checkout-session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ priceId, locale }),
    }),
  portal: () => call<{ url: string }>('/portal-session', { method: 'POST' }),
};

/** The Stripe-hosted page to leave for, or undefined. Only https URLs are followed. */
export function hostedUrl(result: ApiResult<{ url: string }>): string | undefined {
  if (!result.ok) return undefined;
  try {
    const url = new URL(result.body.url);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function formatPrice(plan: Plan, locale: Locale): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: plan.currency }).format(plan.amount / 100);
}

/** True while Stripe still bills the subscription, so changes go through the Customer Portal (mirrors billing's isBilling). */
export function isSubscribed(sub: Subscription): boolean {
  return ['active', 'trialing', 'past_due'].includes(sub.status);
}
