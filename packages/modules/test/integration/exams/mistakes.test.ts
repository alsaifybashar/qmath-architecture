import { describe, expect, it } from 'vitest';
import { adaptiveApi, call as callAdaptive } from '../adaptive/support.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { COURSE, SYSTEM, TOPIC, X, call, contractErrors, examsApi, id, seedExam } from './support.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Math.floor(Date.now() / 1000) * 1000;

type Page = { items: { exerciseId: string; attemptId: string; topicIds: string[] }[]; nextCursor: string | null };

async function inDatabase(test: (t: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  try {
    await test(await setup(dbFor, owner));
  } finally {
    await rollback();
  }
}

async function setup(dbFor: Awaited<ReturnType<typeof rolledBackAdminDb>>['dbFor'], owner: Awaited<ReturnType<typeof rolledBackAdminDb>>['owner']) {
  await seedExam(owner);
  const db = dbFor('exams');
  const a = await signIn(owner, NOW_MS, 'exm-mistakes-a');
  const b = await signIn(owner, NOW_MS, 'exm-mistakes-b');
  let at = NOW_MS;
  const submit = (exerciseId: string, answer: unknown, token = a.token()) =>
    call(examsApi(db, (at += 1000)).submitExerciseAttempt, '', { token, body: { answer }, params: { exerciseId } });
  const read = async (query = '', token = a.token()) => {
    const { body } = await call(examsApi(db, NOW_MS).listMistakes, `/mistakes${query}`, { token });
    expect(contractErrors('MistakePage', body)).toEqual([]);
    return body as Page;
  };
  const ids = async (query = '', token = a.token()) => (await read(query, token)).items.map((i) => i.exerciseId);
  return { db, dbFor, owner, a, b, submit, read, ids };
}

describe.skipIf(url === undefined)('my mistakes (LRN-06)', () => {
  it('lists a wrong answer until a correct retry, newest first, and never to another student', () =>
    inDatabase(async ({ b, submit, read, ids }) => {
      await submit(X.tfTrue, false);
      await submit(X.tfFalse, true);
      await submit(X.tfTrue, false);
      expect((await read()).items).toMatchObject([
        { exerciseId: X.tfTrue, status: 'GRADED', correct: false, topicIds: [TOPIC] },
        { exerciseId: X.tfFalse, correct: false },
      ]);
      expect(await ids('', b.token())).toEqual([]);
      await submit(X.tfTrue, true, b.token());
      expect(await ids()).toEqual([X.tfTrue, X.tfFalse]);
      await submit(X.tfTrue, true);
      expect(await ids()).toEqual([X.tfFalse]);
      await submit(X.tfTrue, false);
      expect(await ids()).toEqual([X.tfTrue, X.tfFalse]);
    }));

  it('keeps a mistake while a retry waits for its grade or gets none', () =>
    inDatabase(async ({ db, submit, ids }) => {
      const { attemptId } = (await submit(X.symbolic, 'x*x')).body as { attemptId: string };
      expect(await ids()).toEqual([]);
      const grade = (status: string, correct: boolean | null, id: string) =>
        db.run(SYSTEM, (tx) => tx.query('update exams.exercise_attempts set status = $2, correct = $3 where attempt_id = $1', [id, status, correct]));
      await grade('GRADED', false, attemptId);
      const retry = (await submit(X.symbolic, 'x^2')).body as { attemptId: string };
      expect(await ids()).toEqual([X.symbolic]);
      await grade('NOT_GRADED', null, retry.attemptId);
      expect(await ids()).toEqual([X.symbolic]);
      await grade('GRADED', true, retry.attemptId);
      expect(await ids()).toEqual([]);
    }));

  it('pages without a gap when a retry removes an exercise of an earlier page', () =>
    inDatabase(async ({ submit, read, ids }) => {
      await submit(X.tfTrue, false);
      await submit(X.tfFalse, true);
      const first = await read('?limit=1');
      expect(first.items.map((i) => i.exerciseId)).toEqual([X.tfFalse]);
      await submit(X.tfFalse, false);
      expect(await read(`?limit=1&cursor=${first.nextCursor}`)).toMatchObject({ items: [{ exerciseId: X.tfTrue }], nextCursor: null });
      expect(await ids()).toEqual([X.tfTrue]);
    }));

  it('leaves out unpublished exercises, and premium ones without the entitlement', () =>
    inDatabase(async ({ owner, a, submit, ids }) => {
      await submit(X.tfTrue, false);
      await submit(X.tfFalse, true);
      await owner.query('update exams.question_bank set unpublished_at = now() where item_id = $1', [X.tfTrue]);
      await owner.query('update exams.question_bank set premium = true where item_id = $1', [X.tfFalse]);
      expect(await ids()).toEqual([]);
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [a.uid]);
      expect(await ids()).toEqual([X.tfFalse]);
    }));

  it('has as many exercises as the insights count open, and none of them is repaired (LRN-76)', () =>
    inDatabase(async ({ db, dbFor, owner, a, b, ids }) => {
      const E = { premium: id(201), unread: id(202), unpublished: id(203), repaired: id(204), reopened: id(205), old: id(206), closedRepaired: id(207), filler: id(208) };
      const OTHER_TOPIC = id(4);
      for (const exerciseId of Object.values(E)) {
        await owner.query(
          `insert into exams.question_bank (item_id, item_type, question_id, version, course_id, type, stem, answer_key, topic_ids, premium, published_at, unpublished_at)
           values ($1, 'exercise', $1, 1, $2, 'tf', '{"en": "A", "sv": "A"}', 'true', $3, $4, now(), $5)`,
          [exerciseId, COURSE, exerciseId === E.old ? [TOPIC, OTHER_TOPIC] : [TOPIC], [E.premium, E.closedRepaired].includes(exerciseId), exerciseId === E.unpublished ? new Date(NOW_MS) : null],
        );
      }
      let n = 0;
      const add = async (uid: string, exerciseId: string, results: readonly ('wrong' | 'right' | 'unread')[]) => {
        for (const r of results) {
          await db.run(SYSTEM, (tx) => tx.query(
            `insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, correct, created_at)
             values ($1, $2, $3, 1, 'true', $4, $5, $6)`,
            [id(1000 + ++n), uid, exerciseId, r === 'unread' ? 'UNDETERMINED' : 'GRADED', r === 'right', new Date(NOW_MS + n * 1000)],
          ));
        }
      };
      const adaptive = adaptiveApi(dbFor('adaptive'), NOW_MS, undefined, true, undefined, db);
      const counts = async (token: string) => {
        const { body } = await callAdaptive(adaptive.getInsights, '/insights', { token });
        return body as { mistakes: { open: number; repaired: number }; findings: { code: string }[] };
      };
      const check = async (what: string, listed: string[], repaired: number, own = a) => {
        const list = await ids('?limit=50', own.token());
        expect(list.sort(), what).toEqual(listed.sort());
        expect((await counts(own.token())).mistakes, what).toEqual({ open: list.length, repaired });
      };

      await check('no answers', [], 0);
      await add(b.uid, E.repaired, ['wrong']);
      await add(b.uid, E.unread, ['wrong', 'right']);
      await check('only another student has mistakes', [], 0);
      await add(a.uid, E.old, ['wrong']);
      await add(a.uid, E.premium, ['wrong']);
      await check('premium without access', [E.old], 0);
      await add(a.uid, E.closedRepaired, ['wrong', 'right']);
      await check('repaired, but premium without access', [E.old], 0);
      await add(a.uid, E.unpublished, ['wrong']);
      await check('unpublished', [E.old], 0);
      await add(a.uid, E.unread, ['right', 'unread']);
      await check('the newest answer is unreadable', [E.old, E.unread], 0);
      await add(a.uid, E.repaired, ['wrong', 'right']);
      await check('repaired', [E.old, E.unread], 1);
      await add(a.uid, E.reopened, ['wrong', 'right']);
      await check('wrong, then right', [E.old, E.unread], 2);
      await add(a.uid, E.reopened, ['unread']);
      await check('wrong, right, then unreadable', [E.old, E.unread, E.reopened], 1);

      await db.run(SYSTEM, (tx) => tx.query(
        `insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, correct, created_at)
         select '01JTESTEXM10' || lpad((5000 + g)::text, 14, '0'), $1, $2, 1, 'true', 'GRADED', true, $3::timestamptz + g * interval '1 second' from generate_series(1, 1000) g`,
        [a.uid, E.filler, new Date(NOW_MS + 60_000)],
      ));
      await check('older than the newest 1,000 answers', [E.old, E.unread, E.reopened], 0);

      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [a.uid]);
      await check('premium with access', [E.old, E.unread, E.reopened, E.premium], 0);
      await check('the other student keeps their own', [E.repaired], 1, b);
    }), 60_000);
});
