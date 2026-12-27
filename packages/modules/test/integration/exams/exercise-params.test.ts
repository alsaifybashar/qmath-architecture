import type { EventData } from '@qmath/contracts/events';
import { describe, expect, it } from 'vitest';
import type { ModuleDb } from '../../../src/db.js';
import { examsPrivacy } from '../../../src/exams/events/privacy.js';
import type { ExamsApi } from '../../../src/exams/index.js';
import { drainSymbolic } from '../../../src/exams/symbolic/index.js';
import type { GradeRequest, SymbolicGrader } from '../../../src/exams/symbolic/index.js';
import { projectPublished } from '../../../src/exams/templates/projection.js';
import type { PublishedQuestion } from '../../../src/exams/templates/projection.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { call, contractErrors, COURSE, examsApi, id, openGrader, outbox, SYSTEM, TOPIC } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;
const LESSON = id(600);
const EXERCISE = id(601);
const both = (text: string) => ({ en: text, sv: text });
const variables = [{ name: 'a', min: 2, max: 99, step: 1 }, { name: 'b', min: 2, max: 99, step: 1 }];
const RANDOM = { type: 'numeric', stem: both('Compute {{a}} + {{b}}'), answerKey: 'a + b', solution: both('Sum {{a + b}}'), variables } as const;
const RANDOM_SYMBOLIC = { type: 'symbolic', stem: both('Expand {{a}}(x + {{b}})'), answerKey: 'a*x + a*b', solution: both('{{a}}x + {{a*b}}'), variables } as const;

type Shape = Pick<PublishedQuestion, 'type' | 'stem' | 'answerKey' | 'solution'> & Partial<PublishedQuestion>;
interface Draw {
  exerciseId: string;
  draw: string;
  stem: string;
}

const publish = (db: ModuleDb, version: number, shape: Shape, itemId = EXERCISE) => {
  const question: PublishedQuestion = {
    itemId, itemType: 'exercise', questionId: itemId.replace(/^01JTEST/, '01JTESV'), lessonId: LESSON, version, courseId: COURSE, topicIds: [TOPIC], premium: false, ...shape,
  };
  const event = { itemType: 'exercise', itemId, version, courseId: COURSE, topicIds: [TOPIC], locales: ['en', 'sv'] } as EventData<'content.published'>;
  return db.run(SYSTEM, (tx) => projectPublished(tx, event, { question: async () => question, template: async () => undefined }));
};
const submit = (api: ExamsApi, token: string, body: { answer: unknown; draw?: string }, exerciseId = EXERCISE, key?: string) =>
  call(api.submitExerciseAttempt, '', { token, body, params: { exerciseId }, ...(key === undefined ? {} : { key }) });
const draws = async (api: ExamsApi, token: string, ids = [EXERCISE]) => {
  const { body } = await call(api.listExerciseDraws, `/exercise-draws?ids=${ids.join(',')}`, { token });
  expect(contractErrors('ExerciseDrawList', body)).toEqual([]);
  return (body as { items: Draw[] }).items;
};
const next = async (api: ExamsApi, token: string) => (await draws(api, token))[0] as Draw;
const sumOf = (stem: string) => (stem.match(/\d+/g) ?? []).reduce((sum, n) => sum + Number(n), 0);
/** The newest attempt through each route that returns attempts. */
const reads = async (api: ExamsApi, token: string, exerciseId = EXERCISE) => {
  const history = (await call(api.listExerciseAttempts, '', { token, params: { exerciseId } })).body as { items: { attemptId: string }[] };
  const latest = (await call(api.listLatestLessonExerciseAttempts, '', { token, params: { lessonId: LESSON } })).body as { items: { exerciseId: string }[] };
  for (const page of [history, latest]) expect(contractErrors('AttemptPage', page)).toEqual([]);
  const attemptId = history.items[0]?.attemptId as string;
  return [history.items[0], latest.items.find((i) => i.exerciseId === exerciseId), (await call(api.getExerciseAttempt, '', { token, params: { attemptId } })).body];
};
/** A promise that the test resolves. */
const signal = () => {
  let resolve = (): void => undefined;
  const promise = new Promise<undefined>((done) => (resolve = () => done(undefined)));
  return { promise, resolve: () => resolve() };
};
const recordingGrader = () => {
  const asked: GradeRequest[] = [];
  const grader: SymbolicGrader = { available: () => true, grade: async (r) => (asked.push(r), { verdict: 'CORRECT', reason: null }) };
  return { asked, grader };
};

