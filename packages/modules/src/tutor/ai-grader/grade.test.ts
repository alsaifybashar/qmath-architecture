import type { AskInput, AskResult } from '@qmath/ai-core';
import { eventFixtures } from '@qmath/contracts/events';
import type { EventData } from '@qmath/contracts/events';
import type { ConsumedEvent, Sql } from '@qmath/events';
import { problems } from '@qmath/server';
import type { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { LadderStep } from '../quotas/ladder.js';
import { POOL_EXHAUSTED } from '../quotas/reserve.js';
import type { Quotas, Reservation, ReserveInput } from '../quotas/reserve.js';
import { createAiGrader } from './grade.js';
import type { Bucket } from './store.js';

const USER = '01JF9A00000000000000000001';
const ATTEMPT = '01JF9A0000000000000000000A';
const HAIKU = 'eu.anthropic.claude-haiku-5-5';
const SONNET = 'eu.anthropic.claude-sonnet-5-5';
const normal: LadderStep = {
  refuse: false, noDeep: false, haikuOnly: false, reason: null, globalState: 'normal', poolState: 'normal', spendSoftCapReached: false,
};
const usage = { inputTokens: 1_000, outputTokens: 200, totalTokens: 1_200 };
const verdict = (score: number, confidence: number, finalAnswerCorrect = true) =>
  JSON.stringify({ score, confidence, finalAnswerCorrect, steps: [{ step: '$2x$', correct: true, comment: 'Rätt.' }], feedback: 'Bra.' });

type Item = EventData<'ai.grading.requested'>['items'][number];
const item = (q: string, extra: Partial<Item> = {}): Item => ({
  questionId: q, answerS3Key: `${USER}/${ATTEMPT}/${q}.json`, gradingPackKey: `grading-packs/${q}/1.json`, maxScore: 4, ...extra,
});

function request(items: Item[] = [item('q1')], tier: 'free' | 'premium' = 'free'): ConsumedEvent<'ai.grading.requested'> {
  const f = eventFixtures['ai.grading.requested'];
  return {
    detailType: 'ai.grading.requested',
    source: 'qmath.exams',
    meta: { ...f.meta, eventId: '01JF9A0000000000000000000E' },
    data: { requestId: '01JF9A0000000000000000000R', kind: 'exam', attemptId: ATTEMPT, userId: USER, tier, items },
  };
}

interface Options {
  /** Model text (or an error) per call, by profile ID. */
  answer?: (profileId: string, n: number) => string | Error;
  step?: LadderStep;
  reserveError?: ProblemError;
  objects?: Partial<Record<Bucket, Record<string, string>>>;
  parked?: boolean;
}

function setup(o: Options = {}) {
  const log: string[] = [];
  const emitted: { type: string; data: Record<string, unknown> }[] = [];
  const sql: string[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      sql.push(text);
      if (text.includes('.outbox')) {
        const env = JSON.parse(String(values[3])) as { 'detail-type': string; data: Record<string, unknown> };
        emitted.push({ type: env['detail-type'], data: env.data });
      }
      if (text.includes('insert into tutor.pending_ai_grading')) return { rows: [{ parked: !o.parked }] as R[] };
      return { rows: [] as R[] };
    },
  };
  const { db, calls: dbCalls } = fakeDb();
  let reserved: ReserveInput | undefined;
  const quotas = {
    reserve: async (input: ReserveInput): Promise<Reservation> => {
      if (o.reserveError) throw o.reserveError;
      reserved = input;
      const step = o.step ?? normal;
      log.push(`reserve:${input.units}:${input.costMicros(step)}`);
      return {
        reservationId: input.reservationId, userId: USER, tier: 'free', kind: 'grading', deep: false, units: input.units ?? 1,
        day: '2026-12-18', month: '2026-12-01', amountMicros: 9_999, step, remaining: { daily: 0, monthly: 0, deepDaily: 0, grading: 5 },
      };
    },
    settle: async (_r: Reservation, actual: number | undefined) => void log.push(`settle:${actual}`),
    release: async () => void log.push('release'),
  } as Quotas;
  const sent: string[] = [];
  const bedrock = {
    breaker: () => ({ current: 'CLOSED' }),
    converse: async (input: AskInput): Promise<AskResult> => {
      const id = input.model.profileId;
      sent.push(id);
      const out = (o.answer ?? (() => verdict(3, 0.9)))(id, sent.length);
      if (out instanceof Error) throw out;
      return { profileId: id, text: out, stopReason: 'end_turn', usage };
    },
  };
  const objects: Record<Bucket, Record<string, string>> = {
    'exam-artifacts': { [`${USER}/${ATTEMPT}/q1.json`]: '{"steps":["2x"]}', [`${USER}/${ATTEMPT}/q2.json`]: '{"steps":["x"]}', ...o.objects?.['exam-artifacts'] },
    'content-assets': { 'grading-packs/q1/1.json': '{"rubric":"..."}', 'grading-packs/q2/1.json': '{"rubric":"..."}', ...o.objects?.['content-assets'] },
  };
  const feedback = new Map<string, Record<string, unknown>>();
  const store = {
    read: async (bucket: Bucket, key: string) => objects[bucket][key],
    writeFeedback: async (key: string, body: string) => void feedback.set(key, JSON.parse(body) as Record<string, unknown>),
  };
  const grade = createAiGrader({ db, bedrock, store, quotas });
  const run = (e = request(), sideEffects = true) => grade(e, { tx, replayName: sideEffects ? null : 'replay-1', sideEffects });
  const completed = () => emitted.filter((e) => e.type === 'ai.grading.completed').map((e) => e.data);
  return { run, log, emitted, completed, sent, feedback, sql, dbCalls, reserved: () => reserved };
}

