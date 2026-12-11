import type { Sql } from '@qmath/events';
import { buildPage } from '@qmath/server';
import type { Page } from '@qmath/server';
import type { AdminComponents } from '@qmath/contracts/api';
import type { AuditRowInput } from '../domain/audit.js';
import type { AuditFilter } from '../domain/query.js';

export type AuditRecord = AdminComponents['schemas']['AuditRecord'];

/**
 * Appends one audit row. `seq`, the hash chain, `ts`, and (for a token-bound transaction) roles, `aal` and `auth_time`
 * are set by the table's trigger; nothing is read back because only auditors may select (README §5.11).
 */
export async function insertAudit(tx: Sql, row: AuditRowInput): Promise<void> {
  await tx.query(
    `insert into admin.audit_log
       (audit_id, phase, request_id, actor_user_id, actor_roles, ip_truncated, aal, action, target_type, target_id, reason, result, diff,
        correlation_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      row.auditId,
      row.phase,
      row.requestId,
      row.actorUserId,
      [...row.actorRoles],
      row.ipTruncated,
      row.aal,
      row.action,
      row.target?.type ?? null,
      row.target?.id ?? null,
      row.reason ?? null,
      row.result ?? null,
      row.diff === undefined ? null : JSON.stringify(row.diff),
      row.correlationId,
    ],
  );
}

interface AuditDbRow {
  audit_id: string;
  seq: string | number;
  ts: Date | string;
  phase: 'intent' | 'outcome';
  request_id: string;
  correlation_id: string | null;
  actor_user_id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  result: 'SUCCESS' | 'FAILURE' | 'UNKNOWN' | null;
}

function toRecord(row: AuditDbRow): AuditRecord {
  return {
    auditId: row.audit_id,
    actor: row.actor_user_id,
    ...(row.target_id === null ? {} : { target: row.target_type === null ? row.target_id : `${row.target_type}:${row.target_id}` }),
    action: row.action,
    phase: row.phase,
    ...(row.result === null ? {} : { outcome: row.result }),
    correlationId: row.correlation_id ?? row.request_id,
    at: new Date(row.ts).toISOString(),
  };
}

/** Newest first, keyset on `seq`. RLS returns rows only to an `auditor` (or `admin-super`) token. */
export async function queryAudit(
  tx: Sql,
  filter: AuditFilter,
  page: { cursor: { seq: number } | undefined; limit: number },
): Promise<Page<AuditRecord>> {
  const { rows } = await tx.query<AuditDbRow>(
    `select audit_id, seq, ts, phase, request_id, correlation_id, actor_user_id, action, target_type, target_id, result
     from admin.audit_log
     where ($1::text is null or actor_user_id = $1)
       and ($2::text is null or target_type = $2)
       and ($3::text is null or target_id = $3)
       and ($4::text is null or action = $4)
       and ($5::timestamptz is null or ts >= $5)
       and ($6::timestamptz is null or ts <= $6)
       and ($7::bigint is null or seq < $7)
     order by seq desc
     limit $8`,
    [
      filter.actor ?? null,
      filter.targetType ?? null,
      filter.targetId ?? null,
      filter.action ?? null,
      filter.from ?? null,
      filter.to ?? null,
      page.cursor?.seq ?? null,
      page.limit + 1,
    ],
  );
  const built = buildPage(rows, page.limit, (row) => ({ seq: Number(row.seq) }));
  return { items: built.items.map(toRecord), nextCursor: built.nextCursor };
}