async function inDatabase(test: (t: { db: ModuleDb; api: ExamsApi; owner: Awaited<ReturnType<typeof rolledBackAdminDb>>['owner'] }) => Promise<void>) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  try {
    await owner.query('delete from pgmq.q_exams_symbolic');
    const db = dbFor('exams');
    await test({ db, owner, api: examsApi(db, NOW_MS) });
  } finally {
    await rollback();
  }
}

describe.skipIf(url === undefined)('an exercise attempt keeps its question (LRN-04c)', () => {
  it.each([
    ['mc', { type: 'mc', stem: both('Old'), answerKey: ['A'], options: ['A', 'B'], solution: both('Old') }, { answerKey: ['B'] }, 'A', undefined],
    ['tf', { type: 'tf', stem: both('Old'), answerKey: true, solution: both('Old') }, { answerKey: false }, true, undefined],
    ['numeric', { type: 'numeric', stem: both('Old'), answerKey: 4, tolerance: 0.5, units: 'm', solution: both('Old') }, { answerKey: 9, units: 's' }, { value: 4.2, unit: 'm' }, undefined],
    ['symbolic', { type: 'symbolic', stem: both('Old'), answerKey: 'x^2', solution: both('Old') }, { answerKey: 'x^3' }, 'x*x', { answer: 'x*x', answerKey: 'x^2', tolerance: null, units: null }],
    [
      'step by step',
      { type: 'aiGraded', stem: both('Old'), answerKey: 'Differentiate.', symbolicForm: '2*x', rubric: [{ step: 's', maxPoints: 1 }], solution: both('Old') },
      { symbolicForm: '3*x' }, 'y = 2x', { answer: '2x', answerKey: '2*x', tolerance: null, units: null },
    ],
  ] as [string, Shape, Partial<Shape>, unknown, GradeRequest | undefined][])(
    'explains and grades a %s answer with the question that was answered, after a new version',
    (_name, old, changed, answer, late) =>
      inDatabase(async ({ db, api, owner }) => {
        const t = (await signIn(owner, NOW_MS, 'lrn-04c-kept')).token();
        await publish(db, 1, old);
        const submitted = await submit(api, t, { answer });
        expect(submitted).toMatchObject(late ? { status: 202, body: { status: 'GRADING_DEFERRED' } } : { status: 200, body: { correct: true } });
        await publish(db, 2, { ...old, stem: both('New'), solution: both('New'), ...changed });
        const { asked, grader } = recordingGrader();
        await drainSymbolic({ db, grader });
        expect(asked).toEqual(late ? [late] : []);
        for (const attempt of await reads(api, t)) {
          expect(attempt).toMatchObject({ status: 'GRADED', correct: true, solution: 'Old' });
          expect(attempt).not.toHaveProperty('draw');
          expect(attempt).not.toHaveProperty('stem');
        }
      }),
    60_000,
  );

  it('lets an attempt from before the change follow a fixed version, and keeps that one when random numbers arrive', () =>
    inDatabase(async ({ db, api, owner }) => {
      const t = (await signIn(owner, NOW_MS, 'lrn-04c-before')).token();
      const fixed = (key: string): Shape => ({ type: 'symbolic', stem: both(key), answerKey: key, solution: both(key) });
      await publish(db, 1, fixed('x'));
      await submit(api, t, { answer: 'x' });
      await owner.query("select set_config('qm.actor', 'system', true)");
      await owner.query("update exams.exercise_attempts set params = '{}' where exercise_id = $1", [EXERCISE]);
      await owner.query("select set_config('qm.actor', '', true)");

      await publish(db, 2, fixed('x^2'));
      for (const attempt of await reads(api, t)) expect(attempt).toMatchObject({ solution: 'x^2' });
      await publish(db, 3, RANDOM_SYMBOLIC);
      await publish(db, 4, RANDOM_SYMBOLIC);
      const { asked, grader } = recordingGrader();
      await drainSymbolic({ db, grader });
      expect(asked.map((r) => r.answerKey)).toEqual(['x^2']);
      for (const attempt of await reads(api, t)) {
        expect(attempt).toMatchObject({ status: 'GRADED', solution: 'x^2' });
        expect(attempt).not.toHaveProperty('stem');
      }
    }), 60_000);
});

