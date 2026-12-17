import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { EventData } from '@qmath/contracts/events';
import type { Sql } from '@qmath/events';
import { ITEMS_PER_REQUEST, applyAiGrading, requestAiGrading } from './grading.js';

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

describe('applyAiGrading on an exam attempt', () => {
  it('COMPLETED grades the waiting items as provisional, clamped to their max, then finalises', async () => {
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed(), CTX);
    const update = itemUpdate(calls);
    expect(update?.text).toContain("i.status in ('GRADING_AI', 'PENDING_AI')");
    expect(update?.text).toContain('least(g.score, i.max_score), provisional = true');
    expect(update?.values).toEqual([USER, ATTEMPT, 'GRADED', [Q], [3.5]]);
    expect(calls[0]?.text).toContain('not exists (select 1 from exams.tombstones');
    expect(finalised(calls)).toBe(true);
  });

  it('NEEDS_REVIEW sends the items to review with their provisional score', async () => {
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed({ status: 'NEEDS_REVIEW' }), CTX);
    expect(itemUpdate(calls)?.values[2]).toBe('NEEDS_REVIEW');
    expect(finalised(calls)).toBe(true);
  });

  it.each([
    ['PENDING_AI', 'PENDING_AI', ['GRADING_AI']],
    ['QUOTA_EXCEEDED', 'UNDETERMINED', ['GRADING_AI', 'PENDING_AI']],
    ['FAILED', 'UNDETERMINED', ['GRADING_AI', 'PENDING_AI']],
  ] as const)('%s moves the waiting AI items to %s', async (status, to, from) => {
    const { tx, calls } = recorder(owner('attempts'));
    await applyAiGrading(tx, completed({ status, items: [] }), CTX);
    expect(itemUpdate(calls)?.values).toEqual([USER, ATTEMPT, to, from]);
    expect(finalised(calls)).toBe(true);
  });

  it('a stale or repeated result (no item still waiting) changes nothing and emits nothing', async () => {
    const { tx, calls } = recorder(owner('attempts', 0));
    await applyAiGrading(tx, completed(), CTX);
    expect(finalised(calls)).toBe(false);
    expect(outbox(calls)).toEqual([]);
  });

  it('drops a result for an erased or tombstoned student (no owner found)', async () => {
    const { tx, calls } = recorder();
    await applyAiGrading(tx, completed(), CTX);
    expect(calls.every((c) => c.text.startsWith('select user_id'))).toBe(true);
  });
});

describe('applyAiGrading on an exercise attempt', () => {
  const exerciseUpdate = (calls: { text: string; values: readonly unknown[] }[]) => calls.find((c) => c.text.includes('update exams.exercise_attempts'));

  it('COMPLETED grades a GRADING_AI attempt of the same exercise, provisional', async () => {
    const { tx, calls } = recorder(owner('exercise_attempts'));
    await applyAiGrading(tx, completed(), CTX);
    const update = exerciseUpdate(calls);
    expect(update?.text).toContain("status = 'GRADING_AI' and ($4::text is null or exercise_id = $4)");
    expect(update?.values).toEqual([ATTEMPT, USER, 'GRADED', Q, 3.5]);
    expect(finalised(calls)).toBe(false);
  });

  it.each(['NEEDS_REVIEW', 'QUOTA_EXCEEDED', 'FAILED'] as const)('%s leaves the attempt UNDETERMINED', async (status) => {
    const { tx, calls } = recorder(owner('exercise_attempts'));
    await applyAiGrading(tx, completed({ status }), CTX);
    expect(exerciseUpdate(calls)?.values).toEqual([ATTEMPT, USER, 'UNDETERMINED', null, null]);
  });

  it('PENDING_AI keeps the attempt GRADING_AI', async () => {
    const { tx, calls } = recorder(owner('exercise_attempts'));
    await applyAiGrading(tx, completed({ status: 'PENDING_AI', items: [] }), CTX);
    expect(exerciseUpdate(calls)).toBeUndefined();
  });
});

describe('requestAiGrading', () => {
  const item = (n: number) => ({ questionId: `01JF9A000000000000000${String(n).padStart(5, '0')}`, questionVersion: 2, maxScore: 4, answer: `answer ${n}` });

  it('stores each answer, then emits one event per ITEMS_PER_REQUEST items with the entitlement tier', async () => {
    const puts: string[] = [];
    const { tx, calls } = recorder((text) => (text.includes('from exams.entitlements') ? [{ tier: 'premium' }] : []));
    const items = Array.from({ length: ITEMS_PER_REQUEST + 1 }, (_, n) => item(n));
    await requestAiGrading(tx, { put: async (key) => void puts.push(key), erase: async () => 0 }, { kind: 'exam', attemptId: ATTEMPT, userId: USER, items }, CTX.correlationId);
    expect(puts).toHaveLength(ITEMS_PER_REQUEST + 1);
    expect(puts[0]).toBe(`${USER}/${ATTEMPT}/${item(0).questionId}.json`);
    const events = outbox(calls);
    expect(events.map((e) => (e.data['items'] as unknown[]).length)).toEqual([ITEMS_PER_REQUEST, 1]);
    expect(events[0]?.data).toMatchObject({ kind: 'exam', attemptId: ATTEMPT, userId: USER, tier: 'premium' });
    expect(events[0]?.data['requestId']).not.toBe(events[1]?.data['requestId']);
  });

  it('defaults to free without an entitlement copy, and does nothing without items', async () => {
    const { tx, calls } = recorder();
    await requestAiGrading(tx, { put: async () => undefined, erase: async () => 0 }, { kind: 'exercise', attemptId: ATTEMPT, userId: USER, items: [item(1)] }, CTX.correlationId);
    expect(outbox(calls)[0]?.data['tier']).toBe('free');
    const empty = recorder();
    await requestAiGrading(empty.tx, { put: async () => undefined, erase: async () => 0 }, { kind: 'exam', attemptId: ATTEMPT, userId: USER, items: [] }, CTX.correlationId);
    expect(empty.calls).toEqual([]);
  });

  it('emits nothing when a Storage write fails', async () => {
    const { tx, calls } = recorder();
    const failing = { put: async () => { throw new Error('storage down'); }, erase: async () => 0 };
    await expect(requestAiGrading(tx, failing, { kind: 'exam', attemptId: ATTEMPT, userId: USER, items: [item(1)] }, CTX.correlationId)).rejects.toThrow('storage down');
    expect(outbox(calls)).toEqual([]);
  });
});
