import { describe, expect, it } from 'vitest';
import type { AdminIdentity } from '@qmath/authz';
import { ProblemError, decodeCursor } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createExamsAdmin } from './index.js';

const GRADER: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['grader'] };
const SUPPORT: AdminIdentity = { adminId: '01JTESTADM1N0000000000000B', groups: ['admin-support'] };
const USER = '01JTESTSTVDENTA00000000000';
const ATTEMPT = '01JTESTATTEMPT000000000000';
const REQUEST = '01JTESTREQVEST000000000000';
const TEMPLATE = '01JTESTTEMP1ATE00000000000';
const COURSE = '01JTESTC0VRSE0000000000000';
const QUESTION = '01JTESTQVEST10N00000000000';
const NOW = Date.parse('2026-12-13T12:00:00Z');
const CTX = { correlationId: '01JTESTC0RRE1AT10N00000000' };
const QUEUED = new Date('2026-12-13T10:00:00Z');

function setup(opts: { request?: 'open' | 'decided' | 'none'; status?: string; type?: string; maxScore?: number; rows?: number; others?: string[]; final?: { score: string; passed: boolean } } = {}) {
  const { db, calls } = fakeDb((text) => {
    if (text.includes('created_at from exams.review_requests')) {
      if ((opts.request ?? 'none') === 'none') return [];
      return [{ attempt_id: ATTEMPT, user_id: USER, decided_at: opts.request === 'decided' ? QUEUED : null, created_at: QUEUED }];
    }
    if (text.includes('for update') && text.includes('exams.attempt_items')) {
      return opts.status === 'missing' ? [] : [{ user_id: USER, status: opts.status ?? 'NEEDS_REVIEW', type: opts.type ?? 'aiGraded', max_score: opts.maxScore ?? 4, updated_at: QUEUED }];
    }
    if (text.includes('for update of a')) {
      const before = opts.final ? { graded_at: QUEUED, ...opts.final } : { graded_at: null, score: null, passed: null };
      return [{ template_id: TEMPLATE, course_id: COURSE, pass_ratio: '0.5', created_at: QUEUED, submitted_at: QUEUED, ...before }];
    }
    if (text.includes('q.topic_ids')) {
      return [{ status: 'GRADED', score: '3', max_score: '4', provisional: false, topic_ids: [] }, ...(opts.others ?? []).map((status) => ({ status, score: null, max_score: '4', provisional: null, topic_ids: [] }))];
    }
    if (text.includes('count(*)::int as n from exams.attempts')) return [{ n: 1 }];
    if (text.includes('union all')) {
      return Array.from({ length: opts.rows ?? 1 }, (_, n) => ({
        request_id: n === 0 ? ATTEMPT : REQUEST,
        question_id: QUESTION,
        reason: n === 0 ? 'NEEDS_REVIEW' : 'STUDENT_REQUEST',
        provisional: n === 0,
        queued_at: QUEUED,
        queued_key: '2026-12-13 10:00:00.123456+00',
      }));
    }
    return [];
  });
  return { port: createExamsAdmin({ db, now: () => NOW }), calls };
}

const graded = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox')).map((c) => (JSON.parse(String(c.values[3])) as { data: unknown }).data);

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProblemError) return error.code;
    throw error;
  }
  throw new Error('expected a problem');
}

const body = { score: 3, feedback: 'Step 2 is right, step 3 drops a sign.' };

