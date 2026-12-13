import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import type { Sql } from '@qmath/events';
import { checkMaintenance, hashBody, parseJsonBody, problems, readBody, readIdempotencyKey, ulid } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import {
  ULID,
  currentStreak,
  habitCalendar,
  itemCreateSchema,
  itemQuerySchema,
  itemUpdateSchema,
  scheduleReminders,
  stockholmDate,
} from '../domain/planner.js';
import * as ical from '../ical/index.js';
import * as repo from '../repo/planner-repo.js';
import type { ItemRow } from '../repo/planner-repo.js';

const MODULE = 'planner';
const HEADERS = { 'cache-control': 'private, no-store' };
const CALENDAR_DAYS = 91;

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface PlannerApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type PlannerHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

const iso = (value: Date | string) => new Date(value).toISOString();

const toItem = (r: ItemRow) => ({
  itemId: r.item_id,
  type: r.type,
  title: r.title,
  dueAt: iso(r.due_at),
  ...(r.course_id ? { courseId: r.course_id } : {}),
  reminders: r.reminders,
  completed: r.completed_at !== null,
  ...(r.completed_at ? { completedAt: iso(r.completed_at) } : {}),
});

/** Student route handlers for /api/planner/v1 (api.md §4.7). */
export function createPlannerApi(deps: PlannerApiDeps) {
  const now = deps.now ?? Date.now;

  async function caller(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    const student = studentFromClaims(claims);
    return {
      uid: student.qmathUserId,
      tenant: student.tenant,
      run: <T>(fn: (tx: Sql) => Promise<T>) => deps.db.run({ kind: 'student', claims }, fn),
    };
  }
  type Caller = Awaited<ReturnType<typeof caller>>;

  function idempotent(c: Caller, ctx: ApiContext, raw: string, fn: () => Promise<HttpResult>): Promise<HttpResult> {
    const key = readIdempotencyKey(ctx.headers, false);
    return key === undefined ? fn() : deps.idempotency({ scope: c.uid, key, bodyHash: hashBody(raw) }, fn);
  }

  async function reload(c: Caller, tx: Sql, itemId: string): Promise<ItemRow> {
    const row = await repo.item(tx, c.uid, itemId);
    if (!row) throw problems.notFound();
    return row;
  }

  const ok = (status: number, body?: unknown): HttpResult => ({ status, ...(body === undefined ? {} : { body }), headers: HEADERS });

  const listItems: PlannerHandler = async (request) => {
    const c = await caller(request);
    const filter = parse(itemQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
    const rows = await c.run((tx) => repo.listItems(tx, c.uid, filter));
    return ok(200, { items: rows.map(toItem) });
  };

  const createItem: PlannerHandler = async (request, ctx) => {
    const c = await caller(request);
    const raw = await readBody(request);
    const input = parse(itemCreateSchema, parseJsonBody(raw));
    return idempotent(c, ctx, raw, async () => {
      const itemId = ulid(now());
      const row = await c.run(async (tx) => {
        await repo.insertItem(tx, { ...input, itemId, userId: c.uid, tenantId: c.tenant });
        await repo.replaceReminders(tx, { userId: c.uid, tenantId: c.tenant, itemId }, scheduleReminders(input.dueAt, input.reminders, now()));
        return reload(c, tx, itemId);
      });
      return ok(201, toItem(row));
    });
  };

  const updateItem: PlannerHandler<{ itemId: string }> = async (request, ctx, { itemId }) => {
    const c = await caller(request);
    if (!ULID.test(itemId)) throw problems.notFound();
    const raw = await readBody(request);
    const update = parse(itemUpdateSchema, parseJsonBody(raw));
    return idempotent(c, ctx, raw, async () => {
      const row = await c.run(async (tx) => {
        const updated = await repo.updateItem(tx, c.uid, itemId, update);
        if (!updated) throw problems.notFound();
        // A new due time or reminder list reschedules every reminder of the item.
        if (update.dueAt !== undefined || update.reminders !== undefined) {
          const reminders = update.reminders ?? (await repo.reminderOffsets(tx, c.uid, itemId));
          const ids = { userId: c.uid, tenantId: updated.tenant_id, itemId };
          await repo.replaceReminders(tx, ids, scheduleReminders(iso(updated.due_at), reminders, now()));
        }
        return reload(c, tx, itemId);
      });
      return ok(200, toItem(row));
    });
  };

  const deleteItem: PlannerHandler<{ itemId: string }> = async (request, _ctx, { itemId }) => {
    const c = await caller(request);
    if (!ULID.test(itemId) || !(await c.run((tx) => repo.deleteItem(tx, c.uid, itemId)))) throw problems.notFound();
    return ok(204);
  };

  const completeItem: PlannerHandler<{ itemId: string }> = async (request, ctx, { itemId }) => {
    const c = await caller(request);
    if (!ULID.test(itemId)) throw problems.notFound();
    return idempotent(c, ctx, '', async () => {
      const row = await c.run(async (tx) => {
        if (!(await repo.completeItem(tx, c.uid, itemId, ctx.correlationId))) throw problems.notFound();
        return reload(c, tx, itemId);
      });
      return ok(200, toItem(row));
    });
  };

  const getHabits: PlannerHandler = async (request) => {
    const c = await caller(request);
    const today = stockholmDate(now());
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - (CALENDAR_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
    const { days, streak } = await c.run(async (tx) => ({ days: await repo.habitDays(tx, c.uid, since), streak: await repo.streak(tx, c.uid) }));
    return ok(200, {
      days: habitCalendar(new Set(days), today, CALENDAR_DAYS),
      currentStreak: currentStreak(streak, today),
      longestStreak: streak?.longest_days ?? 0,
    });
  };

  const getIcalFeed: PlannerHandler = async (request) => {
    const c = await caller(request);
    return ok(200, await c.run((tx) => ical.feedState(tx, c.uid)));
  };

  // Idempotency-Key is not honoured here: a stored replay would keep the bearer URL in planner.idempotency_keys. A
  // retried POST rotates again, which only revokes the URL the client never saw.
  const createIcalFeed: PlannerHandler = async (request) => {
    const c = await caller(request);
    const token = await c.run((tx) => ical.rotateFeed(tx, { userId: c.uid, tenantId: c.tenant }, now()));
    return ok(201, { url: `${new URL(request.url).origin}/api/planner/v1/ical/${token}.ics` });
  };

  const revokeIcalFeed: PlannerHandler = async (request) => {
    const c = await caller(request);
    await c.run((tx) => ical.revokeFeed(tx, c.uid));
    return ok(204);
  };

  /**
   * Public: the token in the path is the credential (api.md §4.7). Unknown, revoked and malformed tokens all answer the
   * same 404. The path is redacted from logs and Sentry by @qmath/server; this handler never logs the token.
   */
  const getIcalCalendar: PlannerHandler<{ file: string }> = async (request, _ctx, { file }) => {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const token = file.endsWith('.ics') ? file.slice(0, -4) : '';
    const items = await deps.db.run({ kind: 'system' }, async (tx) => {
      const owner = await ical.feedOwner(tx, token);
      return owner === undefined ? undefined : ical.feedItems(tx, owner);
    });
    if (items === undefined) throw problems.notFound();
    return {
      status: 200,
      body: ical.renderCalendar(items, now()),
      headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': ical.ICAL_CACHE_CONTROL, 'referrer-policy': 'no-referrer' },
    };
  };

  const getHealth: PlannerHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run({ kind: 'system' }, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return ok(200, { status: 'ok', module: MODULE, version: deps.version });
  };

  return { listItems, createItem, updateItem, deleteItem, completeItem, getHabits, getIcalFeed, createIcalFeed, revokeIcalFeed, getIcalCalendar, getHealth };
}

export type PlannerApi = ReturnType<typeof createPlannerApi>;
