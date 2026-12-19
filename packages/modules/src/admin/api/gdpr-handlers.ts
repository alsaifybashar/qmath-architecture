import { buildPage, parsePageParams, problems, readBody, ulid } from '@qmath/server';
import type { HttpResult } from '@qmath/server';
import type { ErasureTracker, ProfileAdminPort } from '../../profile/admin/index.js';
import { checkParams, assertNoQuery } from '../domain/query.js';
import { recordAcceptedJob } from '../gdpr/jobs.js';
import { decideErasureRequest, insertErasureRequest, listPendingErasureRequests, lockErasureRequest, maySelfApprove } from '../gdpr/requests.js';
import type { ErasureRequestRow } from '../gdpr/requests.js';
import { parseReason } from './user-handlers.js';
import type { UserRouteArgs } from './user-handlers.js';
import type { WithAdmin } from './with-admin.js';

/** Next.js 15 passes dynamic segments as a promise. */
export interface GdprRouteArgs {
  params: Promise<{ requestId: string }>;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const searchOf = (request: Request): URLSearchParams => new URL(request.url).searchParams;

async function requestIdOf(_request: Request, { params }: GdprRouteArgs) {
  const { requestId } = await params;
  if (!ULID.test(requestId)) throw problems.notFound();
  return { type: 'gdpr_request', id: requestId };
}

async function userIdOf(_request: Request, { params }: UserRouteArgs) {
  const { userId } = await params;
  if (!ULID.test(userId)) throw problems.notFound();
  return { type: 'user', id: userId };
}

/** The contract's GdprRequest: a pending approval exists only on the admin side, with no module status yet. */
const pending = (r: ErasureRequestRow, status: 'PENDING_APPROVAL' | 'CANCELLED' = 'PENDING_APPROVAL') => ({
  requestId: r.request_id,
  userId: r.user_id,
  kind: 'erasure',
  status,
  modules: [],
  requestedAt: r.created_at.toISOString(),
});
const fromTracker = (t: ErasureTracker) => ({ ...t, kind: 'erasure' });

/**
 * Two-person GDPR erasure (api.md §4.11, events.md §6.1, ADM-02f). DELETE records a pending request; a second
 * admin-super approves it, which opens profile's grace under the same request ID. Reasons stay in the audit log.
 */
export function createGdprHandlers(withAdmin: WithAdmin, users: ProfileAdminPort, newId: () => string = ulid) {
  return {
    /** `DELETE /v1/users/{userId}`: admin-support+stepup, `{reason}`. 202 {requestId, status: PENDING_APPROVAL}. */
    requestUserErasure: withAdmin(
      { groups: ['admin-support'], stepUp: true, action: 'gdpr.erasure.request', target: userIdOf },
      async (ctx, args: UserRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const { id: userId } = await userIdOf(ctx.request, args);
        const raw = await readBody(ctx.request);
        ctx.audit.reason = parseReason(raw, true) as string;
        return ctx.idempotent(
          `${userId}\n${raw}`,
          async () => {
            const user = await users.getUser(ctx.admin, userId);
            if (user.status === 'erasure_pending') throw problems.conflict({ detail: 'An erasure is already open for this user.' });
            const row = await ctx.run((tx) => insertErasureRequest(tx, { requestId: newId(), userId, requestedBy: ctx.admin.adminId }));
            // The request is recorded; the approval is a separate, separately audited action.
            ctx.audit.settled = true;
            return { status: 202, body: { requestId: row.request_id, status: 'PENDING_APPROVAL' } };
          },
          { required: false },
        );
      },
    ),

    /** `POST /v1/gdpr/requests/{requestId}/approve`: admin-super+stepup; a second admin, or the requester under ADR-0048. */
    approveGdprRequest: withAdmin(
      { groups: ['admin-super'], stepUp: true, action: 'gdpr.erasure.approve', target: requestIdOf },
      async (ctx, args: GdprRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const { id } = await requestIdOf(ctx.request, args);
        return ctx.idempotent(
          id,
          async () => {
            // The admin row stays locked while profile opens the grace, so two approvers cannot race; profile is
            // idempotent on the request ID, so a retry after a failed admin commit finishes the job.
            const tracker = await ctx.run(async (tx) => {
              const row = await lockErasureRequest(tx, id);
              if (!row) throw problems.notFound();
              if (row.status === 'CANCELLED') throw problems.conflict({ detail: 'This request was cancelled.' });
              if (row.requested_by === ctx.admin.adminId) {
                if (!(await maySelfApprove(tx, id))) {
                  throw problems.forbidden({ detail: 'A second admin must approve. While there is one admin, the requester may approve 24 hours after the request.' });
                }
                ctx.audit.reason = 'Self-approval: the only active admin, 24 hours after the request (ADR-0048)';
              }
              const t = await users.approveErasure(ctx.admin, id, row.user_id, { correlationId: ctx.correlationId });
              await decideErasureRequest(tx, id, 'APPROVED', ctx.admin.adminId);
              return t;
            });
            return { status: 200, body: fromTracker(tracker) };
          },
          { required: false },
        );
      },
    ),

    /** `POST /v1/gdpr/requests/{requestId}/cancel`: admin-support+stepup. A pending approval or an erasure in grace. */
    cancelGdprRequest: withAdmin(
      { groups: ['admin-support'], stepUp: true, action: 'gdpr.erasure.cancel', target: requestIdOf },
      async (ctx, args: GdprRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const { id } = await requestIdOf(ctx.request, args);
        return ctx.idempotent(
          id,
          async () => {
            const cancelled = await ctx.run(async (tx) => {
              const row = await lockErasureRequest(tx, id);
              if (row?.status === 'CANCELLED') return pending(row, 'CANCELLED');
              if (row?.status !== 'PENDING_APPROVAL') return undefined;
              await decideErasureRequest(tx, id, 'CANCELLED', ctx.admin.adminId);
              return pending(row, 'CANCELLED');
            });
            return { status: 200, body: cancelled ?? fromTracker(await users.cancelErasure(ctx.admin, id, { correlationId: ctx.correlationId })) };
          },
          { required: false },
        );
      },
    ),

    /** `GET /v1/gdpr/requests`: admin-support. Pending approvals and profile's erasure trackers, newest first. */
    listGdprRequests: withAdmin({ groups: ['admin-support'], action: 'gdpr.request.list' }, async (ctx) => {
      const params = searchOf(ctx.request);
      const issues: { path: string; message: string }[] = [];
      checkParams(params, ['cursor', 'limit'], issues);
      if (issues.length > 0) throw problems.validationFailed(issues);
      const { cursor, limit } = parsePageParams(params);
      const before = typeof cursor?.['r'] === 'string' && ULID.test(cursor['r']) ? cursor['r'] : undefined;
      if (cursor !== undefined && before === undefined) throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
      const [waiting, trackers] = await Promise.all([
        ctx.run((tx) => listPendingErasureRequests(tx, before, limit + 1)),
        users.listErasures(ctx.admin, before, limit + 1),
      ]);
      const merged = [...waiting.map((r) => pending(r)), ...trackers.map(fromTracker)].sort((a, b) => (a.requestId < b.requestId ? 1 : -1));
      return { status: 200, body: buildPage(merged.slice(0, limit + 1), limit, (r) => ({ r: r.requestId })) } satisfies HttpResult;
    }),

    /** `POST /v1/gdpr/requests/{requestId}/redrive`: admin-super. Re-emits user.deleted; 202 {jobId}. */
    redriveGdprRequest: withAdmin(
      { groups: ['admin-super'], action: 'gdpr.erasure.redrive', target: requestIdOf },
      async (ctx, args: GdprRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const { id } = await requestIdOf(ctx.request, args);
        return ctx.idempotent(
          id,
          async () => {
            await users.redriveErasure(ctx.admin, id, { correlationId: ctx.correlationId });
            const jobId = newId();
            await ctx.run((tx) =>
              recordAcceptedJob(tx, { jobId, kind: 'redrive', adminId: ctx.admin.adminId, requestId: ctx.requestId, params: { erasureRequestId: id }, result: { erasureRequestId: id } }),
            );
            ctx.audit.settled = true;
            return { status: 202, body: { jobId } };
          },
          { required: false },
        );
      },
    ),
  };
}