describe('exams admin port', () => {
  it('refuses a student identity and the wrong roles before touching the database', async () => {
    const { port, calls } = setup();
    const student = { adminId: USER, groups: [] } as AdminIdentity;
    const studentClaims = { qmathUserId: USER } as unknown as AdminIdentity;
    for (const who of [student, studentClaims]) {
      expect(await code(port.listNeedsReview(who, new URLSearchParams()))).toBe('FORBIDDEN');
      expect(await code(port.decide(who, ATTEMPT, QUESTION, body, CTX))).toBe('FORBIDDEN');
    }
    expect(await code(port.decide(SUPPORT, ATTEMPT, QUESTION, body, CTX))).toBe('FORBIDDEN');
    expect(await code(port.listNeedsReview({ adminId: GRADER.adminId, groups: ['cms-editor'] }, new URLSearchParams()))).toBe('FORBIDDEN');
    expect(calls).toEqual([]);
  });

  it('lists the queue oldest first with its age, and pages with a microsecond cursor', async () => {
    const { port, calls } = setup({ rows: 2 });
    const page = await port.listNeedsReview(SUPPORT, new URLSearchParams({ limit: '1' }));
    expect(page.items).toEqual([
      { requestId: ATTEMPT, questionId: QUESTION, reason: 'NEEDS_REVIEW', provisional: true, queuedAt: '2026-12-13T10:00:00Z', ageHours: 2 },
    ]);
    expect(decodeCursor(page.nextCursor ?? '')).toEqual({ q: '2026-12-13 10:00:00.123456+00', r: ATTEMPT, k: QUESTION });
    expect(calls[0]?.actor).toEqual({ kind: 'system' });

    await port.listNeedsReview(GRADER, new URLSearchParams({ cursor: page.nextCursor ?? '' }));
    expect(calls[1]?.values).toEqual(['2026-12-13 10:00:00.123456+00', ATTEMPT, QUESTION, 21]);
    for (const key of [{ id: 1 }, { q: 'not a time', r: ATTEMPT, k: QUESTION }]) {
      const cursor = Buffer.from(JSON.stringify(key)).toString('base64url');
      expect(await code(port.listNeedsReview(GRADER, new URLSearchParams({ cursor })))).toBe('VALIDATION_FAILED');
    }
    expect(calls).toHaveLength(2);
  });

  it('settles a NEEDS_REVIEW item: final score, not provisional, attempt totals recomputed', async () => {
    const { port, calls } = setup();
    expect(await port.decide(GRADER, ATTEMPT, QUESTION, body, CTX)).toEqual({
      requestId: ATTEMPT, questionId: QUESTION, reason: 'NEEDS_REVIEW', provisional: false, queuedAt: '2026-12-13T10:00:00Z', ageHours: 2, finalScore: 3,
    });
    const update = calls.find((c) => c.text.startsWith('update exams.attempt_items'));
    expect(update?.values).toEqual([ATTEMPT, QUESTION, 3, JSON.stringify({ en: body.feedback, sv: body.feedback })]);
    const answered = calls.find((c) => c.text.includes('update exams.review_requests'));
    expect(answered?.values.slice(0, 4)).toEqual([ATTEMPT, QUESTION, GRADER.adminId, 3]);
    const finish = calls.find((c) => c.text.includes('set grading_status'));
    expect(finish?.values).toEqual([USER, ATTEMPT, 'COMPLETE', 4, true, 3, true]);
    expect(graded(calls)).toMatchObject([{ final: true, score: 3, maxScore: 4, passed: true, templateId: TEMPLATE, courseId: COURSE }]);
  });

  it('decides an open student review request and records the grader', async () => {
    const { port, calls } = setup({ request: 'open', status: 'GRADED' });
    const item = await port.decide(GRADER, REQUEST, QUESTION, body, CTX);
    expect(item).toMatchObject({ requestId: REQUEST, reason: 'STUDENT_REQUEST', finalScore: 3, provisional: false });
    const decided = calls.find((c) => c.text.includes('update exams.review_requests'));
    expect(decided?.values.slice(0, 4)).toEqual([ATTEMPT, QUESTION, GRADER.adminId, 3]);
  });

  it('sends final=true once: an unchanged result after a review sends nothing, a changed one is a regrade', async () => {
    const same = setup({ request: 'open', status: 'GRADED', final: { score: '3', passed: true } });
    await same.port.decide(GRADER, REQUEST, QUESTION, body, CTX);
    expect(graded(same.calls)).toEqual([]);
    const changed = setup({ request: 'open', status: 'GRADED', final: { score: '2', passed: true } });
    await changed.port.decide(GRADER, REQUEST, QUESTION, body, CTX);
    expect(graded(changed.calls)).toMatchObject([{ final: true, score: 3 }]);
  });

  it('emits a non-final exam.graded while another item still waits for grading', async () => {
    for (const other of ['NEEDS_REVIEW', 'UNDETERMINED', 'PENDING_AI', 'GRADING_AI', 'PENDING_SYMBOLIC']) {
      const { port, calls } = setup({ others: [other] });
      await port.decide(GRADER, ATTEMPT, QUESTION, body, CTX);
      expect(calls.find((c) => c.text.includes('set grading_status'))?.values[4]).toBe(false);
      expect(graded(calls)).toMatchObject([{ final: false }]);
    }
  });

  it('answers 409 for a decided request or a settled item, 404 for unknown IDs, 400 for a bad body or a score above max', async () => {
    expect(await code(setup({ request: 'decided' }).port.decide(GRADER, REQUEST, QUESTION, body, CTX))).toBe('CONFLICT');
    expect(await code(setup({ status: 'GRADED' }).port.decide(GRADER, ATTEMPT, QUESTION, body, CTX))).toBe('CONFLICT');
    expect(await code(setup({ status: 'missing' }).port.decide(GRADER, ATTEMPT, QUESTION, body, CTX))).toBe('NOT_FOUND');
    expect(await code(setup().port.decide(GRADER, 'nope', QUESTION, body, CTX))).toBe('NOT_FOUND');
    expect(await code(setup().port.decide(GRADER, ATTEMPT, QUESTION, { score: -1, feedback: 'x' }, CTX))).toBe('VALIDATION_FAILED');
    expect(await code(setup().port.decide(GRADER, ATTEMPT, QUESTION, { ...body, extra: 1 }, CTX))).toBe('VALIDATION_FAILED');
    // Only AI grades: not an auto-graded item, not an AI grade still in flight, not NEEDS_REVIEW on a non-AI item.
    for (const opts of [
      { request: 'open' as const, status: 'GRADED', type: 'tf' },
      { request: 'open' as const, status: 'GRADING_AI' },
      { request: 'open' as const, status: 'PENDING_AI' },
      { request: 'open' as const, status: 'UNDETERMINED' },
      { status: 'NEEDS_REVIEW', type: 'mc' },
      { status: 'GRADING_AI' },
    ]) {
      const refused = setup(opts);
      expect(await code(refused.port.decide(GRADER, opts.request ? REQUEST : ATTEMPT, QUESTION, body, CTX)), JSON.stringify(opts)).toBe('CONFLICT');
      expect(refused.calls.some((c) => c.text.startsWith('update'))).toBe(false);
    }
    // An item the SymPy grader could not parse goes to the same queue, whatever its type.
    await setup({ status: 'UNDETERMINED', type: 'symbolic' }).port.decide(GRADER, ATTEMPT, QUESTION, body, CTX);
    const tooHigh = setup({ maxScore: 2 });
    expect(await code(tooHigh.port.decide(GRADER, ATTEMPT, QUESTION, body, CTX))).toBe('VALIDATION_FAILED');
    expect(tooHigh.calls.some((c) => c.text.startsWith('update'))).toBe(false);
  });
});
