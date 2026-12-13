import type { Sql } from '@qmath/events';

/**
 * The job behind `POST /v1/users/{userId}/exports` (202 {jobId, exportRequestId}). Profile owns the export itself
 * (`profile.dsr`); the job records that the request was accepted and points at it, so `GET /v1/jobs/{jobId}` answers.
 * Runs under the admin's token: `requested_by` must be their own `qm:uid` (RLS `jobs_own_insert`).
 */
export async function recordExportJob(
  tx: Sql,
  input: { jobId: string; adminId: string; requestId: string; userId: string; exportRequestId: string },
): Promise<void> {
  await tx.query(
    `insert into admin.jobs (job_id, kind, status, requested_by, request_id, params, result, started_at, finished_at)
     values ($1, 'user.export', 'SUCCEEDED', $2, $3, $4, $5, now(), now())`,
    [input.jobId, input.adminId, input.requestId, JSON.stringify({ userId: input.userId }), JSON.stringify({ exportRequestId: input.exportRequestId })],
  );
}
