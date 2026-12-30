import type { EventData } from '@qmath/contracts/events';
import { describe, expect, it } from 'vitest';
import type { AnswerRule } from '../../../src/content/exam-source/index.js';
import type { ModuleDb } from '../../../src/db.js';
import { drainSymbolic } from '../../../src/exams/symbolic/index.js';
import type { GradeRequest, GradeVerdict, SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import { projectPublished } from '../../../src/exams/templates/projection.js';
import type { PublishedQuestion } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, contractErrors, COURSE, examsApi, id, openGrader, START, SYSTEM, TEMPLATE, TOPIC } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const EXERCISE = id(701);
const QUESTION = id(702);
const both = (text: string) => ({ en: text, sv: `sv ${text}` });
const SECRET = /answer_?key|answer_?rule|typical|antiderivative|basis|Author/i;

type Shape = Pick<PublishedQuestion, 'type' | 'answerKey'> & Partial<PublishedQuestion>;

/** Publishes one question as an exercise and as an exam question. */
const publish = async (db: ModuleDb, version: number, shape: Shape) => {
  for (const [itemId, itemType] of [[EXERCISE, 'exercise'], [QUESTION, 'examQuestion']] as const) {
    const question: PublishedQuestion = { itemId, itemType, questionId: QUESTION, version, courseId: COURSE, stem: both('Stem'), solution: both('Solved'), topicIds: [TOPIC], premium: false, ...shape };
    const event = { itemType, itemId, version, courseId: COURSE, topicIds: [TOPIC], locales: ['en', 'sv'] } as EventData<'content.published'>;
    await db.run(SYSTEM, (tx) => projectPublished(tx, event, { question: async () => question, template: async () => undefined }));
  }
};

function stubGrader(verdict: GradeVerdict) {
  const asked: GradeRequest[] = [];
  const grader: SymbolicGrader = { available: () => true, grade: async (r) => (asked.push(r), verdict) };
  return { asked, grader };
}

async function inDatabase(test: (t: { db: ModuleDb; owner: Awaited<ReturnType<typeof rolledBackAdminDb>>['owner']; token: string }) => Promise<void>) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  try {
    await owner.query('delete from pgmq.q_exams_symbolic');
    await owner.query(
      `insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio) values ($1, $2, 1, '{"en": "Exam", "sv": "Tenta"}', 600, 1, 0.5)`,
      [TEMPLATE, COURSE],
    );
    await test({ db: dbFor('exams'), owner, token: (await signIn(owner, NOW_MS, 'lrn-71')).token() });
  } finally {
    await rollback();
  }
}

/** The same answer as an exercise at once, as an exercise after the queue, and in an exam: all that the student gets. */
async function everyWay(db: ModuleDb, token: string, answer: unknown, grader: SymbolicGrader) {
  const live = examsApi(db, NOW_MS, true, grader);
  const queued = examsApi(db, NOW_MS, true, openGrader);
  const submit = (api: typeof live) => call(api.submitExerciseAttempt, '', { token, body: { answer }, params: { exerciseId: EXERCISE } });
  const now = (await submit(live)).body;
  const { attemptId } = (await submit(queued)).body as { attemptId: string };

  const started = (await call(queued.startExam, '/exams', { token, key: id(710), body: START })).body as { attemptId: string; questions: object[] };
  const params = { attemptId: started.attemptId };
  await call(queued.saveExamAnswer, '', { method: 'PUT', token, body: { answer }, params: { ...params, questionId: QUESTION } });
  const running = (await call(queued.getExam, '', { token, params })).body as { questions: object[] };
  await call(queued.submitExam, '', { token, key: id(711), params });

  await drainSymbolic({ db, grader });
  const later = (await call(queued.getExerciseAttempt, '', { token, params: { attemptId } })).body;
  const result = (await call(queued.getExamResult, '', { token, params })).body as { items: object[] };
  expect(contractErrors('ExamStarted', started)).toEqual([]);
  expect(contractErrors('ExamResult', result)).toEqual([]);
  for (const exam of [started, running]) expect(JSON.stringify(exam)).not.toMatch(SECRET);
  return { grades: [now, later, result.items[0]], questions: [started.questions[0], running.questions[0]] };
}

const typicalErrors = [{ answer: 'first', feedback: both('Author one') }, { answer: 'second', feedback: both('Author two') }];

