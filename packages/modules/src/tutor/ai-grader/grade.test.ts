import type { AskInput, AskResult } from '@qmath/ai-core';
import { eventFixtures } from '@qmath/contracts/events';
import type { EventData } from '@qmath/contracts/events';
import type { ConsumedEvent, Sql } from '@qmath/events';
import { problems } from '@qmath/server';
import type { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import type { ModuleDb } from '../../db.js';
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
const cheap: LadderStep = { ...normal, haikuOnly: true, noDeep: true, reason: 'pool100' };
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
  /** The request already has a parked row (re-driven). */
  parked?: boolean;
  /** Daily re-drives the parked row has had. */
  redrives?: number;
  /** Another delivery recorded the event first. */
  recordedElsewhere?: boolean;
  processed?: boolean;
  tombstoned?: boolean;
  /** The save transaction fails (the function dies after grading). */
  crashOnRecord?: boolean;
}

const SYSTEM = { kind: 'system' } as const;

function setup(o: Options = {}) {
  const log: string[] = [];
  const emitted: { type: string; data: Record<string, unknown> }[] = [];
  const sql: string[] = [];
  /** The statements of each committed transaction, in order. */
  const txs: string[][] = [];
  const recorded = new Set<unknown>(o.processed ? ['01JF9A0000000000000000000E'] : []);
  let open = 0;
  /** Set when a Storage read or a model call ran with a transaction open. */
  const heldDuring: string[] = [];
  const db: ModuleDb = {
    run: async (_actor, fn) => {
      open += 1;
      const pending: { type: string; data: Record<string, unknown> }[] = [];
      const statements: string[] = [];
      const records: unknown[] = [];
      const tx: Sql = {
        query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
          sql.push(text);
          statements.push(text);
          if (text.includes('.outbox')) {
            if (o.crashOnRecord) throw new Error('connection lost');
            const env = JSON.parse(String(values[3])) as { 'detail-type': string; data: Record<string, unknown> };
            pending.push({ type: env['detail-type'], data: env.data });
          }
          const rows = (r: unknown[]) => ({ rows: r as R[] });
          if (text.startsWith('select 1 from tutor.processed_events')) return rows(recorded.has(values[0]) ? [{}] : []);
          if (text.startsWith('select 1 from tutor.tombstones')) return rows(o.tombstoned ? [{}] : []);
          if (text.startsWith('insert into tutor.processed_events')) {
            if (o.recordedElsewhere || recorded.has(values[0])) return rows([]);
            records.push(values[0]);
            return rows([{ event_id: values[0] }]);
          }
          if (text.includes('select daily_redrives')) return rows(o.parked ? [{ daily_redrives: o.redrives ?? 0 }] : []);
          if (text.includes('insert into tutor.pending_ai_grading')) return rows([{ parked: !o.parked }]);
          return rows([]);
        },
      };
      try {
        const out = await fn(tx);
        emitted.push(...pending);
        for (const r of records) recorded.add(r);
        txs.push(statements);
        return out;
      } finally {
        open -= 1;
      }
    },
    end: async () => undefined,
  };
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
    // Like the real settle: `also` first, then the spend, in one transaction.
    settle: (r: Reservation, actual: number | undefined, also?: (tx: Sql) => Promise<unknown>) =>
      db.run(SYSTEM, async (tx) => {
        const out = await also?.(tx);
        await tx.query('select tutor.settle_spend($1, $2)', [r.reservationId, actual]);
        log.push(`settle:${actual}`);
        return out;
      }),
    release: async () => void log.push('release'),
  } as Quotas;
  const sent: string[] = [];
  const bedrock = {
    breaker: () => ({ current: 'CLOSED' }),
    converse: async (input: AskInput): Promise<AskResult> => {
      if (open > 0) heldDuring.push('converse');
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
    read: async (bucket: Bucket, key: string) => {
      if (open > 0) heldDuring.push('read');
      return objects[bucket][key];
    },
    writeFeedback: async (key: string, body: string) => void feedback.set(key, JSON.parse(body) as Record<string, unknown>),
  };
  const grade = createAiGrader({ db, bedrock, store, quotas });
  const run = (e = request(), readCt = 1, replayName: string | null = null) => grade({ msgId: '7', readCt, replayName, event: e });
  const completed = () => emitted.filter((e) => e.type === 'ai.grading.completed').map((e) => e.data);
  const parkSql = () => sql.find((s) => s.includes('insert into tutor.pending_ai_grading'));
  return { run, log, emitted, completed, sent, feedback, sql, txs, heldDuring, parkSql, reserved: () => reserved };
}

const named = (name: string) => Object.assign(new Error(name), { name });
const archived = (sql: string[]) => sql.filter((s) => s.includes('pgmq.archive')).length;

