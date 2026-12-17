import { describe, expect, it } from 'vitest';
import { drainAiRequests } from '../../../src/exams/ai/index.js';
import type { ExamContentSource } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { Q, START, call, consumerFor, contractErrors, emptyQueue, event, examsApi, id, memoryArtifacts, outbox, seedExam, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const none: ExamContentSource = { question: async () => undefined, template: async () => undefined };

describe.skipIf(url === undefined)('AI grading round trip against Postgres', () => {
  it('submits while Storage is down, stores the answer and requests AI grading once it is back, and turns ai.grading.completed into a final exam.graded once', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      // Two true/false items and one AI-graded item worth 2 points.
      await owner.query(`update exams.question_bank set type = 'tf', answer_key = 'true' where question_id = $1`, [Q.symbolic]);
      await owner.query(`update exams.question_bank set type = 'aiGraded', answer_key = '"Because."', rubric = '[{"step": "s", "maxPoints": 2}]'
        where question_id = $1`, [Q.tfFalse]);
      const db = dbFor('exams');
      const artifacts = memoryArtifacts();
      const api = examsApi(db, NOW_MS);
      const { consume } = consumerFor(db, NOW_MS, none, artifacts);
      await emptyQueue(owner);
      await owner.query('delete from pgmq.q_exams_ai_requests');
      const a = await signIn(owner, NOW_MS, 'exm-ai-round-trip');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(300), body: START })).body as { attemptId: string };
      for (const [questionId, answer] of [[Q.tfTrue, true], [Q.symbolic, false], [Q.tfFalse, 'It is odd, so f(-x) = -f(x).']] as const) {
        await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
      }
      artifacts.down = true;
      expect((await call(api.submitExam, '', { token: t, key: id(301), params: { attemptId } })).status).toBe(200);

      // Storage is down: the job keeps the request queued and emits nothing; once Storage is back a later run sends it.
      expect(await drainAiRequests({ db, artifacts })).toMatchObject({ read: 1, failed: 1 });
      expect(await outbox(owner, 'ai.grading.requested', a.uid)).toEqual([]);
      artifacts.down = false;
      await owner.query(`update pgmq.q_exams_ai_requests set vt = now()`);
      expect(await drainAiRequests({ db, artifacts })).toMatchObject({ read: 1, requested: 1 });
      expect(await drainAiRequests({ db, artifacts })).toMatchObject({ read: 0 });

      const answerKey = `${a.uid}/${attemptId}/${Q.tfFalse}.json`;
      expect(artifacts.files.get(answerKey)).toBe('"It is odd, so f(-x) = -f(x)."');
      const [requested] = await outbox(owner, 'ai.grading.requested', a.uid);
      expect(requested?.data).toMatchObject({
        kind: 'exam', attemptId, userId: a.uid, tier: 'free',
        items: [{ questionId: Q.tfFalse, answerS3Key: answerKey, gradingPackKey: `grading-packs/${Q.tfFalse}/1.json`, maxScore: 2 }],
      });
      expect((await call(api.getExamResult, '', { token: t, params: { attemptId } })).body).toMatchObject({ gradingStatus: 'GRADING_AI' });

      const result = (status: 'COMPLETED' | 'PENDING_AI', n: number) =>
        event('ai.grading.completed', {
          requestId: (requested?.data as { requestId: string }).requestId, attemptId, status,
          items: status === 'PENDING_AI' ? [] : [{ questionId: Q.tfFalse, score: 1.5, maxScore: 2, provisional: true, confidence: 0.9, feedbackS3Key: `${a.uid}/${attemptId}/${Q.tfFalse}.feedback.json` }],
        }, { eventId: id(n) });
      const done = result('COMPLETED', 310);
      await send(owner, done);
      await send(owner, done);
      // A redelivery under another event ID, and a PENDING_AI that arrives late: both find nothing waiting.
      await send(owner, result('COMPLETED', 311));
      await send(owner, result('PENDING_AI', 312));
      expect((await consume()).body).toMatchObject({ read: 4, handled: 3, duplicate: 1, failed: 0 });

      const view = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(contractErrors('ExamResult', view.body)).toEqual([]);
      expect(view.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 2.5, maxScore: 4 });
      expect((view.body as { items: object[] }).items).toContainEqual(expect.objectContaining({ questionId: Q.tfFalse, status: 'GRADED', score: 1.5, provisional: true }));
      const graded = (await outbox(owner, 'exam.graded', a.uid)).map((e) => e.data as { final: boolean; score: number; passed: boolean });
      // The provisional 1.5 counts in the score but not in passed: 1 of 4 counted points is below the 0.5 pass ratio (ADR-0036).
      expect(graded.filter((g) => g.final)).toEqual([expect.objectContaining({ final: true, score: 2.5, passed: false })]);
    } finally {
      await rollback();
    }
  });

  it('routes an exercise the grader cannot grade to UNDETERMINED; erasure deletes files and queued requests, and later results are dropped', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.question_bank set type = 'aiGraded', answer_key = '"Because."', rubric = '[{"step": "s", "maxPoints": 2}]'
        where question_id = $1`, [Q.tfFalse]);
      const db = dbFor('exams');
      const artifacts = memoryArtifacts();
      const api = examsApi(db, NOW_MS);
      const { consume } = consumerFor(db, NOW_MS, none, artifacts);
      await emptyQueue(owner);
      await owner.query('delete from pgmq.q_exams_ai_requests');
      const a = await signIn(owner, NOW_MS, 'exm-ai-exercise');
      const t = a.token();
      const attempt = async () =>
        ((await call(api.submitExerciseAttempt, '', { token: t, body: { answer: 'Odd.' }, params: { exerciseId: Q.tfFalse } })).body as { attemptId: string }).attemptId;
      const first = await attempt();
      expect(await drainAiRequests({ db, artifacts })).toMatchObject({ requested: 1 });
      // The second attempt's request is still queued when the student is erased.
      const second = await attempt();
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_ai_requests')).rows[0]).toEqual({ n: 1 });
      artifacts.files.set(`${a.uid}/${first}/${Q.tfFalse}.feedback.json`, '{}');
      expect(artifacts.files.size).toBe(2);

      await send(owner, event('ai.grading.completed', { attemptId: first, status: 'QUOTA_EXCEEDED', items: [] }, { eventId: id(320) }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
      expect((await call(api.getExerciseAttempt, '', { token: t, params: { attemptId: first } })).body).toMatchObject({ status: 'UNDETERMINED' });

      await send(owner, event('user.deleted', { userId: a.uid, erasureRequestId: id(321) }, { eventId: id(322) }));
      expect((await consume()).body).toMatchObject({ handled: 1 });
      const [completed] = await outbox(owner, 'gdpr.erasure.completed', a.uid);
      expect(completed?.data).toMatchObject({ deletedCounts: { exercise_attempts: 2, exam_artifacts: 2, ai_request_queue: 1 } });
      expect(artifacts.files.size).toBe(0);
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_ai_requests')).rows[0]).toEqual({ n: 0 });

      // The student is gone: a late result for their attempt is dropped, not failed.
      await send(owner, event('ai.grading.completed', { attemptId: second, status: 'COMPLETED' }, { eventId: id(323) }));
      expect((await consume()).body).toMatchObject({ handled: 1, failed: 0 });
    } finally {
      await rollback();
    }
  });
});
