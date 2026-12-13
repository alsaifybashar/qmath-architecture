import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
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
import type { Actor, ModuleDb } from '../../db.js';
import { z } from 'zod';
import { ULID, conversationCreateSchema } from '../domain/schemas.js';
import { emitFeedbackGiven } from '../events/producers.js';
import * as repo from '../repo/tutor-repo.js';
import type { ConversationRow } from '../repo/tutor-repo.js';
import { quotaView } from './quota.js';

const MODULE = 'tutor';

// tutor.yaml MessageFeedback. reasonCode travels on tutor.feedback.given, whose `code` primitive (no whitespace, so no
// free text) is stricter than the API's maxLength 64.
const feedbackSchema = z.strictObject({
  rating: z.enum(['helpful', 'not_helpful']),
  reasonCode: z.string().regex(/^[A-Za-z][A-Za-z0-9_.:+-]{0,63}$/).optional(),
});
const HEADERS = { 'cache-control': 'no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface TutorApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => Date;
}

export type TutorHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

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
      // Exam locks are not student-readable; every system query filters on uid.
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

  const giveFeedback: TutorHandler<{ messageId: string }> = async (request, ctx, { messageId }) => {
    const c = await caller(request);
    requireId(messageId);
    readIdempotencyKey(ctx.headers, false);
    const feedback = parse(feedbackSchema, await readBody(request));
    // Repeat feedback is idempotent per answer and rating: the key is derived, so a retry without a header or with a
    // new one still emits once. A changed rating is a new event, which analytics reads as the latest.
    // shortcut: the derived key lives as long as idempotency keys (24 h); store ratings in a table if analytics needs
    // one rating per answer for longer.
    const key = { scope: c.uid, key: `feedback:${messageId}:${feedback.rating}`, bodyHash: hashBody(feedback.rating) };
    return deps.idempotency(key, async () => {
      // The student reads the answer through RLS: someone else's message, or their own question, is 404.
      const contextId = await c.asStudent((tx) => answerContext(tx, c.uid, messageId));
      if (!contextId) throw problems.notFound();
      await c.asSystem((tx) =>
        emitFeedbackGiven(tx, { userId: c.uid, messageId, contextId, ...feedback }, { correlationId: ctx.correlationId }),
      );
      return { status: 204, headers: HEADERS };
    });
  };

  const getQuota: TutorHandler = async (request) => {
    const c = await caller(request);
    return { status: 200, body: await c.asSystem((tx) => quotaView(tx, c.uid)), headers: HEADERS };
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
    giveFeedback,
    getQuota,
    getHealth,
  };
}

export type TutorApi = ReturnType<typeof createTutorApi>;

/** The context of a tutor answer the student owns and can still see (within the 180-day retention). */
async function answerContext(tx: Sql, userId: string, messageId: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ context_id: string }>(
    `select c.context_id from tutor.messages m join tutor.conversations c using (conversation_id, user_id)
      where m.user_id = $1 and m.message_id = $2 and m.role = 'tutor' and m.expires_at > now() and c.context_id is not null`,
    [userId, messageId],
  );
  return rows[0]?.context_id;
}
