import { ADMIN_GROUPS } from '@qmath/authz';
import { problems } from '@qmath/server';
import type { HttpResult } from '@qmath/server';
import type { AdminHealth } from '../domain/health.js';
import { toJob } from '../domain/jobs.js';
import { toAdminMe } from '../domain/me.js';
import { assertNoQuery, parseAuditQuery, parseJobId } from '../domain/query.js';
import { queryAudit } from '../repo/audit.js';
import { getJob } from '../repo/jobs.js';
import type { WithAdmin } from './with-admin.js';

const ok = (body: unknown): HttpResult => ({ status: 200, body });
const searchOf = (request: Request): URLSearchParams => new URL(request.url).searchParams;

/** Next.js 15 passes dynamic segments as a promise. */
export interface JobRouteArgs {
  params: Promise<{ jobId: string }>;
}

/** The four routes of this foundation. Each is wrapped by `route()` from `@qmath/server/next` in the app. */
export function createAdminHandlers(withAdmin: WithAdmin, health: { get(): Promise<AdminHealth> }) {
  return {
    /** `GET /v1/me`: admin:any. */
    me: withAdmin({ groups: ADMIN_GROUPS, action: 'admin.me.view' }, (ctx) => {
      assertNoQuery(searchOf(ctx.request));
      return ok(toAdminMe(ctx.admin, ctx.claims));
    }),

    /** `GET /v1/jobs/{jobId}`: admin:any, narrowed to the job's own group by `toJob`. */
    job: withAdmin(
      {
        groups: ADMIN_GROUPS,
        action: 'job.view',
        target: async (_request, { params }: JobRouteArgs) => ({ type: 'job', id: parseJobId((await params).jobId) }),
      },
      async (ctx, { params }: JobRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const jobId = parseJobId((await params).jobId);
        const row = await ctx.run((tx) => getJob(tx, jobId));
        if (row === undefined) throw problems.notFound();
        return ok(toJob(row, ctx.admin));
      },
    ),

    /** `GET /v1/audit`: admin:auditor. The query is itself audited as `audit.query`. */
    audit: withAdmin({ groups: ['auditor'], action: 'audit.query' }, async (ctx) => {
      const { filter, page } = parseAuditQuery(searchOf(ctx.request));
      return ok(await ctx.run((tx) => queryAudit(tx, filter, page)));
    }),

    /** `GET /v1/health`: admin:admin-support. */
    health: withAdmin({ groups: ['admin-support'], action: 'health.view' }, async (ctx) => {
      assertNoQuery(searchOf(ctx.request));
      return ok(await health.get());
    }),
  };
}

