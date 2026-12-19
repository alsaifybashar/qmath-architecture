import type { AdminComponents } from '@qmath/contracts/api';
import { randomUUID } from 'node:crypto';
import { GET as getBilling } from '../../../../../api/admin/v1/users/[userId]/billing/route';
import { refundedText, sek } from '../../../../../../features/billing/format';
import { CancelForm, RefundForm } from '../../../../../../features/billing/forms';
import { billingMessages } from '../../../../../../features/billing/messages';
import { callAdmin, requireSection } from '../../../../../../features/ops/admin-call';
import '../../../../../../features/ops/ops.css';

type UserBilling = AdminComponents['schemas']['UserBilling'];

/** The refund and cancel actions run in this page's function, so they get the admin routes' `maxDuration` (api.md §2.8). */
export const maxDuration = 30;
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
        {/* A plain link, so leaving goes through the forms' beforeunload warning. */}
        <a href="/billing">{m.back}</a>
      </p>
      <h1>
        {m.title} <code>{userId}</code>
      </h1>
      {!billing.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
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
                      <td>{refundedText(c, m) ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
      {/* Mounted whatever the reload returns, so a failed reload after a send cannot drop a form's key, outcome or audit reference. */}
      <section aria-labelledby="refund">
        <h2 id="refund">{m.refund}</h2>
        <RefundForm userId={userId} charges={billing.ok ? billing.body.charges : []} initialKey={randomUUID()} m={m} />
      </section>
      <section aria-labelledby="cancel">
        <h2 id="cancel">{m.cancel}</h2>
        <CancelForm
          userId={userId}
          live={billing.ok && billing.body.stripeStatus !== null && billing.body.stripeStatus !== 'canceled'}
          initialKey={randomUUID()}
          m={m}
        />
      </section>
    </>
  );
}
