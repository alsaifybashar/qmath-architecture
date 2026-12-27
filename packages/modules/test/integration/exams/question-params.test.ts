import type { AdminIdentity } from '@qmath/authz';
import type { EventData } from '@qmath/contracts/events';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { drainSymbolic } from '../../../src/exams/symbolic/index.js';
import type { GradeRequest } from '../../../src/exams/symbolic/index.js';
import { projectPublished } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, contractErrors, COURSE, examsApi, id, outbox, Q, seedExam, START, SYSTEM, TOPIC } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const both = (text: string) => ({ en: text, sv: text });
const variables = [{ name: 'a', min: 2, max: 99, step: 1 }, { name: 'b', min: 2, max: 99, step: 1 }];

describe.skipIf(url === undefined)('random numbers in exam questions (LRN-04a)', () => {
  it('publishes the definition, draws numbers per attempt, and grades and explains each attempt with its own', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await owner.query('delete from pgmq.q_exams_symbolic');
      const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
      const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
      const cms = createContentAdmin(dbFor('content'));
      const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
      const { topicId } = await cms.createTopic(author, courseId, { title: both('Sums') });
      const publish = createContentPublisher({
        db: dbFor('content'),
        store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async () => undefined },
        purge: async () => undefined,
      });

      /** The CMS refuses a broken definition on save, so the test puts one in the saved question. */
      const live = async (type: 'numeric' | 'symbolic', stem: string, key: string, solution: string) => {
        const { questionId } = await cms.createExamQuestion(author, courseId, {
          type, stem: both(stem), answerKey: key, variables, solution: both(solution), topicIds: [topicId],
        });
        await cms.submitVersion(author, questionId, 1);
        await cms.approveVersion(approver, questionId, 1);
        const define = (answerKey: string) =>
          owner.query('update content.questions set variables = $2, answer_key = $3 where question_id = $1', [questionId, JSON.stringify(variables), JSON.stringify(answerKey)]);
        const send = () => cms.publishVersion(approver, questionId, 1, { correlationId: 'corr-lrn-04a' });
        await define(`${key} + 1/(a - 50)`);
        await expect(send()).rejects.toMatchObject({ code: 'CONFLICT', extra: { missing: ['variables'] } });
        await define(key);
        await send();
        expect((await publish()).succeeded).toBe(1);
        const published = { itemType: 'examQuestion', itemId: questionId, version: 1, courseId, topicIds: [topicId], locales: ['en', 'sv'] } as EventData<'content.published'>;
        await dbFor('exams').run(SYSTEM, (tx) => projectPublished(tx, published, createExamContentSource(dbFor('content'))));
        return questionId;
      };
      const numeric = await live('numeric', 'Compute {{a}} · {{b}}', 'a*b', '{{a}} · {{b}} = {{a*b}}');
      const symbolic = await live('symbolic', 'Expand {{a}}(x + {{b}})', 'a*x + a*b', '{{a}}x + {{a*b}}');
      const template = id(440);
      await owner.query(
        `insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
         values ($1, $2, 1, '{"en": "Exam", "sv": "Tenta"}', 600, 2, 0.5)`,
        [template, courseId],
      );

      const api = examsApi(dbFor('exams'), NOW_MS);
      const t = (await signIn(owner, NOW_MS, 'lrn-04a-params')).token();
      type Shown = { questionId: string; stem: string }[];
      const numbers = (questions: Shown, questionId: string) => (questions.find((q) => q.questionId === questionId)?.stem.match(/\d+/g) ?? []).map(Number) as [number, number];
      const start = async (n: number) => {
        const started = await call(api.startExam, '/exams', { token: t, key: id(n), body: { templateId: template, mode: 'timed' } });
        expect(contractErrors('ExamStarted', started.body)).toEqual([]);
        expect(JSON.stringify(started.body)).not.toMatch(/\{\{|variables|answer|solution|params/i);
        return started.body as { attemptId: string; questions: Shown };
      };
      const attempts = [await start(441), await start(442)];

      // Before the submit, neither the student nor an event gets the definition, a key, a solution or the seed; no one else gets the question.
      const { rows: secret } = await owner.query<{ seed: string; keys: string[] }>(
        `select a.seed, array_agg(i.params ->> 'answer_key') as keys from exams.attempts a join exams.attempt_items i using (attempt_id) where a.attempt_id = $1 group by a.seed`,
        [attempts[0]?.attemptId],
      );
      const stranger = (await signIn(owner, NOW_MS, 'lrn-04a-stranger')).token();
      const params = { attemptId: attempts[0]?.attemptId as string };
      const seen = [await call(api.getExam, '', { token: t, params }), await call(api.listExams, '', { token: t })];
      for (const handler of [api.getExamReview, api.getExamResult]) await expect(call(handler, '', { token: t, params })).rejects.toMatchObject({ code: 'CONFLICT' });
      for (const handler of [api.getExam, api.getExamReview, api.getExamResult]) await expect(call(handler, '', { token: stranger, params })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const { rows: events } = await owner.query<{ envelope: string }>(`select o::text as envelope from exams.outbox o where o::text like '%' || $1 || '%'`, [params.attemptId]);
      expect(events.length).toBeGreaterThan(0);
      const sent = JSON.stringify([seen, events]);
      for (const hidden of [secret[0]?.seed, ...(secret[0]?.keys ?? []).filter((k) => k.includes('x')), 'variables', 'solution"', 'answer_key', '{{']) expect(sent).not.toContain(hidden);

      // The question changes while both attempts run: they keep the text, key and solution they started with.
      await owner.query(`update exams.question_bank set version = 2, stem = '{"en": "New", "sv": "Ny"}', answer_key = '"a"', solution = '{"en": "New", "sv": "Ny"}' where course_id = $1`, [courseId]);

      for (const [n, { attemptId, questions }] of attempts.entries()) {
        const state = await call(api.getExam, '', { token: t, params: { attemptId } });
        expect((state.body as { questions: Shown }).questions).toEqual(questions);
        const [a, b] = numbers(questions, numeric);
        const [c, d] = numbers(questions, symbolic);
        const save = (questionId: string, answer: unknown) => call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer }, params: { attemptId, questionId } });
        await save(numeric, a * b);
        await save(symbolic, 'x');
        await call(api.submitExam, '', { token: t, key: id(443 + n), params: { attemptId } });

        const asked: GradeRequest[] = [];
        await drainSymbolic({ db: dbFor('exams'), grader: { available: () => true, grade: async (r) => (asked.push(r), { verdict: 'INCORRECT', reason: null }) } });
        expect(asked).toEqual([{ answer: 'x', answerKey: `(${c})*x + (${c})*(${d})`, tolerance: null, units: null }]);

        const result = await call(api.getExamResult, '', { token: t, params: { attemptId } });
        expect(result.body).toMatchObject({ gradingStatus: 'COMPLETE', score: 1, maxScore: 2 });
        const review = await call(api.getExamReview, '', { token: t, params: { attemptId } });
        const solutions = Object.fromEntries((review.body as { items: { questionId: string; solution: string }[] }).items.map((i) => [i.questionId, i.solution]));
        expect(solutions).toEqual({ [numeric]: `${a} · ${b} = ${a * b}`, [symbolic]: `${c}x + ${c * d}` });
      }
    } finally {
      await rollback();
    }
  }, 60_000);

  it('keeps the fixed question for attempts that run when its first version with variables arrives', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await seedExam(owner);
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const t = (await signIn(owner, NOW_MS, 'lrn-04a-republish')).token();
      const start = async (n: number) => (await call(api.startExam, '/exams', { token: t, key: id(n), body: START })).body as { attemptId: string; questions: object[] };
      const [stored, old] = [await start(460), await start(461)];
      // `old` started before exams kept the question on the item.
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query(`update exams.attempt_items set params = '{}' where attempt_id = $1`, [old.attemptId]);
      await owner.query("select set_config('qm.actor', '', true)");

      const next = {
        itemId: Q.symbolic, itemType: 'examQuestion' as const, questionId: Q.symbolic, version: 2, courseId: COURSE, type: 'symbolic' as const,
        stem: both('{{a}}x'), answerKey: 'a*x', solution: both('{{a}}x'), topicIds: [TOPIC], premium: false, variables: [{ name: 'a', min: 3, max: 9, step: 1 }],
      };
      const published = { itemType: 'examQuestion', itemId: Q.symbolic, version: 2, courseId: COURSE, topicIds: [TOPIC], locales: ['en', 'sv'] } as EventData<'content.published'>;
      const source = { question: async () => next, template: async () => undefined };
      await db.run(SYSTEM, (tx) => projectPublished(tx, published, source));
      // A redelivery changes nothing more.
      await db.run(SYSTEM, (tx) => projectPublished(tx, published, source));

      for (const [n, { attemptId, questions }] of [stored, old].entries()) {
        const state = await call(api.getExam, '', { token: t, params: { attemptId } });
        expect((state.body as { questions: object[] }).questions).toEqual(questions);
        await call(api.saveExamAnswer, '', { method: 'PUT', token: t, body: { answer: 'x*x' }, params: { attemptId, questionId: Q.symbolic } });
        await owner.query('delete from pgmq.q_exams_symbolic');
        await call(api.submitExam, '', { token: t, key: id(462 + n), params: { attemptId } });
        const asked: GradeRequest[] = [];
        await drainSymbolic({ db, grader: { available: () => true, grade: async (r) => (asked.push(r), { verdict: 'CORRECT', reason: null }) } });
        expect(asked.map((r) => r.answerKey)).toEqual(['x^2']);
      }
      const fresh = await start(464);
      expect(JSON.stringify(fresh.questions)).toMatch(/"stem":"[3-9]x"/);
    } finally {
      await rollback();
    }
  }, 60_000);

  it('counts an attempt from before an exercise got random numbers as the first one, the only one that moves mastery', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const db = dbFor('exams');
      const api = examsApi(db, NOW_MS);
      const { uid, token } = await signIn(owner, NOW_MS, 'lrn-04d-first');
      const t = token();
      const exerciseId = id(460);
      const publish = (version: number, shape: object) =>
        db.run(SYSTEM, (tx) =>
          projectPublished(tx, { itemType: 'exercise', itemId: exerciseId, version, courseId: COURSE, topicIds: [TOPIC], locales: ['en', 'sv'] } as EventData<'content.published'>, {
            question: async () => ({ itemId: exerciseId, itemType: 'exercise', questionId: id(461), lessonId: id(462), version, courseId: COURSE, topicIds: [TOPIC], premium: false, type: 'numeric', stem: both('Compute 2 + 2'), answerKey: 4, solution: both('4'), ...shape }),
            template: async () => undefined,
          }),
        );
      const submit = (body: object) => call(api.submitExerciseAttempt, '', { token: t, params: { exerciseId }, body });
      await publish(1, {});
      expect((await submit({ answer: 5 })).body).toMatchObject({ correct: false });
      await publish(2, { stem: both('Compute {{a}} + {{b}}'), answerKey: 'a + b', solution: both('{{a + b}}'), variables });
      const { items } = (await call(api.listExerciseDraws, `/exercise-draws?ids=${exerciseId}`, { token: t })).body as { items: { draw: string; stem: string }[] };
      const sum = (items[0]?.stem.match(/\d+/g) ?? []).reduce((total, n) => total + Number(n), 0);
      expect((await submit({ answer: sum, draw: items[0]?.draw })).body).toMatchObject({ correct: true });
      expect((await outbox(owner, 'exercise.attempted', uid)).map((e) => (e.data as { attemptNo?: number }).attemptNo).sort()).toEqual([1, 2]);
    } finally {
      await rollback();
    }
  });
});
