import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { GET as getBilling } from '../../../../../api/admin/v1/users/[userId]/billing/route';
import { errorText, sek } from '../../../../../../features/billing/format';
import { CancelForm, RefundForm } from '../../../../../../features/billing/forms';
import { billingMessages } from '../../../../../../features/billing/messages';
import { callAdmin, requireSection } from '../../../../../../features/ops/admin-call';
import '../../../../../../features/ops/ops.css';

type UserBilling = AdminComponents['schemas']['UserBilling'];
type Args = [{ params: Promise<{ userId: string }> }];

/**
 * The billing section's view of one user, so an admin-finance admin without admin-support gets here from `/billing`.
 * Viewing is audited by the route as `user.billing.view`; each form gets its own Idempotency-Key.
 */
export default async function UserBillingPage({ params }: { params: Promise<{ userId: string }> }) {
  await requireSection('billing');
  const [{ userId }, m] = await Promise.all([params, billingMessages()]);
  const billing = await callAdmin<UserBilling, Args>(getBilling, `/users/${encodeURIComponent(userId)}/billing`, {}, { params: Promise.resolve({ userId }) });
  const date = (iso: string | null | undefined) => (iso ? <time dateTime={iso}>{iso.slice(0, 10)}</time> : '-');
  return (
    <>
      <p>
        <Link href="/billing">{m.back}</Link>
      </p>
      <h1>
        {m.title} <code>{userId}</code>
      </h1>
      {!billing.ok ? (
        <p role="alert" className="qo-error">
          {errorText({ errors: m.errors, failed: m.loadFailed }, billing.code)}
        </p>
      ) : (
        <>
          <dl>
            <dt>{m.tier}</dt>
            <dd>{billing.body.subscription.tier}</dd>
            <dt>{m.source}</dt>
            <dd>{billing.body.source}</dd>
            <dt>{m.stripeStatus}</dt>
            <dd>{billing.body.stripeStatus ?? '-'}</dd>
            <dt>{m.periodEnd}</dt>
            <dd>{date(billing.body.subscription.currentPeriodEnd)}</dd>
            <dt>{m.cancelAtPeriodEnd}</dt>
            <dd>{billing.body.subscription.cancelAtPeriodEnd ? m.yes : m.no}</dd>
            <dt>{m.complimentaryUntil}</dt>
            <dd>{date(billing.body.subscription.complimentaryUntil)}</dd>
          </dl>
          <section aria-labelledby="charges">
            <h2 id="charges">{m.charges}</h2>
            {billing.body.charges.length === 0 ? (
              <p>{m.noCharges}</p>
            ) : (
              <table className="qo-table">
                <thead>
                  <tr>
                    <th scope="col">{m.chargeId}</th>
                    <th scope="col">{m.date}</th>
                    <th scope="col">{m.charged}</th>
                    <th scope="col">{m.refunded}</th>
                  </tr>
                </thead>
                <tbody>
                  {billing.body.charges.map((c) => (
                    <tr key={c.chargeId}>
                      <th scope="row">
                        <code>{c.chargeId}</code>
                      </th>
                      <td>{date(c.createdAt)}</td>
                      <td className="qo-num">{sek(c.amount, m.locale)}</td>
                      <td>{c.refunded ? m.yes : m.no}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {/* Each form stays mounted once it has data, so its outcome and audit reference survive the refresh after a send. */}
          {billing.body.charges.length > 0 && (
            <section aria-labelledby="refund">
              <h2 id="refund">{m.refund}</h2>
              <RefundForm userId={userId} charges={billing.body.charges} initialKey={randomUUID()} m={m} />
            </section>
          )}
          {billing.body.stripeStatus !== null && (
            <section aria-labelledby="cancel">
              <h2 id="cancel">{m.cancel}</h2>
              <CancelForm userId={userId} live={billing.body.stripeStatus !== 'canceled'} initialKey={randomUUID()} m={m} />
            </section>
          )}
        </>
      )}
    </>
  );
}
