import { requireRecentAuth, studentFromClaims, type Claims, type StudentIdentity, type TokenVerifier } from '@qmath/authz';
import {
  buildPage,
  checkMaintenance,
  hashBody,
  parsePageParams,
  problems,
  readBody,
  readIdempotencyKey,
  type HttpResult,
  type IdempotencyRunner,
  type MaintenanceChecker,
} from '@qmath/server';
import type { Sql } from '@qmath/events';
import type { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { consentUpdateSchema, erasureRequestSchema, profileUpdateSchema } from '../domain/schemas.js';
import * as repo from '../repo/profile-repo.js';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const EXPORT_URL_TTL_SEC = 15 * 60;

export interface ProfileApiDeps {
  db: ModuleDb;
  verify: TokenVerifier;
  /** The access token from `Authorization: Bearer` or the Supabase session cookie (api.md §2.1). */
  token: (request: Request) => Promise<string | undefined>;
  /** Asks Auth whether the account behind this access token has a verified second factor. */
  hasVerifiedFactor: (token: string) => Promise<boolean>;
  idempotency: IdempotencyRunner;
  maintenance: MaintenanceChecker;
  /** A 15-minute signed download URL for a READY export (Supabase Storage). */
  signExportUrl: (userId: string, exportRequestId: string, ttlSec: number) => Promise<string>;
  /** Git SHA for /health. */
  version: string;
  now?: () => Date;
}

interface Ctx {
  correlationId: string;
  headers: Record<string, string>;
}

interface Caller {
  claims: Claims;
  student: StudentIdentity;
  token: string;
}

function parse<S extends z.ZodType>(schema: S, raw: string): z.infer<S> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw problems.validationFailed([{ path: '', message: 'Request body is not valid JSON' }]);
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

/** Student route handlers for /api/profile/v1 (api.md §4.1). Each returns an HttpResult for `route()`. */
export function createProfileApi(deps: ProfileApiDeps) {
  const now = deps.now ?? (() => new Date());

  async function caller(request: Request): Promise<Caller> {
    const maintenance = await checkMaintenance(deps.maintenance, 'profile', request.method, new URL(request.url).pathname);
    if (maintenance) throw maintenance;
    const token = await deps.token(request);
    const claims = await deps.verify(token);
    return { claims, student: studentFromClaims(claims), token: token as string };
  }

  /** For account data and deletion: an account with a second factor must have used it in this session. */
  async function requireSecondStep(c: Caller): Promise<void> {
    if (c.claims['aal'] !== 'aal2' && (await deps.hasVerifiedFactor(c.token))) throw problems.stepUpRequired();
  }

  /** Creates the profile row on first use; a user whose erasure was finalised is no longer a user. */
  async function ensureUser(tx: Sql, c: Caller): Promise<void> {
    if (!(await repo.ensureUser(tx, c.student.qmathUserId, c.student.tenant))) throw problems.unauthenticated();
  }

  /** ExportStatus without downloadUrl. The gdpr-exports job marks an export EXPIRED within minutes; until then it is already. */
  function exportStatus(row: repo.DsrRow): Record<string, unknown> {
    const status = row.status === 'READY' && row.expires_at && row.expires_at <= now() ? 'EXPIRED' : row.status;
    const body: Record<string, unknown> = { exportRequestId: row.request_id, status, requestedAt: repo.iso(row.created_at) };
    if (row.expires_at) body['expiresAt'] = repo.iso(row.expires_at);
    return body;
  }

  const asStudent = <T>(c: Caller, fn: (tx: Sql) => Promise<T>) => deps.db.run({ kind: 'student', claims: c.claims }, fn);

  /** Optional Idempotency-Key on every mutating route (api.md §2.5), scoped to the caller. */
  function idempotent(c: Caller, ctx: Ctx, raw: string, fn: () => Promise<HttpResult>): Promise<HttpResult> {
    const key = readIdempotencyKey(ctx.headers, false);
    if (key === undefined) return fn();
    return deps.idempotency({ scope: c.student.qmathUserId, key, bodyHash: hashBody(raw) }, fn);
  }

  return {
    async getMe(request: Request): Promise<HttpResult> {
      const c = await caller(request);
      const uid = c.student.qmathUserId;
      const body = await asStudent(c, async (tx) => {
        await ensureUser(tx, c);
        return repo.readProfile(tx, uid);
      });
      return { status: 200, body };
    },

    async patchMe(request: Request, ctx: Ctx): Promise<HttpResult> {
      const c = await caller(request);
      const raw = await readBody(request);
      const update = parse(profileUpdateSchema, raw);
      const uid = c.student.qmathUserId;
      return idempotent(c, ctx, raw, async () => {
        const body = await asStudent(c, async (tx) => {
          await ensureUser(tx, c);
          await repo.updateProfile(tx, uid, update, ctx.correlationId);
          return repo.readProfile(tx, uid);
        });
        return { status: 200, body };
      });
    },

    async getConsent(request: Request): Promise<HttpResult> {
      const c = await caller(request);
      return { status: 200, body: await asStudent(c, (tx) => repo.readConsent(tx, c.student.qmathUserId)) };
    },

    async putConsent(request: Request, ctx: Ctx): Promise<HttpResult> {
      const c = await caller(request);
      const raw = await readBody(request);
      const consent = parse(consentUpdateSchema, raw);
      const { qmathUserId: uid, tenant } = c.student;
      return idempotent(c, ctx, raw, async () => {
        const body = await asStudent(c, async (tx) => {
          await ensureUser(tx, c);
          await repo.appendConsent(tx, uid, tenant, consent, ctx.correlationId);
          return repo.readConsent(tx, uid);
        });
        return { status: 200, body };
      });
    },

    async requestExport(request: Request, ctx: Ctx): Promise<HttpResult> {
      const c = await caller(request);
      requireRecentAuth(c.claims, { nowMs: now().getTime() });
      await requireSecondStep(c);
      const { qmathUserId: uid, tenant } = c.student;
      return idempotent(c, ctx, '', async () => {
        const id = await asStudent(c, async (tx) => {
          await ensureUser(tx, c);
          return repo.requestExport(tx, uid, tenant, ctx.correlationId);
        });
        if (id === undefined) throw problems.rateLimited(60, { message: { en: 'An export is already in progress.', sv: 'En export pågår redan.' } });
        return { status: 202, body: { exportRequestId: id } };
      });
    },

    async listExports(request: Request): Promise<HttpResult> {
      const c = await caller(request);
      const { cursor, limit } = parsePageParams(new URL(request.url).searchParams);
      const after = cursor?.['id'];
      if (after !== undefined && (typeof after !== 'string' || !ULID.test(after))) {
        throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
      }
      const rows = await asStudent(c, (tx) => repo.listExports(tx, c.student.qmathUserId, after, limit + 1));
      return { status: 200, body: buildPage(rows.map(exportStatus), limit, (item) => ({ id: String(item['exportRequestId']) })) };
    },

    async getExport(request: Request, exportRequestId: string): Promise<HttpResult> {
      const c = await caller(request);
      if (!ULID.test(exportRequestId)) throw problems.notFound();
      const row = await asStudent(c, (tx) => repo.findDsr(tx, 'export', exportRequestId));
      if (!row) throw problems.notFound();
      const body = exportStatus(row);
      if (body['status'] === 'READY') {
        await requireSecondStep(c);
        // A link never outlives the archive's 7-day window.
        const left = row.expires_at ? Math.ceil((row.expires_at.getTime() - now().getTime()) / 1000) : EXPORT_URL_TTL_SEC;
        body['downloadUrl'] = await deps.signExportUrl(c.student.qmathUserId, exportRequestId, Math.min(EXPORT_URL_TTL_SEC, left));
      }
      return { status: 200, body };
    },

    async deleteMe(request: Request, ctx: Ctx): Promise<HttpResult> {
      const c = await caller(request);
      requireRecentAuth(c.claims, { nowMs: now().getTime() });
      const raw = await readBody(request);
      parse(erasureRequestSchema, raw);
      const { qmathUserId: uid, tenant } = c.student;
      return idempotent(c, ctx, raw, async () => {
        // Inside: a deletion ends the sessions, and a repeated request must still get its stored answer.
        await requireSecondStep(c);
        const body = await asStudent(c, async (tx) => {
          await ensureUser(tx, c);
          return repo.requestErasure(tx, uid, tenant, ctx.correlationId, now());
        });
        return { status: 202, body };
      });
    },

    async getErasure(request: Request, erasureRequestId: string): Promise<HttpResult> {
      const c = await caller(request);
      if (!ULID.test(erasureRequestId)) throw problems.notFound();
      const row = await asStudent(c, (tx) => repo.findDsr(tx, 'erasure', erasureRequestId));
      if (!row?.execute_at) throw problems.notFound();
      return { status: 200, body: { erasureRequestId, status: row.status, executeAt: repo.iso(row.execute_at) } };
    },

    /** Public; checks Postgres and configuration only (api.md §2.7), never in maintenance. */
    async health(): Promise<HttpResult> {
      await deps.db.run({ kind: 'system' }, (tx) => tx.query('select 1'));
      return { status: 200, body: { status: 'ok', module: 'profile', version: deps.version } };
    },
  };
}

export type ProfileApi = ReturnType<typeof createProfileApi>;
