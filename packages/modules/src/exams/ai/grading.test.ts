import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import type { ExamArtifacts } from './artifacts.js';
import { ITEMS_PER_REQUEST, applyAiGrading, emitAiGradingRequested } from './grading.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const ATTEMPT = '01JF9A00000000000000000004';
const Q = '01JF9A00000000000000000007';
const CTX = { correlationId: '01JF9A0000000000000000C0RR', causationId: '01JF9A00000000000000000EVT' };

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text: text.replace(/\s+/g, ' '), values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; data: Record<string, unknown> });

type Completed = EventData<'ai.grading.completed'>;
const completed = (over: Partial<Completed> = {}): Completed => ({
  ...eventFixtures['ai.grading.completed'].data,
  attemptId: ATTEMPT,
  items: [{ questionId: Q, score: 3.5, maxScore: 5, provisional: true, confidence: 0.8, feedbackS3Key: `${USER}/${ATTEMPT}/${Q}.feedback.json` }],
  ...over,
});

/** An exam attempt (or exercise) owned by USER; `changed` rows come back from the conditional item update. */
const owner = (table: 'attempts' | 'exercise_attempts', changed = 1) => (text: string) =>
  text.includes(`from exams.${table} x`) ? [{ user_id: USER }] : text.includes('returning 1') ? Array.from({ length: changed }, () => ({})) : [];

const itemUpdate = (calls: { text: string; values: readonly unknown[] }[]) => calls.find((c) => c.text.includes('update exams.attempt_items'));
const finalised = (calls: { text: string }[]) => calls.some((c) => c.text.includes('for update of a'));

const FILE = JSON.stringify({
  questionId: Q, score: 3.5, confidence: 0.8, feedback: 'Bra början.',
  steps: [{ step: '$f\'(x) = 2x$', correct: true, comment: 'Rätt.' }, { step: 'Insättning', correct: false, comment: 'Fel tecken.' }],
});
const STORED = {
  feedback: 'Bra början.',
  steps: [{ step: "$f'(x) = 2x$", awarded: 1, maxScore: 1, comment: 'Rätt.' }, { step: 'Insättning', awarded: 0, maxScore: 1, comment: 'Fel tecken.' }],
};

function artifacts(files: Record<string, string | Error> = { [`${USER}/${ATTEMPT}/${Q}.feedback.json`]: FILE }) {
  const read: string[] = [];
  const store: ExamArtifacts = {
    available: () => true,
    put: async () => undefined,
    erase: async () => 0,
    get: async (key) => {
      read.push(key);
      const file = files[key];
      if (file instanceof Error) throw file;
      if (file === undefined) throw new Error('NoSuchKey');
      return file;
    },
  };
  return { store, read };
}

