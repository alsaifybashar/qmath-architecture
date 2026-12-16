import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { call, contractErrors, id, outbox, seedConversation, tokenFor, tutorApi } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(1);
const B = id(2);
const LESSON = id(3);
const create = (contextId = LESSON) => ({ contextType: 'lesson', contextId, locale: 'sv' });

describe.skipIf(url === undefined)('tutor student routes against Postgres', () => {
  it('creates, lists, reads and deletes conversations as contract shapes, replays an Idempotency-Key and hides them from another student', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('tutor');
      const api = tutorApi(db);
      const [a, b] = [tokenFor(A), tokenFor(B)];

      const first = await call(api.createConversation, '/conversations', { token: a, key: id(100), body: create() });
      expect(first.status).toBe(201);
      expect(contractErrors('Conversation', first.body)).toEqual([]);
      expect(await call(api.createConversation, '/conversations', { token: a, key: id(100), body: create() })).toEqual(first);
      await expect(call(api.createConversation, '/conversations', { token: a, key: id(100), body: create(id(4)) })).rejects.toMatchObject({
        status: 409, code: 'IDEMPOTENCY_KEY_REUSED',
      });
      const second = await call(api.createConversation, '/conversations', { token: a, body: create(id(4)) });
      const conversationId = (r: { body?: unknown }) => (r.body as { conversationId: string }).conversationId;
      const [c1, c2] = [conversationId(first), conversationId(second)];

      const page1 = await call(api.listConversations, '/conversations?limit=1', { token: a });
      expect(contractErrors('ConversationPage', page1.body)).toEqual([]);
      const { items, nextCursor } = page1.body as { items: { conversationId: string }[]; nextCursor: string };
      expect(items.map((c) => c.conversationId)).toEqual([c2]);
      const page2 = await call(api.listConversations, `/conversations?limit=1&cursor=${nextCursor}`, { token: a });
      expect(page2.body).toMatchObject({ items: [{ conversationId: c1 }], nextCursor: null });
      expect((await call(api.listConversations, `/conversations?contextId=${LESSON}`, { token: a })).body).toMatchObject({ items: [{ conversationId: c1 }] });

      const detail = await call(api.getConversation, `/conversations/${c1}`, { token: a, params: { conversationId: c1 } });
      expect(contractErrors('ConversationDetail', detail.body)).toEqual([]);

      // Student B: no list entries, 404 on read and delete, and RLS shows B no row of A even without the WHERE clause.
      expect((await call(api.listConversations, '/conversations', { token: b })).body).toEqual({ items: [], nextCursor: null });
      for (const [h, method] of [[api.getConversation, 'GET'], [api.deleteConversation, 'DELETE']] as const) {
        await expect(call(h, `/conversations/${c1}`, { method, token: b, params: { conversationId: c1 } })).rejects.toMatchObject({ status: 404 });
      }
      const seen = await db.run({ kind: 'student', claims: { 'qm:uid': B } }, (tx) => tx.query('select 1 from tutor.conversations'));
      expect(seen.rows).toEqual([]);
      await expect(
        db.run({ kind: 'student', claims: { 'qm:uid': A } }, (tx) =>
          tx.query(`insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed) values ($1, $2, $3, 'tutor', 'x')`, [id(5), c1, A]),
        ),
      ).rejects.toThrow(/row-level security/);

      expect((await call(api.deleteConversation, `/conversations/${c1}`, { method: 'DELETE', token: a, params: { conversationId: c1 } })).status).toBe(204);
      await expect(call(api.getConversation, `/conversations/${c1}`, { token: a, params: { conversationId: c1 } })).rejects.toMatchObject({ status: 404 });

      await expect(call(api.createConversation, '/conversations', { token: a, body: { ...create(), extra: 1 } })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(call(api.listConversations, '/conversations')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      await owner.query(`insert into tutor.exam_locks (user_id, attempt_id, locked_until) values ($1, $2, now() + interval '1 hour')`, [A, id(6)]);
      await expect(call(api.createConversation, '/conversations', { token: a, body: create() })).rejects.toMatchObject({ status: 423, code: 'IN_EXAM' });
    } finally {
      await rollback();
    }
  });

  it('feedback on your own answer emits tutor.feedback.given once per key; another student’s or your own question is 404', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = tutorApi(dbFor('tutor'));
      for (const [uid, conv, q, a] of [[A, id(10), id(11), id(12)], [B, id(20), id(21), id(22)]] as const) {
        await seedConversation(owner, uid, conv, LESSON);
        await owner.query(
          `insert into tutor.messages (message_id, conversation_id, user_id, role, text_scrubbed) values ($1, $3, $4, 'student', 'q'), ($2, $3, $4, 'tutor', 'a')`,
          [q, a, conv, uid],
        );
      }
      const [question, answer, othersAnswer] = [id(11), id(12), id(22)];
      const give = (messageId: string, key: string) =>
        call(api.giveFeedback, `/messages/${messageId}/feedback`, { token: tokenFor(A), key, body: { rating: 'helpful', reasonCode: 'CLEAR' }, params: { messageId } });

      expect((await give(answer, id(200))).status).toBe(204);
      expect((await give(answer, id(200))).status).toBe(204);
      expect(await outbox(owner, 'tutor.feedback.given', A)).toEqual([{ userId: A, messageId: answer, contextId: LESSON, rating: 'helpful', reasonCode: 'CLEAR' }]);
      await expect(give(othersAnswer, id(201))).rejects.toMatchObject({ status: 404 });
      await expect(give(question, id(202))).rejects.toMatchObject({ status: 404 });
      await expect(
        call(api.giveFeedback, `/messages/${answer}/feedback`, { token: tokenFor(A), body: { rating: 'meh' }, params: { messageId: answer } }),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      await rollback();
    }
  });

  it('quota reads the module’s own tier copy, never the qm:tier claim', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const api = tutorApi(dbFor('tutor'));
      const forged = await call(api.getQuota, '/quota', { token: tokenFor(A, 'premium') });
      expect(contractErrors('Quota', forged.body)).toEqual([]);
      expect(forged.body).toMatchObject({ tier: 'free', daily: { used: 0, limit: 10 } });
      await owner.query(`insert into tutor.tier_projection (user_id, tier, source_event_at) values ($1, 'paid', now())`, [A]);
      expect((await call(api.getQuota, '/quota', { token: tokenFor(A, 'free') })).body).toMatchObject({ tier: 'premium', daily: { limit: 60 } });
    } finally {
      await rollback();
    }
  });

  it('health stays up in maintenance while student routes return 503 MAINTENANCE, and reports a missing config or a database outage', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    const down = createModuleDb('tutor', { connectionString: 'postgresql://qm:qm@127.0.0.1:1/postgres' });
    try {
      const api = tutorApi(dbFor('tutor'));
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'tutor', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);

      await owner.query(
        `insert into tutor.maintenance_state (module, enabled, version, event_time) values ('tutor', true, 'it', now())
         on conflict (module) do update set enabled = true`,
      );
      expect((await call(api.getHealth, '/health')).status).toBe(200);
      for (const [h, path] of [[api.getQuota, '/quota'], [api.listConversations, '/conversations']] as const) {
        await expect(call(h, path, { token: tokenFor(A) })).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      }

      await expect(call(tutorApi(dbFor('tutor'), false).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      await expect(call(tutorApi(down).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    } finally {
      await down.end();
      await rollback();
    }
  });
});
