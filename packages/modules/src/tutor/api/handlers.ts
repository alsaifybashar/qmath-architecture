import { studentFromClaims } from '@qmath/authz';
import type { Claims, StudentIdentity, TokenVerifier } from '@qmath/authz';
import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { Sql } from '@qmath/events';
import {
  buildPage,
  checkMaintenance,
  hashBody,
  parseJsonBody,
  parsePageParams,
  problems,
  readBody,
  readIdempotencyKey,
  ulid,
} from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { z } from 'zod';
import type { Actor, ModuleDb } from '../../db.js';
import { quotaView, windowStarts } from '../domain/quota.js';
import { ULID, conversationCreateSchema, feedbackSchema, messageRequestSchema } from '../domain/schemas.js';
import type { MessageRequest } from '../domain/schemas.js';
import * as repo from '../repo/tutor-repo.js';
import type { ConversationRow } from '../repo/tutor-repo.js';

const MODULE = 'tutor';
const HEADERS = { 'cache-control': 'no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

/** What the streaming pipeline (TUT-04 quotas, TUT-05 stream) receives once the route has checked the caller. */
export interface AskInput {
  claims: Claims;
  student: StudentIdentity;
  conversationId: string;
  body: MessageRequest;
  correlationId: string;
  idempotencyKey: string | undefined;
  signal: AbortSignal;
}

export interface TutorApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** Answers a question as an SSE response (api.md §5). Absent until the stream is built: the route answers 503. */
  ask?: (input: AskInput) => Promise<Response>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => Date;
}

export type TutorHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult | Response>;