describe.skipIf(url === undefined)('answer rules and typical errors (LRN-71, ADR-0064)', () => {
  it.each<[AnswerRule, string, object | undefined]>([
    [{ kind: 'antiderivative', variable: 'x' }, 'x^2/2 + C', undefined],
    [{ kind: 'matrix' }, '1;2;3|4;5;6', { rows: 2, cols: 3 }],
    [{ kind: 'basis' }, '1|1', { rows: 2, cols: 1 }],
  ])('sends the rule %o and the typical errors every way, and the text of the author comes back', (rule, answerKey, grid) =>
    inDatabase(async ({ db, token }) => {
      await publish(db, 1, { type: 'symbolic', answerKey, answerRule: rule, typicalErrors });
      const { asked, grader } = stubGrader({ verdict: 'INCORRECT', reason: null, matched: 1 });
      const { grades, questions } = await everyWay(db, token, 'x', grader);
      expect(asked).toEqual(Array(3).fill({ answer: 'x', answerKey, tolerance: null, units: null, rule, typicalErrors: ['first', 'second'] }));
      for (const grade of grades) {
        expect(grade).toMatchObject({ status: 'GRADED', score: 0, feedback: 'Author two' });
        expect(JSON.stringify(grade)).not.toMatch(/typical|matched|rule/i);
      }
      for (const question of questions) expect((question as { grid?: object }).grid).toEqual(grid);
    }), 60_000);

  it('says that only the constant is missing, with 0 points', () =>
    inDatabase(async ({ db, token }) => {
      await publish(db, 1, { type: 'symbolic', answerKey: 'x + C', answerRule: { kind: 'antiderivative', variable: 'x' } });
      const { grades } = await everyWay(db, token, 'x', stubGrader({ verdict: 'INCORRECT', reason: 'MISSING_CONSTANT' }).grader);
      for (const grade of grades) expect(grade).toMatchObject({ score: 0, feedback: 'Almost right: the constant is missing.' });
    }), 60_000);

  it('asks and grades a question without them as before', () =>
    inDatabase(async ({ db, token }) => {
      await publish(db, 1, { type: 'symbolic', answerKey: 'x^2' });
      const { asked, grader } = stubGrader({ verdict: 'INCORRECT', reason: null });
      const { grades, questions } = await everyWay(db, token, 'x', grader);
      expect(asked).toEqual(Array(3).fill({ answer: 'x', answerKey: 'x^2', tolerance: null, units: null }));
      for (const grade of grades) expect(grade).toMatchObject({ score: 0, feedback: 'Not correct.' });
      for (const question of questions) expect(question).toEqual({ questionId: QUESTION, type: 'symbolic', stem: 'Stem', maxScore: 1 });
    }), 60_000);

  it.each<[string, Shape, unknown]>([
    ['mc', { type: 'mc', answerKey: ['A'], options: ['A', 'B', 'C'], typicalErrors: [{ answer: 'B', feedback: both('Author B') }, { answer: 'C', feedback: both('Author C') }] }, 'C'],
    ['numeric', { type: 'numeric', answerKey: 9.81, tolerance: 0.01, units: 'm', typicalErrors: [{ answer: 98.1, feedback: both('Author B') }, { answer: 981, feedback: both('Author C') }] }, { value: 981.01, unit: 'm' }],
  ])('compares a typical error of a %s question itself, as an exercise and in an exam', (_type, shape, answer) =>
    inDatabase(async ({ db, token }) => {
      await publish(db, 1, shape);
      const api = examsApi(db, NOW_MS);
      const graded = (await call(api.submitExerciseAttempt, '', { token, body: { answer }, params: { exerciseId: EXERCISE } })).body;
      const { attemptId } = (await call(api.startExam, '/exams', { token, key: id(720), body: START })).body as { attemptId: string };
      await call(api.saveExamAnswer, '', { method: 'PUT', token, body: { answer }, params: { attemptId, questionId: QUESTION } });
      await call(api.submitExam, '', { token, key: id(721), params: { attemptId } });
      const { items } = (await call(api.getExamResult, '', { token, params: { attemptId } })).body as { items: object[] };
      for (const grade of [graded, items[0]]) expect(grade).toMatchObject({ status: 'GRADED', score: 0, feedback: 'Author C' });
    }), 60_000);

  it('grades a waiting answer by the rule and errors it was asked with, whatever a later version has', () =>
    inDatabase(async ({ db, owner, token }) => {
      const api = examsApi(db, NOW_MS);
      const submit = async () => ((await call(api.submitExerciseAttempt, '', { token, body: { answer: 'x' }, params: { exerciseId: EXERCISE } })).body as { attemptId: string }).attemptId;
      await publish(db, 1, { type: 'symbolic', answerKey: '1|2', answerRule: { kind: 'matrix' }, typicalErrors });
      await submit();
      await publish(db, 2, { type: 'symbolic', answerKey: 'x^2' });
      const old = await submit();
      // As an attempt from before LRN-71 kept it.
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query("update exams.exercise_attempts set params = params - 'answer_rule' - 'typical_errors' where attempt_id = $1", [old]);
      await owner.query("select set_config('qm.actor', '', true)");
      await publish(db, 3, { type: 'symbolic', answerKey: '1|1', answerRule: { kind: 'basis' }, typicalErrors });

      const { asked, grader } = stubGrader({ verdict: 'INCORRECT', reason: null });
      await drainSymbolic({ db, grader });
      expect(asked).toHaveLength(2);
      expect(asked).toContainEqual({ answer: 'x', answerKey: '1|2', tolerance: null, units: null, rule: { kind: 'matrix' }, typicalErrors: ['first', 'second'] });
      expect(asked).toContainEqual({ answer: 'x', answerKey: 'x^2', tolerance: null, units: null });
    }), 60_000);

  it('keeps the rule with the drawn numbers, and the draw shows neither rule nor key', () =>
    inDatabase(async ({ db, token }) => {
      const rule = { kind: 'antiderivative', variable: 'x' } as const;
      await publish(db, 1, {
        type: 'symbolic', stem: both('Integrate {{a}}'), answerKey: 'a*x + C', solution: both('{{a}}x + C'), answerRule: rule, variables: [{ name: 'a', min: 2, max: 9, step: 1 }],
      });
      const { asked, grader } = stubGrader({ verdict: 'CORRECT', reason: null });
      const api = examsApi(db, NOW_MS, true, grader);
      const { items } = (await call(api.listExerciseDraws, `/exercise-draws?ids=${EXERCISE}`, { token })).body as { items: { draw: string }[] };
      expect(Object.keys(items[0] as object).sort()).toEqual(['draw', 'exerciseId', 'stem']);
      await call(api.submitExerciseAttempt, '', { token, body: { answer: '2x', draw: items[0]?.draw }, params: { exerciseId: EXERCISE } });
      expect(asked).toEqual([{ answer: '2x', answerKey: expect.stringMatching(/^\(\d\)\*x \+ C$/), tolerance: null, units: null, rule }]);
    }), 60_000);
});