describe('createAiGrader: grading', () => {
  it('grades a confident answer with Haiku only, with no transaction open during Storage or Bedrock, and reports a final COMPLETED', async () => {
    const t = setup();
    expect(await t.run()).toBe('handled');
    expect(t.heldDuring).toEqual([]);
    expect(t.sent).toEqual([HAIKU]);
    expect(t.log).toEqual([expect.stringMatching(/^reserve:1:\d+$/), 'settle:200']);
    const key = `${USER}/${ATTEMPT}/q1.feedback.json`;
    const file = t.feedback.get(key);
    expect(file).toMatchObject({ score: 3, maxScore: 4, confidence: 0.9, feedback: 'Bra.', promptVersion: 'grader-2026.12.2' });
    expect(file).not.toHaveProperty('provisional');
    expect(file).not.toHaveProperty('needsReview');
    expect(t.completed()).toEqual([
      {
        requestId: '01JF9A0000000000000000000R', attemptId: ATTEMPT, status: 'COMPLETED',
        items: [{ questionId: 'q1', score: 3, maxScore: 4, provisional: false, confidence: 0.9, feedbackS3Key: key }],
        modelPath: 'haiku', promptVersion: 'grader-2026.12.2', inputTokens: 1_000, outputTokens: 200, costMicroUsd: 200,
      },
    ]);
    expect(t.sql.some((s) => s.startsWith('delete from tutor.pending_ai_grading'))).toBe(true);
    expect(archived(t.sql)).toBe(1);
  });

  it('reserves every answer of the request and the Sonnet worst case only when the ladder allows escalation', async () => {
    const full = setup();
    await full.run(request([item('q1'), item('q2')]));
    const low = setup({ step: { ...normal, noDeep: true } });
    await low.run(request([item('q1'), item('q2')]));
    const [, units, fullCost] = (full.log[0] ?? '').split(':');
    const [, , lowCost] = (low.log[0] ?? '').split(':');
    expect(units).toBe('2');
    expect(Number(fullCost)).toBeGreaterThan(Number(lowCost));
  });

  it('escalates a low-confidence grade to Sonnet and keeps Sonnet’s score', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(3, 0.5) : verdict(3.5, 0.9)) });
    await t.run();
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku+sonnet', items: [{ score: 3.5, confidence: 0.9 }] });
  });

  it('escalates when Haiku contradicts the symbolic final-answer check', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(4, 0.95, true) : verdict(1, 0.9, false)) });
    await t.run(request([item('q1', { symbolicFinalCorrect: false })]));
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', items: [{ score: 1, provisional: false }] });
  });

  it('keeps Sonnet’s grade as final when the two models differ by more than 20 %', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(0.5, 0.4) : verdict(4, 0.9)) });
    await t.run();
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', items: [{ score: 4, confidence: 0.9 }] });
  });

  it('keeps Haiku’s doubtful grade, with its confidence, when the spend ladder forbids Sonnet', async () => {
    const t = setup({ step: cheap, answer: () => verdict(2, 0.3) });
    await t.run();
    expect(t.sent).toEqual([HAIKU]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku', items: [{ score: 2, confidence: 0.3 }] });
  });

  it('keeps Haiku’s grade instead of retrying while the Sonnet breaker is open', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(2, 0.4) : named('BreakerOpenError')) });
    expect(await t.run()).toBe('handled');
    expect(t.log.slice(1)).toEqual(['settle:200']);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku', items: [{ score: 2, confidence: 0.4 }] });
  });

  it('uses Sonnet’s verdict when Haiku’s output cannot be parsed', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? 'Score: 3' : verdict(2.5, 0.8)) });
    await t.run();
    expect(t.sent).toEqual([HAIKU, SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', items: [{ score: 2.5 }] });
  });

  it('retries when no model returns a valid verdict, never a silent zero', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? 'Score: 3' : verdict(9, 0.9)) });
    await expect(t.run()).rejects.toMatchObject({ name: 'GradingVerdictInvalid' });
    expect(t.log.slice(1)).toEqual(['settle:undefined']);
    expect(t.emitted).toEqual([]);
  });

  it('sends an oversized answer straight to Sonnet', async () => {
    const t = setup({ objects: { 'exam-artifacts': { [`${USER}/${ATTEMPT}/q1.json`]: 'x'.repeat(12_001) } } });
    await t.run();
    expect(t.sent).toEqual([SONNET]);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku+sonnet', items: [{ score: 3 }] });
  });

  it('sends an oversized grading pack straight to Sonnet', async () => {
    const t = setup({ objects: { 'content-assets': { 'grading-packs/q1/1.json': 'p'.repeat(12_001) } } });
    await t.run();
    expect(t.sent).toEqual([SONNET]);
  });

  it.each([
    ['the ladder forbids Sonnet', { step: cheap }],
    ['the Sonnet breaker is open', { answer: (id: string) => (id === SONNET ? named('BreakerOpenError') : verdict(2, 0.5)) }],
  ])('lets Haiku grade an oversized answer when %s', async (_name, o: Options) => {
    const t = setup({ ...o, objects: { 'exam-artifacts': { [`${USER}/${ATTEMPT}/q1.json`]: 'x'.repeat(12_001) } } });
    await t.run();
    expect(t.sent.at(-1)).toBe(HAIKU);
    expect(t.sent.filter((s) => s === HAIKU)).toHaveLength(1);
    expect(t.completed()[0]).toMatchObject({ status: 'COMPLETED', modelPath: 'haiku' });
  });

  it('does nothing on a replay but record it: no reservation, no Bedrock call, no event', async () => {
    const t = setup();
    expect(await t.run(request(), 1, 'replay-1')).toBe('handled');
    expect([t.log, t.sent, t.emitted]).toEqual([[], [], []]);
    expect(archived(t.sql)).toBe(1);
  });

  it('archives a duplicate delivery without grading it', async () => {
    const t = setup({ processed: true });
    expect(await t.run()).toBe('duplicate');
    expect([t.log, t.sent, t.emitted]).toEqual([[], [], []]);
    expect(archived(t.sql)).toBe(1);
  });

  it('drops a request of a tombstoned user', async () => {
    const t = setup({ tombstoned: true });
    expect(await t.run()).toBe('tombstoned');
    expect([t.log, t.sent, t.emitted]).toEqual([[], [], []]);
  });
});

