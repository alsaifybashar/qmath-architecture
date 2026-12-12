import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { createTutorApi } from './handlers.js';
import type { ApiContext, TutorApiDeps, TutorHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const CONV = '01JF9A00000000000000000002';
const LESSON = '01JF9A00000000000000000003';
const MSG = '01JF9A00000000000000000004';
const NOW = new Date('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };
const convRow = {
  conversation_id: CONV,
  context_type: 'lesson',
  context_id: LESSON,
  locale: 'sv',
  created_at: new Date('2026-12-12T09:00:00.123456Z'),
  updated_at: '2026-12-12T09:00:00+00:00',
};

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; token?: string | undefined; ask?: TutorApiDeps['ask'] } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const deps: TutorApiDeps = {
    db,
    maintenance: new MaintenanceChecker({ module: 'tutor', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    ...(options.ask ? { ask: options.ask } : {}),
    configured: () => true,
    version: 'abc123',
    now: () => NOW,
  };
  return { api: createTutorApi(deps), calls };
}

async function call<P>(
  handler: TutorHandler<P>,
  params: P,
  init: { method?: string; path?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test${init.path ?? '/api/tutor/v1/x'}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
  });
  try {
    return { result: (await handler(request, ctx, params)) as HttpResult, error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string; status?: number } };
  }
}

const create = { contextType: 'exercise', contextId: LESSON, locale: 'sv' };

