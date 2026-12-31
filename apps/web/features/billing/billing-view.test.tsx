// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n/config';
import type { Subscription } from './api';
import { billingMessages } from './messages';
import { BillingView } from './views';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/billing' }));

const m = billingMessages('en');

describe('the subscription page', () => {
  let root: Root;
  const show = async (answer: Subscription | number, locale: Locale = 'en') => {
    vi.stubGlobal('fetch', async () => (typeof answer === 'number' ? new Response(null, { status: answer }) : Response.json(answer)));
    await act(async () => root.render(<BillingView locale={locale} />));
  };
  const facts = () => [...document.querySelectorAll('.qm-card dl > div')].map((d) => d.textContent);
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
    ['trial', { ...premium, status: 'trialing' }, [`${m.plan}${m.premium}`, `${m.renews}February 8, 2027`], [m.manage]],
    ['complimentary', { ...premium, cancelAtPeriodEnd: true, complimentaryUntil: premium.currentPeriodEnd }, [`${m.plan}${m.premium}`, `${m.ends}February 8, 2027`], [m.manage]],
    ['overdue', { ...premium, status: 'past_due' }, [`${m.plan}${m.premium}`], [m.manage]],
    ['overdue and cancelled', { ...premium, status: 'past_due', cancelAtPeriodEnd: true }, [`${m.plan}${m.premium}`, `${m.ends}February 8, 2027`], [m.manage]],
    ['ended', { ...premium, tier: 'free', status: 'canceled' }, [`${m.plan}${m.free}`], [m.seePlans, m.manage]],
  ])('%s: the plan and the next step in one card', async (_name, sub, plan, next) => {
    await show(sub);
    expect(document.querySelectorAll('.qm-card')).toHaveLength(1);
    expect(facts()).toEqual(plan);
    expect(steps()).toEqual(next);
    expect(document.body.textContent?.includes(m.overdue)).toBe(sub.status === 'past_due');
  });

  it.each<Locale>(['en', 'sv'])('names an overdue payment with one filled button (%s)', async (locale) => {
    const words = billingMessages(locale);
    await show({ ...premium, status: 'past_due' }, locale);
    expect(document.querySelector('.qm-card > p:not([role])')?.textContent).toBe(words.overdue);
    expect(document.body.textContent).not.toContain(words.renews);
    const filled = [...document.querySelectorAll('.qm-button:not(.qm-button-secondary)')];
    expect(filled.map((e) => e.textContent)).toEqual([words.manage]);
  });

  describe('Manage subscription', () => {
    const manage = () => [...document.querySelectorAll('button')].find((b) => b.textContent === m.manage);
    const said = () => document.querySelector('.qm-card > [role=status]');
    const press = async (sub: Subscription) => {
      await show(sub);
      const portal: { answer: (r: Response) => void }[] = [];
      vi.stubGlobal('fetch', () => new Promise<Response>((answer) => portal.push({ answer })));
      manage()?.focus();
      await act(async () => manage()?.click());
      await act(async () => manage()?.click());
      expect(portal).toHaveLength(1);
      expect(manage()?.getAttribute('aria-disabled')).toBe('true');
      expect(said()?.textContent).toBe(m.redirecting);
      expect(document.activeElement).toBe(manage());
      return (r: Response) => act(async () => portal[0]?.answer(r));
    };
    const ready = () => {
      expect(manage()?.getAttribute('aria-disabled')).toBe('false');
      expect(document.activeElement).toBe(manage());
    };

    it('leaves for the page of Stripe, once', async () => {
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
      await (await press(premium))(Response.json({ url: 'https://billing.stripe.com/p/x' }));
      expect(assign.mock.calls).toEqual([['https://billing.stripe.com/p/x']]);
      expect(said()?.textContent).toBe(m.redirecting);
      assign.mockRestore();
    });

    it('offers the plans when Stripe does not know the student', async () => {
      await (await press(premium))(new Response(null, { status: 404 }));
      expect(said()?.querySelector('a')?.textContent).toBe(m.seePlans);
      ready();
    });

    it('offers the plans to a complimentary grant, which Stripe does not know', async () => {
      await (await press({ ...premium, cancelAtPeriodEnd: true, complimentaryUntil: premium.currentPeriodEnd }))(new Response(null, { status: 404 }));
      expect(said()?.querySelector('a')?.getAttribute('href')).toBe('/en/pricing');
      ready();
    });

    it('shows the plans only once for an ended subscription', async () => {
      await (await press({ ...premium, tier: 'free', status: 'canceled' }))(new Response(null, { status: 404 }));
      expect(document.querySelectorAll('a')).toHaveLength(1);
      expect(said()?.textContent).toBe(m.nothingToManage);
      ready();
    });

    it.each([[500, m.failed], [503, m.unavailable]])('says that it failed (%i), and can be pressed again', async (status, words) => {
      await (await press(premium))(new Response(null, { status }));
      expect(said()?.textContent).toBe(words);
      ready();
    });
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
