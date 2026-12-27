import { readFileSync } from 'node:fs';
import type { AdminIdentity } from '@qmath/authz';
import { ulid } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { createContentAdmin, questionExamples, type ExamQuestionInput } from '../../../src/content/admin/index.js';
import { toExercise } from '../../../src/content/domain/catalog.js';
import { createExamContentSource } from '../../../src/content/exam-source/index.js';
import { createContentPublisher } from '../../../src/content/publisher/index.js';
import { rolledBackContentDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const CORR = { correlationId: 'corr-content-random-0001' };
const both = (text: string) => ({ en: text, sv: text });
const variables = [{ name: 'a', min: 2, max: 9, step: 1 }, { name: 'b', min: -5, max: 5, step: 0.5, exclude: [0, 1] }];
const numeric = { type: 'numeric' as const, stem: both('Compute ${{a}} \\cdot {{b}}$.'), answerKey: 'a*b', solution: both('It is ${{a*b}}$.'), variables };
const symbolic = { type: 'symbolic' as const, stem: both('Expand ${{a}}(x + {{b}})$.'), answerKey: 'a*x + a*b', solution: both('${{a}}x + {{a*b}}$'), variables };

async function setup() {
  const { db, owner, rollback } = await rolledBackContentDb(url as string);
  const author: AdminIdentity = { adminId: ulid(), groups: ['cms-editor'] };
  const approver: AdminIdentity = { adminId: ulid(), groups: ['cms-reviewer'] };
  const cms = createContentAdmin(db);
  const { courseId } = await cms.createCourse(author, { title: both('Synthetic course') });
  const { topicId } = await cms.createTopic(author, courseId, { title: both('Products') });
  const run = createContentPublisher({
    db,
    store: { putPublic: async () => undefined, putPremium: async () => undefined, putPrivate: async () => undefined },
    purge: async () => undefined,
  });
  const publish = async (itemId: string, version: number) => {
    await cms.submitVersion(author, itemId, version);
    await cms.approveVersion(approver, itemId, version);
    await cms.publishVersion(approver, itemId, version, CORR);
    expect((await run()).succeeded).toBe(1);
  };
  const create = (q: Omit<ExamQuestionInput, 'topicIds'>) => cms.createExamQuestion(author, courseId, { ...q, topicIds: [topicId] });
  return { db, owner, rollback, author, approver, cms, courseId, topicId, publish, create };
}

describe.skipIf(url === undefined)('random numbers written in the CMS (LRN-04b)', () => {
  it('saves them, keeps them on an edit, drops them when they are removed, and publishes the definition', async () => {
    const { db, owner, rollback, author, cms, publish, create } = await setup();
    try {
      const { questionId: id } = await create(numeric);
      const read = await cms.getQuestion(author, id);
      expect(read).toMatchObject({ version: 1, variables, answerKey: 'a*b' });
      expect(questionExamples(read)).toHaveLength(3);

      await cms.updateQuestion(author, id, { ...numeric, tolerance: 0.5 });
      expect(await cms.getQuestion(author, id)).toMatchObject({ version: 2, variables, tolerance: 0.5 });
      await publish(id, 2);
      expect(await createExamContentSource(db).question(id, 2)).toMatchObject({ answerKey: 'a*b', variables });

      await cms.updateQuestion(author, id, { type: 'numeric', stem: both('Compute 2 + 2.'), answerKey: 4 });
      expect(await cms.getQuestion(author, id)).not.toHaveProperty('variables');
      const { rows } = await owner.query('select version, variables is null as plain from content.questions where question_id = $1 order by version', [id]);
      expect(rows).toEqual([{ version: 1, plain: false }, { version: 2, plain: false }, { version: 3, plain: true }]);

      const other = await create(symbolic);
      expect(await cms.getQuestion(author, other.questionId)).toMatchObject({ variables, answerKey: 'a*x + a*b' });
      await publish(other.questionId, 1);
      expect((await cms.listQuestions(author, { cursor: undefined, limit: 1 })).items[0]).toMatchObject({ questionId: other.questionId, variables });
    } finally {
      await rollback();
    }
  });

  it('takes them in an exercise in each of the three ways, and never gives a student the text or the definition', async () => {
    const { db, owner, rollback, author, cms, courseId, topicId, publish, create } = await setup();
    try {
      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
      const shown = async (itemId: string) => {
        const { rows } = await db.run({ kind: 'system' }, (tx) =>
          tx.query<{ exercise_id: string; body: unknown }>(`select i.id as exercise_id, v.body from content.items i join content.item_versions v on v.item_id = i.id and v.version = i.published_version and v.locale = 'en' where i.id = $1`, [itemId]),
        );
        return toExercise(rows[0] as Parameters<typeof toExercise>[0]);
      };
      const hidden = (exerciseId: string, type: string) => ({ exerciseId, type, stem: '', randomNumbers: true });

      const made = await cms.createExercise(author, courseId, { ...numeric, lessonId, topicIds: [topicId] });
      await publish(made.questionId, 1);
      expect(await shown(made.questionId)).toEqual(hidden(made.questionId, 'numeric'));
      const { rows } = await owner.query('select body from content.item_versions where item_id = $1', [made.questionId]);
      expect(rows.map((r) => [r.body.stem, r.body.markdown, 'variables' in r.body])).toEqual([['', numeric.stem.en, false], ['', numeric.stem.en, false]]);

      const plain = { type: 'numeric' as const, stem: both('Compute 3 + 4.'), answerKey: 7, solution: both('7') };
      await cms.updateQuestion(author, made.questionId, plain);
      await publish(made.questionId, 2);
      expect(await shown(made.questionId)).toEqual({ exerciseId: made.questionId, type: 'numeric', stem: plain.stem.en });
      await cms.updateQuestion(author, made.questionId, numeric);
      await publish(made.questionId, 3);
      expect(await shown(made.questionId)).toEqual(hidden(made.questionId, 'numeric'));

      // One question can back both (ADR-0049).
      const exam = await create(symbolic);
      const attached = await cms.attachItem(author, exam.questionId, { itemType: 'exercise', lessonId });
      await publish(exam.questionId, 1);
      await publish(attached.itemId, 1);
      expect(await shown(attached.itemId)).toEqual(hidden(attached.itemId, 'symbolic'));
    } finally {
      await rollback();
    }
  });

  it('refuses a {{a}} without random numbers in a course file, at its place, and imports nothing', async () => {
    const { owner, rollback, author, cms, courseId } = await setup();
    try {
      const question = { type: 'numeric' as const, stem: both('Compute 2 + 2.'), answerKey: 4, topics: [both('Sums')] };
      const file = { examQuestions: [question, { ...question, stem: both('Compute 3 + 3.'), solution: { en: '6', sv: '{{a}}' } }] };
      await expect(cms.importFile(author, courseId, file)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        extra: { errors: [{ path: 'examQuestions.1.solution.sv', placeholder: '{{a}}' }] },
      });
      expect((await owner.query('select 1 from content.items where course_id = $1', [courseId])).rows).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('imports them from a course file, and refuses the whole file for a wrong definition, at its place', async () => {
    const { owner, rollback, author, cms, courseId } = await setup();
    try {
      const topics = [both('Sums')];
      const lesson = { title: both('Lesson'), versions: { en: { body: 'Text' }, sv: { body: 'Text' } } };
      const refused = (path: string) => ({ code: 'VALIDATION_FAILED', extra: { errors: [expect.objectContaining({ path })] } });
      const other = { ...symbolic, topics };
      const wrong = { ...numeric, topics, variables: [{ name: 'a', min: 2, max: 9, step: 1 }, { name: 'b', min: -5, max: 5, step: 0 }] };
      await expect(cms.importFile(author, courseId, { examQuestions: [other, wrong] })).rejects.toMatchObject(refused('examQuestions.1.variables.1'));
      await expect(cms.importFile(author, courseId, { examQuestions: [other, { ...numeric, topics, answerKey: '1/(a-5)', tolerance: 0.1 }] })).rejects.toMatchObject(refused('examQuestions.1.answerKey'));
      const bad = { ...numeric, topics, answerKey: 'c' };
      await expect(cms.importFile(author, courseId, { lesson, exercises: [other, bad] })).rejects.toMatchObject(refused('exercises.1.answerKey'));
      expect((await owner.query('select 1 from content.items where course_id = $1', [courseId])).rows).toEqual([]);

      await expect(cms.importFile(author, courseId, { examQuestions: [other, { ...numeric, topics }] })).resolves.toMatchObject({ examQuestions: 2 });
      const third = { ...numeric, topics, stem: both('Multiply ${{a}} \\cdot {{b}}$.') };
      expect((await cms.listQuestions(author, { cursor: undefined, limit: 2 })).items).toEqual([expect.objectContaining({ answerKey: 'a*b', variables }), expect.objectContaining({ answerKey: 'a*x + a*b', variables })]);
      await expect(cms.importFile(author, courseId, { lesson, exercises: [third] })).resolves.toMatchObject({ exercises: 1 });
    } finally {
      await rollback();
    }
  });

  it('RB-03: its queries, run as written, list the live questions and count the exams that depend on them', async () => {
    const { owner, rollback, publish, create, cms, author, courseId } = await setup();
    try {
      const runbook = readFileSync(new URL('../../../../../docs/operations/runbooks/rb-03-deploy-rollback.md', import.meta.url), 'utf8');
      // `~~~sql`, because the erasure test runs every ```sql block of the runbook as one sequence.
      const [live, waiting, running, lostHints, ...rest] = [...runbook.matchAll(/~~~sql\n([\s\S]*?)~~~/g)].map((m) => m[1] as string);
      expect(rest).toEqual([]);
      for (const sql of [live, waiting, running, lostHints]) expect(sql?.trim()).toMatch(/^select [^;]*;$/);
      const rows = async (sql: string | undefined) => (await owner.query(sql as string)).rows as Record<string, unknown>[];
      const mine = async (ids: string[]) => (await rows(live)).filter((r) => ids.includes(r['item_id'] as string));

      const [random, draft, plain] = [await create(numeric), await create(symbolic), await create({ type: 'numeric', stem: both('Compute 2 + 2.'), answerKey: 4, solution: both('$2 + 2 = 4$') })];
      const ids = [random, draft, plain].map((q) => q.questionId);
      await publish(random.questionId, 1);
      await publish(plain.questionId, 1);
      expect(await mine(ids)).toEqual([{ item_id: random.questionId, item_type: 'examQuestion', admin_page: `/content/items/${random.questionId}`, version: 1, question: numeric.stem.en }]);

      const { itemId: lessonId } = await cms.createLesson(author, courseId, { title: both('Lesson') });
      const exercise = await cms.attachItem(author, random.questionId, { itemType: 'exercise', lessonId });
      await publish(exercise.itemId, 1);
      expect(await mine([exercise.itemId])).toEqual([expect.objectContaining({ item_type: 'exercise', question: numeric.stem.en })]);

      const hinted = { type: 'numeric' as const, stem: both('Compute 2 + 2.'), answerKey: 4, solution: both('It is 4.') };
      const [lost, kept] = [await create({ ...hinted, hints: [both('Old')] }), await create({ ...hinted, hints: [both('Kept')] })];
      await cms.updateQuestion(author, lost.questionId, { ...hinted, hints: [{ en: 'Use $\\frac{1}{2}$.\n\n"Half"', sv: 'Använd $\\frac{1}{2}$.' }, both('Count')] });
      await cms.updateQuestion(author, lost.questionId, hinted);
      await cms.updateQuestion(author, lost.questionId, hinted);
      await cms.updateQuestion(author, kept.questionId, { ...hinted, hints: [both('Kept')] });
      await owner.query("update content.questions set created_at = timestamptz '2027-01-01 10:00Z' + version * interval '1 day' where question_id = $1", [lost.questionId]);
      const found = await owner.query(lostHints as string);
      // Text, type 25: JSON would show an operator each backslash twice, and the driver hides that.
      expect(found.fields.filter((f) => f.name.startsWith('hint_')).map((f) => f.dataTypeID)).toEqual(Array.from({ length: 6 }, () => 25));
      expect(found.rows.filter((r: Record<string, unknown>) => [...ids, lost.questionId, kept.questionId].includes(r['question_id'] as string))).toEqual([
        {
          question_id: lost.questionId, admin_page: `/content/questions?edit=${lost.questionId}`, version: 2, last_saved_at: new Date('2027-01-05T10:00:00Z'),
          hint_1_sv: 'Använd $\\frac{1}{2}$.', hint_1_en: 'Use $\\frac{1}{2}$.\n\n"Half"', hint_2_sv: 'Count', hint_2_en: 'Count', hint_3_sv: null, hint_3_en: null,
        },
      ]);

      // Other rows of a shared local database would count too.
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query('delete from exams.exercise_attempts');
      const ordinary = ulid();
      for (const [itemId, vars] of [[exercise.itemId, variables], [ordinary, null]] as const) {
        await owner.query(
          `insert into exams.question_bank (item_id, item_type, question_id, version, type, stem, answer_key, variables, published_at) values ($1, 'exercise', $2, 1, 'numeric', '{"en": "", "sv": ""}', '1', $3, now())`,
          [itemId, ulid(), vars && JSON.stringify(vars)],
        );
      }
      const answered = (status: string, draw: number | null, exerciseId: string) =>
        owner.query("insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, draw) values ($1, $2, $3, 1, '1', $4, $5)", [ulid(), ulid(), exerciseId, status, draw]);
      await answered('GRADED', 1, exercise.itemId);
      await answered('GRADING_DEFERRED', null, ordinary);
      expect(await rows(waiting)).toEqual([]);
      // From before the exercise got random numbers, and from before it lost them.
      await answered('GRADING_DEFERRED', null, exercise.itemId);
      await answered('GRADING_DEFERRED', 2, ordinary);
      expect(await rows(waiting)).toEqual([{ answers: '2', oldest: expect.anything() }]);

      await owner.query('delete from exams.attempts');
      expect(await rows(running)).toEqual([]);
      const attempt = async (questionId: string, status: 'ACTIVE' | 'SUBMITTED', item: string | null, version = 1) => {
        const [attemptId, userId] = [ulid(), ulid()];
        await owner.query(
          `insert into exams.attempts (attempt_id, user_id, mode, status, seed, deadline, submitted_at) values ($1, $2, 'timed', $3, 1, '2027-02-01T10:00:00Z', case when $3 = 'SUBMITTED' then now() end)`,
          [attemptId, userId, status],
        );
        await owner.query('insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, status) values ($1, $2, $3, $4, 0, $5)', [attemptId, questionId, userId, version, item]);
      };
      await attempt(plain.questionId, 'ACTIVE', null);
      await attempt(random.questionId, 'SUBMITTED', 'GRADED');
      expect(await rows(running)).toEqual([]);
      await attempt(random.questionId, 'ACTIVE', null);
      await attempt(random.questionId, 'ACTIVE', null);
      await attempt(draft.questionId, 'SUBMITTED', 'PENDING_SYMBOLIC');
      const counted = async () => (await rows(running)).map((r) => [r['status'], r['exams']]).sort();
      expect(await counted()).toEqual([['ACTIVE', '2'], ['SUBMITTED', '1']]);

      // An exam that started with the fixed question is graded against the expression too, once the bank has it.
      await owner.query(
        `insert into exams.question_bank (item_id, item_type, question_id, version, type, stem, answer_key, variables, published_at)
         values ($1, 'examQuestion', $1, 2, 'numeric', $2, '"a"', $3, now())`,
        [plain.questionId, numeric.stem, JSON.stringify(variables)],
      );
      expect(await counted()).toEqual([['ACTIVE', '3'], ['SUBMITTED', '1']]);

      await owner.query('update content.items set unpublished_at = now() where id = $1', [random.questionId]);
      expect(await mine(ids)).toEqual([]);
    } finally {
      await rollback();
    }
  });
});