function parse<S extends z.ZodType>(schema: S, raw: string): z.infer<S> {
  const result = schema.safeParse(parseJsonBody(raw));
  if (!result.success) {
    throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

function requireId(value: string): void {
  if (!ULID.test(value)) throw problems.notFound();
}

const iso = (value: Date | string) => new Date(value).toISOString();

const toConversation = (r: ConversationRow) => ({
  conversationId: r.conversation_id,
  contextType: r.context_type,
  contextId: r.context_id,
  locale: r.locale,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** Student route handlers for /api/tutor/v1 (api.md §4.4). */
export function createTutorApi(deps: TutorApiDeps) {
  const now = deps.now ?? (() => new Date());

  async function caller(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now().getTime());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    const student = studentFromClaims(claims);
    const as = <T>(actor: Actor, fn: (tx: Sql) => Promise<T>) => deps.db.run(actor, fn);
    return {
      claims,
      student,
      uid: student.qmathUserId,
      asStudent: <T>(fn: (tx: Sql) => Promise<T>) => as({ kind: 'student', claims }, fn),
      // The module's own copies (exam locks, tier, pools) are not student-readable; every query filters on uid.
      asSystem: <T>(fn: (tx: Sql) => Promise<T>) => as({ kind: 'system' }, fn),
    };
  }
  type Caller = Awaited<ReturnType<typeof caller>>;

  function idempotent(c: Caller, ctx: ApiContext, raw: string, fn: () => Promise<HttpResult>): Promise<HttpResult> {
    const key = readIdempotencyKey(ctx.headers, false);
    return key === undefined ? fn() : deps.idempotency({ scope: c.uid, key, bodyHash: hashBody(raw) }, fn);
  }

  async function refuseInExam(c: Caller): Promise<void> {
    if (await c.asSystem((tx) => repo.examLocked(tx, c.uid))) throw problems.inExam();
  }

  const createConversation: TutorHandler = async (request, ctx) => {
    const c = await caller(request);
    const raw = await readBody(request);
    const input = parse(conversationCreateSchema, raw);
    return idempotent(c, ctx, raw, async () => {
      await refuseInExam(c);
      const row = await c.asStudent((tx) =>
        repo.insertConversation(tx, { ...input, conversationId: ulid(now().getTime()), userId: c.uid, tenantId: c.student.tenant }),
      );
      return { status: 201, body: toConversation(row), headers: HEADERS };
    });
  };

  const listConversations: TutorHandler = async (request) => {
    const c = await caller(request);
    const query = new URL(request.url).searchParams;
    const { cursor, limit } = parsePageParams(query);
    const contextId = query.get('contextId') ?? undefined;
    if (contextId !== undefined && !ULID.test(contextId)) {
      throw problems.validationFailed([{ path: 'contextId', message: 'must be a ULID' }]);
    }
    const before = cursor?.['id'];
    if (cursor && (typeof before !== 'string' || !ULID.test(before))) {
      throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
    }
    const rows = await c.asStudent((tx) => repo.listConversations(tx, c.uid, contextId, before as string | undefined, limit + 1));
    const page = buildPage(rows, limit, (r) => ({ id: r.conversation_id }));
    return { status: 200, body: { items: page.items.map(toConversation), nextCursor: page.nextCursor }, headers: HEADERS };
  };

  const getConversation: TutorHandler<{ conversationId: string }> = async (request, _ctx, { conversationId }) => {
    const c = await caller(request);
    requireId(conversationId);
    const body = await c.asStudent(async (tx) => {
      const row = await repo.conversation(tx, c.uid, conversationId);
      if (!row) throw problems.notFound();
      const messages = (await repo.messages(tx, c.uid, conversationId)).map((m) => ({
        messageId: m.message_id,
        role: m.role === 'student' ? 'user' : 'assistant',
        text: m.text_scrubbed,
        createdAt: iso(m.created_at),
      }));
      return { ...toConversation(row), messages };
    });
    return { status: 200, body, headers: HEADERS };
  };

  const deleteConversation: TutorHandler<{ conversationId: string }> = async (request, _ctx, { conversationId }) => {
    const c = await caller(request);
    requireId(conversationId);
    if (!(await c.asStudent((tx) => repo.deleteConversation(tx, c.uid, conversationId)))) throw problems.notFound();
    return { status: 204, headers: HEADERS };
  };

  const askTutor: TutorHandler<{ conversationId: string }> = async (request, ctx, { conversationId }) => {
    const c = await caller(request);
    requireId(conversationId);
    const body = parse(messageRequestSchema, await readBody(request));
    if (!(await c.asStudent((tx) => repo.conversation(tx, c.uid, conversationId)))) throw problems.notFound();
    await refuseInExam(c);
    if (!deps.ask) throw problems.tutorUnavailable();
    return deps.ask({
      claims: c.claims,
      student: c.student,
      conversationId,
      body,
      correlationId: ctx.correlationId,
      idempotencyKey: readIdempotencyKey(ctx.headers, false),
      signal: request.signal,
    });
  };

  const giveFeedback: TutorHandler<{ messageId: string }> = async (request, ctx, { messageId }) => {
    const c = await caller(request);
    requireId(messageId);
    const raw = await readBody(request);
    const feedback = parse(feedbackSchema, raw);
    return idempotent(c, ctx, raw, () =>
      c.asStudent(async (tx) => {
        const contextId = await repo.answerContext(tx, c.uid, messageId);
        if (!contextId) throw problems.notFound();
        const data = { userId: c.uid, messageId, contextId, ...feedback };
        await writeOutbox(tx, MODULE, buildEnvelope(MODULE, 'tutor.feedback.given', data, { correlationId: ctx.correlationId }));
        return { status: 204, headers: HEADERS };
      }),
    );
  };

  const getQuota: TutorHandler = async (request) => {
    const c = await caller(request);
    const at = now();
    const { day, month } = windowStarts(at);
    const used = await c.asStudent((tx) => repo.counters(tx, c.uid, day, month));
    const { tier, pools } = await c.asSystem((tx) => repo.tierAndPools(tx, c.uid, month));
    return { status: 200, body: quotaView(tier, used.day, used.month, pools, at), headers: HEADERS };
  };

  const getHealth: TutorHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run({ kind: 'system' }, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: HEADERS };
  };

  return {
    createConversation,
    listConversations,
    getConversation,
    deleteConversation,
    askTutor,
    giveFeedback,
    getQuota,
    getHealth,
  };
}

export type TutorApi = ReturnType<typeof createTutorApi>;
