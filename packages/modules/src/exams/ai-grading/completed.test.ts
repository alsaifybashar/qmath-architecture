import { describe, expect, it } from 'vitest';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import { applyAiGradingCompleted } from './completed.js';

const USER = '01JTESTEXAMSA1C0MP1ETE0001';
const ATTEMPT = '01JTESTEXAMSA1C0MP1ETEA001';
const REQUEST = '01JTESTEXAMSA1C0MP1ETER001';
const Q = ['01JTESTEXAMSA1C0MP1ETEQ001', '01JTESTEXAMSA1C0MP1ETEQ002'];
type Data = ConsumedEvent<'ai.grading.completed'>['data'];

function run(status: Data['status'], items: Data['items'], waiting = Q, current = 'GRADING_AI') {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      if (text.includes('ai_request_id = $1')) return { rows: waiting.map((question_id) => ({ user_id: USER, question_id, max_score: '4', status: current })) as unknown as R[] };
      return { rows: [] as R[] };
    },
  };
  const data: Data = {
    requestId: REQUEST, attemptId: ATTEMPT, status, items,
    modelPath: 'haiku', promptVersion: 'v1', inputTokens: 1, outputTokens: 1, costMicroUsd: 1,
  };
  const event = { detailType: 'ai.grading.completed', source: 'qmath.tutor', data, meta: { eventId: '01JTESTEXAMSA1C0MP1ETEE001', correlationId: '01JTESTEXAMSA1C0MP1ETEC001' } };
  const ctx = { tx, replayName: null, sideEffects: true } as HandlerContext;
  return applyAiGradingCompleted(event as unknown as ConsumedEvent<'ai.grading.completed'>, ctx).then(() => ({
    updates: calls.filter((c) => c.text.includes('update exams.attempt_items')).map((c) => c.values),
    finalized: calls.some((c) => c.text.includes('for update of a')),
  }));
}

const item = (questionId: string, score: number) => ({ questionId, score, maxScore: 4, provisional: true, confidence: 0.9, feedbackS3Key: `fb/${questionId}.json` });

describe('applyAiGradingCompleted', () => {
  it('grades returned items provisionally, keeps the feedback key, sends a missing item to review and re-finalizes', async () => {
    const { updates, finalized } = await run('COMPLETED', [item(Q[0] as string, 9)]);
    expect(updates).toEqual([
      [ATTEMPT, Q[0], 'GRADED', 4, true, `fb/${Q[0]}.json`],
      [ATTEMPT, Q[1], 'NEEDS_REVIEW', null, null, null],
    ]);
    expect(finalized).toBe(true);
  });

  it('never gives 0 points for NEEDS_REVIEW or FAILED, and waits as PENDING_AI on quota', async () => {
    for (const status of ['NEEDS_REVIEW', 'FAILED'] as const) {
      expect((await run(status, [])).updates.map((u) => u.slice(2, 4))).toEqual([['NEEDS_REVIEW', null], ['NEEDS_REVIEW', null]]);
    }
    for (const status of ['QUOTA_EXCEEDED', 'PENDING_AI'] as const) {
      expect((await run(status, [])).updates.map((u) => u[2])).toEqual(['PENDING_AI', 'PENDING_AI']);
    }
  });

  it('does not re-finalize when a repeated quota result leaves the items PENDING_AI', async () => {
    expect((await run('QUOTA_EXCEEDED', [], Q, 'PENDING_AI')).finalized).toBe(false);
    expect((await run('COMPLETED', [item(Q[0] as string, 1)], Q, 'PENDING_AI')).finalized).toBe(true);
  });

  it('changes nothing for a duplicate, a late replay or an erased user (no item of the request still waiting)', async () => {
    expect(await run('COMPLETED', [item(Q[0] as string, 1)], [])).toEqual({ updates: [], finalized: false });
  });
});