describe('createAiGrader: retry window (ADR-0047)', () => {
  it('parks the request after the cap cut-off and reports PENDING_AI once', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('global', { resetsAt: '2027-01-01T00:00:00.000Z' }) });
    expect(await t.run()).toBe('handled');
    expect([t.sent, t.log]).toEqual([[], []]);
    expect(t.parkSql()).toContain('on conflict (request_id)');
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI', items: [] })]);
    expect(archived(t.sql)).toBe(1);

    const again = setup({ reserveError: problems.quotaExceeded('global'), parked: true, redrives: 3 });
    await again.run();
    expect(again.completed()).toEqual([]);
  });

  it('parks when the tier pool is exhausted', async () => {
    const t = setup({ reserveError: problems.tutorUnavailable({ detail: POOL_EXHAUSTED }) });
    await t.run();
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
  });

  it('parks at once when the student’s grading quota is used up, and tells notifications', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('grading', { resetsAt: '2027-01-01T00:00:00.000Z' }) });
    await t.run(request(undefined, 'premium'));
    expect(t.emitted.map((e) => e.type)).toEqual(['ai.quota.exceeded', 'ai.grading.completed']);
    expect(t.emitted[0]?.data).toEqual({ userId: USER, tier: 'premium', window: 'grading', resetsAt: '2027-01-01T00:00:00.000Z' });
    expect(t.completed()[0]).toMatchObject({ status: 'PENDING_AI', items: [] });
  });

  it('reports QUOTA_EXCEEDED when the 7th daily re-drive still has no budget', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('grading', { resetsAt: '2027-01-01T00:00:00.000Z' }), parked: true, redrives: 7 });
    expect(await t.run()).toBe('handled');
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'QUOTA_EXCEEDED', items: [] })]);
    expect(t.sql.some((s) => s.startsWith('delete from tutor.pending_ai_grading'))).toBe(true);
    expect(t.parkSql()).toBeUndefined();
  });

  it('parks a 6th daily re-drive again without reporting', async () => {
    const t = setup({ reserveError: problems.quotaExceeded('global'), parked: true, redrives: 6 });
    await t.run();
    expect(t.completed()).toEqual([]);
    expect(t.parkSql()).toBeDefined();
  });

  it('leaves an error on reads 1 to 4 for the queue to retry', async () => {
    const t = setup({ answer: () => named('ModelErrorException') });
    await expect(t.run(request(), 4)).rejects.toMatchObject({ name: 'ModelErrorException' });
    expect(t.emitted).toEqual([]);
    expect(archived(t.sql)).toBe(0);
  });

  it('parks the request as PENDING_AI on the 5th failed read instead of dead-lettering it', async () => {
    const t = setup({ answer: () => named('ModelErrorException') });
    expect(await t.run(request(), 5)).toBe('handled');
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
    expect(t.parkSql()).toBeDefined();
    expect(archived(t.sql)).toBe(1);
  });

  it('parks an accounting outage on the 5th read too', async () => {
    const t = setup({ reserveError: problems.tutorUnavailable({ detail: 'AI accounting is unavailable' }) });
    await expect(t.run(request(), 1)).rejects.toMatchObject({ code: 'TUTOR_UNAVAILABLE' });
    const last = setup({ reserveError: problems.tutorUnavailable({ detail: 'AI accounting is unavailable' }) });
    expect(await last.run(request(), 5)).toBe('handled');
    expect(last.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
  });

  it('parks without trying when the 5th attempt died before it could park', async () => {
    const t = setup();
    expect(await t.run(request(), 6)).toBe('handled');
    expect([t.log, t.sent]).toEqual([[], []]);
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'PENDING_AI' })]);
  });

  it('reports FAILED when the 7th daily re-drive still fails with errors', async () => {
    const t = setup({ answer: () => named('ModelErrorException'), parked: true, redrives: 7 });
    expect(await t.run(request(), 5)).toBe('handled');
    expect(t.completed()).toEqual([expect.objectContaining({ status: 'FAILED', items: [] })]);
  });

  it('reports FAILED at once for a suspended user', async () => {
    const t = setup({ reserveError: problems.forbidden({ detail: 'Account suspended' }) });
    await t.run();
    expect(t.completed()[0]).toMatchObject({ status: 'FAILED' });
  });

  it('refuses an answer outside the user’s prefix at once, without reading it or reserving', async () => {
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
});

