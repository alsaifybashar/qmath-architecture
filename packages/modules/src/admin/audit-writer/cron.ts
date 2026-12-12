import { bearerToken } from '@qmath/authz';
import { matchesSecret, problems } from '@qmath/server';
import type { HttpResult } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { exportAuditLog } from './export.js';
import type { AuditCopyStore } from './export.js';

/** Leaves room inside the route's 60 s `maxDuration` for the batch in flight (one read, a 10 s put, one mark). */
export const AUDIT_EXPORT_BUDGET_MS = 40_000;

export interface AuditExportCronDeps {
  db: ModuleDb;
  store: AuditCopyStore;
  /** `CRON_SECRET`; unset or empty refuses every call. */
  secret: () => string | undefined;
  now?: () => number;
}

/** The Vercel cron call for `audit-export` (README §7, 02:45 UTC): `Authorization: Bearer <CRON_SECRET>`, else 401. */
export function createAuditExportCron(deps: AuditExportCronDeps) {
  const now = deps.now ?? Date.now;
  return async function auditExport(request: Request): Promise<HttpResult> {
    if (!matchesSecret(bearerToken(request.headers.get('authorization')), { current: deps.secret() ?? '' })) {
      throw problems.unauthenticated();
    }
    const result = await exportAuditLog(deps.db, deps.store, { deadline: now() + AUDIT_EXPORT_BUDGET_MS, now });
    return { status: 200, body: result, headers: { 'cache-control': 'no-store' } };
  };
}
