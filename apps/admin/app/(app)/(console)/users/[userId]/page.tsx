import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { GET as getBilling } from '../../../../api/admin/v1/users/[userId]/billing/route';
import { GET as getUser } from '../../../../api/admin/v1/users/[userId]/route';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import { userAction } from '../../../../../features/users/actions';
import { outcome, userMessages } from '../../../../../features/users/messages';
import '../../../../../features/ops/ops.css';

type UserOverview = AdminComponents['schemas']['UserOverview'];
type UserBilling = AdminComponents['schemas']['UserBilling'];
type Args = [{ params: Promise<{ userId: string }> }];

/** Viewing is audited by the route as `pii.view`; actions show the route's correlation ID as the audit reference. */
export default async function UserPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  const { admin } = await requireSection('users');
  const [{ userId }, q, m] = await Promise.all([params, searchParams, userMessages()]);
  const path = `/users/${encodeURIComponent(userId)}`;
  const args = { params: Promise.resolve({ userId }) };
  // The billing route is admin-finance: a support admin gets 403 and sees no billing section.
  const [user, billing] = await Promise.all([
    callAdmin<UserOverview, Args>(getUser, path, {}, args),
    callAdmin<UserBilling, Args>(getBilling, `${path}/billing`, {}, args),
  ]);
  const action = (name: string, label: string, reason: 'required' | 'optional' | 'none') => (
    <form action={userAction} className="qo-form">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="action" value={name} />
      {reason !== 'none' && (
        <label>
          {reason === 'required' ? m.reason : m.reasonOptional}
          <input name="reason" maxLength={500} required={reason === 'required'} />
        </label>
      )}
      <button type="submit">{label}</button>
    </form>
  );
  return (
    <>
      <p>
        <Link href="/users">{m.back}</Link>
      </p>
      <h1>
        {m.user} <code>{userId}</code>
      </h1>
      <Notice notice={outcome(m, q)} />
      {q.ref !== undefined && (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      {!user.ok ? (
        <p role="alert" className="qo-error">
          {m.errors[user.code] ?? m.loadFailed}
        </p>
      ) : (
        <>
          <dl>
            <dt>{m.status}</dt>
            <dd>{user.body.status}</dd>
            <dt>{m.tier}</dt>
            <dd>{user.body.tier}</dd>
            <dt>{m.locale}</dt>
            <dd>{user.body.locale}</dd>
            <dt>{m.createdAt}</dt>
            <dd>{user.body.createdAt}</dd>
            {user.body.lastActiveAt !== undefined && (
              <>
                <dt>{m.lastActiveAt}</dt>
                <dd>{user.body.lastActiveAt}</dd>
              </>
            )}
            {user.body.flags !== undefined && user.body.flags.length > 0 && (
              <>
                <dt>{m.flags}</dt>
                <dd>{user.body.flags.join(', ')}</dd>
              </>
            )}
          </dl>
          {user.body.status === 'active' && action('suspend', m.suspend, 'required')}
          {user.body.status === 'suspended' && action('reinstate', m.reinstate, 'optional')}
          {user.body.status !== 'deleted' && action('export', m.exportData, 'none')}
        </>
      )}
      {billing.ok ? (
        <section aria-labelledby="billing">
          <h2 id="billing">{m.billing}</h2>
          <dl>
            <dt>{m.tier}</dt>
            <dd>{billing.body.subscription.tier}</dd>
            <dt>{m.source}</dt>
            <dd>{billing.body.source}</dd>
            <dt>{m.stripeStatus}</dt>
            <dd>{billing.body.stripeStatus ?? '-'}</dd>
            <dt>{m.complimentaryUntil}</dt>
            <dd>{billing.body.subscription.complimentaryUntil ?? '-'}</dd>
          </dl>
          {billing.body.subscription.complimentaryUntil !== undefined &&
            admin.groups.includes('admin-super') &&
            action('complimentary/revoke', m.revokeComplimentary, 'required')}
        </section>
      ) : (
        billing.code !== 'FORBIDDEN' && (
          <p role="alert" className="qo-error">
            {m.billingFailed}
          </p>
        )
      )}
    </>
  );
}
