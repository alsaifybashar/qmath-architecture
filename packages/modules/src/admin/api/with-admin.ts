import { authorizeAdmin, bearerToken, studentFromClaims } from '@qmath/authz';
import type { AdminGroup, AdminIdentity, Claims, TokenVerifier } from '@qmath/authz';
import type { Sql } from '@qmath/events';
import { hashBody, problems, readIdempotencyKey, ulid } from '@qmath/server';
import type { HttpResult, IdempotencyRunner } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { clientIp, truncateIp } from '../domain/audit.js';
import type { AuditResult, AuditRowInput, AuditTarget } from '../domain/audit.js';
import { findActiveAdminRoles } from '../repo/admins.js';
import { insertAudit } from '../repo/audit.js';

/** What `route()` from `@qmath/server/next` hands a handler. */
export interface RequestContext {
  correlationId: string;
  headers: Record<string, string>;
}

export interface WithAdminDeps {
  db: ModuleDb;
  verifyToken: TokenVerifier;
  /** The access token from the SSR session cookie, used when the request has no `Authorization: Bearer`. */
  sessionToken?: (request: Request) => Promise<string | undefined>;
  idempotency?: IdempotencyRunner;
  /** Keeps keys 30 d (`STRIPE_IDEMPOTENCY_TTL_SEC`) for routes that call Stripe (api.md §2.5). */
  stripeIdempotency?: IdempotencyRunner;
  /**
   * Origins of the admin app (for example `https://admin.qmath.example`). A state-changing request authenticated by the
   * session cookie must carry one of them in `Origin`; with none configured every such request is refused.
   */
  allowedOrigins?: readonly string[];
  now?: () => number;
  newId?: () => string;
  log?: (entry: Record<string, unknown>) => void;
}

export interface AdminRouteSpec<Args extends unknown[]> {
  /** Any listed group grants access; `admin-super` satisfies every group (api.md §2.1). */
  groups: readonly AdminGroup[];
  /** Needs a TOTP verification in the last 10 minutes. */
  stepUp?: boolean;
  /** Audit action name, for example `audit.query` or `pii.view`. */
  action: string;
  /** The entity the action is about, known before the action runs; opaque IDs only. */
  target?: (request: Request, ...args: Args) => AuditTarget | undefined | Promise<AuditTarget | undefined>;
}

export interface AdminContext {
  request: Request;
  correlationId: string;
  headers: Record<string, string>;
  /** Verified claims. Roles are not read from here: see `admin`. */
  claims: Claims;
  admin: AdminIdentity;
  /** Pairs the intent and outcome audit rows of this request. */
  requestId: string;
  /** Runs `fn` in a transaction under the admin's own token, so RLS applies as that admin. */
  run<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
  /**
   * Set before returning to record on the outcome row: a reason, and a config-only diff with PII hashed. A 202 leaves
   * the outcome to the job's completion handler unless `settled` says the work behind it has already finished.
   */
  audit: { reason?: string; diff?: Record<string, unknown>; settled?: boolean };
  /**
   * `Idempotency-Key` handling, scoped to this admin's `qm:uid`. The key is required unless `required: false`, which
   * runs `fn` directly when the header is absent (the contract lists the header on a route without making it mandatory).
   * `stripe: true` keeps the key 30 days instead of 24 hours.
   */
  idempotent(rawBody: string, fn: () => Promise<HttpResult>, options?: { required?: boolean; stripe?: boolean }): Promise<HttpResult>;
}

type Handled = HttpResult | Response;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function normalizeOrigin(value: string): string | undefined {
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? undefined : origin;
  } catch {
    return undefined;
  }
}

function defaultLog(entry: Record<string, unknown>): void {
  process.stderr.write(`${JSON.stringify({ level: 'error', ...entry })}\n`);
}

