import { parseJsonBody, parsePageParams, problems, readBody, ulid } from '@qmath/server';
import type { HttpResult, ValidationIssue } from '@qmath/server';
import type { ProfileAdminPort } from '../../profile/admin/index.js';
import { recordAcceptedJob } from '../gdpr/jobs.js';
import { assertNoQuery, checkParams } from '../domain/query.js';
import type { AdminContext, WithAdmin } from './with-admin.js';

/** Next.js 15 passes dynamic segments as a promise. */
export interface UserRouteArgs {
  params: Promise<{ userId: string }>;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const SEARCH_PARAMS = ['q', 'cursor', 'limit'];

const unavailable = (): never => {
  throw problems.dependencyUnavailable();
};

/** Until the app wires profile's admin port, every user-support route answers 503 DEPENDENCY_UNAVAILABLE. */
export const unavailableUserSupport: ProfileAdminPort = {
  searchUsers: unavailable,
  getUser: unavailable,
  suspendUser: unavailable,
  reinstateUser: unavailable,
  requestExport: unavailable,
  approveErasure: unavailable,
  cancelErasure: unavailable,
  listErasures: unavailable,
  redriveErasure: unavailable,
};

const ok = (body: unknown): HttpResult => ({ status: 200, body });
const searchOf = (request: Request): URLSearchParams => new URL(request.url).searchParams;

async function userIdOf(_request: Request, { params }: UserRouteArgs): Promise<{ type: string; id: string }> {
  const { userId } = await params;
  if (!ULID.test(userId)) throw problems.notFound();
  return { type: 'user', id: userId };
}

function parseSearch(params: URLSearchParams): string {
  const issues: ValidationIssue[] = [];
  checkParams(params, SEARCH_PARAMS, issues);
  const q = params.get('q') ?? '';
  if (q.length < 1 || q.length > 254) issues.push({ path: 'q', message: 'Must be 1 to 254 characters' });
  if (issues.length > 0) throw problems.validationFailed(issues);
  parsePageParams(params);
  return q;
}

/** `{reason}` (ReasonRequest). The reason goes to the audit row only, never into an event. */
export function parseReason(raw: string, required: boolean): string | undefined {
  if (raw.trim() === '' && !required) return undefined;
  const body = parseJsonBody(raw);
  const reason = (body as { reason?: unknown } | null)?.reason;
  const extra = body !== null && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).filter((k) => k !== 'reason') : [];
  if (typeof reason !== 'string' || reason.length < 1 || reason.length > 500 || extra.length > 0) {
    throw problems.validationFailed([{ path: 'reason', message: 'Must be a string of 1 to 500 characters, and the only field' }]);
  }
  return reason;
}

/** The user-support routes of api.md §4.11 (ADM-02c). Each calls profile's admin port, which checks the role again. */
export function createUserHandlers(withAdmin: WithAdmin, users: ProfileAdminPort, newId: () => string = ulid) {
  const moderate = (action: 'user.suspend' | 'user.reinstate', reasonRequired: boolean) =>
    withAdmin({ groups: ['admin-support'], stepUp: true, action, target: userIdOf }, async (ctx: AdminContext, args: UserRouteArgs) => {
      assertNoQuery(searchOf(ctx.request));
      const { id: userId } = await userIdOf(ctx.request, args);
      const raw = await readBody(ctx.request);
      const reason = parseReason(raw, reasonRequired);
      if (reason !== undefined) ctx.audit.reason = reason;
      return ctx.idempotent(
        `${userId}\n${raw}`,
        async () => {
          const call = action === 'user.suspend' ? users.suspendUser : users.reinstateUser;
          return ok(await call(ctx.admin, userId, { correlationId: ctx.correlationId }));
        },
        { required: false },
      );
    });

  return {
    /** `GET /v1/users?q=`: admin:admin-support. Exact match only (userId or email), so one page always holds every result. */
    searchUsers: withAdmin({ groups: ['admin-support'], action: 'account.search' }, async (ctx) => {
      const q = parseSearch(searchOf(ctx.request));
      return ok({ items: await users.searchUsers(ctx.admin, q), nextCursor: null });
    }),

    /** `GET /v1/users/{userId}`: admin:admin-support, audited as `pii.view`. */
    getUser: withAdmin({ groups: ['admin-support'], action: 'pii.view', target: userIdOf }, async (ctx, args: UserRouteArgs) => {
      assertNoQuery(searchOf(ctx.request));
      const { id } = await userIdOf(ctx.request, args);
      return ok(await users.getUser(ctx.admin, id));
    }),

    /** `POST /v1/users/{userId}/suspend`: admin:admin-support+stepup, `{reason}` required. */
    suspendUser: moderate('user.suspend', true),

    /** `POST /v1/users/{userId}/reinstate`: admin:admin-support+stepup, `{reason}` optional. */
    reinstateUser: moderate('user.reinstate', false),

    /** `POST /v1/users/{userId}/exports`: admin:admin-support+stepup. 202 {jobId, exportRequestId}. */
    exportUser: withAdmin(
      { groups: ['admin-support'], stepUp: true, action: 'user.export', target: userIdOf },
      async (ctx, args: UserRouteArgs) => {
        assertNoQuery(searchOf(ctx.request));
        const { id: userId } = await userIdOf(ctx.request, args);
        return ctx.idempotent(
          userId,
          async () => {
            const { exportRequestId } = await users.requestExport(ctx.admin, userId, { correlationId: ctx.correlationId });
            const jobId = newId();
            await ctx.run((tx) =>
              recordAcceptedJob(tx, { jobId, kind: 'export', adminId: ctx.admin.adminId, requestId: ctx.requestId, params: { userId }, result: { exportRequestId } }),
            );
            // The job is already SUCCEEDED, so nothing else will write the outcome.
            ctx.audit.settled = true;
            return { status: 202, body: { jobId, exportRequestId } };
          },
          { required: false },
        );
      },
    ),
  };
}
