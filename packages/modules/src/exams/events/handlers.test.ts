import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext, Sql } from '@qmath/events';
import type { ExamArtifacts } from '../ai/artifacts.js';
import type { ExamContentSource } from '../templates/projection.js';
import { examsEventHandlers } from './handlers.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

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

function consumed<K extends keyof typeof eventFixtures>(detailType: K, data?: object): ConsumedEvent<K> {
  const fixture = eventFixtures[detailType];
  return { detailType, source: 'qmath.test', meta: fixture.meta, data: data ?? fixture.data } as unknown as ConsumedEvent<K>;
}

const noContent: ExamContentSource = { question: async () => undefined, template: async () => undefined };
const ctx = (tx: Sql, over: Partial<HandlerContext> = {}): HandlerContext => ({ tx, replayName: null, sideEffects: true, ...over });
const noArtifacts: ExamArtifacts = { put: async () => undefined, get: async () => '{}', erase: async () => 0, available: () => true };
const handlers = (writeExportPart: (key: string, body: string) => Promise<void> = async () => undefined, artifacts = noArtifacts) =>
  examsEventHandlers({ content: noContent, writeExportPart, artifacts });
const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; data: Record<string, unknown> });

describe('exams event handlers', () => {
  it('handle exactly the detail-types exams consumes (events.md §5)', () => {
    expect(Object.keys(handlers()).sort()).toEqual([
      'ai.grading.completed', 'config.deployed', 'content.published', 'content.unpublished', 'subscription.changed', 'user.deleted', 'user.export.requested',
    ]);
  });

  it('subscription.changed upserts the entitlement copy behind the Stripe event guard', async () => {
    const { tx, calls } = recorder();
    await handlers()['subscription.changed']?.(consumed('subscription.changed'), ctx(tx));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain('insert into exams.entitlements');
    expect(calls[0]?.text).toContain('where e.stripe_event_created is null or e.stripe_event_created < excluded.stripe_event_created');
  });

  it('user.deleted erases the user and their exam-artifacts files, tombstones them and reports counts in the same transaction', async () => {
    const { tx, calls } = recorder((text) => (text.includes('count(*)') || text.includes('erase_outbox') ? [{ n: 2 }] : []));
    const erased: string[] = [];
    const artifacts = { ...noArtifacts, erase: async (userId: string) => (erased.push(userId), 3) };
    await handlers(undefined, artifacts)['user.deleted']?.(consumed('user.deleted', { ...eventFixtures['user.deleted'].data, userId: USER }), ctx(tx));
    expect(erased).toEqual([USER]);
    const sql = calls.map((c) => c.text).join('\n');
    for (const table of ['attempts', 'exercise_attempts', 'entitlements']) expect(sql).toContain(`delete from exams.${table} where user_id = $1`);
    expect(sql).toMatch(/insert into "?exams"?\.tombstones/);
    const [event] = outbox(calls);
    expect(event).toMatchObject({ 'detail-type': 'gdpr.erasure.completed', data: { userId: USER, module: 'exams' } });
    expect(Object.keys(event?.data['deletedCounts'] as object).sort()).toEqual(
      ['ai_request_queue', 'attempt_items', 'attempts', 'entitlements', 'exam_artifacts', 'exercise_attempts', 'idempotency_keys', 'outbox', 'review_requests', 'symbolic_queue'],
    );
    expect(event?.data['deletedCounts']).toMatchObject({ exam_artifacts: 3 });
  });

  it('user.deleted throws before reporting or tombstoning when Storage fails, so the row deletes roll back and the message retries', async () => {
    const { tx, calls } = recorder();
    const artifacts = { ...noArtifacts, erase: async () => { throw new Error('storage down'); } };
    await expect(handlers(undefined, artifacts)['user.deleted']?.(consumed('user.deleted'), ctx(tx))).rejects.toThrow('storage down');
    expect(outbox(calls)).toEqual([]);
    expect(calls.some((c) => /tombstones/.test(c.text))).toBe(false);
  });

  it('user.export.requested writes the exams part, then reports it', async () => {
    const writes: string[] = [];
    const { tx, calls } = recorder();
    await handlers(async (key) => void writes.push(key))['user.export.requested']?.(consumed('user.export.requested'), ctx(tx));
    const { exportRequestId } = eventFixtures['user.export.requested'].data;
    expect(writes).toEqual([`staging/${exportRequestId}/exams.json`]);
    expect(outbox(calls)).toMatchObject([{ 'detail-type': 'gdpr.export.part.ready', data: { module: 'exams', s3Key: writes[0] } }]);
  });

  it('user.export.requested does nothing on a replay, and a failed write emits nothing so the message retries', async () => {
    const replay = recorder();
    await handlers()['user.export.requested']?.(consumed('user.export.requested'), ctx(replay.tx, { replayName: 'r', sideEffects: false }));
    expect(replay.calls).toEqual([]);
    const failing = recorder();
    const fail = handlers(async () => { throw new Error('storage down'); })['user.export.requested'];
    await expect(fail?.(consumed('user.export.requested'), ctx(failing.tx))).rejects.toThrow('storage down');
    expect(outbox(failing.calls)).toEqual([]);
  });

  it('config.deployed updates exams.maintenance_state behind the event-time guard', async () => {
    const { tx, calls } = recorder();
    await handlers()['config.deployed']?.(consumed('config.deployed'), ctx(tx));
    expect(calls[0]?.text).toContain('insert into "exams".maintenance_state');
    expect(calls[0]?.values[0]).toBe('exams');
  });

  it('content.unpublished hides the projected item', async () => {
    const { tx, calls } = recorder();
    await handlers()['content.unpublished']?.(consumed('content.unpublished', { itemType: 'examQuestion', itemId: USER, version: 1 }), ctx(tx));
    expect(calls[0]?.text).toContain('update exams.question_bank set unpublished_at = now()');
  });

  it('ai.grading.completed writes the grade back and finalises the exam with the event as cause', async () => {
    const { tx, calls } = recorder((text) => (text.includes('select user_id from exams.attempts') ? [{ user_id: USER }] : text.includes('returning 1') ? [{}] : []));
    const completed = consumed('ai.grading.completed');
    await handlers()['ai.grading.completed']?.(completed, ctx(tx));
    expect(calls.some((c) => c.text.includes('update exams.attempt_items'))).toBe(true);
    expect(calls.some((c) => c.text.includes('for update of a'))).toBe(true);
  });
});
