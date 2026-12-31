'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { billingApi, formatPrice, hostedUrl, isSubscribed, type ApiResult, type Plan, type Subscription } from './api';
import { billingMessages, type BillingMessages } from './messages';

const pricingPath = (locale: Locale) => `/${locale}/pricing`;
const billingPath = (locale: Locale) => `/${locale}/billing`;
const signInHref = (locale: Locale, next: string) => `/${locale}/sign-in?next=${encodeURIComponent(next)}`;

/** What to tell the student after a failed call; 401 and 409 are handled by the caller. */
function failure(status: number, m: BillingMessages): string {
  return status === 503 || status === 0 ? m.unavailable : m.failed;
}

/** Leaves for the Stripe-hosted page, or returns the notice to show. No card field ever renders in Formla (PRV-06). */
function useHostedRedirect(m: BillingMessages) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ReactNode>();
  useEffect(() => {
    // Back from Stripe may restore this page from the bfcache with the buttons still disabled.
    const reset = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(false);
      setNotice(undefined);
    };
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);
  async function go(request: () => Promise<ApiResult<{ url: string }>>, onError: (status: number) => ReactNode) {
    setBusy(true);
    setNotice(m.redirecting);
    const result = await request();
    const url = hostedUrl(result);
    if (url) return window.location.assign(url);
    setBusy(false);
    setNotice(result.ok ? m.failed : onError(result.status));
  }
  return { busy, notice, go };
}

/** Public price list (README §5.10). Upgrade opens Stripe Checkout. */
export function PricingView({ locale }: { locale: Locale }) {
  const m = billingMessages(locale);
  const [plans, setPlans] = useState<Plan[] | 'failed'>();
  const { busy, notice, go } = useHostedRedirect(m);

  useEffect(() => {
    void billingApi.plans().then((r) => setPlans(r.ok && Array.isArray(r.body?.plans) ? r.body.plans.filter((p) => p.tier === 'premium') : 'failed'));
  }, []);

  function upgrade(priceId: string) {
    void go(
      () => billingApi.checkout(priceId, locale, crypto.randomUUID()),
      (status) =>
        status === 401 ? (
          <>
            {m.signInFirst} <a href={signInHref(locale, pricingPath(locale))}>{m.signIn}</a>
          </>
        ) : status === 409 ? (
          <>
            {m.alreadySubscribed} <a href={billingPath(locale)}>{m.billingHeading}</a>
          </>
        ) : (
          failure(status, m)
        ),
    );
  }

  if (plans === undefined) return <p role="status">{m.loading}</p>;
  if (plans === 'failed') {
    return (
      <p role="status" className="qm-notice">
        {m.unavailable}
      </p>
    );
  }
  return (
    <section className="qm-billing">
      <p>{m.pricingLead}</p>
      {plans.length === 0 ? <p>{m.noPlans}</p> : null}
      <ul className="qm-billing-plans">
        {plans.map((plan) => (
          <li key={plan.priceId}>
            <h2>{plan.name ?? m.premium}</h2>
            <p>
              <strong>{formatPrice(plan, locale)}</strong> {plan.interval === 'year' ? m.perYear : m.perMonth}
            </p>
            <button type="button" disabled={busy} onClick={() => upgrade(plan.priceId)}>
              {m.upgrade}
            </button>
          </li>
        ))}
      </ul>
      <p role="status">{notice}</p>
    </section>
  );
}

/** The student's subscription from the billing module; Manage opens the Stripe Customer Portal. */
export function BillingView({ locale }: { locale: Locale }) {
  const m = billingMessages(locale);
  const [sub, setSub] = useState<Subscription | number>();
  const { busy, notice, go } = useHostedRedirect(m);

  useEffect(() => {
    void billingApi.subscription().then((r) => setSub(r.ok ? r.body : r.status));
  }, []);

  if (sub === undefined) return <p role="status">{m.loading}</p>;
  if (sub === 401) return <SignInPrompt locale={locale} page />;
  if (typeof sub === 'number') {
    return (
      <div role="status" className="qm-notice">
        <p>{m.unavailable}</p>
      </div>
    );
  }
  const subscribed = isSubscribed(sub);
  // An overdue payment has no renewal date to promise; the end of a cancelled subscription still holds.
  const overdue = sub.status === 'past_due';
  const date = sub.currentPeriodEnd ? new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(sub.currentPeriodEnd)) : undefined;
  const seePlans = (
    <a className="qm-button qm-button-secondary" href={pricingPath(locale)}>
      {m.seePlans}
    </a>
  );
  return (
    <section className="qm-card qm-billing-own">
      <dl>
        <div>
          <dt>{m.plan}</dt>
          <dd>{sub.tier === 'premium' ? m.premium : m.free}</dd>
        </div>
        {date && subscribed && (sub.cancelAtPeriodEnd || !overdue) ? (
          <div>
            <dt>{sub.cancelAtPeriodEnd ? m.ends : m.renews}</dt>
            <dd>
              <time dateTime={sub.currentPeriodEnd ?? undefined}>{date}</time>
            </dd>
          </div>
        ) : null}
      </dl>
      {overdue ? <p>{m.overdue}</p> : null}
      <div className="qm-actions">
        {subscribed ? null : seePlans}
        {sub.status === 'none' ? null : (
          // aria-disabled, not disabled: the button keeps the keyboard focus while Stripe answers.
          <button
            type="button"
            className={overdue ? 'qm-button' : subscribed ? undefined : 'qm-button-quiet'}
            aria-disabled={busy}
            onClick={() => void (busy || go(billingApi.portal, (status) => (status !== 404 ? failure(status, m) : subscribed ? seePlans : m.nothingToManage)))}
          >
            {m.manage}
          </button>
        )}
      </div>
      <p role="status">{notice}</p>
    </section>
  );
}
