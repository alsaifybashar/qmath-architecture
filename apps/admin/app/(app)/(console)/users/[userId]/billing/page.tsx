import type { AdminComponents } from '@qmath/contracts/api';
import { randomUUID } from 'node:crypto';
import { GET as getBilling } from '../../../../../api/admin/v1/users/[userId]/billing/route';
import { PageHeader, StatTile, StatusBadge } from '../../../../../../components/ui/ui';
import { billingViewMessages } from '../../../../../../features/billing/billing-view-messages';
import { sek } from '../../../../../../features/billing/format';
import { CancelForm, RefundForm } from '../../../../../../features/billing/forms';
import { billingMessages } from '../../../../../../features/billing/messages';
import { refundState, totals } from '../../../../../../features/billing/totals';
import { callAdmin, requireSection } from '../../../../../../features/ops/admin-call';
import '../../../../../../features/ops/ops.css';
import '../../../../../../features/people.css';

type UserBilling = AdminComponents['schemas']['UserBilling'];

/** The refund and cancel actions run in this page's function, so they get the admin routes' `maxDuration` (api.md §2.8). */
export const maxDuration = 30;
type Args = [{ params: Promise<{ userId: string }> }];

const TONE = { full: 'neutral', part: 'warn', none: 'good' } as const;

/**
 * The billing section's view of one user, so an admin-finance admin without admin-support gets here from `/billing`.
 * Viewing is audited by the route as `user.billing.view`; each form gets its own Idempotency-Key.
 */
export default async function UserBillingPage({ params }: { params: Promise<{ userId: string }> }) {
  await requireSection('billing');
  const [{ userId }, m, v] = await Promise.all([params, billingMessages(), billingViewMessages()]);
  const billing = await callAdmin<UserBilling, Args>(getBilling, `/users/${encodeURIComponent(userId)}/billing`, {}, { params: Promise.resolve({ userId }) });
  const date = (iso: string | null | undefined) => (iso ? <time dateTime={iso}>{iso.slice(0, 10)}</time> : '-');
  const sum = billing.ok ? totals(billing.body.charges) : undefined;
  return (
    <>
      <p className="qp-back">
        {/* A plain link, so leaving goes through the forms' beforeunload warning. */}
        <a href="/billing">{m.back}</a>
      </p>
      <PageHeader title={m.title} meta={userId} />
      {!billing.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : (
        <>
          {sum !== undefined && (
            <div className="qa-tiles">
              <StatTile label={v.totalCharged} value={sek(sum.charged, m.locale)} />
              <StatTile label={v.totalRefunded} value={sek(sum.refunded, m.locale)} />
              <StatTile label={v.stillRefundable} value={sek(sum.left, m.locale)} />
            </div>
          )}
          <section className="qp-card" aria-labelledby="subscription">
            <h2 id="subscription">{v.subscriptionCard}</h2>
            <dl className="qp-dl">
              <div>
                <dt>{m.tier}</dt>
                <dd>{v.tiers[billing.body.subscription.tier] ?? billing.body.subscription.tier}</dd>
              </div>
              <div>
                <dt>{m.source}</dt>
                <dd>{v.sources[billing.body.source] ?? billing.body.source}</dd>
              </div>
              <div>
                <dt>{m.stripeStatus}</dt>
                <dd>{billing.body.stripeStatus ?? '-'}</dd>
              </div>
              <div>
                <dt>{m.periodEnd}</dt>
                <dd>{date(billing.body.subscription.currentPeriodEnd)}</dd>
              </div>
              <div>
                <dt>{m.cancelAtPeriodEnd}</dt>
                <dd>{billing.body.subscription.cancelAtPeriodEnd ? <StatusBadge tone="warn">{m.yes}</StatusBadge> : m.no}</dd>
              </div>
              <div>
                <dt>{m.complimentaryUntil}</dt>
                <dd>{date(billing.body.subscription.complimentaryUntil)}</dd>
              </div>
            </dl>
          </section>
          <section aria-labelledby="charges">
            <h2 id="charges">{m.charges}</h2>
            {billing.body.charges.length === 0 ? (
              <p className="qp-empty">{m.noCharges}</p>
            ) : (
              <div className="qp-tablewrap">
                <table className="qp-table">
                  <caption className="qp-sr">{v.chargesCaption}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{m.chargeId}</th>
                      <th scope="col">{m.date}</th>
                      <th scope="col" className="qp-num">{m.charged}</th>
                      <th scope="col" className="qp-num">{m.refunded}</th>
                      <th scope="col">{v.refundState}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billing.body.charges.map((c) => (
                      <tr key={c.chargeId}>
                        <th scope="row">
                          <code>{c.chargeId}</code>
                        </th>
                        <td>{date(c.createdAt)}</td>
                        <td className="qp-num">{sek(c.amount, m.locale)}</td>
                        <td className="qp-num">{c.amountRefunded === 0 ? '-' : sek(c.amountRefunded, m.locale)}</td>
                        <td>
                          <StatusBadge tone={TONE[refundState(c)]}>{v.refundBadge[refundState(c)]}</StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      {/* Mounted whatever the reload returns, so a failed reload after a send cannot drop a form's key, outcome or audit reference. */}
      <div className="qp-grid">
        <section className="qp-card" aria-labelledby="refund">
          <h2 id="refund">{m.refund}</h2>
          <RefundForm userId={userId} charges={billing.ok ? billing.body.charges : []} initialKey={randomUUID()} m={m} v={v} />
        </section>
        <section className="qp-card qp-danger" aria-labelledby="cancel">
          <h2 id="cancel">{m.cancel}</h2>
          <CancelForm
            userId={userId}
            live={billing.ok && billing.body.stripeStatus !== null && billing.body.stripeStatus !== 'canceled'}
            initialKey={randomUUID()}
            m={m}
            v={v}
          />
        </section>
      </div>
    </>
  );
}
