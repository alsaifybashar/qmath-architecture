// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Subscription } from './api';
import { billingMessages } from './messages';
import { BillingView } from './views';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/billing' }));

const m = billingMessages('en');

describe('the subscription page', () => {
  let root: Root;
  const show = async (answer: Subscription | number) => {
    vi.stubGlobal('fetch', async () => (typeof answer === 'number' ? new Response(null, { status: answer }) : Response.json(answer)));
    await act(async () => root.render(<BillingView locale="en" />));
  };
  const facts = () => [...document.querySelectorAll('dl.qm-card > div')].map((d) => d.textContent);
  const steps = () => [...document.querySelectorAll('.qm-actions > *')].map((e) => e.textContent);

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  const premium: Subscription = { tier: 'premium', status: 'active', currentPeriodEnd: '2027-02-08T12:00:00Z', cancelAtPeriodEnd: false };
  it.each<[string, Subscription, string[], string[]]>([
    ['free', { ...premium, tier: 'free', status: 'none', currentPeriodEnd: null }, [`${m.plan}${m.free}`], [m.seePlans]],
    ['premium', premium, [`${m.plan}${m.premium}`, `${m.renews}February 8, 2027`], [m.manage]],
    ['cancelled at the end', { ...premium, cancelAtPeriodEnd: true }, [`${m.plan}${m.premium}`, `${m.ends}February 8, 2027`], [m.manage]],
    ['ended', { ...premium, tier: 'free', status: 'canceled' }, [`${m.plan}${m.free}`], [m.seePlans, m.manage]],
  ])('%s: the plan in one card and the next step in the other', async (_name, sub, plan, next) => {
    await show(sub);
    expect(document.querySelectorAll('.qm-columns > .qm-card')).toHaveLength(2);
    expect(facts()).toEqual(plan);
    expect(steps()).toEqual(next);
  });

  it('asks to sign in, and says when billing does not answer', async () => {
    await show(401);
    expect(document.querySelector('a[href="/en/sign-in?next=%2Fen%2Fbilling"]')).not.toBeNull();
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await show(503);
    expect(document.querySelector('.qm-notice')?.textContent).toBe(m.unavailable);
  });
});
