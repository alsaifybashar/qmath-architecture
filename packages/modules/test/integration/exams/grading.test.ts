import { describe, expect, it } from 'vitest';
import { createExamsAdmin } from '../../../src/exams/admin/index.js';
import { drainSymbolic } from '../../../src/exams/symbolic/index.js';
import type { GradeRequest, GradeVerdict, SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { COURSE, Q, START, TEMPLATE, call, contractErrors, corr, examsApi, id, outbox, seedExam } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const grader = { adminId: id(400), groups: ['grader' as const] };

type Started = { attemptId: string; questions: { questionId: string }[] };

/** The SymPy grader as a stub: answers from `verdicts` in order and records what it was asked. */
function stubGrader(...verdicts: (GradeVerdict | Error)[]) {
  const asked: GradeRequest[] = [];
  const g: SymbolicGrader = {
    available: () => true,
    grade: async (request) => {
      asked.push(request);
      const next = verdicts.shift() ?? { verdict: 'CORRECT', reason: null };
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { g, asked };
}

describe.skipIf(url === undefined)('exams grading pipeline against Postgres', () => {
  it('drains exams_symbolic: grades the exam item, finalizes with the pass ratio, and settles a deferred exercise check', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.templates set pass_ratio = 0.8 where template_id = $1`, [TEMPLATE]);
      await owner.query('delete from pgmq.q_exams_symbolic');
      await owner.query('delete from pgmq.q_exams_symbolic_dlq');
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-grading-drain');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(300), body: START })).body as Started;
      for (const [questionId, answer] of [[Q.tfTrue, true], [Q.tfFalse, true], [Q.symbolic, 'x*x']] as const) {
        await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
      }
      await call(api.submitExam, '', { token: t, key: id(301), params: { attemptId } });

      // A grader outage leaves the message queued for a retry, with nothing written.
      const down = stubGrader(new Error('grader down'));
      expect(await drainSymbolic({ db, grader: down.g })).toMatchObject({ read: 1, failed: 1 });
      expect((await owner.query('select read_ct from pgmq.q_exams_symbolic')).rows).toEqual([{ read_ct: 1 }]);
      await owner.query('update pgmq.q_exams_symbolic set vt = now()');

      const up = stubGrader({ verdict: 'CORRECT', reason: null });
      expect(await drainSymbolic({ db, grader: up.g })).toMatchObject({ read: 1, graded: 1, failed: 0 });
      expect(up.asked).toEqual([{ answer: 'x*x', answerKey: 'x^2', tolerance: null, units: null }]);
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_symbolic')).rows).toEqual([{ n: 0 }]);

      const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(contractErrors('ExamResult', result.body)).toEqual([]);
      // 2 of 3 is below the template's pass ratio of 0.8 (ADR-0045).
      expect(result.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 2, maxScore: 3, passed: false });
      const graded = await outbox(owner, 'exam.graded', a.uid);
      expect(graded.map((e) => e.data)).toMatchObject([{ final: false }, { attemptId, final: true, score: 2, passed: false, courseId: COURSE }]);
      expect(graded[1]?.meta.correlationId).toBe(corr.correlationId);

      // A redelivery of the same item finds it graded: archived, no grader call, no second exam.graded.
      await owner.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [JSON.stringify({ attemptId, userId: a.uid, questionId: Q.symbolic, kind: 'exam' })]);
      const again = stubGrader();
      expect(await drainSymbolic({ db, grader: again.g })).toMatchObject({ read: 1, stale: 1 });
      expect(again.asked).toEqual([]);
      expect(await outbox(owner, 'exam.graded', a.uid)).toHaveLength(2);

      // A deferred exercise check: GRADING_DEFERRED until the drainer settles it.
      const deferred = await call(api.submitExerciseAttempt, '', { token: t, body: { answer: 'x+x' }, params: { exerciseId: Q.symbolic } });
      const exerciseAttempt = (deferred.body as { attemptId: string }).attemptId;
      expect(await drainSymbolic({ db, grader: stubGrader({ verdict: 'INCORRECT', reason: null }).g })).toMatchObject({ graded: 1 });
      const attempt = await call(api.getExerciseAttempt, '', { token: t, params: { attemptId: exerciseAttempt } });
      expect(attempt.body).toMatchObject({ status: 'GRADED', correct: false, score: 0, feedback: 'Not correct.' });

      // A malformed message goes to the dead-letter queue at once.
      await owner.query(`select pgmq.send('exams_symbolic', '{"attemptId": "nope"}'::jsonb)`);
      expect(await drainSymbolic({ db, grader: stubGrader().g })).toMatchObject({ 'dead-lettered': 1 });
      expect((await owner.query('select message from pgmq.q_exams_symbolic_dlq')).rows).toEqual([{ message: { attemptId: 'nope' } }]);
    } finally {
      await rollback();
    }
  });

  it('sends an UNDETERMINED symbolic item to human review, and lets a grader decide only that or an AI grade', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-grading-review');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(310), body: START })).body as Started;
      await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: 'x**' }, params: { attemptId, questionId: Q.symbolic } });
      await call(api.submitExam, '', { token: t, key: id(311), params: { attemptId } });
      expect(await drainSymbolic({ db, grader: stubGrader({ verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }).g })).toMatchObject({ undetermined: 1 });

      const admin = createExamsAdmin({ db, now: () => NOW_MS });
      const queue = await admin.listNeedsReview(grader, new URLSearchParams());
      expect(queue.items).toContainEqual(expect.objectContaining({ requestId: attemptId, questionId: Q.symbolic, reason: 'NEEDS_REVIEW' }));
      // An auto-graded item is not the grader's to change.
      await expect(admin.decide(grader, attemptId, Q.tfTrue, { score: 1, feedback: 'No.' }, corr)).rejects.toMatchObject({ code: 'CONFLICT' });
      await admin.decide(grader, attemptId, Q.symbolic, { score: 1, feedback: 'Read as x squared.' }, corr);
      const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(result.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 1, maxScore: 3, passed: false });
    } finally {
      await rollback();
    }
  });

  it('serves solutions only after submit, and review requests only for the caller own AI grades', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-grading-solutions');
      const b = await signIn(owner, NOW_MS, 'exm-grading-other');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(320), body: START })).body as Started;
      await expect(call(api.getExamReview, '', { token: t, params: { attemptId } })).rejects.toMatchObject({ status: 409 });
      await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: true }, params: { attemptId, questionId: Q.tfTrue } });
      await call(api.submitExam, '', { token: t, key: id(321), params: { attemptId } });

      const review = await call(api.getExamReview, '', { token: t, params: { attemptId } });
      expect(contractErrors('ExamReview', review.body)).toEqual([]);
      const items = (review.body as { items: { questionId: string; solution: string; answer?: unknown }[] }).items;
      expect(Object.fromEntries(items.map((i) => [i.questionId, [i.solution, i.answer]]))).toEqual({
        [Q.tfTrue]: ['true', true],
        [Q.tfFalse]: ['false', undefined],
        [Q.symbolic]: ['x^2', undefined],
      });
      await expect(call(api.getExamReview, '', { token: b.token(), params: { attemptId } })).rejects.toMatchObject({ status: 404 });

      const body = { questionId: Q.tfTrue, reason: 'Please check.' };
      await expect(call(api.requestExamReview, '', { token: t, body, params: { attemptId } })).rejects.toMatchObject({ status: 409 });
      await expect(call(api.requestExamReview, '', { token: b.token(), body, params: { attemptId } })).rejects.toMatchObject({ status: 404 });
      expect((await owner.query('select count(*)::int as n from exams.review_requests where attempt_id = $1', [attemptId])).rows).toEqual([{ n: 0 }]);
    } finally {
      await rollback();
    }
  });
});
