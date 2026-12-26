import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { DEFERRED_EXPIRY_MS, drainSymbolic, expireDeferredExercises, expirePendingExamItems } from './drain.js';
import { GraderUnavailableError } from './grader.js';
import type { GradeRequest, GradeVerdict, SymbolicGrader } from './grader.js';

const USER = '01JF9A00000000000000000001';
const ATTEMPT = '01JF9A00000000000000000002';
const QUESTION = '01JF9A00000000000000000003';
const TEMPLATE = '01JF9A00000000000000000004';
const COURSE = '01JF9A00000000000000000005';
const exam = { attemptId: ATTEMPT, userId: USER, questionId: QUESTION, kind: 'exam', correlationId: 'corr-1' };
const item = { type: 'symbolic', answer: 'x*x', answerKey: 'x^2', symbolicForm: null, tolerance: null, units: null, rubric: null, max_score: '1' };
const steps = { ...item, type: 'aiGraded', answer: "f(x) = x^2\nf'(x) = 2x", answerKey: 'Differentiate.', symbolicForm: '2*x', max_score: '4' };

function fakeGrader(outcome: GradeVerdict | Error = { verdict: 'CORRECT', reason: null }, available = true) {
  const graded: { request: GradeRequest; correlationId: string }[] = [];
  const grader: SymbolicGrader = {
    available: () => available,
    grade: async (request, correlationId) => {
      graded.push({ request, correlationId });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
  return { grader, graded };
}

function setup(opts: { messages?: unknown[]; item?: object | null; updated?: boolean; batches?: number } = {}) {
  let reads = 0;
  const { db, calls } = fakeDb((text) => {
    if (text.includes('read_events')) {
      reads += 1;
      return reads > (opts.batches ?? 1) ? [] : (opts.messages ?? [exam]).map((message, i) => ({ msg_id: String(i + 1), message }));
    }
    if (text.includes("status = 'PENDING_SYMBOLIC' and not exists") || text.includes("status = 'GRADING_DEFERRED' and not exists")) {
      return opts.item === null ? [] : [opts.item ?? item];
    }
    if (text.includes('returning 1')) return opts.updated === false ? [] : [{}];
    if (text.includes('for update of a')) return [{ template_id: TEMPLATE, course_id: COURSE, pass_ratio: '0.5', created_at: new Date(0), submitted_at: new Date(0), graded_at: null }];
    if (text.includes('topic_ids from exams.attempt_items')) return [{ status: 'GRADED', score: '1', max_score: '1', topic_ids: [] }];
    if (text.includes('count(*)::int')) return [{ n: 1 }];
    return [];
  });
  return { db, calls };
}

const find = (calls: { text: string; values: readonly unknown[] }[], fragment: string) => calls.filter((c) => c.text.includes(fragment));

describe('drainSymbolic', () => {
  it('grades a pending exam item, finalizes the attempt with the original correlation ID and archives, as the module', async () => {
    const { db, calls } = setup();
    const { grader, graded } = fakeGrader();
    const log: unknown[] = [];
    expect(await drainSymbolic({ db, grader, log: (e) => log.push(e) })).toEqual({ read: 1, graded: 1, undetermined: 0, ai: 0, stale: 0, 'dead-lettered': 0, failed: 0 });
    expect(graded).toEqual([{ request: { answer: 'x*x', answerKey: 'x^2', tolerance: null, units: null }, correlationId: 'corr-1' }]);
    expect(find(calls, 'exams.read_events')[0]?.values).toEqual([20, 30, 5, 'exams_symbolic']);
    expect(find(calls, 'update exams.attempt_items')[0]?.values).toEqual([ATTEMPT, USER, QUESTION, 'GRADED', 1, JSON.stringify({ en: 'Correct.', sv: 'Rätt.' })]);
    const outbox = find(calls, '.outbox (event_id').map((c) => JSON.parse(String(c.values[3])) as { meta: { correlationId: string }; data: object });
    expect(outbox).toMatchObject([{ meta: { correlationId: 'corr-1' }, data: { attemptId: ATTEMPT, final: true, passed: true } }]);
    expect(find(calls, 'pgmq.archive')[0]?.values).toEqual(['exams_symbolic', '1']);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(log).toEqual([{ msgId: '1', outcome: 'graded' }]);
  });

  it('prefers the symbolic form as the key and passes tolerance and units for numeric grading', async () => {
    const { db } = setup({ item: { ...item, answer: '981 cm/s^2', answerKey: 9.81, symbolicForm: null, tolerance: '0.01', units: 'm/s^2' } });
    const { grader, graded } = fakeGrader();
    await drainSymbolic({ db, grader });
    expect(graded[0]?.request).toEqual({ answer: '981 cm/s^2', answerKey: 9.81, tolerance: 0.01, units: 'm/s^2' });
    const symbolicForm = setup({ item: { ...item, symbolicForm: 'x**2' } });
    const second = fakeGrader();
    await drainSymbolic({ db: symbolicForm.db, grader: second.grader });
    expect(second.graded[0]?.request.answerKey).toBe('x**2');
  });

  it('scores an UNDETERMINED verdict 0, and a wrong unit with its hint', async () => {
    const undetermined = setup();
    const r = await drainSymbolic({ db: undetermined.db, grader: fakeGrader({ verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' }).grader });
    expect(r).toMatchObject({ undetermined: 1, graded: 0 });
    expect(find(undetermined.calls, 'update exams.attempt_items')[0]?.values.slice(3)).toEqual([
      'UNDETERMINED', 0, JSON.stringify({ en: 'The answer could not be read.', sv: 'Svaret gick inte att läsa.' }),
    ]);
    const unit = setup();
    await drainSymbolic({ db: unit.db, grader: fakeGrader({ verdict: 'INCORRECT', reason: 'WRONG_UNIT' }).grader });
    expect(find(unit.calls, 'update exams.attempt_items')[0]?.values.slice(3)).toEqual(['GRADED', 0, JSON.stringify({ en: 'Check the unit.', sv: 'Kontrollera enheten.' })]);
  });

  it('gives a step-by-step answer with a correct final answer full marks and no AI (ADR-0047)', async () => {
    const { db, calls } = setup({ item: steps });
    const { grader, graded } = fakeGrader();
    expect(await drainSymbolic({ db, grader })).toMatchObject({ graded: 1, ai: 0 });
    expect(graded[0]?.request).toEqual({ answer: '2x', answerKey: '2*x', tolerance: null, units: null });
    expect(find(calls, 'update exams.attempt_items')[0]?.values.slice(3, 5)).toEqual(['GRADED', 4]);
    expect(find(calls, "pgmq.send('exams_ai_requests'")).toHaveLength(0);
  });

  it.each([
    ['INCORRECT', { symbolicFinalCorrect: false }],
    ['UNDETERMINED', {}],
  ] as const)('sends a step-by-step answer whose final answer is %s on to AI grading, for that item only', async (verdict, flag) => {
    const { db, calls } = setup({ item: steps });
    expect(await drainSymbolic({ db, grader: fakeGrader({ verdict, reason: null }).grader })).toMatchObject({ ai: 1, graded: 0 });
    expect(find(calls, 'update exams.attempt_items')[0]?.values.slice(3)).toEqual(['GRADING_AI', null, null]);
    const sent = find(calls, "pgmq.send('exams_ai_requests'")[0];
    expect(JSON.parse(String(sent?.values[0]))).toEqual({ attemptId: ATTEMPT, userId: USER, kind: 'exam', correlationId: 'corr-1', questionIds: [QUESTION], ...flag });
    // Still finalised, so the result moves on from PARTIAL to GRADING_AI.
    expect(find(calls, 'set grading_status')).toHaveLength(1);
  });

  it('sends nothing to AI when another run already moved the item on', async () => {
    const { db, calls } = setup({ item: steps, updated: false });
    expect(await drainSymbolic({ db, grader: fakeGrader({ verdict: 'INCORRECT', reason: null }).grader })).toMatchObject({ stale: 1 });
    expect(find(calls, "pgmq.send('exams_ai_requests'")).toHaveLength(0);
  });

  it('settles a deferred exercise check without finalizing an exam', async () => {
    const { db, calls } = setup({ messages: [{ ...exam, kind: 'exercise' }] });
    await drainSymbolic({ db, grader: fakeGrader({ verdict: 'INCORRECT', reason: null }).grader });
    const update = find(calls, 'update exams.exercise_attempts')[0];
    expect(update?.text).toContain("status = 'GRADING_DEFERRED'");
    expect(update?.values).toEqual([ATTEMPT, USER, QUESTION, 'GRADED', 0, JSON.stringify({ en: 'Not correct.', sv: 'Inte rätt.' }), false]);
    expect(find(calls, 'set grading_status')).toHaveLength(0);
    expect(find(calls, 'as attempt_no').map((c) => c.values)).toEqual([[ATTEMPT]]);
  });

  it('emits for an exercise only when this run settled it, and not when it goes on to AI', async () => {
    const stale = setup({ messages: [{ ...exam, kind: 'exercise' }], updated: false });
    await drainSymbolic({ db: stale.db, grader: fakeGrader({ verdict: 'INCORRECT', reason: null }).grader });
    const toAi = setup({ messages: [{ ...exam, kind: 'exercise' }], item: steps });
    await drainSymbolic({ db: toAi.db, grader: fakeGrader({ verdict: 'INCORRECT', reason: null }).grader });
    expect(find(stale.calls, 'as attempt_no')).toHaveLength(0);
    expect(find(toAi.calls, 'as attempt_no')).toHaveLength(0);
  });

  it('is idempotent: an item no longer pending, or a user erased, is archived without calling the grader', async () => {
    const { db, calls } = setup({ item: null });
    const { grader, graded } = fakeGrader();
    expect(await drainSymbolic({ db, grader })).toMatchObject({ stale: 1 });
    expect(graded).toEqual([]);
    expect(find(calls, 'pgmq.archive')).toHaveLength(1);
    expect(find(calls, 'exams.tombstones')).toHaveLength(1);
    // A concurrent run graded it between the read and the write: no second exam.graded.
    const raced = setup({ updated: false });
    expect(await drainSymbolic({ db: raced.db, grader: fakeGrader().grader })).toMatchObject({ stale: 1 });
    expect(find(raced.calls, '.outbox')).toHaveLength(0);
    expect(find(raced.calls, 'pgmq.archive')).toHaveLength(1);
  });

  it('dead-letters a malformed message at once and keeps going', async () => {
    const { db, calls } = setup({ messages: [{ attemptId: 'nope' }, exam] });
    expect(await drainSymbolic({ db, grader: fakeGrader().grader })).toMatchObject({ read: 2, 'dead-lettered': 1, graded: 1 });
    expect(find(calls, 'pgmq.send')[0]?.values.slice(0, 2)).toEqual(['exams_symbolic_dlq', JSON.stringify({ attemptId: 'nope' })]);
  });

  it('leaves the message for a retry when the grader fails, so read_events dead-letters it after five reads', async () => {
    const { db, calls } = setup();
    const log: unknown[] = [];
    const r = await drainSymbolic({ db, grader: fakeGrader(new GraderUnavailableError('status 503')).grader, log: (e) => log.push(e) });
    expect(r).toMatchObject({ read: 1, failed: 1 });
    expect(find(calls, 'pgmq.archive')).toHaveLength(0);
    expect(find(calls, 'update exams')).toHaveLength(0);
    expect(log).toEqual([{ msgId: '1', outcome: 'failed', errorName: 'GraderUnavailableError' }]);
  });

  it('reads nothing while the breaker is open, and stops at a short batch', async () => {
    const open = setup();
    expect(await drainSymbolic({ db: open.db, grader: fakeGrader(undefined, false).grader })).toMatchObject({ read: 0 });
    expect(open.calls).toEqual([]);
    const full = setup({ messages: Array.from({ length: 20 }, () => exam), batches: 2 });
    expect((await drainSymbolic({ db: full.db, grader: fakeGrader().grader })).read).toBe(40);
    expect(find(full.calls, 'read_events')).toHaveLength(3);
  });

  it('stops starting batches once its time budget is spent', async () => {
    let t = 0;
    const { db, calls } = setup({ messages: Array.from({ length: 20 }, () => exam), batches: 5 });
    const { grader } = fakeGrader();
    const slow: SymbolicGrader = { available: grader.available, grade: async (r, c) => ((t += 1000), grader.grade(r, c)) };
    await drainSymbolic({ db, grader: slow, now: () => t });
    expect(find(calls, 'read_events')).toHaveLength(1);
  });
});

describe('expireDeferredExercises', () => {
  it('sets only still-deferred exercise checks older than 7 days to NOT_GRADED, as the system actor, and counts them', async () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const { db, calls } = fakeDb(() => [{}, {}]);
    expect(await expireDeferredExercises(db, now)).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.actor).toEqual({ kind: 'system' });
    expect(calls[0]?.text).toMatch(/set status = 'NOT_GRADED'.*where status = 'GRADING_DEFERRED' and created_at < \$1/s);
    expect(calls[0]?.text).not.toContain('outbox');
    expect(calls[0]?.values).toEqual([new Date(now - DEFERRED_EXPIRY_MS).toISOString()]);
  });
});

describe('expirePendingExamItems', () => {
  it('goes on with the other attempts when one fails, then throws so the job reports it', async () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const failure = new Error('db');
    const { db, calls } = fakeDb((text, values) => {
      if (text.startsWith('select a.attempt_id')) return [{ attempt_id: ATTEMPT, user_id: USER }, { attempt_id: QUESTION, user_id: USER }];
      return text.startsWith('update exams.attempt_items') && values[0] === ATTEMPT ? failure : [];
    });
    await expect(expirePendingExamItems(db, now)).rejects.toBe(failure);
    expect(calls[0]?.values).toEqual([new Date(now - DEFERRED_EXPIRY_MS).toISOString(), 50]);
    expect(calls.filter((c) => c.text.startsWith('update exams.attempt_items')).map((c) => c.values[0])).toEqual([ATTEMPT, QUESTION]);
    // Nothing was still pending in the second attempt, so it is not finalised.
    expect(calls).toHaveLength(3);
  });
});