const named = (name: string) => Object.assign(new Error(name), { name });

describe('createAiGrader: grading', () => {
  it('grades a confident answer with Haiku only, writes provisional feedback under the user prefix and reports COMPLETED', async () => {
    const t = setup();
    await t.run();
    expect(t.sent).toEqual([HAIKU]);
    expect(t.log).toEqual([expect.stringMatching(/^reserve:1:\d+$/), 'settle:200']);
    const key = `${USER}/${ATTEMPT}/q1.feedback.json`;
    expect(t.feedback.get(key)).toMatchObject({ score: 3, maxScore: 4, provisional: true, needsReview: false, feedback: 'Bra.' });
    expect(t.completed()).toEqual([
      {
        requestId: '01JF9A0000000000000000000R', attemptId: ATTEMPT, status: 'COMPLETED',
        items: [{ questionId: 'q1', score: 3, maxScore: 4, provisional: true, confidence: 0.9, feedbackS3Key: key }],
        modelPath: 'haiku', promptVersion: 'grader-2026.12.1', inputTokens: 1_000, outputTokens: 200, costMicroUsd: 200,
      },
    ]);
    expect(t.sql.some((s) => s.startsWith('delete from tutor.pending_ai_grading'))).toBe(true);
  });

  it('reserves every answer of the request and the Sonnet worst case only when the ladder allows escalation', async () => {
    const full = setup();
    await full.run(request([item('q1'), item('q2')]));
    const cheap = setup({ step: { ...normal, noDeep: true } });
    await cheap.run(request([item('q1'), item('q2')]));
    const [, units, fullCost] = (full.log[0] ?? '').split(':');
    const [, , cheapCost] = (cheap.log[0] ?? '').split(':');
    expect(units).toBe('2');
    expect(Number(fullCost)).toBeGreaterThan(Number(cheapCost));
  });

  it('escalates a low-confidence grade to Sonnet and keeps Sonnet’s score when the two agree', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(3, 0.5) : verdict(3.5, 0.9)) });
    await t.run();
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku+sonnet', items: [{ score: 3.5, confidence: 0.9 }] });
  });

  it('escalates when Haiku contradicts the symbolic final-answer check', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(4, 0.95, true) : verdict(1, 0.9, false)) });
    await t.run(request([item('q1', { symbolicFinalCorrect: false })]));
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', items: [{ score: 1 }] });
  });

  it('sends a model disagreement to NEEDS_REVIEW, never a silent final grade', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(0.5, 0.4) : verdict(4, 0.9)) });
    await t.run();
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', items: [{ score: 4, provisional: true }] });
    expect(t.feedback.get(`${USER}/${ATTEMPT}/q1.feedback.json`)).toMatchObject({ needsReview: true });
  });

  it('does not escalate when the spend ladder forbids it, and sends the doubtful grade to review', async () => {
    const t = setup({ step: { ...normal, haikuOnly: true, noDeep: true, reason: 'pool100' }, answer: () => verdict(2, 0.3) });
    await t.run();
    expect(t.sent).toEqual([HAIKU]);
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', modelPath: 'haiku', items: [{ score: 2 }] });
  });

  it('sends a doubtful grade to review instead of retrying while the Sonnet breaker is open', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(2, 0.4) : named('BreakerOpenError')) });
    await t.run();
    expect(t.log.slice(1)).toEqual(['settle:200']);
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', modelPath: 'haiku', items: [{ score: 2 }] });
  });

  it('sends unparsable or out-of-range model output to review with no points', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? 'Score: 3' : verdict(9, 0.9)) });
    await t.run();
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', items: [{ score: 0, confidence: 0 }] });
  });

  it('sends an oversized answer to review without a model call', async () => {
    const t = setup({ objects: { 'exam-artifacts': { [`${USER}/${ATTEMPT}/q1.json`]: 'x'.repeat(12_001) } } });
    await t.run();
    expect(t.sent).toEqual([]);
    expect(t.completed()[0]).toMatchObject({ status: 'NEEDS_REVIEW', items: [{ score: 0 }], costMicroUsd: 0 });
  });

  it('does nothing on a replay: no reservation, no Bedrock call, no event', async () => {
    const t = setup();
    await t.run(request(), false);
    expect([t.log, t.sent, t.emitted]).toEqual([[], [], []]);
  });
});

