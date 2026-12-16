import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import Link from 'next/link';
import { GET as listRequests } from '../../../api/admin/v1/gdpr/requests/route';
import { gdprMessages, outcome } from '../../../../features/gdpr/messages';
import { NewRequestForm, RequestCard } from '../../../../features/gdpr/views';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { Notice } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type GdprRequestPage = AdminComponents['schemas']['GdprRequestPage'];

/** admin-support requests and cancels; only admin-super approves and re-sends. Every route checks again. */
export default async function GdprPage({ searchParams }: { searchParams: Promise<{ cursor?: string; done?: string; error?: string; ref?: string }> }) {
  const { admin, title } = await requireSection('gdpr');
  const q = await searchParams;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const [m, list] = await Promise.all([
    gdprMessages(),
    callAdmin<GdprRequestPage, []>(listRequests, `/gdpr/requests${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`),
  ]);
  const canApprove = hasAdminGroup({ adminId: admin.adminId, groups: [...admin.groups] }, ['admin-super']);
  return (
    <>
      <h1>{title}</h1>
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      <p className="qa-muted">{m.codeHint}</p>
      <NewRequestForm m={m} />
      <h2>{m.requests}</h2>
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : list.body.items.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        list.body.items.map((r) => <RequestCard key={r.requestId} r={r} m={m} canApprove={canApprove} />)
      )}
      <p>
        {cursor === undefined ? null : <Link href="/gdpr">{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`/gdpr?cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link> : null}
      </p>
    </>
  );
}
