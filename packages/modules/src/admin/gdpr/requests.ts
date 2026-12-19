import type { Sql } from '@qmath/events';
import { problems } from '@qmath/server';

export interface ErasureRequestRow {
  request_id: string;
  user_id: string;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'CANCELLED';
  requested_by: string;
  created_at: Date;
}

const COLUMNS = 'request_id, user_id, status, requested_by, created_at';

/** Records a pending two-person erasure. 409 while one is already pending for the user (unique index). */
export async function insertErasureRequest(tx: Sql, input: { requestId: string; userId: string; requestedBy: string }): Promise<ErasureRequestRow> {
  try {
    const { rows } = await tx.query<ErasureRequestRow>(
      `insert into admin.erasure_requests (request_id, user_id, requested_by) values ($1, $2, $3) returning ${COLUMNS}`,
      [input.requestId, input.userId, input.requestedBy],
    );
    return rows[0] as ErasureRequestRow;
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw problems.conflict({ detail: 'An erasure request is already pending for this user.' });
    throw error;
  }
}

export async function lockErasureRequest(tx: Sql, requestId: string): Promise<ErasureRequestRow | undefined> {
  const { rows } = await tx.query<ErasureRequestRow>(`select ${COLUMNS} from admin.erasure_requests where request_id = $1 for update`, [requestId]);
  return rows[0];
}

/** ADR-0048, on the database clock: one active admin, and the request is at least 24 hours old. */
export async function maySelfApprove(tx: Sql, requestId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>('select admin.may_self_approve(created_at) as ok from admin.erasure_requests where request_id = $1', [requestId]);
  return rows[0]?.ok === true;
}

/** Approval by a second admin, or by the requester under ADR-0048: the table and its policy refuse anything else. */
export async function decideErasureRequest(tx: Sql, requestId: string, to: 'APPROVED' | 'CANCELLED', adminId: string): Promise<void> {
  await tx.query(
    `update admin.erasure_requests set status = $2, approved_by = case when $2 = 'APPROVED' then $3 end, decided_at = now(), updated_at = now()
      where request_id = $1 and status = 'PENDING_APPROVAL'`,
    [requestId, to, adminId],
  );
}

export async function listPendingErasureRequests(tx: Sql, before: string | undefined, limit: number): Promise<ErasureRequestRow[]> {
  const { rows } = await tx.query<ErasureRequestRow>(
    `select ${COLUMNS} from admin.erasure_requests
      where status = 'PENDING_APPROVAL' and ($1::text is null or request_id < $1) order by request_id desc limit $2`,
    [before ?? null, limit],
  );
  return rows;
}
