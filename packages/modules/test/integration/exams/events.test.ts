import { describe, expect, it } from 'vitest';
import type { ExamContentSource, PublishedQuestion, PublishedTemplate } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { COURSE, START, TEMPLATE, call, consumerFor, emptyQueue, event, examsApi, id, memoryArtifacts, outbox, seedExam, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const QUESTION = id(200);

/** Content's exam source as content would answer it: only `published` versions exist. */
function contentSource(published: Map<string, PublishedQuestion>, templates: PublishedTemplate[] = []): ExamContentSource {
  return {
    question: async (itemId, version) => published.get(`${itemId}@${version}`),
    template: async (templateId, version) => templates.find((t) => t.templateId === templateId && t.version === version),
  };
}
const template = (extra: object = {}): PublishedTemplate => ({
  templateId: TEMPLATE, version: 1, courseId: COURSE, title: { en: 'Exam', sv: 'Tenta' }, durationSec: 900, questionCount: 1,
  selection: { types: ['tf'] }, passRatio: 0.5, premium: false, ...extra,
});
const question = (version: number): PublishedQuestion => ({
  itemId: QUESTION, itemType: 'examQuestion', questionId: QUESTION, version, courseId: COURSE, type: 'tf', stem: { en: `v${version}`, sv: `v${version}` }, answerKey: true, topicIds: [], premium: false,
  solution: { en: `It is true (v${version}).`, sv: `Det är sant (v${version}).` },
});
const none = contentSource(new Map());

describe.skipIf(url === undefined)('exams consumer against Postgres', () => {
  it('refuses an unsigned or wrongly signed request', async () => {
    const { dbFor, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, none);
      await expect(consume('x'.repeat(40))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    } finally {
      await rollback();
    }
  });

  it('applies subscription.changed once per eventId with a time guard, and drops events for tombstoned users', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, none);
      await emptyQueue(owner);
      const user = id(210);
      const premium = event('subscription.changed', { userId: user, tier: 'premium', stripeEventCreated: 2_000, stripeEventId: 'evt_new' }, { eventId: id(211) });
      await send(owner, premium);
      await send(owner, premium);
      await send(owner, event('subscription.changed', { userId: user, tier: 'free', stripeEventCreated: 1_000, stripeEventId: 'evt_old' }, { eventId: id(212) }));
      expect((await consume()).body).toMatchObject({ read: 3, handled: 2, duplicate: 1, failed: 0 });
      expect((await owner.query('select tier from exams.entitlements where user_id = $1', [user])).rows).toEqual([{ tier: 'premium' }]);

      const gone = id(213);
      await owner.query('insert into exams.tombstones (user_id) values ($1)', [gone]);
      await send(owner, event('subscription.changed', { userId: gone }, { eventId: id(214) }));
      expect((await consume()).body).toMatchObject({ read: 1, tombstoned: 1, handled: 0 });
      expect((await owner.query('select 1 from exams.entitlements where user_id = $1', [gone])).rows).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('projects content.published exam questions by version and lets an unpublish hide them', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, contentSource(new Map([[`${QUESTION}@2`, question(2)]])));
      await emptyQueue(owner);
      const published = (version: number, n: number) =>
        event('content.published', { itemType: 'examQuestion', itemId: QUESTION, version, courseId: COURSE }, { eventId: id(n) });
      await send(owner, published(2, 220));
      // Content no longer publishes version 1: the late event is skipped, not applied over version 2.
      await send(owner, published(1, 221));
      await send(owner, event('content.published', { itemType: 'lesson' }, { eventId: id(222) }));
      expect((await consume()).body).toMatchObject({ read: 3, handled: 3, failed: 0 });
      const row = () => owner.query('select version, stem, solution, unpublished_at is null as live from exams.question_bank where item_id = $1', [QUESTION]);
      expect((await row()).rows).toEqual([{ version: 2, stem: { en: 'v2', sv: 'v2' }, solution: question(2).solution, live: true }]);

      await send(owner, event('content.unpublished', { itemType: 'examQuestion', itemId: QUESTION, version: 2 }, { eventId: id(223) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect((await row()).rows).toMatchObject([{ live: false }]);
    } finally {
      await rollback();
    }
  });

  it('projects a published exercise under its own item ID and grades it, premium only from the entitlement copy (ADR-0049)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const exercise = id(201);
      const lesson = id(202);
      const db = dbFor('exams');
      const source = new Map([[`${exercise}@2`, { ...question(2), itemId: exercise, itemType: 'exercise' as const, lessonId: lesson, premium: true }]]);
      const { consume } = consumerFor(db, NOW_MS, contentSource(source));
      await emptyQueue(owner);
      await send(owner, event('content.published', { itemType: 'exercise', itemId: exercise, version: 2, courseId: COURSE }, { eventId: id(224) }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      const { rows } = await owner.query('select item_type, question_id, lesson_id from exams.question_bank where item_id = $1', [exercise]);
      expect(rows).toEqual([{ item_type: 'exercise', question_id: QUESTION, lesson_id: lesson }]);

      const a = await signIn(owner, NOW_MS, 'exm-exercise-projected');
      const submit = () => call(examsApi(db, NOW_MS).submitExerciseAttempt, '', { token: a.token(), body: { answer: true }, params: { exerciseId: exercise } });
      await expect(submit()).rejects.toMatchObject({ status: 403, code: 'TIER_REQUIRED' });
      await send(owner, event('subscription.changed', { userId: a.uid, tier: 'premium', stripeEventCreated: 2_000 }, { eventId: id(227) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      expect(await submit()).toMatchObject({ status: 200, body: { correct: true, score: 1, maxScore: 1 } });
    } finally {
      await rollback();
    }
  });

  it('projects content.published exam templates with their selection', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, contentSource(new Map(), [template()]));
      await emptyQueue(owner);
      await send(owner, event('content.published', { itemType: 'examTemplate', itemId: TEMPLATE, version: 1, courseId: COURSE }, { eventId: id(225) }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      const { rows } = await owner.query('select course_id, duration_sec, question_count, selection from exams.templates where template_id = $1', [TEMPLATE]);
      expect(rows).toEqual([{ course_id: COURSE, duration_sec: 900, question_count: 1, selection: { types: ['tf'] } }]);
    } finally {
      await rollback();
    }
  });

  it('projects the template passRatio and serves it to students (ADR-0045)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('exams');
      const { consume } = consumerFor(db, NOW_MS, contentSource(new Map(), [template({ passRatio: 0.8 })]));
      await emptyQueue(owner);
      await send(owner, event('content.published', { itemType: 'examTemplate', itemId: TEMPLATE, version: 1, courseId: COURSE }, { eventId: id(226) }));
      await consume();
      const a = await signIn(owner, NOW_MS, 'exm10-passratio');
      const list = await call(examsApi(db, NOW_MS).listTemplates, `/exam-templates?courseId=${COURSE}`, { token: a.token() });
      expect(list.body).toMatchObject({ items: [{ templateId: TEMPLATE, passRatio: 0.8 }] });
    } finally {
      await rollback();
    }
  });

  it('dead-letters a malformed message at once and a failing one after its fifth read, without blocking the rest', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const storageDown = { ...memoryArtifacts(), erase: async () => Promise.reject(new Error('storage down')) };
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, none, storageDown);
      await emptyQueue(owner);
      await owner.query('delete from pgmq.q_exams_events_dlq');
      // Storage is down, so the erasure throws before deleting anything and the message is retried.
      await send(owner, event('user.deleted', { userId: id(233) }, { eventId: id(230) }));
      await send(owner, { ...event('subscription.changed', {}, { eventId: id(232) }), data: { userId: 'not-a-subscription' } });
      await send(owner, event('config.deployed', { version: 'it-2', modulesInMaintenance: [] }, { eventId: id(231) }));
      expect((await consume()).body).toMatchObject({ read: 3, failed: 1, 'dead-lettered': 1, handled: 1 });

      await owner.query(`update pgmq.q_exams_events set read_ct = 5, vt = now()`);
      expect((await consume()).body).toMatchObject({ read: 0 });
      const dlq = await owner.query<{ type: string | null }>(`select message ->> 'detail-type' as type from pgmq.q_exams_events_dlq order by msg_id`);
      expect(dlq.rows).toEqual([{ type: 'subscription.changed' }, { type: 'user.deleted' }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_events')).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('applies config.deployed to the maintenance copy, newest wins', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { consume } = consumerFor(dbFor('exams'), NOW_MS, none);
      await emptyQueue(owner);
      await owner.query('delete from exams.maintenance_state');
      await send(owner, event('config.deployed', { version: 'new', modulesInMaintenance: ['exams'] }, { eventId: id(240), occurredAt: new Date(NOW_MS) }));
      await send(owner, event('config.deployed', { version: 'old', modulesInMaintenance: [] }, { eventId: id(241), occurredAt: new Date(NOW_MS - 60_000) }));
      expect((await consume()).body).toMatchObject({ handled: 2 });
      expect((await owner.query('select enabled, version from exams.maintenance_state')).rows).toEqual([{ enabled: true, version: 'new' }]);
    } finally {
      await rollback();
    }
  });

  it('exports on user.export.requested (not on a replay) and erases on user.deleted, then tombstones the user', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const { consume, written } = consumerFor(db, NOW_MS, none);
      const a = await signIn(owner, NOW_MS, 'exm10-gdpr');
      const { attemptId } = (await call(examsApi(db, NOW_MS).startExam, '/exams', { token: a.token(), key: id(250), body: START })).body as { attemptId: string };
      await emptyQueue(owner);

      const exportId = id(251);
      await send(owner, event('user.export.requested', { userId: a.uid, exportRequestId: id(252) }, { eventId: id(253) }), { 'replay-name': 'it-replay' });
      await send(owner, event('user.export.requested', { userId: a.uid, exportRequestId: exportId }, { eventId: id(254) }));
      expect((await consume()).body).toMatchObject({ read: 2, handled: 2 });
      expect(written.map((w) => w.key)).toEqual([`staging/${exportId}/exams.json`]);
      expect(JSON.parse(written[0]?.body as string)).toMatchObject({ module: 'exams', attempts: [{ attempt_id: attemptId }] });
      const parts = await owner.query<{ envelope: { data: unknown } }>(`select envelope from exams.outbox where detail_type = 'gdpr.export.part.ready'
        and envelope -> 'data' ->> 'exportRequestId' = any($1)`, [[exportId, id(252)]]);
      expect(parts.rows.map((r) => r.envelope.data)).toEqual([
        { exportRequestId: exportId, module: 'exams', s3Key: `staging/${exportId}/exams.json`, bytes: Buffer.byteLength(written[0]?.body as string) },
      ]);

      const erasureRequestId = id(255);
      await send(owner, event('user.deleted', { userId: a.uid, erasureRequestId }, { eventId: id(256) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      const [completed] = await outbox(owner, 'gdpr.erasure.completed', a.uid);
      expect(completed?.data).toMatchObject({ erasureRequestId, userId: a.uid, module: 'exams', deletedCounts: { attempts: 1, attempt_items: 3, outbox: 1 } });
      expect((await owner.query('select count(*)::int as n from exams.attempts where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 0 });
      expect(await outbox(owner, 'exam.started', a.uid)).toEqual([]);
      expect((await owner.query('select 1 from exams.tombstones where user_id = $1', [a.uid])).rows).toHaveLength(1);

      await send(owner, event('user.export.requested', { userId: a.uid, exportRequestId: id(257) }, { eventId: id(258) }));
      expect((await consume()).body).toMatchObject({ tombstoned: 1, handled: 0 });
      expect(written).toHaveLength(1);
    } finally {
      await rollback();
    }
  });
});