describe('applyAiGrading on an exam attempt', () => {
  it('COMPLETED grades the waiting items for good, clamped to their max, with the step feedback, then finalises', async () => {
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed(), CTX, artifacts().store);
    const update = itemUpdate(calls);
    expect(update?.text).toContain("i.status in ('GRADING_AI', 'PENDING_AI')");
    expect(update?.text).toContain("set status = 'GRADED', score = least(g.score, i.max_score), ai_feedback = g.feedback");
    expect(update?.text).not.toContain('provisional');
    expect(update?.values.slice(0, 4)).toEqual([USER, ATTEMPT, [Q], [3.5]]);
    expect((update?.values[4] as string[]).map((f) => JSON.parse(f))).toEqual([STORED]);
    expect(calls[0]?.text).toContain('not exists (select 1 from exams.tombstones');
    expect(finalised(calls)).toBe(true);
  });

  it('a NEEDS_REVIEW from a grader not yet updated is a final grade too', async () => {
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed({ status: 'NEEDS_REVIEW' }), CTX, artifacts().store);
    expect(itemUpdate(calls)?.text).toContain("set status = 'GRADED'");
  });

  it('keeps the grade without feedback when the file does not parse, and never reads outside the attempt prefix', async () => {
    const other = '01JF9A00000000000000000OTH';
    const { store, read } = artifacts({ [`${USER}/${ATTEMPT}/${Q}.feedback.json`]: 'not json' });
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed({
      items: [
        { questionId: Q, score: 1, maxScore: 5, provisional: false, confidence: 0.9, feedbackS3Key: `${USER}/${ATTEMPT}/${Q}.feedback.json` },
        { questionId: other, score: 1, maxScore: 5, provisional: false, confidence: 0.9, feedbackS3Key: `${other}/${ATTEMPT}/${Q}.feedback.json` },
      ],
    }), CTX, store);
    expect(itemUpdate(calls)?.values[4]).toEqual([null, null]);
    expect(read).toEqual([`${USER}/${ATTEMPT}/${Q}.feedback.json`]);
  });

  it('a Storage failure throws, so the event is retried, and writes nothing', async () => {
    const { tx, calls } = recorder(owner('attempts'));
    await expect(applyAiGrading(tx, completed(), CTX, artifacts({ [`${USER}/${ATTEMPT}/${Q}.feedback.json`]: new Error('storage down') }).store)).rejects.toThrow('storage down');
    expect(itemUpdate(calls)).toBeUndefined();
  });

  it.each([
    ['PENDING_AI', 'PENDING_AI', ['GRADING_AI']],
    ['QUOTA_EXCEEDED', 'NOT_GRADED', ['GRADING_AI', 'PENDING_AI']],
    ['FAILED', 'NOT_GRADED', ['GRADING_AI', 'PENDING_AI']],
  ] as const)("%s moves the request's waiting AI items to %s", async (status, to, from) => {
    const { tx, calls } = recorder(owner('attempts'));
    const event = completed({ status, items: [] });
    await applyAiGrading(tx, event, CTX, artifacts().store);
    expect(itemUpdate(calls)?.text).toContain('ai_request_id = $5');
    expect(itemUpdate(calls)?.values).toEqual([USER, ATTEMPT, to, from, event.requestId]);
    expect(finalised(calls)).toBe(true);
  });

  it('a stale or repeated result (no item still waiting) changes nothing and emits nothing', async () => {
    const { tx, calls } = recorder(owner('attempts', 0));
    await applyAiGrading(tx, completed(), CTX, artifacts().store);
    expect(finalised(calls)).toBe(false);
    expect(outbox(calls)).toEqual([]);
  });

  it('drops a result for an erased or tombstoned student (no owner found) without reading its files', async () => {
    const { tx, calls } = recorder();
    const { store, read } = artifacts();
    await applyAiGrading(tx, completed(), CTX, store);
    expect(calls.every((c) => c.text.startsWith('select user_id'))).toBe(true);
    expect(read).toEqual([]);
  });
});

describe('applyAiGrading on an exercise attempt', () => {
  const exerciseUpdate = (calls: { text: string; values: readonly unknown[] }[]) => calls.find((c) => c.text.includes('update exams.exercise_attempts'));

  const ROW = { user_id: USER, exercise_id: Q, lesson_id: '01JF9A00000000000000000L01', topic_ids: [], type: 'aiGraded', correct: false, score: 3.5, max_score: 5, attempt_no: 1, duration_sec: 0, hints_used: 0 };
  const graded = (changed = 1) => (text: string) => (text.includes('as attempt_no') ? [ROW] : owner('exercise_attempts', changed)(text));
  const attempted = (calls: { text: string; values: readonly unknown[] }[]) => outbox(calls).filter((e) => e['detail-type'] === 'exercise.attempted');

  it('COMPLETED grades a GRADING_AI attempt of the same exercise for good, with the step feedback, and emits exercise.attempted', async () => {
    const { tx, calls } = recorder(graded());
    await applyAiGrading(tx, completed(), CTX, artifacts().store);
    const update = exerciseUpdate(calls);
    expect(update?.text).toContain("status = 'GRADING_AI'");
    expect(update?.values.slice(0, 4)).toEqual([ATTEMPT, USER, Q, 3.5]);
    expect(JSON.parse(update?.values[4] as string)).toEqual(STORED);
    expect(finalised(calls)).toBe(false);
    expect(attempted(calls).map((e) => e.data)).toMatchObject([{ gradingMode: 'ai', score: 3.5, maxScore: 5, correct: false }]);
  });

  it('a repeated result (no attempt still GRADING_AI) emits nothing', async () => {
    const { tx, calls } = recorder(graded(0));
    await applyAiGrading(tx, completed(), CTX, artifacts().store);
    expect(attempted(calls)).toEqual([]);
  });

  it.each(['QUOTA_EXCEEDED', 'FAILED'] as const)('a final %s makes the attempt NOT_GRADED', async (status) => {
    const { tx, calls } = recorder(graded());
    await applyAiGrading(tx, completed({ status, items: [] }), CTX, artifacts().store);
    expect(exerciseUpdate(calls)?.text).toContain("set status = 'NOT_GRADED'");
    expect(exerciseUpdate(calls)?.values).toEqual([ATTEMPT, USER]);
    // Our outage, not the student's answer: no learning event.
    expect(attempted(calls)).toEqual([]);
  });

  it('PENDING_AI keeps the attempt GRADING_AI', async () => {
    const { tx, calls } = recorder(owner('exercise_attempts'));
    await applyAiGrading(tx, completed({ status: 'PENDING_AI', items: [] }), CTX, artifacts().store);
    expect(exerciseUpdate(calls)).toBeUndefined();
  });
});

