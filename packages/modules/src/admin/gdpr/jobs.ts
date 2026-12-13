import type { Sql } from '@qmath/events';

/**
 * A job whose work another module accepted synchronously (a GDPR export, an erasure re-drive): written SUCCEEDED with
 * the downstream ID in `result`, so `GET /v1/jobs/{jobId}` answers. Runs under the admin's token: `requested_by` must
 * be their own `qm:uid` (RLS `jobs_own_insert`). IDs only in `params` and `result`.
 */
export async function recordAcceptedJob(
  tx: Sql,
  input: { jobId: string; kind: 'export' | 'redrive'; adminId: string; requestId: string; params: Record<string, string>; result: Record<string, string> },
): Promise<void> {
  await tx.query(
    `insert into admin.jobs (job_id, kind, status, requested_by, request_id, params, result, started_at, finished_at)
     values ($1, $2, 'SUCCEEDED', $3, $4, $5, $6, now(), now())`,
    [input.jobId, input.kind, input.adminId, input.requestId, JSON.stringify(input.params), JSON.stringify(input.result)],
  );
}