describe('POST /v1/conversations', () => {
  it('creates a conversation for the token user as the student actor', async () => {
    const { api, calls } = setup((text) => (text.includes('insert into tutor.conversations') ? [{ ...convRow, context_type: 'exercise' }] : undefined));
    const { result } = await call(api.createConversation, undefined, { method: 'POST', body: create });
    expect(result?.status).toBe(201);
    expect(contractErrors('Conversation', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ conversationId: CONV, contextType: 'exercise', createdAt: '2026-12-12T09:00:00.123Z' });
    const insert = calls.find((q) => q.text.includes('insert into tutor.conversations'));
    expect(insert?.actor).toEqual({ kind: 'student', claims });
    expect(insert?.values.slice(1)).toEqual([USER, 'b2c', 'exercise', LESSON, 'sv']);
    expect(calls.find((q) => q.text.includes('exam_locks'))?.values).toEqual([USER]);
  });

  it('answers 423 IN_EXAM during an active exam and creates nothing', async () => {
    const { api, calls } = setup((text) => (text.includes('exam_locks') ? [{}] : undefined));
    const { error } = await call(api.createConversation, undefined, { method: 'POST', body: create });
    expect(error?.code).toBe('IN_EXAM');
    expect(calls.some((q) => q.text.includes('insert'))).toBe(false);
  });

  it('rejects unknown fields and a missing token', async () => {
    const { api } = setup();
    expect((await call(api.createConversation, undefined, { method: 'POST', body: { ...create, userId: USER } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(api.createConversation, undefined, { method: 'POST', body: '{' })).error?.code).toBe('VALIDATION_FAILED');
    const anonymous = setup(() => [], { token: undefined });
    expect((await call(anonymous.api.createConversation, undefined, { method: 'POST', body: create })).error?.code).toBe('UNAUTHENTICATED');
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const { api, calls } = setup((text) => (text.includes('insert') ? [convRow] : undefined));
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await call(api.createConversation, undefined, { method: 'POST', headers, body: create });
    const again = await call(api.createConversation, undefined, { method: 'POST', headers, body: create });
    expect(again.result).toEqual(first.result);
    expect(calls.filter((q) => q.text.includes('insert')).length).toBe(1);
    const other = await call(api.createConversation, undefined, { method: 'POST', headers, body: { ...create, locale: 'en' } });
    expect(other.error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 503 MAINTENANCE before authenticating', async () => {
    const { api } = setup(() => [], { maintenance: true, token: undefined });
    const { error } = await call(api.createConversation, undefined, { method: 'POST', path: '/api/tutor/v1/conversations', body: create });
    expect(error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/conversations', () => {
  it('pages newest first on the conversation ULID', async () => {
    const rows = [convRow, { ...convRow, conversation_id: '01JF9A00000000000000000001' }, { ...convRow, conversation_id: '01JF9A00000000000000000000' }];
    const { api, calls } = setup(() => rows);
    const { result } = await call(api.listConversations, undefined, { path: `/api/tutor/v1/conversations?limit=2&contextId=${LESSON}` });
    const page = result?.body as { items: unknown[]; nextCursor: string };
    expect(contractErrors('ConversationPage', page)).toEqual([]);
    expect(page.items).toHaveLength(2);
    expect(calls[0]?.values).toEqual([USER, LESSON, null, 3]);
    await call(api.listConversations, undefined, { path: `/api/tutor/v1/conversations?cursor=${page.nextCursor}` });
    expect(calls[1]?.values).toEqual([USER, null, '01JF9A00000000000000000001', 21]);
  });

  it('rejects a malformed contextId or cursor', async () => {
    const { api } = setup();
    expect((await call(api.listConversations, undefined, { path: '/api/tutor/v1/conversations?contextId=x' })).error?.code).toBe('VALIDATION_FAILED');
    const forged = Buffer.from(JSON.stringify({ id: "' or 1=1" })).toString('base64url');
    expect((await call(api.listConversations, undefined, { path: `/api/tutor/v1/conversations?cursor=${forged}` })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET and DELETE /v1/conversations/{id}', () => {
  it('returns the conversation with its Q&A in contract roles', async () => {
    const { api } = setup((text) => {
      if (text.includes('from tutor.conversations')) return [convRow];
      if (text.includes('from tutor.messages')) {
        return [
          { message_id: MSG, role: 'student', text_scrubbed: 'Varför?', created_at: NOW },
          { message_id: CONV, role: 'tutor', text_scrubbed: '$2x$', created_at: NOW },
        ];
      }
      return undefined;
    });
    const { result } = await call(api.getConversation, { conversationId: CONV });
    expect(contractErrors('ConversationDetail', result?.body)).toEqual([]);
    expect((result?.body as { messages: { role: string }[] }).messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('answers 404 for another user\'s conversation and for a malformed id', async () => {
    const { api, calls } = setup();
    expect((await call(api.getConversation, { conversationId: CONV })).error?.code).toBe('NOT_FOUND');
    expect(calls[0]?.values).toEqual([USER, CONV]);
    expect((await call(api.deleteConversation, { conversationId: CONV })).error?.code).toBe('NOT_FOUND');
    expect((await call(api.getConversation, { conversationId: 'nope' })).error?.code).toBe('NOT_FOUND');
  });

  it('deletes the caller\'s conversation', async () => {
    const { api, calls } = setup(() => [{}]);
    const { result } = await call(api.deleteConversation, { conversationId: CONV }, { method: 'DELETE' });
    expect(result?.status).toBe(204);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER, CONV] });
  });
});

describe('POST /v1/conversations/{id}/messages', () => {
  const question = { question: 'Varför är derivatan av x^2 lika med 2x?', context: { contextType: 'lesson', contextId: LESSON, exerciseId: null }, locale: 'sv', mode: 'normal' };
  const owned: Responder = (text) => (text.includes('from tutor.conversations') ? [convRow] : undefined);

  it('hands a checked question to the stream with the token identity', async () => {
    const ask = vi.fn(async () => new Response('event: meta\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    const { api } = setup(owned, { ask });
    const { result } = await call(api.askTutor, { conversationId: CONV }, { method: 'POST', body: question });
    expect(result).toBeInstanceOf(Response);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ conversationId: CONV, body: question, correlationId: 'corr-0001-test' }));
    expect((ask.mock.calls[0] as unknown as [{ student: { qmathUserId: string } }])[0].student.qmathUserId).toBe(USER);
  });

  it('answers 503 TUTOR_UNAVAILABLE while no stream is configured', async () => {
    const { api } = setup(owned);
    expect((await call(api.askTutor, { conversationId: CONV }, { method: 'POST', body: question })).error?.code).toBe('TUTOR_UNAVAILABLE');
  });

  it('refuses pre-stream: long question, unknown conversation, active exam', async () => {
    const ask = vi.fn();
    expect((await call(setup(owned, { ask }).api.askTutor, { conversationId: CONV }, { method: 'POST', body: { ...question, question: 'x'.repeat(4001) } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(setup(() => [], { ask }).api.askTutor, { conversationId: CONV }, { method: 'POST', body: question })).error?.code).toBe('NOT_FOUND');
    const locked: Responder = (text) => (text.includes('exam_locks') ? [{}] : owned(text, []));
    expect((await call(setup(locked, { ask }).api.askTutor, { conversationId: CONV }, { method: 'POST', body: question })).error?.code).toBe('IN_EXAM');
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('POST /v1/messages/{id}/feedback', () => {
  it('emits tutor.feedback.given with the conversation context through the outbox', async () => {
    const { api, calls } = setup((text) => (text.includes('from tutor.messages') ? [{ context_id: LESSON }] : undefined));
    const { result } = await call(api.giveFeedback, { messageId: MSG }, { method: 'POST', body: { rating: 'not_helpful', reasonCode: 'TOO_ADVANCED' } });
    expect(result?.status).toBe(204);
    const outbox = calls.find((q) => q.text.includes('.outbox'));
    expect(outbox?.actor.kind).toBe('student');
    expect(JSON.parse(String(outbox?.values[3])).data).toEqual({
      userId: USER,
      messageId: MSG,
      contextId: LESSON,
      rating: 'not_helpful',
      reasonCode: 'TOO_ADVANCED',
    });
  });

  it('answers 404 for an unknown or foreign answer and 400 for a bad reasonCode', async () => {
    const { api, calls } = setup();
    expect((await call(api.giveFeedback, { messageId: MSG }, { method: 'POST', body: { rating: 'helpful' } })).error?.code).toBe('NOT_FOUND');
    expect(calls.some((q) => q.text.includes('outbox'))).toBe(false);
    expect((await call(api.giveFeedback, { messageId: MSG }, { method: 'POST', body: { rating: 'helpful', reasonCode: 'too advanced!' } })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/quota and /v1/health', () => {
  it('reads counters as the student and the tier and pools as the module', async () => {
    const { api, calls } = setup((text) => {
      if (text.includes('usage_counters')) return [{ period: 'day', questions: 3, deep: 0, graded: 0, spend_micros: '0' }];
      if (text.includes('tier_projection')) return [{ tier: 'paid' }];
      if (text.includes('spend_pools')) return [{ tier: 'paid', cap_micros: '100', reserved_micros: '0', spent_micros: '90' }];
      return undefined;
    });
    const { result } = await call(api.getQuota, undefined);
    expect(contractErrors('Quota', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ tier: 'premium', daily: { used: 3, limit: 60 }, poolState: 'pool85', globalState: 'cap85' });
    expect(calls.find((q) => q.text.includes('usage_counters'))?.actor.kind).toBe('student');
    expect(calls.find((q) => q.text.includes('tier_projection'))).toMatchObject({ actor: { kind: 'system' }, values: [USER] });
  });

  it('reports health from the database only and works in maintenance', async () => {
    const { api } = setup(() => [], { maintenance: true });
    const { result } = await call(api.getHealth, undefined, { path: '/api/tutor/v1/health' });
    expect(result?.body).toEqual({ status: 'ok', module: 'tutor', version: 'abc123' });
    const down = setup(() => new Error('db down'));
    expect((await call(down.api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