/** A SQLSTATE or Node error code, else the error class name. Never the message: it can hold the user or host. */
function errorCode(error: unknown): string {
  const outer = error as { code?: unknown; cause?: { code?: unknown } | null } | null | undefined;
  const code = outer?.code ?? outer?.cause?.code;
  if (typeof code === 'string' && /^\w{1,64}$/.test(code)) return code;
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Builds `withAdmin`, the wrapper every admin route uses (README §5.11): verify the token, load the caller's
 * `admin.admins` row, check `aal2`, role and step-up, write the intent audit row (fail closed with
 * `503 AUDIT_UNAVAILABLE`), run the action, then write the outcome row. A `202` leaves its outcome to the job's
 * completion handler; the 5-minute sweeper covers an outcome that is never written.
 */
export function createWithAdmin(deps: WithAdminDeps) {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? ulid;
  const log = deps.log ?? defaultLog;

  const allowedOrigins = new Set((deps.allowedOrigins ?? []).map(normalizeOrigin).filter((o): o is string => o !== undefined));

  async function authenticate(request: Request, headers: Record<string, string>): Promise<Claims> {
    const header = bearerToken(headers['authorization']);
    const claims = await deps.verifyToken(header ?? (await deps.sessionToken?.(request)));
    if (header === undefined && !SAFE_METHODS.has(request.method.toUpperCase())) {
      // CSRF: a browser attaches the session cookie to a cross-site request, a Bearer header it cannot add.
      const origin = headers['origin'] === undefined ? undefined : normalizeOrigin(headers['origin']);
      if (origin === undefined || !allowedOrigins.has(origin)) throw problems.forbidden({ detail: 'Origin is not allowed' });
    }
    return claims;
  }

  return function withAdmin<Args extends unknown[]>(
    spec: AdminRouteSpec<Args>,
    handler: (ctx: AdminContext, ...args: Args) => Handled | Promise<Handled>,
  ): (request: Request, context: RequestContext, ...args: Args) => Promise<Handled> {
    return async (request, { correlationId, headers }, ...args) => {
      const claims = await authenticate(request, headers);
      const { qmathUserId } = studentFromClaims(claims);
      const run = <T>(fn: (tx: Sql) => Promise<T>): Promise<T> => deps.db.run({ kind: 'student', claims }, fn);

      let roles: string[] | undefined;
      try {
        roles = await run((tx) => findActiveAdminRoles(tx, qmathUserId));
      } catch (cause) {
        log({ msg: 'admin lookup failed', errorCode: errorCode(cause), correlationId });
        throw problems.dependencyUnavailable({ cause });
      }
      const admin = authorizeAdmin(claims, roles, { groups: spec.groups, stepUp: spec.stepUp === true, nowMs: now() });

      const target = await spec.target?.(request, ...args);
      const requestId = newId();
      const base = {
        requestId,
        correlationId,
        actorUserId: admin.adminId,
        actorRoles: admin.groups,
        ipTruncated: truncateIp(clientIp(headers)),
        aal: 'aal2',
        action: spec.action,
        target,
      };
      const write = (row: Pick<AuditRowInput, 'phase' | 'result' | 'reason' | 'diff'>) =>
        run((tx) => insertAudit(tx, { ...base, ...row, auditId: newId() }));

      try {
        await write({ phase: 'intent', result: undefined, reason: undefined, diff: undefined });
      } catch (error) {
        log({ msg: 'audit intent failed', errorCode: errorCode(error), requestId, correlationId });
        throw problems.auditUnavailable();
      }

      const audit: AdminContext['audit'] = {};
      const outcome = async (result: AuditResult): Promise<void> => {
        try {
          await write({ phase: 'outcome', result, reason: audit.reason, diff: audit.diff });
        } catch (error) {
          // The action has run: report its result and leave the missing outcome to the sweeper, which writes UNKNOWN.
          log({ msg: 'audit outcome failed', errorCode: errorCode(error), requestId, correlationId });
        }
      };

      const ctx: AdminContext = {
        request,
        correlationId,
        headers,
        claims,
        admin,
        requestId,
        run,
        audit,
        idempotent: (rawBody, fn, options) => {
          const key = readIdempotencyKey(headers, options?.required ?? true);
          if (key === undefined) return fn();
          const runner = options?.stripe === true ? deps.stripeIdempotency : deps.idempotency;
          if (runner === undefined) throw new Error('idempotency runner is not configured');
          return runner({ scope: admin.adminId, key, bodyHash: hashBody(rawBody) }, fn);
        },
      };

      let result: Handled;
      try {
        result = await handler(ctx, ...args);
      } catch (error) {
        await outcome('FAILURE');
        throw error;
      }
      if (result.status !== 202 || audit.settled === true) await outcome(result.status >= 400 ? 'FAILURE' : 'SUCCESS');
      if (result instanceof Response) return result;
      return { ...result, headers: { 'cache-control': 'no-store', ...result.headers } };
    };
  };
}

export type WithAdmin = ReturnType<typeof createWithAdmin>;
