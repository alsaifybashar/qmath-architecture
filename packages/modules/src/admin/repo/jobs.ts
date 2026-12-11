import type { Sql } from '@qmath/events';
import type { JobRow } from '../domain/jobs.js';

const COLUMNS = 'job_id, kind, status, requested_by, result, error_code, started_at, finished_at';

/** Called with the requesting admin's token: `requested_by` must be their own `qm:uid` (RLS `jobs_own_insert`). */
export async function createJob(
  tx: Sql,
  input: { jobId: string; kind: string; requestedBy: string; requestId: string; params?: Record<string, unknown> },
): Promise<JobRow> {
  const { rows } = await tx.query<JobRow>(
    `insert into admin.jobs (job_id, kind, requested_by, request_id, params) values ($1, $2, $3, $4, $5) returning ${COLUMNS}`,
    [input.jobId, input.kind, input.requestedBy, input.requestId, JSON.stringify(input.params ?? {})],
  );
  return rows[0] as JobRow;
}

export async function getJob(tx: Sql, jobId: string): Promise<JobRow | undefined> {
  const { rows } = await tx.query<JobRow>(`select ${COLUMNS} from admin.jobs where job_id = $1`, [jobId]);
  return rows[0];
}

/** Each transition is conditional on the current status, so a late or repeated call changes nothing. Returns whether it applied. */
async function transition(tx: Sql, text: string, values: unknown[]): Promise<boolean> {
  const { rows } = await tx.query<{ job_id: string }>(text, values);
  return rows.length > 0;
}

export function markJobRunning(tx: Sql, jobId: string): Promise<boolean> {
  return transition(
    tx,
    `update admin.jobs set status = 'RUNNING', started_at = now(), updated_at = now()
     where job_id = $1 and status = 'PENDING' returning job_id`,
    [jobId],
  );
}

export function markJobSucceeded(tx: Sql, jobId: string, result: Record<string, unknown> = {}): Promise<boolean> {
  return transition(
    tx,
    `update admin.jobs set status = 'SUCCEEDED', result = $2, started_at = coalesce(started_at, now()), finished_at = now(), updated_at = now()
     where job_id = $1 and status in ('PENDING', 'RUNNING') returning job_id`,
    [jobId, JSON.stringify(result)],
  );
}

export function markJobFailed(tx: Sql, jobId: string, errorCode: string): Promise<boolean> {
  return transition(
    tx,
    `update admin.jobs set status = 'FAILED', error_code = $2, started_at = coalesce(started_at, now()), finished_at = now(), updated_at = now()
     where job_id = $1 and status in ('PENDING', 'RUNNING') returning job_id`,
    [jobId, errorCode],
  );
}
