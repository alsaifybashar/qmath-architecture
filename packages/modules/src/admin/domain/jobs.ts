import { problems } from '@qmath/server';
import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';

export type Job = AdminComponents['schemas']['Job'];
export type JobKind = Job['kind'];
export type JobStatus = Job['status'];
export type StoredJobStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface JobRow {
  job_id: string;
  kind: string;
  status: StoredJobStatus;
  requested_by: string;
  result: Record<string, unknown> | null;
  error_code: string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
}

/** The group that owns each kind of long operation (api.md §4.11); `admin-super` satisfies every group. */
export const JOB_GROUP: Record<JobKind, AdminGroup> = {
  publish: 'cms-reviewer',
  replay: 'admin-super',
  redrive: 'admin-super',
  export: 'admin-support',
};

const STATUS: Record<StoredJobStatus, JobStatus> = {
  PENDING: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
};

function isJobKind(kind: string): kind is JobKind {
  return Object.hasOwn(JOB_GROUP, kind);
}

const iso = (value: Date | string): string => new Date(value).toISOString();

/** Maps a stored job to the contract shape, or `403` when the caller is not in the job's group. */
export function toJob(row: JobRow, admin: AdminIdentity): Job {
  // A kind outside the contract is a data bug: never guess who may see it.
  if (!isJobKind(row.kind)) throw problems.internal();
  if (!hasAdminGroup(admin, [JOB_GROUP[row.kind]])) throw problems.forbidden();
  return {
    jobId: row.job_id,
    kind: row.kind,
    status: STATUS[row.status],
    ...(row.started_at === null ? {} : { startedAt: iso(row.started_at) }),
    ...(row.finished_at === null ? {} : { finishedAt: iso(row.finished_at) }),
    ...(row.result === null ? {} : { result: row.result }),
    ...(row.error_code === null ? {} : { error: row.error_code }),
  };
}
