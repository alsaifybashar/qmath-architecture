import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { EventContractError } from '@qmath/events';
import type { Sql } from '@qmath/events';
import * as p from './producers.js';

const CTX = { correlationId: '01JF8Y3K5M7Q9R2T4V6X8Y0A1B', eventId: '01JF9A99K5M7Q9R2T4V6X8Y0A1', occurredAt: new Date('2026-12-01T10:00:00Z') };
const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder() {
  const rows: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      rows.push({ text, values });
      return { rows: [] as R[] };
    },
  };
  return { tx, rows };
}


describe('tutor producers (events.md §5)', () => {
  it.each([
    ['tutor.question.answered', (tx: Sql) => p.emitQuestionAnswered(tx, eventFixtures['tutor.question.answered'].data, CTX), eventFixtures['tutor.question.answered'].data],
    ['tutor.feedback.given', (tx: Sql) => p.emitFeedbackGiven(tx, eventFixtures['tutor.feedback.given'].data, CTX), eventFixtures['tutor.feedback.given'].data],
    ['ai.grading.completed', (tx: Sql) => p.emitGradingCompleted(tx, eventFixtures['ai.grading.completed'].data, CTX), eventFixtures['ai.grading.completed'].data],
    ['ai.quota.exceeded', (tx: Sql) => p.emitQuotaExceeded(tx, eventFixtures['ai.quota.exceeded'].data, CTX), eventFixtures['ai.quota.exceeded'].data],
    ['ai.spend.threshold.crossed', (tx: Sql) => p.emitSpendThresholdCrossed(tx, eventFixtures['ai.spend.threshold.crossed'].data, CTX), eventFixtures['ai.spend.threshold.crossed'].data],
    ['ai.circuit.changed', (tx: Sql) => p.emitCircuitChanged(tx, eventFixtures['ai.circuit.changed'].data, CTX), eventFixtures['ai.circuit.changed'].data],
    ['ai.cap.changed', (tx: Sql) => p.emitCapChanged(tx, eventFixtures['ai.cap.changed'].data, CTX), eventFixtures['ai.cap.changed'].data],
    [
      'gdpr.erasure.completed',
      (tx: Sql) => p.emitErasureCompleted(tx, { erasureRequestId: 'ers_01JF9A0001', userId: USER, deletedCounts: { messages: 3 } }, CTX),
      { erasureRequestId: 'ers_01JF9A0001', userId: USER, module: 'tutor', deletedCounts: { messages: 3 } },
    ],
    [
      'gdpr.export.part.ready',
      (tx: Sql) => p.emitExportPartReady(tx, { exportRequestId: 'exp_01JF9A0002', s3Key: 'staging/exp_01JF9A0002/tutor.json', bytes: 10 }, CTX),
      { exportRequestId: 'exp_01JF9A0002', module: 'tutor', s3Key: 'staging/exp_01JF9A0002/tutor.json', bytes: 10 },
    ],
  ])('writes %s to tutor.outbox on the caller transaction', async (detailType, emit, data) => {
    const { tx, rows } = recorder();
    expect(await emit(tx)).toBe(CTX.eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain('insert into "tutor".outbox');
    const [id, source, type, json] = rows[0]?.values ?? [];
    expect([id, source, type]).toEqual([CTX.eventId, 'qmath.tutor', detailType]);
    const envelope = JSON.parse(String(json)) as { data: unknown; meta: { producer: string } };
    expect(envelope.data).toEqual(data);
    expect(envelope.meta.producer).toBe('tutor');
  });

  it('rejects data that breaks the contract (free text, unknown fields) and writes nothing', async () => {
    const { tx, rows } = recorder();
    await expect(p.emitQuestionAnswered(tx, { ...eventFixtures['tutor.question.answered'].data, question: 'hi' } as never, CTX)).rejects.toBeInstanceOf(EventContractError);
    await expect(p.emitQuotaExceeded(tx, { ...eventFixtures['ai.quota.exceeded'].data, userId: 'not-a-ulid' }, CTX)).rejects.toBeInstanceOf(EventContractError);
    expect(rows).toHaveLength(0);
  });
});
