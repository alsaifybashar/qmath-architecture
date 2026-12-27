import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { SYSTEM, TOPIC, X, call, contractErrors, examsApi, seedExam } from './support.js';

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
  return { db, owner, a, b, submit, read, ids };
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
});
