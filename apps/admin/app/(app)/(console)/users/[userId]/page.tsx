import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { GET as getBilling } from '../../../../api/admin/v1/users/[userId]/billing/route';
import { GET as getUser } from '../../../../api/admin/v1/users/[userId]/route';
import { PageHeader, StatusBadge } from '../../../../../components/ui/ui';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import { outcome, userMessages } from '../../../../../features/users/messages';
import { peopleMessages } from '../../../../../features/users/people-messages';
import { accountTone, word } from '../../../../../features/users/state';
import { ActionForm, Card, Facts } from '../../../../../features/users/views';
import '../../../../../features/ops/ops.css';
import '../../../../../features/people.css';

type UserOverview = AdminComponents['schemas']['UserOverview'];
type UserBilling = AdminComponents['schemas']['UserBilling'];
type Args = [{ params: Promise<{ userId: string }> }];

const day = (iso: string | null | undefined) => (iso ? <time dateTime={iso}>{iso.slice(0, 10)}</time> : '-');

/** Viewing is audited by the route as `pii.view`; actions show the route's correlation ID as the audit reference. */
export default async function UserPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  const { admin } = await requireSection('users');
  const [{ userId }, q, m, v] = await Promise.all([params, searchParams, userMessages(), peopleMessages()]);
  const path = `/users/${encodeURIComponent(userId)}`;
  const args = { params: Promise.resolve({ userId }) };
  // The billing route is admin-finance: a support admin gets 403 and sees no billing section.
  const [user, billing] = await Promise.all([
    callAdmin<UserOverview, Args>(getUser, path, {}, args),
    callAdmin<UserBilling, Args>(getBilling, `${path}/billing`, {}, args),
  ]);
  const act = (name: string, label: string, reason: 'required' | 'optional' | 'none', why: string, tone?: 'primary' | 'danger') => (
    <ActionForm userId={userId} name={name} label={label} reason={reason} why={why} tone={tone} m={m} id={`why-${name.replace('/', '-')}`} />
  );
  const status = user.ok ? user.body.status : undefined;
  return (
    <>
      <p className="qp-back">
        <Link href="/users">{m.back}</Link>
      </p>
      <PageHeader title={m.user} meta={userId} />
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
        <div className="qp-grid">
          <Card id="u-account" title={v.accountCard}>
            <Facts
              rows={[
                [m.status, <StatusBadge key="s" tone={accountTone(user.body.status)}>{word(v.states, user.body.status)}</StatusBadge>],
                [m.tier, word(v.tiers, user.body.tier)],
                [m.locale, user.body.locale],
                [m.createdAt, day(user.body.createdAt)],
                ...(user.body.lastActiveAt === undefined ? [] : ([[m.lastActiveAt, day(user.body.lastActiveAt)]] as [string, React.ReactNode][])),
                [m.flags, user.body.flags !== undefined && user.body.flags.length > 0 ? user.body.flags.join(', ') : v.noFlags],
              ]}
            />
          </Card>
          <Card id="u-billing" title={v.billingCard}>
            {billing.ok ? (
              <>
                <Facts
                  rows={[
                    [m.tier, word(v.tiers, billing.body.subscription.tier)],
                    [m.source, word(v.sources, billing.body.source)],
                    [m.stripeStatus, billing.body.stripeStatus ?? '-'],
                    [m.complimentaryUntil, day(billing.body.subscription.complimentaryUntil)],
                  ]}
                />
                <p>
                  <Link href={`/users/${userId}/billing`}>{v.openBilling}</Link>
                </p>
                {billing.body.subscription.complimentaryUntil !== undefined && admin.groups.includes('admin-super') && (
                  <div className="qp-zone">
                    <h3>{v.sensitive}</h3>
                    {act('complimentary/revoke', m.revokeComplimentary, 'required', v.revokeWhy, 'danger')}
                  </div>
                )}
              </>
            ) : billing.code === 'FORBIDDEN' ? (
              <p className="qa-muted">{v.noBilling}</p>
            ) : (
              <p role="alert" className="qo-error">
                {m.billingFailed}
              </p>
            )}
          </Card>
          <Card id="u-gdpr" title={v.gdprCard}>
            <p className="qa-muted">{v.gdprText}</p>
            <p>
              <Link href="/gdpr">{v.openGdpr}</Link>
            </p>
          </Card>
          <Card id="u-access" title={v.accessCard}>
            {status !== 'deleted' && act('export', m.exportData, 'none', v.exportWhy, status === 'suspended' ? undefined : 'primary')}
            {status === 'suspended' && act('reinstate', m.reinstate, 'optional', v.reinstateWhy, 'primary')}
            {status === 'active' && (
              <div className="qp-zone">
                <h3>{v.sensitive}</h3>
                {act('suspend', m.suspend, 'required', v.suspendWhy, 'danger')}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
