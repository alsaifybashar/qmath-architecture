import { describe, expect, it } from 'vitest';
import { examsPrivacy } from '../../../src/exams/events/privacy.js';
import { drainSymbolic, expireDeferredExercises } from '../../../src/exams/symbolic/index.js';
import type { GradeVerdict, SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { Q, SYSTEM, TOPIC, X, call, corr, examsApi, id, outbox, seedExam } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const LESSON = id(40);

const grader = (verdict: GradeVerdict | Error): SymbolicGrader => ({
  available: () => true,
  grade: async () => {
    if (verdict instanceof Error) throw verdict;
    return verdict;
  },
});

describe.skipIf(url === undefined)('exercise.attempted against Postgres', () => {
  it('is written once per attempt, in the transaction that makes it final: at once, or when a deferred check settles', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.question_bank set lesson_id = $1 where item_type = 'exercise'`, [LESSON]);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const a = await signIn(owner, NOW_MS, 'exm-exercise-attempted');
      const t = a.token();
      const api = examsApi(db, NOW_MS);

      // Graded in code: two attempts, two events.
      await call(api.submitExerciseAttempt, '', { token: t, body: { answer: true }, params: { exerciseId: X.tfTrue } });
      await call(api.submitExerciseAttempt, '', { token: t, body: { answer: false }, params: { exerciseId: X.tfTrue } });
      const instant = await outbox(owner, 'exercise.attempted', a.uid);
      expect(instant.map((e) => e.data)).toEqual(
        expect.arrayContaining([true, false].map((correct) => ({
          userId: a.uid, exerciseId: X.tfTrue, lessonId: LESSON, topicIds: [TOPIC], attemptNo: expect.any(Number), answerType: 'tf',
          gradingMode: 'auto', correct, score: correct ? 1 : 0, maxScore: 1, durationSec: 0, hintsUsed: 0,
        }))),
      );
      expect(instant.map((e) => (e.data as { attemptNo: number }).attemptNo).sort()).toEqual([1, 2]);
      expect(instant.every((e) => e.meta.correlationId === corr.correlationId)).toBe(true);

      // A grader timeout defers the check: not final, so no event yet.
      const slow = examsApi(db, NOW_MS, true, grader(Object.assign(new Error('timeout'), { name: 'TimeoutError' })));
      const deferred = await call(slow.submitExerciseAttempt, '', { token: t, body: { answer: 'x+x' }, params: { exerciseId: X.symbolic } });
      expect(deferred.status).toBe(202);
      expect(await outbox(owner, 'exercise.attempted', a.uid)).toHaveLength(2);

      // The drainer settles it and writes the event with the grade, dated when the student answered; a redelivery finds it
      // settled and writes nothing.
      const { attemptId } = deferred.body as { attemptId: string };
      await owner.query('set local session_replication_role = replica');
      const moved = await owner.query(`update exams.exercise_attempts set created_at = '2026-12-14T09:30:00Z' where attempt_id = $1`, [attemptId]);
      await owner.query('set local session_replication_role = origin');
      expect(moved.rowCount).toBe(1);
      expect(await drainSymbolic({ db, grader: grader({ verdict: 'INCORRECT', reason: null }) })).toMatchObject({ graded: 1 });
      await owner.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [
        JSON.stringify({ attemptId, userId: a.uid, questionId: Q.symbolic, kind: 'exercise', correlationId: corr.correlationId }),
      ]);
      expect(await drainSymbolic({ db, grader: grader({ verdict: 'CORRECT', reason: null }) })).toMatchObject({ stale: 1 });
      const settled = (await outbox(owner, 'exercise.attempted', a.uid)).filter((e) => (e.data as { exerciseId: string }).exerciseId === X.symbolic);
      expect(settled.map((e) => e.data)).toMatchObject([{ answerType: 'symbolic', gradingMode: 'symbolic', correct: false, score: 0, attemptNo: 1 }]);
      expect(settled[0]?.meta.occurredAt).toBe('2026-12-14T09:30:00Z');
    } finally {
      await rollback();
    }
  });

  it('carries the seconds and the hints of the browser into the event and the export, and 0 without them (LRN-58)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.question_bank set lesson_id = $1 where item_type = 'exercise'`, [LESSON]);
      const db = dbFor('exams');
      const a = await signIn(owner, NOW_MS, 'lrn-58-use');
      const t = a.token();
      const api = examsApi(db, NOW_MS);
      await call(api.submitExerciseAttempt, '', { token: t, body: { answer: true, durationSec: 42, hintsUsed: 2 }, params: { exerciseId: X.tfTrue } });
      await call(api.submitExerciseAttempt, '', { token: t, body: { answer: true, durationSec: 99999, hintsUsed: 7 }, params: { exerciseId: X.tfTrue } });
      await call(api.submitExerciseAttempt, '', { token: t, body: { answer: true }, params: { exerciseId: X.tfTrue } });
      const sent = (await outbox(owner, 'exercise.attempted', a.uid)).map((e) => e.data as { durationSec: number; hintsUsed: number });
      expect(sent.map((d) => [d.durationSec, d.hintsUsed]).sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0))).toEqual([[0, 0], [42, 2], [3600, 3]]);
      const exported = await db.run(SYSTEM, (tx) => examsPrivacy.export(tx, a.uid));
      expect((exported.exerciseAttempts as { duration_sec: number; hints_used: number }[]).map((r) => [r.duration_sec, r.hints_used]).sort((x, y) => (x[0] ?? 0) - (y[0] ?? 0)))
        .toEqual([[0, 0], [42, 2], [3600, 3]]);
    } finally {
      await rollback();
    }
  });

  it('expires a deferred check stuck past 7 days to NOT_GRADED without an event; a late message finds it settled (F-10)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const a = await signIn(owner, NOW_MS, 'exm-deferred-expiry');
      const slow = examsApi(db, NOW_MS, true, grader(Object.assign(new Error('timeout'), { name: 'TimeoutError' })));
      const submit = async () =>
        ((await call(slow.submitExerciseAttempt, '', { token: a.token(), body: { answer: 'x+x' }, params: { exerciseId: X.symbolic } })).body as { attemptId: string }).attemptId;
      const stuck = await submit();
      const recent = await submit();
      await owner.query('set local session_replication_role = replica');
      await owner.query(`update exams.exercise_attempts set created_at = now() - interval '7 days 1 hour' where attempt_id = $1`, [stuck]);
      await owner.query('set local session_replication_role = origin');

      expect(await expireDeferredExercises(db)).toBeGreaterThanOrEqual(1);
      const status = async () =>
        (await owner.query('select attempt_id, status from exams.exercise_attempts where attempt_id = any($1) order by attempt_id', [[stuck, recent]])).rows;
      expect(await status()).toEqual(
        [{ attempt_id: stuck, status: 'NOT_GRADED' }, { attempt_id: recent, status: 'GRADING_DEFERRED' }].sort((x, y) => x.attempt_id.localeCompare(y.attempt_id)),
      );
      expect(await outbox(owner, 'exercise.attempted', a.uid)).toEqual([]);

      await owner.query(`delete from pgmq.q_exams_symbolic where message ->> 'attemptId' <> $1`, [stuck]);
      expect(await drainSymbolic({ db, grader: grader({ verdict: 'CORRECT', reason: null }) })).toMatchObject({ read: 1, stale: 1 });
      expect(await status()).toContainEqual({ attempt_id: stuck, status: 'NOT_GRADED' });
      expect(await outbox(owner, 'exercise.attempted', a.uid)).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
