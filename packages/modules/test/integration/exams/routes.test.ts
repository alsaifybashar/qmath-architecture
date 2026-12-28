import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { autosubmitSweep, submitAttempt } from '../../../src/exams/autosubmit/index.js';
import { finalizeAttempt } from '../../../src/exams/repo/exams-repo.js';
import { applyConfigDeployed } from '../../../src/maintenance.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { COURSE, Q, START, SYSTEM, TEMPLATE, TOPIC, call, contractErrors, corr, examsApi, id, outbox, seedExam, X } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
// Whole seconds: the API serialises deadlines to the second.
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;

type Started = { attemptId: string; deadline: string; questions: { questionId: string }[] };

describe.skipIf(url === undefined)('exams routes against Postgres', () => {
  it('runs start, autosave, submit and result to the contract, with exam.started, exam.submitted and exam.graded', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const api = examsApi(dbFor('exams'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-journey');
      const t = a.token();

      const templates = await call(api.listTemplates, `/exam-templates?courseId=${COURSE}`, { token: t });
      expect(contractErrors('ExamTemplateList', templates.body)).toEqual([]);
      expect(templates.body).toMatchObject({ items: [{ templateId: TEMPLATE, durationSec: 600, questionCount: 3 }] });
      await expect(call(api.listTemplates, '/exam-templates?courseId=nope', { token: t })).rejects.toMatchObject({ status: 400 });

      await expect(call(api.startExam, '/exams', { token: t, body: START })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      const key = id(100);
      const started = await call(api.startExam, '/exams', { token: t, key, body: START });
      expect(started.status).toBe(201);
      expect(contractErrors('ExamStarted', started.body)).toEqual([]);
      const { attemptId, deadline, questions } = started.body as Started;
      expect(Date.parse(deadline)).toBe(NOW_MS + 600_000);
      expect(questions.map((q) => q.questionId).sort()).toEqual(Object.values(Q).sort());
      expect(JSON.stringify(started.body)).not.toMatch(/answerKey|"x\^2"/);
      // Same key and body: the stored response, no second attempt. Same key, other body: 409.
      expect(await call(api.startExam, '/exams', { token: t, key, body: START })).toEqual(started);
      await expect(call(api.startExam, '/exams', { token: t, key, body: { ...START, mode: 'adaptive' } })).rejects.toMatchObject({
        status: 409,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
      expect((await owner.query('select count(*)::int as n from exams.attempts where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 1 });
      expect((await outbox(owner, 'exam.started', a.uid)).map((e) => e.data)).toEqual([
        { userId: a.uid, attemptId, templateId: TEMPLATE, courseId: COURSE, mode: 'timed', deadline, questionCount: 3 },
      ]);

      const params = (questionId: string) => ({ attemptId, questionId });
      const save = (questionId: string, answer: unknown) =>
        call(api.saveExamAnswer, `/exams/${attemptId}/answers/${questionId}`, { method: 'PUT', token: t, body: { answer }, params: params(questionId) });
      expect(await save(Q.tfTrue, true)).toMatchObject({ status: 204 });
      expect(await save(Q.tfFalse, true)).toMatchObject({ status: 204 });
      expect(await save(Q.symbolic, 'x*x')).toMatchObject({ status: 204 });
      await expect(save(Q.tfTrue, 'yes')).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(save(id(99), true)).rejects.toMatchObject({ status: 404 });

      const state = await call(api.getExam, `/exams/${attemptId}`, { token: t, params: { attemptId } });
      expect(contractErrors('ExamState', state.body)).toEqual([]);
      expect(state.body).toMatchObject({ status: 'ACTIVE', remainingSec: 600, answers: { [Q.tfTrue]: true, [Q.symbolic]: 'x*x' } });
      const list = await call(api.listExams, '/exams?limit=1', { token: t });
      expect(contractErrors('ExamPage', list.body)).toEqual([]);
      expect(list.body).toMatchObject({ items: [{ attemptId, status: 'ACTIVE' }], nextCursor: null });
      await expect(call(api.getExamResult, `/exams/${attemptId}/result`, { token: t, params: { attemptId } })).rejects.toMatchObject({ status: 409 });

      // Submit never waits for the SymPy grader: the symbolic item is queued and the attempt is PARTIAL (ADR-0032).
      await expect(call(api.submitExam, `/exams/${attemptId}/submit`, { token: t, params: { attemptId } })).rejects.toMatchObject({ status: 400 });
      const submitKey = id(101);
      const submitted = await call(api.submitExam, `/exams/${attemptId}/submit`, { token: t, key: submitKey, params: { attemptId } });
      expect(contractErrors('ExamSubmitted', submitted.body)).toEqual([]);
      expect(submitted.body).toMatchObject({ attemptId, gradingStatus: 'PARTIAL' });
      expect(await call(api.submitExam, `/exams/${attemptId}/submit`, { token: t, key: submitKey, params: { attemptId } })).toEqual(submitted);
      await expect(call(api.submitExam, '', { token: t, key: id(102), params: { attemptId } })).rejects.toMatchObject({ status: 409 });
      await expect(save(Q.tfTrue, false)).rejects.toMatchObject({ status: 409, code: 'EXAM_CLOSED' });
      const queued = await owner.query(`select message from pgmq.q_exams_symbolic where message ->> 'attemptId' = $1`, [attemptId]);
      expect(queued.rows).toEqual([{ message: { attemptId, userId: a.uid, questionId: Q.symbolic, kind: 'exam', correlationId: corr.correlationId } }]);

      const result = await call(api.getExamResult, `/exams/${attemptId}/result`, { token: t, params: { attemptId } });
      expect(contractErrors('ExamResult', result.body)).toEqual([]);
      expect(result.body).not.toHaveProperty('score');
      expect(result.body).toMatchObject({ gradingStatus: 'PARTIAL', maxScore: 3 });
      const items = (result.body as { items: { questionId: string; status: string; score?: number }[] }).items;
      expect(Object.fromEntries(items.map((i) => [i.questionId, [i.status, i.score]]))).toEqual({
        [Q.tfTrue]: ['GRADED', 1],
        [Q.tfFalse]: ['GRADED', 0],
        [Q.symbolic]: ['PENDING_SYMBOLIC', undefined],
      });

      expect((await outbox(owner, 'exam.submitted', a.uid)).map((e) => e.data)).toMatchObject([
        { attemptId, reason: 'manual', pendingSymbolicItems: 1, pendingAiItems: 0 },
      ]);
      const graded = await outbox(owner, 'exam.graded', a.uid);
      expect(graded.map((e) => e.data)).toMatchObject([{ attemptId, final: false, score: 1, maxScore: 3, attemptNo: 1 }]);
      expect(graded[0]?.meta.correlationId).toBe(corr.correlationId);
    } finally {
      await rollback();
    }
  });

  it('runs a practice exam (mode adaptive) with the normal draw when no reader is wired, and counts it in no exam result', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const api = examsApi(dbFor('exams'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-practice');
      const t = a.token();
      const started = await call(api.startExam, '/exams', { token: t, key: id(110), body: { ...START, mode: 'adaptive' } });
      expect(contractErrors('ExamStarted', started.body)).toEqual([]);
      expect(started.body).toMatchObject({ weakTopicsUnavailable: true });
      const { attemptId } = started.body as Started;
      expect((await owner.query('select mode from exams.attempts where attempt_id = $1', [attemptId])).rows).toEqual([{ mode: 'adaptive' }]);
      await call(api.submitExam, `/exams/${attemptId}/submit`, { token: t, key: id(111), params: { attemptId } });
      expect((await owner.query('select passed from exams.attempts where attempt_id = $1', [attemptId])).rows).toEqual([{ passed: null }]);
      expect(await outbox(owner, 'exam.graded', a.uid)).toEqual([]);
      expect((await outbox(owner, 'exam.submitted', a.uid)).length).toBe(1);
    } finally {
      await rollback();
    }
  });

  it('never lets an answer typed earlier replace a newer one, whichever arrives last', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const api = examsApi(dbFor('exams'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-stale');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(150), body: START })).body as Started;
      // now() stands still inside this transaction, so the attempt starts 5 minutes ago.
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query(`update exams.attempts set created_at = now() - interval '5 minutes' where attempt_id = $1`, [attemptId]);
      await owner.query("select set_config('qm.actor', '', true)");
      const save = (questionId: string, answer: unknown, typedAgoMs?: number) =>
        call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer, typedAgoMs }, params: { attemptId, questionId } });
      const stored = async (questionId: string) =>
        (
          await owner.query(
            'select answer, extract(epoch from now() - answered_at)::int as ago from exams.attempt_items where attempt_id = $1 and question_id = $2',
            [attemptId, questionId],
          )
        ).rows[0];

      await save(Q.symbolic, 'x', 120_000);
      expect(await stored(Q.symbolic)).toEqual({ answer: 'x', ago: 120 });
      await save(Q.symbolic, 'x^2', 60_000);
      await expect(save(Q.symbolic, 'x^3', 90_000)).rejects.toMatchObject({ status: 409, code: 'CONFLICT', extra: { answer: 'x^2' } });
      expect(await stored(Q.symbolic)).toEqual({ answer: 'x^2', ago: 60 });
      // A retry of the stored answer that looks older is no conflict, and does not make the stored one older.
      expect(await save(Q.symbolic, 'x^2', 90_000)).toMatchObject({ status: 204 });
      expect(await stored(Q.symbolic)).toEqual({ answer: 'x^2', ago: 60 });
      await save(Q.symbolic, 'x^4');
      expect(await stored(Q.symbolic)).toEqual({ answer: 'x^4', ago: 0 });

      // An age without end counts from the start of the attempt: it fills an empty answer and replaces none.
      await save(Q.tfTrue, true, Number.MAX_SAFE_INTEGER);
      expect(await stored(Q.tfTrue)).toEqual({ answer: true, ago: 300 });
      await save(Q.tfTrue, false, 299_000);
      await expect(save(Q.tfTrue, true, Number.MAX_SAFE_INTEGER)).rejects.toMatchObject({ code: 'CONFLICT', extra: { answer: false } });
    } finally {
      await rollback();
    }
  });

  it('writes exam.graded in the transaction of the grade: a failed submit leaves neither the grade nor the event (ADR-0010)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const a = await signIn(owner, NOW_MS, 'exm10-atomic');
      const { attemptId } = (await call(examsApi(db, NOW_MS).startExam, '/exams', { token: a.token(), key: id(110), body: START })).body as Started;

      const boom = new Error('crash after the outbox write');
      await expect(
        db.run(SYSTEM, async (tx) => {
          expect(await submitAttempt(tx, a.uid, attemptId, 'manual', corr.correlationId, NOW_MS)).toMatchObject({ gradingStatus: 'COMPLETE' });
          throw boom;
        }),
      ).rejects.toBe(boom);
      expect((await owner.query('select status, grading_status from exams.attempts where attempt_id = $1', [attemptId])).rows).toEqual([
        { status: 'ACTIVE', grading_status: null },
      ]);
      expect(await outbox(owner, 'exam.graded', a.uid)).toEqual([]);
      expect(await outbox(owner, 'exam.submitted', a.uid)).toEqual([]);
      expect((await owner.query(`select 1 from pgmq.q_exams_symbolic where message ->> 'attemptId' = $1`, [attemptId])).rows).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('replaces a final grade with a later corrected one and emits each change once (ADR-0045)', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      // The second question is AI-graded here.
      await owner.query(`update exams.question_bank set type = 'aiGraded', answer_key = '"Because."', rubric = '[{"step": "s", "maxPoints": 1}]'
        where question_id = $1`, [Q.tfFalse]);
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-regrade');
      const t = a.token();
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(120), body: START })).body as Started;
      for (const [questionId, answer] of [[Q.tfTrue, true], [Q.tfFalse, 'It is odd.'], [Q.symbolic, 'x*x']] as const) {
        await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
      }
      await call(api.submitExam, '', { token: t, key: id(121), params: { attemptId } });

      // The SymPy grader's write-back and the AI grade, written directly.
      await db.run(SYSTEM, async (tx) => {
        await tx.query(`update exams.attempt_items set status = 'GRADED', score = 1 where attempt_id = $1 and question_id = $2`, [attemptId, Q.symbolic]);
        await tx.query(`update exams.attempt_items set status = 'GRADED', score = 0 where attempt_id = $1 and question_id = $2`, [attemptId, Q.tfFalse]);
        await finalizeAttempt(tx, a.uid, attemptId, corr);
      });
      const first = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(first.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 2, maxScore: 3, passed: true });

      // A later grade of the same item (for example a replay) corrects it: the corrected final replaces the first.
      await db.run(SYSTEM, async (tx) => {
        await tx.query(`update exams.attempt_items set score = 1 where attempt_id = $1 and question_id = $2`, [attemptId, Q.tfFalse]);
        await finalizeAttempt(tx, a.uid, attemptId, corr);
      });
      const corrected = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(contractErrors('ExamResult', corrected.body)).toEqual([]);
      expect(corrected.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 3, maxScore: 3, passed: true });

      // Nothing changed: no further event.
      await db.run(SYSTEM, (tx) => finalizeAttempt(tx, a.uid, attemptId, corr));
      const finals = (await outbox(owner, 'exam.graded', a.uid)).map((e) => e.data).filter((d) => (d as { final: boolean }).final);
      expect(finals).toHaveLength(2);
      expect(finals.map((d) => (d as { score: number }).score).sort()).toEqual([2, 3]);
      expect(finals[0]).toMatchObject({ attemptId, templateId: TEMPLATE, courseId: COURSE, attemptNo: 1, perTopic: [{ topicId: TOPIC, max: 3 }] });
      const stored = await owner.query('select score, passed, grading_status from exams.attempts where attempt_id = $1', [attemptId]);
      expect(stored.rows).toEqual([{ score: '3', passed: true, grading_status: 'COMPLETE' }]);
    } finally {
      await rollback();
    }
  });

  it("draws only questions the template's selection allows, and refuses a template its pool cannot fill", async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.templates set selection = '{"types": ["tf"]}' where template_id = $1`, [TEMPLATE]);
      const a = await signIn(owner, NOW_MS, 'exm10-selection');
      // Three questions wanted, two true/false questions published: drawExam answers 409.
      const api = examsApi(dbFor('exams'), NOW_MS);
      await expect(call(api.startExam, '/exams', { token: a.token(), key: id(125), body: START })).rejects.toMatchObject({
        status: 409,
      });
      await owner.query(`update exams.templates set question_count = 2 where template_id = $1`, [TEMPLATE]);
      const started = await call(api.startExam, '/exams', { token: a.token(), key: id(126), body: START });
      expect((started.body as Started).questions.map((q) => q.questionId).sort()).toEqual([Q.tfTrue, Q.tfFalse].sort());
      // ADR-0045 §3: a template without a pass mark starts nothing.
      await owner.query(`update exams.templates set pass_ratio = null where template_id = $1`, [TEMPLATE]);
      await expect(call(api.startExam, '/exams', { token: a.token(), key: id(127), body: START })).rejects.toMatchObject({ status: 409 });
    } finally {
      await rollback();
    }
  });

  it('closes expired attempts: autosave refused by the app and the database clock, lazy submit on read, and the exam-autosubmit sweep', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner, { durationSec: 60 });
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-expiry');
      const t = a.token();
      const start = async (n: number) => ((await call(api.startExam, '/exams', { token: t, key: id(n), body: START })).body as Started).attemptId;
      const [lazy, swept, early] = [await start(130), await start(131), await start(132)];

      const later = examsApi(db, NOW_MS + 60_000 + 15_001);
      await expect(
        call(later.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: true }, params: { attemptId: lazy, questionId: Q.tfTrue } }),
      ).rejects.toMatchObject({ status: 409, code: 'EXAM_CLOSED' });
      // The app clock says open, the database clock says closed: exams.guard_student_writes wins.
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query(`update exams.attempts set deadline = now() - interval '1 minute' where attempt_id = $1`, [early]);
      await expect(
        call(examsApi(db, NOW_MS - 600_000).saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: true }, params: { attemptId: early, questionId: Q.tfTrue } }),
      ).rejects.toMatchObject({ status: 409, code: 'EXAM_CLOSED' });

      const state = await call(later.getExam, '', { token: t, params: { attemptId: lazy } });
      expect(state.body).toMatchObject({ status: 'SUBMITTED', remainingSec: 0 });
      const closedAfter = await owner.query('select extract(epoch from submitted_at - deadline)::int as sec from exams.attempts where attempt_id = $1', [lazy]);
      expect(closedAfter.rows).toEqual([{ sec: 15 }]);

      const errors: string[] = [];
      const sweep = await autosubmitSweep(db, { now: NOW_MS + 60_000 + 15_001, onError: (attemptId) => errors.push(attemptId) });
      expect(errors).toEqual([]);
      expect(sweep.submitted).toBeGreaterThanOrEqual(2);
      const statuses = await owner.query(`select attempt_id, status from exams.attempts where user_id = $1 order by attempt_id`, [a.uid]);
      expect(statuses.rows.every((r: { status: string }) => r.status === 'SUBMITTED')).toBe(true);
      const again = await autosubmitSweep(db, { now: NOW_MS + 60_000 + 15_001 });
      expect(again.submitted).toBe(0);

      const submittedEvents = (await outbox(owner, 'exam.submitted', a.uid)).map((e) => e.data as { attemptId: string; reason: string });
      expect(submittedEvents.map((d) => [d.attemptId, d.reason]).sort()).toEqual([[early, 'timeout'], [lazy, 'timeout'], [swept, 'timeout']].sort());
      expect((await outbox(owner, 'exam.graded', a.uid)).map((e) => (e.data as { attemptId: string }).attemptId).sort()).toEqual([early, lazy, swept].sort());
    } finally {
      await rollback();
    }
  });

  it('grades exercises in process, defers symbolic ones to exams_symbolic, and pages the history', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const api = examsApi(dbFor('exams'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-exercise');
      const t = a.token();
      const attempt = (exerciseId: string, answer: unknown, key?: string) =>
        call(api.submitExerciseAttempt, '', { token: t, body: { answer }, params: { exerciseId }, ...(key === undefined ? {} : { key }) });

      const graded = await attempt(X.tfTrue, true, id(140));
      expect(graded.status).toBe(200);
      expect(contractErrors('AttemptGraded', graded.body)).toEqual([]);
      expect(graded.body).toMatchObject({ correct: true, score: 1, maxScore: 1 });
      expect(await attempt(X.tfTrue, true, id(140))).toEqual(graded);
      await expect(attempt(X.tfTrue, false, id(140))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
      await expect(attempt(X.tfTrue, 'x')).rejects.toMatchObject({ status: 400 });
      await expect(attempt(id(98), true)).rejects.toMatchObject({ status: 404 });

      // examsApi's SymPy grader has an open breaker, so the check is deferred, with the solution (ADR-0047).
      const deferred = await attempt(X.symbolic, 'x*x');
      expect(deferred.status).toBe(202);
      expect(contractErrors('AttemptPending', deferred.body)).toEqual([]);
      const { attemptId } = deferred.body as { attemptId: string };
      expect(deferred.body).toEqual({ attemptId, status: 'GRADING_DEFERRED', solution: 'x^2' });
      const queued = await owner.query(`select message from pgmq.q_exams_symbolic where message ->> 'attemptId' = $1`, [attemptId]);
      expect(queued.rows).toEqual([{ message: { attemptId, userId: a.uid, questionId: Q.symbolic, kind: 'exercise', correlationId: corr.correlationId } }]);

      const one = await call(api.getExerciseAttempt, '', { token: t, params: { attemptId } });
      expect(contractErrors('Attempt', one.body)).toEqual([]);
      // A later ULID, so it pages first (attempt IDs order the history).
      await call(examsApi(dbFor('exams'), NOW_MS + 1000).submitExerciseAttempt, '', { token: t, body: { answer: false }, params: { exerciseId: X.tfTrue } });
      const page = await call(api.listExerciseAttempts, '?limit=1', { token: t, params: { exerciseId: X.tfTrue } });
      expect(contractErrors('AttemptPage', page.body)).toEqual([]);
      const { items, nextCursor } = page.body as { items: { correct: boolean }[]; nextCursor: string };
      expect(items).toMatchObject([{ correct: false }]);
      const rest = await call(api.listExerciseAttempts, `?limit=1&cursor=${nextCursor}`, { token: t, params: { exerciseId: X.tfTrue } });
      expect(rest.body).toMatchObject({ items: [{ correct: true }], nextCursor: null });
    } finally {
      await rollback();
    }
  });

  it("returns the caller's latest attempt per exercise of a lesson, premium ones only with an entitlement, page by page", async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const LESSON = id(160);
      await owner.query(`update exams.question_bank set lesson_id = $1 where item_type = 'exercise'`, [LESSON]);
      await owner.query(`update exams.question_bank set premium = true where item_id = $1`, [X.symbolic]);
      const db = dbFor('exams');
      const a = await signIn(owner, NOW_MS, 'exm-latest-a');
      const b = await signIn(owner, NOW_MS, 'exm-latest-b');
      const t = a.token();
      const submit = (nowMs: number, exerciseId: string, answer: unknown) =>
        call(examsApi(db, nowMs).submitExerciseAttempt, '', { token: t, body: { answer }, params: { exerciseId } });
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [a.uid]);
      await submit(NOW_MS, X.tfTrue, false);
      await submit(NOW_MS + 1000, X.tfTrue, true);
      await submit(NOW_MS, X.tfFalse, true);
      const deferred = await submit(NOW_MS, X.symbolic, 'x*x');
      expect(deferred.status).toBe(202);
      const { attemptId } = deferred.body as { attemptId: string };

      const api = examsApi(db, NOW_MS);
      const poll = (token: string) => call(api.getExerciseAttempt, '', { token, params: { attemptId } });
      const history = (exerciseId: string) => call(api.listExerciseAttempts, '', { token: t, params: { exerciseId } });
      expect((await poll(t)).body).toMatchObject({ attemptId, status: 'GRADING_DEFERRED', solution: 'x^2' });
      expect((await history(X.symbolic)).body).toMatchObject({ items: [{ attemptId, solution: 'x^2' }] });
      const latest = (token: string | undefined, query = '', lessonId = LESSON) =>
        call(api.listLatestLessonExerciseAttempts, `/lessons/${lessonId}/exercise-attempts/latest${query}`, { token, params: { lessonId } });
      const all = await latest(t);
      expect(contractErrors('AttemptPage', all.body)).toEqual([]);
      expect(all.body).toMatchObject({
        items: [
          { exerciseId: X.tfTrue, status: 'GRADED', correct: true, score: 1 },
          { exerciseId: X.tfFalse, status: 'GRADED', correct: false, score: 0 },
          { exerciseId: X.symbolic, status: 'GRADING_DEFERRED', solution: 'x^2' },
        ],
        nextCursor: null,
      });
      const first = (await latest(t, '?limit=2')).body as { items: { exerciseId: string }[]; nextCursor: string };
      expect(first.items.map((i) => i.exerciseId)).toEqual([X.tfTrue, X.tfFalse]);
      expect((await latest(t, `?limit=2&cursor=${first.nextCursor}`)).body).toMatchObject({ items: [{ exerciseId: X.symbolic }], nextCursor: null });

      await owner.query(`update exams.entitlements set tier = 'free' where user_id = $1`, [a.uid]);
      const shown = async () => ((await latest(t)).body as { items: { exerciseId: string }[] }).items.map((i) => i.exerciseId);
      expect(await shown()).toEqual([X.tfTrue, X.tfFalse]);
      // Downgraded: the student's own premium attempt stays readable, its solution does not; a free exercise keeps it.
      const polled = await poll(t);
      expect(contractErrors('Attempt', polled.body)).toEqual([]);
      expect(polled.body).toEqual({ attemptId, exerciseId: X.symbolic, status: 'GRADING_DEFERRED', maxScore: 1, submittedAt: expect.any(String) });
      const premiumHistory = await history(X.symbolic);
      expect(contractErrors('AttemptPage', premiumHistory.body)).toEqual([]);
      expect(premiumHistory.body).toEqual({ items: [polled.body], nextCursor: null });
      expect((await history(X.tfTrue)).body).toMatchObject({ items: [{ correct: true, solution: 'true' }, { correct: false, solution: 'true' }] });
      await expect(poll(b.token())).rejects.toMatchObject({ status: 404 });
      await owner.query(`update exams.question_bank set unpublished_at = now() where item_id = $1`, [X.tfFalse]);
      expect(await shown()).toEqual([X.tfTrue]);
      expect((await latest(b.token())).body).toEqual({ items: [], nextCursor: null });
      expect((await latest(t, '', id(161))).body).toEqual({ items: [], nextCursor: null });
      await expect(latest(a.token({ drop: ['qm:uid'] }))).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    } finally {
      await rollback();
    }
  });

  it("serves a premium exam's state and review only while the entitlement copy is premium; the result stays the student's", async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      await owner.query(`update exams.templates set premium = true where template_id = $1`, [TEMPLATE]);
      await owner.query(`update exams.question_bank set premium = true where item_id = $1`, [Q.symbolic]);
      const api = examsApi(dbFor('exams'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm-review-premium-a');
      const b = await signIn(owner, NOW_MS, 'exm-review-premium-b');
      const t = a.token();
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [a.uid]);
      const { attemptId } = (await call(api.startExam, '/exams', { token: t, key: id(170), body: START })).body as Started;
      await call(api.submitExam, '', { token: t, key: id(171), params: { attemptId } });
      const review = (token: string) => call(api.getExamReview, '', { token, params: { attemptId } });
      const state = (token: string) => call(api.getExam, '', { token, params: { attemptId } });

      const entitled = await review(t);
      expect(contractErrors('ExamReview', entitled.body)).toEqual([]);
      expect((entitled.body as { items: object[] }).items).toContainEqual(expect.objectContaining({ questionId: Q.symbolic, solution: 'x^2' }));
      expect(contractErrors('ExamState', (await state(t)).body)).toEqual([]);

      await owner.query(`update exams.entitlements set tier = 'free' where user_id = $1`, [a.uid]);
      await expect(review(t)).rejects.toMatchObject({ status: 403, code: 'TIER_REQUIRED' });
      await expect(state(t)).rejects.toMatchObject({ status: 403, code: 'TIER_REQUIRED' });
      const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
      expect(contractErrors('ExamResult', result.body)).toEqual([]);
      expect(result.body).toMatchObject({ attemptId, maxScore: 3 });
      await expect(review(b.token())).rejects.toMatchObject({ status: 404 });
    } finally {
      await rollback();
    }
  });

  it("isolates students by qm:uid: another student's attempt is not found, and the database refuses direct writes", async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-rls-a');
      const b = await signIn(owner, NOW_MS, 'exm10-rls-b');
      const { attemptId } = (await call(api.startExam, '/exams', { token: a.token(), key: id(150), body: START })).body as Started;
      await call(api.submitExerciseAttempt, '', { token: a.token(), body: { answer: true }, params: { exerciseId: X.tfTrue } });
      const tb = b.token();

      await expect(call(api.getExam, '', { token: tb, params: { attemptId } })).rejects.toMatchObject({ status: 404 });
      await expect(call(api.getExamResult, '', { token: tb, params: { attemptId } })).rejects.toMatchObject({ status: 404 });
      await expect(call(api.saveExamAnswer, '', { method: 'PUT', token: tb, body: { answer: false }, params: { attemptId, questionId: Q.tfTrue } })).rejects.toMatchObject({
        status: 404,
      });
      await expect(call(api.submitExam, '', { token: tb, key: id(151), params: { attemptId } })).rejects.toMatchObject({ status: 404 });
      expect((await call(api.listExams, '', { token: tb })).body).toEqual({ items: [], nextCursor: null });
      expect((await call(api.listExerciseAttempts, '', { token: tb, params: { exerciseId: X.tfTrue } })).body).toEqual({ items: [], nextCursor: null });
      for (const token of [undefined, a.token({ drop: ['qm:uid'] })]) {
        await expect(call(api.listExams, '', { token })).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      }

      const asB = { kind: 'student', claims: { 'qm:uid': b.uid } } as const;
      const seen = await db.run(asB, (tx) =>
        tx.query<{ n: number }>(
          `select (select count(*) from exams.attempts) + (select count(*) from exams.attempt_items) + (select count(*) from exams.exercise_attempts)
                + (select count(*) from exams.review_requests) + (select count(*) from exams.idempotency_keys) as n`,
        ),
      );
      expect(Number(seen.rows[0]?.n)).toBe(0);
      const updated = await db.run(asB, (tx) => tx.query(`update exams.attempts set status = 'SUBMITTED', submitted_at = now() where attempt_id = $1 returning 1`, [attemptId]));
      expect(updated.rows).toHaveLength(0);
      const asA = { kind: 'student', claims: { 'qm:uid': a.uid } } as const;
      // The owner may submit but not grade their own attempt, nor create rows the module creates.
      await expect(db.run(asA, (tx) => tx.query(`update exams.attempt_items set score = 99 where attempt_id = $1`, [attemptId]))).rejects.toThrow(/only save answers/);
      await expect(
        db.run(asA, (tx) => tx.query(`insert into exams.attempts (attempt_id, user_id, mode, seed, deadline) values ($1, $2, 'timed', 1, now())`, [id(152), a.uid])),
      ).rejects.toThrow(/created by the module/);
      await expect(
        db.run(asB, (tx) => tx.query(`insert into exams.review_requests (request_id, user_id, attempt_id, question_id, reason) values ($1, $2, $3, $4, 'x')`, [
          id(153), a.uid, attemptId, Q.tfTrue,
        ])),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await rollback();
    }
  });

  it('answers 503 MAINTENANCE on every student route in maintenance while health stays up', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const a = await signIn(owner, NOW_MS, 'exm10-maint');
      const t = a.token();
      await owner.query('delete from exams.maintenance_state');
      await db.run(SYSTEM, (tx) => applyConfigDeployed(tx, 'exams', { version: 'it-1', modulesInMaintenance: ['exams'] }, '2099-01-01T00:00:00Z'));
      const p = { attemptId: id(160), questionId: Q.tfTrue, exerciseId: X.tfTrue, lessonId: id(163) };
      const calls = [
        () => call(api.listTemplates, '/exam-templates', { token: t }),
        () => call(api.startExam, '/exams', { token: t, key: id(161), body: START }),
        () => call(api.listExams, '/exams', { token: t }),
        () => call(api.getExam, '', { token: t, params: p }),
        () => call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: true }, params: p }),
        () => call(api.submitExam, '', { token: t, key: id(162), params: p }),
        () => call(api.getExamResult, '', { token: t, params: p }),
        () => call(api.submitExerciseAttempt, '', { token: t, body: { answer: true }, params: p }),
        () => call(api.listExerciseAttempts, '', { token: t, params: p }),
        () => call(api.getExerciseAttempt, '', { token: t, params: p }),
        () => call(api.listLatestLessonExerciseAttempts, '', { token: t, params: p }),
        () => call(api.listMistakes, '/mistakes', { token: t }),
      ];
      for (const route of calls) await expect(route()).rejects.toMatchObject({ status: 503, code: 'MAINTENANCE' });
      const health = await call(api.getHealth, '/health');
      expect(health).toMatchObject({ status: 200, body: { status: 'ok', module: 'exams', version: 'it' } });
      expect(contractErrors('Health', health.body, 'shared')).toEqual([]);
      expect((await owner.query('select count(*)::int as n from exams.attempts where user_id = $1', [a.uid])).rows[0]).toEqual({ n: 0 });
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 DEPENDENCY_UNAVAILABLE with the database or configuration missing', async () => {
    const down = createModuleDb('exams', { connectionString: 'postgresql://qm_exams:x@127.0.0.1:1/postgres' });
    try {
      await expect(call(examsApi(down, NOW_MS).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    } finally {
      await down.end();
    }
    const { dbFor, rollback } = await rolledBackAdminDb(url as string);
    try {
      await expect(call(examsApi(dbFor('exams'), NOW_MS, false).getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      expect((await call(examsApi(dbFor('exams'), NOW_MS).getHealth, '/health')).status).toBe(200);
    } finally {
      await rollback();
    }
  });
});