describe.skipIf(url === undefined)('an exercise with random numbers (LRN-04c)', () => {
  it('shows the same draw until it is answered, and grades a second try with the same numbers, also after a new version', () =>
    inDatabase(async ({ db, api, owner }) => {
      const student = await signIn(owner, NOW_MS, 'lrn-04c-draws');
      const t = student.token();
      await publish(db, 1, RANDOM);
      const first = await next(api, t);
      expect(first).toEqual({ exerciseId: EXERCISE, draw: '1.1', stem: expect.stringMatching(/^Compute \d+ \+ \d+$/) });
      expect(await next(api, t)).toEqual(first);
      expect((await owner.query('select 1 from exams.exercise_attempts where user_id = $1', [student.uid])).rows).toEqual([]);

      const sum = sumOf(first.stem);
      const shown = { draw: first.draw, stem: first.stem, solution: `Sum ${sum}` };
      const wrong = await submit(api, t, { answer: sum + 1, draw: first.draw });
      expect(contractErrors('AttemptGraded', wrong.body)).toEqual([]);
      expect(wrong.body).toMatchObject({ correct: false, ...shown });
      expect(JSON.stringify(wrong.body)).not.toMatch(/\{\{|variables|answer_?key/i);
      for (const attempt of await reads(api, t)) expect(attempt).toMatchObject(shown);

      const second = await next(api, t);
      expect(second.draw).toBe('1.2');
      expect(second.stem).not.toBe(first.stem);
      expect((await submit(api, t, { answer: sum, draw: first.draw })).body).toMatchObject({ correct: true, ...shown });
      // A second try is not the newest draw answered anew: the next numbers stay.
      expect(await next(api, t)).toEqual(second);

      await publish(db, 2, { ...RANDOM, answerKey: 'a + b + 1000', solution: both('New') });
      expect((await submit(api, t, { answer: sum, draw: first.draw })).body).toMatchObject({ correct: true, ...shown });
      const versions = await owner.query('select question_version, draw from exams.exercise_attempts where user_id = $1', [student.uid]);
      expect(versions.rows).toEqual(Array(3).fill({ question_version: 1, draw: 1 }));
      expect((await next(api, t)).draw).toBe('2.2');
      // ADR-0055: every attempt has its number, so only the first moves the mastery.
      const events = (await outbox(owner, 'exercise.attempted', student.uid)).map((e) => e.data);
      expect(events).toHaveLength(3);
      expect(JSON.stringify(events)).not.toMatch(/draw|stem/);
    }), 60_000);

  it('refuses a changed, skipped or missing draw, one of another student, and one of a version replaced before the first answer', () =>
    inDatabase(async ({ db, api, owner }) => {
      const a = await signIn(owner, NOW_MS, 'lrn-04c-a');
      const [t, other] = [a.token(), (await signIn(owner, NOW_MS, 'lrn-04c-b')).token()];
      await publish(db, 1, RANDOM);
      const first = await next(api, t);
      const theirs = await next(api, other);
      expect(theirs.draw).toBe(first.draw);
      expect(theirs.stem).not.toBe(first.stem);
      await submit(api, other, { answer: sumOf(theirs.stem), draw: theirs.draw });
      const theirSecond = await next(api, other);

      await expect(submit(api, t, { answer: 1 })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      for (const draw of ['1.2', '1.01', '2.1', 'x', '\u0000', theirSecond.draw]) {
        await expect(submit(api, t, { answer: 1, draw })).rejects.toMatchObject({ status: 409, code: 'CONFLICT', extra: { draw: first.draw, stem: first.stem } });
      }
      await publish(db, 2, RANDOM);
      const now = await next(api, t);
      expect(now.draw).toBe('2.1');
      await expect(submit(api, t, { answer: sumOf(first.stem), draw: first.draw })).rejects.toMatchObject({ status: 409, extra: { draw: now.draw, stem: now.stem } });
      expect((await owner.query('select 1 from exams.exercise_attempts where user_id = $1', [a.uid])).rows).toEqual([]);
    }), 60_000);

  it('gives two tabs at once the same numbers, and replays a retry with the same Idempotency-Key', () =>
    inDatabase(async ({ db, api, owner }) => {
      const student = await signIn(owner, NOW_MS, 'lrn-04c-tabs');
      const t = student.token();
      await publish(db, 1, RANDOM_SYMBOLIC);
      const shown = await next(api, t);
      const body = { answer: 'x', draw: shown.draw };
      const { asked, grader } = recordingGrader();
      // The second tab answers while the first waits for the grader.
      const tab = examsApi(db, NOW_MS, true, { ...grader, grade: async (r, c) => (await submit(examsApi(db, NOW_MS, true, grader), t, body), grader.grade(r, c)) });
      const key = id(610);
      const answered = await submit(tab, t, body, EXERCISE, key);
      expect(answered.body).toMatchObject({ correct: true, draw: '1.1', stem: shown.stem });
      expect(asked).toHaveLength(2);
      expect(asked[0]).toEqual(asked[1]);
      expect(await submit(tab, t, body, EXERCISE, key)).toEqual(answered);
      const stored = await owner.query('select draw, params from exams.exercise_attempts where user_id = $1', [student.uid]);
      expect(stored.rows).toHaveLength(2);
      expect(stored.rows[0]).toEqual(stored.rows[1]);
      expect((await next(api, t)).draw).toBe('1.2');

      // A grade that comes late, after a new version, uses the drawn key.
      const late = await next(api, t);
      const [, a, b] = /^Expand (\d+)\(x \+ (\d+)\)$/.exec(late.stem) as RegExpExecArray;
      const pending = await submit(examsApi(db, NOW_MS + 1000, true, openGrader), t, { answer: 'x', draw: late.draw });
      expect(pending).toMatchObject({ status: 202, body: { draw: late.draw, stem: late.stem } });
      expect(contractErrors('AttemptPending', pending.body)).toEqual([]);
      await publish(db, 2, { ...RANDOM_SYMBOLIC, answerKey: 'b*x' });
      const drain = recordingGrader();
      await drainSymbolic({ db, grader: drain.grader });
      expect(drain.asked.map((r) => r.answerKey)).toEqual([`(${a})*x + (${a})*(${b})`]);
      for (const attempt of await reads(api, t)) expect(attempt).toMatchObject({ status: 'GRADED', draw: late.draw, stem: late.stem, solution: `${a}x + ${Number(a) * Number(b)}` });
    }), 60_000);

  it('grades an answer on the numbers shown, or refuses it, when an attempt in another tab finishes in between', () =>
    inDatabase(async ({ db, api, owner }) => {
      const t = (await signIn(owner, NOW_MS, 'lrn-04c-race')).token();
      const few = { ...RANDOM_SYMBOLIC, variables: [{ name: 'a', min: 2, max: 3, step: 1 }, { name: 'b', min: 2, max: 2, step: 1 }] };
      /** A tab whose answer is stored only after `finish`, because it waits for the grader. */
      const waitingTab = (exerciseId: string, draw: string) => {
        const [gate, waiting] = [signal(), signal()];
        const grader: SymbolicGrader = { available: () => true, grade: async () => (waiting.resolve(), await gate.promise, { verdict: 'CORRECT', reason: null }) };
        const done = submit(examsApi(db, NOW_MS, true, grader), t, { answer: 'x', draw }, exerciseId);
        return { waiting: Promise.race([waiting.promise, done]), finish: () => (gate.resolve(), done) };
      };
      // With two possible texts, half of the exercises would change numbers if a draw depended on the newest attempt.
      for (let n = 0; n < 16; n++) {
        const exerciseId = id(630 + n);
        const load = async () => (await draws(api, t, [exerciseId]))[0] as Draw;
        await publish(db, 1, few, exerciseId);
        const a = waitingTab(exerciseId, (await load()).draw);
        await a.waiting;
        await publish(db, 2, few, exerciseId);
        const b = waitingTab(exerciseId, (await load()).draw);
        await b.waiting;
        await a.finish();
        const shown = await load();
        await b.finish();
        const answered = await submit(api, t, { answer: 'x', draw: shown.draw }, exerciseId).then((r) => r.body, (error: { code: string }) => error);
        if ('code' in (answered as object)) expect(answered).toMatchObject({ code: 'CONFLICT', extra: await load().then(({ draw, stem }) => ({ draw, stem })) });
        else expect(answered).toMatchObject({ draw: shown.draw, stem: shown.stem });
      }
    }), 60_000);

  it('leaves out a premium, an unpublished and a fixed exercise, and grades the fixed one without a draw', () =>
    inDatabase(async ({ db, api, owner }) => {
      const student = await signIn(owner, NOW_MS, 'lrn-04c-open');
      const t = student.token();
      const [premium, hidden, fixed] = [id(602), id(603), id(604)];
      await publish(db, 1, RANDOM);
      await publish(db, 1, { ...RANDOM, premium: true }, premium);
      await publish(db, 1, RANDOM, hidden);
      await publish(db, 1, { type: 'numeric', stem: both('2 + 2'), answerKey: 4, solution: both('4') }, fixed);
      await owner.query('update exams.question_bank set unpublished_at = now() where item_id = $1', [hidden]);
      const all = [fixed, premium, hidden, EXERCISE];
      const shown = async () => (await draws(api, t, all)).map((d) => d.exerciseId);
      expect(await shown()).toEqual([EXERCISE]);
      await expect(submit(api, t, { answer: 1, draw: '1.1' }, premium)).rejects.toMatchObject({ code: 'TIER_REQUIRED' });
      await expect(submit(api, t, { answer: 1, draw: '1.1' }, hidden)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect((await submit(api, t, { answer: 4 }, fixed)).body).toEqual({ status: 'GRADED', correct: true, score: 1, maxScore: 1, feedback: 'Correct.', solution: '4' });
      await expect(submit(api, t, { answer: 4, draw: '1.1' }, fixed)).rejects.toMatchObject({ code: 'CONFLICT' });
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [student.uid]);
      expect(await shown()).toEqual([premium, EXERCISE]);
      await expect(draws(api, student.token({ drop: ['qm:uid'] }))).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    }), 60_000);

  it('exports the text of the question without key and solution, and erases it', () =>
    inDatabase(async ({ db, api, owner }) => {
      const student = await signIn(owner, NOW_MS, 'lrn-04c-export');
      const t = student.token();
      await publish(db, 1, { ...RANDOM, stem: both('Compute {{a}} + {{b}}'), solution: both('Secret {{a + b}}') });
      const { draw, stem } = await next(api, t);
      await submit(api, t, { answer: 1, draw }, EXERCISE, id(620));
      const exported = await db.run(SYSTEM, (tx) => examsPrivacy.export(tx, student.uid));
      expect(exported).toMatchObject({ exerciseAttempts: [{ question: both(stem), answer: 1 }], idempotencyKeys: [{ result: { status: 200, body: { stem } } }] });
      expect(JSON.stringify(exported)).not.toMatch(/Secret|answer_key|solution/);
      const { deletedCounts } = await db.run(SYSTEM, (tx) => examsPrivacy.erase(tx, student.uid));
      expect(deletedCounts).toMatchObject({ exercise_attempts: 1, idempotency_keys: 1 });
      expect((await owner.query('select 1 from exams.exercise_attempts where user_id = $1', [student.uid])).rows).toEqual([]);
    }), 60_000);
});
