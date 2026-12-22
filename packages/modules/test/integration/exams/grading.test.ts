import { describe, expect, it } from 'vitest';
import { drainAiRequests } from '../../../src/exams/ai/index.js';
import { drainSymbolic, expirePendingExamItems } from '../../../src/exams/symbolic/index.js';
import type { GradeRequest, GradeVerdict, SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { COURSE, Q, START, TEMPLATE, call, contractErrors, corr, examsApi, id, memoryArtifacts, outbox, seedExam, X } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;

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
      const deferred = await call(api.submitExerciseAttempt, '', { token: t, body: { answer: 'x+x' }, params: { exerciseId: X.symbolic } });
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

  it('expires symbolic exam items 7 days after submit: one final exam.graded, a late grade wins, a second run changes nothing', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      /** Past the guard_student_writes trigger, as the module itself writes. */
      const fixture = async (sql: string, values: unknown[]) => {
        await owner.query("select set_config('qm.actor', 'system', true)");
        await owner.query(sql, values);
        await owner.query("select set_config('qm.actor', '', true)");
      };
      /** A submitted exam (1 of 2 checked points right, the symbolic item pending), submitted `days` ago. */
      const submitted = async (name: string, n: number, days: number) => {
        const s = await signIn(owner, NOW_MS, name);
        const t = s.token();
        const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(n), body: START })).body as Started;
        for (const [questionId, answer] of [[Q.tfTrue, true], [Q.tfFalse, true], [Q.symbolic, 'x*x']] as const) {
          await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
        }
        await call(api.submitExam, '', { token: t, key: id(n + 1), params: { attemptId } });
        await fixture(`update exams.attempts set created_at = now() - interval '9 days', submitted_at = now() - $2 * interval '1 day' where attempt_id = $1`, [attemptId, days]);
        return {
          attemptId,
          uid: s.uid,
          result: async () => (await call(api.getExamResult, '', { token: t, params: { attemptId } })).body,
          events: async () => (await outbox(owner, 'exam.graded', s.uid)).map((e) => e.data as { final: boolean; score: number; maxScore: number }),
        };
      };
      const stuck = await submitted('exm-expire-stuck', 350, 8);
      const recent = await submitted('exm-expire-recent', 352, 6);
      const waiting = await submitted('exm-expire-waiting', 354, 8);
      const graded = await submitted('exm-expire-graded', 356, 8);
      const erased = await submitted('exm-expire-erased', 358, 8);
      await fixture(`update exams.attempt_items set status = 'GRADING_AI', score = null where attempt_id = $1 and question_id = $2`, [waiting.attemptId, Q.tfFalse]);
      await owner.query('insert into exams.tombstones (user_id) values ($1)', [erased.uid]);
      // The late grade arrives before the sweep; the other messages dead-lettered.
      await owner.query(`delete from pgmq.q_exams_symbolic where message ->> 'attemptId' <> $1`, [graded.attemptId]);
      expect(await drainSymbolic({ db, grader: stubGrader({ verdict: 'CORRECT', reason: null }).g })).toMatchObject({ graded: 1 });

      const ours = [stuck, recent, waiting, graded, erased].map((e) => e.attemptId);
      const symbolic = async () => {
        const { rows } = await owner.query<{ attempt_id: string; status: string }>(
          'select attempt_id, status from exams.attempt_items where attempt_id = any($1) and question_id = $2', [ours, Q.symbolic],
        );
        return ours.map((a) => rows.find((r) => r.attempt_id === a)?.status);
      };
      expect(await expirePendingExamItems(db)).toBeGreaterThanOrEqual(2);
      const settled = ['NOT_GRADED', 'PENDING_SYMBOLIC', 'NOT_GRADED', 'GRADED', 'PENDING_SYMBOLIC'];
      expect(await symbolic()).toEqual(settled);

      // Left out of score and maxScore: 1 of 2 passes at 0.5.
      expect(contractErrors('ExamResult', await stuck.result())).toEqual([]);
      expect(await stuck.result()).toMatchObject({ gradingStatus: 'COMPLETE', score: 1, maxScore: 2, passed: true });
      expect((await stuck.events()).filter((e) => e.final)).toMatchObject([{ score: 1, maxScore: 2 }]);
      // Another item still waits for AI, so there is no final result yet.
      expect(await waiting.result()).toMatchObject({ gradingStatus: 'GRADING_AI' });
      expect((await waiting.events()).filter((e) => e.final)).toEqual([]);
      expect((await graded.events()).filter((e) => e.final)).toMatchObject([{ score: 2, maxScore: 3 }]);

      const counts = async () => {
        const n: number[] = [];
        for (const e of [stuck, recent, waiting, graded, erased]) n.push((await e.events()).length);
        return n;
      };
      const before = await counts();
      expect(await expirePendingExamItems(db)).toBe(0);
      // A re-driven message finds the item settled.
      await owner.query(`select pgmq.send('exams_symbolic', $1::jsonb)`, [JSON.stringify({ attemptId: stuck.attemptId, userId: stuck.uid, questionId: Q.symbolic, kind: 'exam' })]);
      expect(await drainSymbolic({ db, grader: stubGrader().g })).toMatchObject({ stale: 1 });
      expect(await symbolic()).toEqual(settled);
      expect(await counts()).toEqual(before);
    } finally {
      await rollback();
    }
  });

  it('scores an UNDETERMINED symbolic item 0 and finalises the attempt: no human review (ADR-0047)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-grading-undetermined');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(310), body: START })).body as Started;
      await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: true }, params: { attemptId, questionId: Q.tfTrue } });
      await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: 'x**' }, params: { attemptId, questionId: Q.symbolic } });
      await call(api.submitExam, '', { token: t, key: id(311), params: { attemptId } });
      expect(await drainSymbolic({ db, grader: stubGrader({ verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }).g })).toMatchObject({ undetermined: 1 });

      const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(result.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 1, maxScore: 3, passed: false });
      expect((result.body as { items: object[] }).items).toContainEqual(expect.objectContaining({ questionId: Q.symbolic, status: 'UNDETERMINED', score: 0 }));
      const finals = (await outbox(owner, 'exam.graded', a.uid)).filter((e) => (e.data as { final: boolean }).final);
      expect(finals).toHaveLength(1);
    } finally {
      await rollback();
    }
  });

  it('checks the final answer of a step-by-step answer first: correct gets full marks with no AI, wrong goes to AI (ADR-0047)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      // Two step-by-step questions (3 points) whose final answer the SymPy grader can check against 2*x.
      await owner.query(`update exams.question_bank set type = 'aiGraded', answer_key = '"Differentiate."', symbolic_form = '2*x',
        rubric = '[{"step": "a", "maxPoints": 1}, {"step": "b", "maxPoints": 2}]' where question_id = any($1)`, [[Q.tfFalse, Q.symbolic]]);
      await owner.query('delete from pgmq.q_exams_symbolic');
      await owner.query('delete from pgmq.q_exams_ai_requests');
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-grading-final-first');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(340), body: START })).body as Started;
      for (const [questionId, answer] of [[Q.tfTrue, true], [Q.tfFalse, "f(x) = x^2\nf'(x) = 2x"], [Q.symbolic, "f'(x) = 3x"]] as const) {
        await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
      }
      const submitted = await call(api.submitExam, '', { token: t, key: id(341), params: { attemptId } });
      expect(submitted.body).toMatchObject({ gradingStatus: 'PARTIAL' });
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_ai_requests')).rows).toEqual([{ n: 0 }]);

      const asked: string[] = [];
      const sympy: SymbolicGrader = {
        available: () => true,
        grade: async (r) => (asked.push(r.answer), { verdict: r.answer === '2x' ? 'CORRECT' : 'INCORRECT', reason: null }),
      };
      expect(await drainSymbolic({ db, grader: sympy })).toMatchObject({ graded: 1, ai: 1 });
      expect(asked.sort()).toEqual(['2x', '3x']);
      const [correctQ, wrongQ] = [Q.tfFalse, Q.symbolic];

      const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(result.body).toMatchObject({ gradingStatus: 'GRADING_AI', maxScore: 7 });
      const items = (result.body as { items: { questionId: string; status: string; score?: number }[] }).items;
      expect(items.find((i) => i.questionId === correctQ)).toMatchObject({ status: 'GRADED', score: 3 });
      expect(items.find((i) => i.questionId === wrongQ)).toMatchObject({ status: 'GRADING_AI' });

      // Only the wrong one reaches AI, told that the code found its final answer wrong.
      expect(await drainAiRequests({ db, artifacts: memoryArtifacts() })).toMatchObject({ requested: 1 });
      const [requested] = await outbox(owner, 'ai.grading.requested', a.uid);
      expect((requested?.data as { items: object[] }).items).toEqual([expect.objectContaining({ questionId: wrongQ, maxScore: 3, symbolicFinalCorrect: false })]);
      expect((await outbox(owner, 'exam.graded', a.uid)).some((e) => (e.data as { final: boolean }).final)).toBe(false);
    } finally {
      await rollback();
    }
  });

  it('grades a single exercise check synchronously, and serves the step-by-step solution with every attempt (ADR-0047)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const solution = { en: 'Expand: $x \\cdot x = x^2$.', sv: 'Utveckla: $x \\cdot x = x^2$.' };
      await owner.query('update exams.question_bank set solution = $2::jsonb where question_id = $1', [Q.symbolic, JSON.stringify(solution)]);
      await owner.query('delete from pgmq.q_exams_symbolic');
      const db = dbFor('exams');
      const sympy = stubGrader({ verdict: 'CORRECT', reason: null });
      const api = examsApi(db, NOW_MS, true, sympy.g);
      const a = await signIn(owner, NOW_MS, 'exm-grading-sync');
      const t = a.token();
      const now = await call(api.submitExerciseAttempt, '', { token: t, body: { answer: 'x*x' }, params: { exerciseId: X.symbolic } });
      expect(now.status).toBe(200);
      expect(contractErrors('AttemptGraded', now.body)).toEqual([]);
      expect(now.body).toMatchObject({ correct: true, score: 1, maxScore: 1, solution: solution.en });
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_symbolic')).rows).toEqual([{ n: 0 }]);

      // A grader timeout defers it: 202 with the solution, and the poll shows the solution too.
      const slow = examsApi(db, NOW_MS, true, stubGrader(Object.assign(new Error('timeout'), { name: 'TimeoutError' })).g);
      const deferred = await call(slow.submitExerciseAttempt, '', { token: t, body: { answer: 'x+x' }, params: { exerciseId: X.symbolic } });
      expect(deferred).toMatchObject({ status: 202, body: { status: 'GRADING_DEFERRED', solution: solution.en } });
      expect((await owner.query('select count(*)::int as n from pgmq.q_exams_symbolic')).rows).toEqual([{ n: 1 }]);
      const polled = await call(api.getExerciseAttempt, '', { token: t, params: { attemptId: (deferred.body as { attemptId: string }).attemptId } });
      expect(contractErrors('Attempt', polled.body)).toEqual([]);
      expect(polled.body).toMatchObject({ status: 'GRADING_DEFERRED', solution: solution.en });
    } finally {
      await rollback();
    }
  });

  it('serves solutions only after submit, and only to the caller', async () => {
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
    } finally {
      await rollback();
    }
  });
});