describe('createAiGrader: accounting and crashes', () => {
  it('releases the reservation when Bedrock refused the call, and rethrows for a retry', async () => {
    const t = setup({ answer: () => named('ThrottlingException') });
    await expect(t.run()).rejects.toMatchObject({ name: 'ThrottlingException' });
    expect(t.log.slice(1)).toEqual(['release']);
    expect(t.emitted).toEqual([]);
  });

  it('charges the worst case and gives the answers back to the quota in one transaction when a call may have been charged', async () => {
    const t = setup({ answer: (id) => (id === HAIKU ? verdict(3, 0.5) : named('InternalServerException')) });
    await expect(t.run()).rejects.toMatchObject({ name: 'InternalServerException' });
    expect(t.log.slice(1)).toEqual(['settle:undefined']);
    expect(t.txs.at(-1)).toEqual([expect.stringContaining('set graded = greatest(graded - $3, 0)'), expect.stringContaining('tutor.settle_spend')]);
    expect(t.emitted).toEqual([]);
    expect(archived(t.sql)).toBe(0);
  });

  it('stops starting answers after the first failure', async () => {
    const items = Array.from({ length: 8 }, (_, n) => item(`q${n}`));
    const objects = Object.fromEntries(items.map((i) => [i.answerS3Key, 'a']));
    const packs = Object.fromEntries(items.map((i) => [i.gradingPackKey, 'p']));
    const t = setup({ objects: { 'exam-artifacts': objects, 'content-assets': packs }, answer: (_id, n) => (n === 1 ? named('ModelErrorException') : verdict(3, 0.9)) });
    await expect(t.run(request(items))).rejects.toMatchObject({ name: 'ModelErrorException' });
    expect(t.sent.length).toBeLessThan(8);
  });

  it('saves the result, the outbox event, the processed event, the archive and the settled cost in one transaction', async () => {
    const t = setup();
    expect(await t.run()).toBe('handled');
    expect(t.heldDuring).toEqual([]);
    const save = t.txs.at(-1) ?? [];
    for (const part of ['insert into tutor.processed_events', 'pgmq.archive', '.outbox', 'tutor.settle_spend']) {
      expect(save.some((s) => s.includes(part))).toBe(true);
    }
    expect(t.txs.filter((tx) => tx.some((s) => s.includes('settle_spend') || s.includes('.outbox')))).toHaveLength(1);
  });

  it('a failed save commits neither the result nor the settlement: the message is retried and the open reservation is left to the sweep', async () => {
    const t = setup({ crashOnRecord: true });
    await expect(t.run()).rejects.toThrow('connection lost');
    expect(t.log).toEqual([expect.stringMatching(/^reserve:/)]);
    expect(t.emitted).toEqual([]);
    expect(t.txs.flat().filter((s) => s.includes('pgmq.archive') || s.includes('settle_spend'))).toEqual([]);
  });

  it('a redelivery after the save is a no-op: no second reservation, Bedrock call, settlement or event', async () => {
    const t = setup();
    expect(await t.run()).toBe('handled');
    expect(await t.run(request(), 2)).toBe('duplicate');
    expect(t.sent).toEqual([HAIKU]);
    expect(t.log).toEqual([expect.stringMatching(/^reserve:/), 'settle:200']);
    expect(t.completed()).toHaveLength(1);
  });

  it('a delivery that finishes after another one recorded the request reports nothing twice but still settles its own spend', async () => {
    const t = setup({ recordedElsewhere: true });
    expect(await t.run()).toBe('duplicate');
    expect(t.emitted).toEqual([]);
    expect(t.log.slice(1)).toEqual(['settle:200']);
    expect(archived(t.sql)).toBe(1);
  });
});