describe('createAiGrader: refusals and failures', () => {
  it('parks the request after the cap cut-off and reports PENDING_AI once', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('global', { resetsAt: '2027-01-01T00:00:00.000Z' }) });
    await t.run();
    expect(t.sent).toEqual([]);
    const park = t.sql.find((s) => s.includes('insert into tutor.pending_ai_grading'));
    expect(park).toContain('on conflict (request_id)');
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI', items: [] })]);

    const again = setup({ reserveError: problems.quotaExceeded('global'), parked: true });
    await again.run();
    expect(again.completed()).toEqual([]);
  });

  it('parks when the tier pool is exhausted', async () => {
    const t = setup({ reserveError: problems.tutorUnavailable({ detail: POOL_EXHAUSTED }) });
    await t.run();
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
  });

  it('reports QUOTA_EXCEEDED and ai.quota.exceeded when the student’s grading quota is used up', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('grading', { resetsAt: '2027-01-01T00:00:00.000Z' }) });
    await t.run(request(undefined, 'premium'));
    expect(t.emitted.map((e) => e.type)).toEqual(['ai.quota.exceeded', 'ai.grading.completed']);
    expect(t.emitted[0]?.data).toEqual({ userId: USER, tier: 'premium', window: 'grading', resetsAt: '2027-01-01T00:00:00.000Z' });
    expect(t.completed()[0]).toMatchObject({ status: 'QUOTA_EXCEEDED', items: [] });
  });

  it('reports FAILED for a suspended user', async () => {
    const t = setup({ reserveError: problems.forbidden({ detail: 'Account suspended' }) });
    await t.run();
    expect(t.completed()[0]).toMatchObject({ status: 'FAILED' });
  });

  it('rethrows an accounting outage so the message is retried', async () => {
    const t = setup({ reserveError: problems.tutorUnavailable({ detail: 'AI accounting is unavailable' }) });
    await expect(t.run()).rejects.toMatchObject({ code: 'TUTOR_UNAVAILABLE' });
    expect(t.emitted).toEqual([]);
  });

  it('refuses an answer outside the user’s prefix without reading it or reserving', async () => {
    const t = setup();
    await t.run(request([item('q1', { answerS3Key: `01JF9A00000000000000000002/${ATTEMPT}/q1.json` })]));
    expect(t.log).toEqual([]);
    expect(t.completed()[0]).toMatchObject({ status: 'FAILED' });
  });

  it('accepts the bucket-prefixed answer key of the contract fixture', async () => {
    const t = setup();
    await t.run(request([item('q1', { answerS3Key: `exam-artifacts/${USER}/${ATTEMPT}/q1.json` })]));
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED' });
  });

  it('throws before reserving when an answer or grading pack is missing', async () => {
    const t = setup();
    await expect(t.run(request([item('q3')]))).rejects.toMatchObject({ name: 'GradingInputMissing' });
    expect(t.log).toEqual([]);
  });

  it('releases the reservation when Bedrock refused the call, and rethrows for a retry', async () => {
    const t = setup({ answer: () => named('ThrottlingException') });
    await expect(t.run()).rejects.toMatchObject({ name: 'ThrottlingException' });
    expect(t.log.slice(1)).toEqual(['release']);
    expect(t.emitted).toEqual([]);
  });

  it('charges the worst case and gives the answers back to the quota when a call may have been charged', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(3, 0.5) : named('InternalServerException')) });
    await expect(t.run()).rejects.toMatchObject({ name: 'InternalServerException' });
    expect(t.log.slice(1)).toEqual(['settle:undefined']);
    expect(t.dbCalls.map((c) => c.text)).toEqual([expect.stringContaining('set graded = greatest(graded - $3, 0)')]);
    expect(t.dbCalls[0]?.values).toEqual([USER, '2026-12-01', 1]);
    expect(t.emitted).toEqual([]);
  });

  it('stops starting answers after the first failure', async () => {
    const items = Array.from({ length: 8 }, (_, n) => item(`q${n}`));
    const objects = Object.fromEntries(items.map((i) => [i.answerS3Key, 'a']));
    const packs = Object.fromEntries(items.map((i) => [i.gradingPackKey, 'p']));
    const t = setup({ objects: { 'exam-artifacts': objects, 'content-assets': packs }, answer: (_id, n) => (n === 1 ? named('ModelErrorException') : verdict(3, 0.9)) });
    await expect(t.run(request(items))).rejects.toMatchObject({ name: 'ModelErrorException' });
    expect(t.sent.length).toBeLessThan(8);
  });
});