describe('emitAiGradingRequested', () => {
  const item = (n: number) => ({ questionId: `01JF9A000000000000000${String(n).padStart(5, '0')}`, questionVersion: 2, maxScore: 4 });

  it('emits one event per ITEMS_PER_REQUEST items with the entitlement tier and the stored answer keys', async () => {
    const { tx, calls } = recorder((text) => (text.includes('from exams.entitlements') ? [{ tier: 'premium' }] : []));
    const items = Array.from({ length: ITEMS_PER_REQUEST + 1 }, (_, n) => item(n));
    await emitAiGradingRequested(tx, { kind: 'exam', attemptId: ATTEMPT, userId: USER, items }, CTX.correlationId);
    const events = outbox(calls);
    expect(events.map((e) => (e.data['items'] as unknown[]).length)).toEqual([ITEMS_PER_REQUEST, 1]);
    expect(events[0]?.data).toMatchObject({ kind: 'exam', attemptId: ATTEMPT, userId: USER, tier: 'premium' });
    expect((events[0]?.data['items'] as object[])[0]).toEqual({
      questionId: item(0).questionId, answerS3Key: `${USER}/${ATTEMPT}/${item(0).questionId}.json`, gradingPackKey: `grading-packs/${item(0).questionId}/2.json`, maxScore: 4,
    });
    expect(events[0]?.data['requestId']).not.toBe(events[1]?.data['requestId']);
    // Each exam item keeps its request ID, so a result without items reaches only that request's items.
    const marks = calls.filter((c) => c.text.includes('set ai_request_id'));
    expect(marks.map((c) => c.values[2])).toEqual([events[0]?.data['requestId'], events[1]?.data['requestId']]);
    expect((marks[1]?.values[3] as string[])).toEqual([item(ITEMS_PER_REQUEST).questionId]);
  });

  it('passes on what the code check found about the final answer', async () => {
    const { tx, calls } = recorder();
    await emitAiGradingRequested(tx, { kind: 'exercise', attemptId: ATTEMPT, userId: USER, items: [{ ...item(1), symbolicFinalCorrect: false }] }, CTX.correlationId);
    expect((outbox(calls)[0]?.data['items'] as object[])[0]).toMatchObject({ symbolicFinalCorrect: false });
    expect(calls.some((c) => c.text.includes('set ai_request_id'))).toBe(false);
  });

  it('defaults to free without an entitlement copy', async () => {
    const { tx, calls } = recorder();
    await emitAiGradingRequested(tx, { kind: 'exercise', attemptId: ATTEMPT, userId: USER, items: [item(1)] }, CTX.correlationId);
    expect(outbox(calls)[0]?.data['tier']).toBe('free');
  });
});
