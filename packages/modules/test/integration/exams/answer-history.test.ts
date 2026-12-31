import { describe, expect, it } from 'vitest';
import { createAnswerHistory } from '../../../src/exams/answer-history/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { SYSTEM, TOPIC, X, id, seedExam } from './support.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const A = id(101);
const B = id(102);
const START = '2026-12-01T08:00:00Z';

async function inDatabase(
  test: (t: {
    /** Inserts `count` attempts one minute apart; the first is `n` minutes after START. */
    add: (userId: string, exerciseId: string, n: number, over?: { status?: string; correct?: boolean | null; count?: number }) => Promise<unknown>;
    owner: Awaited<ReturnType<typeof rolledBackAdminDb>>['owner'];
  } & ReturnType<typeof createAnswerHistory>) => Promise<void>,
) {
  const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
  try {
    await seedExam(owner);
    const db = dbFor('exams');
    await test({
      add: (userId, exerciseId, n, { status = 'GRADED', correct = true, count = 1 } = {}) =>
        db.run(SYSTEM, (tx) => tx.query(
          `insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status, correct, duration_sec, hints_used, created_at)
           select '01JTESTEXM10' || lpad((1000 + g)::text, 14, '0'), $1, $2, 1, 'true', $3, $4, 42, 2, $5::timestamptz + g * interval '1 minute'
             from generate_series($6::int, $6::int + $7::int - 1) g`,
          [userId, exerciseId, status, correct, START, n, count],
        )),
      owner,
      ...createAnswerHistory(db),
    });
  } finally {
    await rollback();
  }
}

describe.skipIf(url === undefined)('answer history (LRN-64)', () => {
  it('returns the student\'s own answers newest first, and only the agreed fields', () =>
    inDatabase(async ({ add, answers }) => {
      await add(A, X.tfTrue, 0, { correct: false });
      await add(B, X.tfTrue, 1);
      await add(A, X.tfTrue, 2);
      const own = { exerciseId: X.tfTrue, topicIds: [TOPIC], status: 'GRADED', durationSec: 42, hintsUsed: 2, canOpen: true };
      expect(await answers(A)).toEqual([
        { ...own, answeredAt: '2026-12-01T08:02:00.000Z', correct: true, attemptNo: 2 },
        { ...own, answeredAt: '2026-12-01T08:00:00.000Z', correct: false, attemptNo: 1 },
      ]);
      expect(await answers(B)).toMatchObject([{ answeredAt: '2026-12-01T08:01:00.000Z', attemptNo: 1 }]);
      expect(await answers(id(103))).toEqual([]);
    }));

  it('leaves out answers without a verdict, but counts them as attempts', () =>
    inDatabase(async ({ add, answers }) => {
      for (const [n, status] of ['GRADING_DEFERRED', 'GRADING_AI', 'NOT_GRADED'].entries()) await add(A, X.symbolic, n, { status, correct: null });
      await add(A, X.symbolic, 3, { status: 'UNDETERMINED', correct: false });
      expect(await answers(A)).toMatchObject([{ status: 'UNDETERMINED', correct: false, attemptNo: 4 }]);
    }));

  it('cuts at the newest 1,000 answers and still counts the older ones', () =>
    inDatabase(async ({ add, answers }) => {
      await add(A, X.tfFalse, 0);
      await add(A, X.tfTrue, 1, { count: 999 });
      await add(A, X.tfFalse, 1000);
      const history = await answers(A);
      expect(history).toHaveLength(1000);
      expect(history[0]).toMatchObject({ exerciseId: X.tfFalse, attemptNo: 2 });
      expect(history.at(-1)).toMatchObject({ exerciseId: X.tfTrue, attemptNo: 1 });
    }));

  it('gives the student\'s own open mistakes, and says what the student can open now (LRN-76)', () =>
    inDatabase(async ({ owner, add, answers, openMistakes }) => {
      await add(A, X.tfTrue, 0, { correct: false });
      await add(A, X.tfFalse, 1, { correct: false });
      await add(A, X.symbolic, 2, { correct: false });
      await add(A, X.symbolic, 3);
      await add(B, X.symbolic, 4, { status: 'UNDETERMINED', correct: false });
      const canOpen = async () => Object.fromEntries((await answers(A)).map((a) => [a.exerciseId, a.canOpen]));
      const open = async (userId: string) => (await openMistakes(userId)).map((m) => m.exerciseId).sort();
      expect(await openMistakes(B)).toEqual([{ exerciseId: X.symbolic, topicIds: [TOPIC] }]);
      expect(await openMistakes(id(103))).toEqual([]);
      expect(await open(A)).toEqual([X.tfTrue, X.tfFalse]);
      await owner.query('update exams.question_bank set unpublished_at = now() where item_id = $1', [X.tfTrue]);
      await owner.query('update exams.question_bank set premium = true where item_id = $1', [X.tfFalse]);
      expect(await open(A)).toEqual([]);
      expect(await canOpen()).toEqual({ [X.tfTrue]: false, [X.tfFalse]: false, [X.symbolic]: true });
      // Another student's premium gives A nothing.
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [B]);
      expect(await open(A)).toEqual([]);
      await owner.query(`insert into exams.entitlements (user_id, tier, status) values ($1, 'premium', 'active')`, [A]);
      expect(await open(A)).toEqual([X.tfFalse]);
      expect(await canOpen()).toMatchObject({ [X.tfTrue]: false, [X.tfFalse]: true });
    }));
});
