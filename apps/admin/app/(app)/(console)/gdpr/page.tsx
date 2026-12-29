import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import Link from 'next/link';
import { GET as listRequests } from '../../../api/admin/v1/gdpr/requests/route';
import { PageHeader, StatusBadge } from '../../../../components/ui/ui';
import { sortRequests, stateOf } from '../../../../features/gdpr/deadline';
import { gdprViewMessages } from '../../../../features/gdpr/gdpr-view-messages';
import { gdprMessages, outcome } from '../../../../features/gdpr/messages';
import { NewRequestForm, RequestCard, RequestTable } from '../../../../features/gdpr/views';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { Notice } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';
import '../../../../features/people.css';

type GdprRequestPage = AdminComponents['schemas']['GdprRequestPage'];

/** admin-support requests and cancels; only admin-super approves and re-sends. Every route checks again. */
export default async function GdprPage({ searchParams }: { searchParams: Promise<{ cursor?: string; done?: string; error?: string; ref?: string }> }) {
  const { admin, title } = await requireSection('gdpr');
  const q = await searchParams;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const [m, v, list] = await Promise.all([
    gdprMessages(),
    gdprViewMessages(),
    callAdmin<GdprRequestPage, []>(listRequests, `/gdpr/requests${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`),
  ]);
  const canApprove = hasAdminGroup({ adminId: admin.adminId, groups: [...admin.groups] }, ['admin-super']);
  const now = Date.now();
  const rows = list.ok ? sortRequests(list.body.items, now).map((r) => ({ r, state: stateOf(r, now) })) : [];
  const late = rows.filter((x) => x.state === 'overdue').length;
  return (
    <>
      <PageHeader title={title} meta={m.codeHint} />
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      <NewRequestForm m={m} v={v} />
      <h2>{m.requests}</h2>
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : rows.length === 0 ? (
        <p className="qp-empty">{v.empty}</p>
      ) : (
        <>
          {late > 0 && (
            <p role="alert" className="qp-notice qp-notice-bad">
              <StatusBadge tone="bad">{v.overdueAlert.replace('{n}', String(late))}</StatusBadge>
            </p>
          )}
          <RequestTable rows={rows} m={m} v={v} />
          <p className="qa-muted">{v.deadlineNote}</p>
          <h2>{v.details}</h2>
          {rows.map(({ r }) => (
            <RequestCard key={r.requestId} r={r} m={m} v={v} canApprove={canApprove} />
          ))}
        </>
      )}
      <p>
        {cursor === undefined ? null : <Link href="/gdpr">{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`/gdpr?cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link> : null}
      </p>
    </>
  );
}
