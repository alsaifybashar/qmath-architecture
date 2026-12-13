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

describe('billing producers (events.md §5)', () => {
  it.each([
    ['subscription.changed', (tx: Sql) => p.emitSubscriptionChanged(tx, eventFixtures['subscription.changed'].data, CTX), eventFixtures['subscription.changed'].data],
    ['payment.failed', (tx: Sql) => p.emitPaymentFailed(tx, eventFixtures['payment.failed'].data, CTX), eventFixtures['payment.failed'].data],
    ['refund.issued', (tx: Sql) => p.emitRefundIssued(tx, eventFixtures['refund.issued'].data, CTX), eventFixtures['refund.issued'].data],
    [
      'gdpr.erasure.completed',
      (tx: Sql) => p.emitErasureCompleted(tx, { erasureRequestId: 'ers_01JF9A0001', userId: USER, deletedCounts: { customers: 1 } }, CTX),
      { erasureRequestId: 'ers_01JF9A0001', userId: USER, module: 'billing', deletedCounts: { customers: 1 } },
    ],
    [
      'gdpr.export.part.ready',
      (tx: Sql) => p.emitExportPartReady(tx, { exportRequestId: 'exp_01JF9A0002', s3Key: 'staging/exp_01JF9A0002/billing.json', bytes: 10 }, CTX),
      { exportRequestId: 'exp_01JF9A0002', module: 'billing', s3Key: 'staging/exp_01JF9A0002/billing.json', bytes: 10 },
    ],
  ])('writes %s to billing.outbox on the caller transaction', async (detailType, emit, data) => {
    const { tx, rows } = recorder();
    expect(await emit(tx)).toBe(CTX.eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain('insert into "billing".outbox');
    const [id, source, type, json] = rows[0]?.values ?? [];
    expect([id, source, type]).toEqual([CTX.eventId, 'qmath.billing', detailType]);
    expect((JSON.parse(String(json)) as { data: unknown }).data).toEqual(data);
  });

  it('rejects data that breaks the contract and writes nothing', async () => {
    const { tx, rows } = recorder();
    await expect(p.emitRefundIssued(tx, { ...eventFixtures['refund.issued'].data, currency: 'sek' }, CTX)).rejects.toBeInstanceOf(EventContractError);
    await expect(p.emitPaymentFailed(tx, { ...eventFixtures['payment.failed'].data, email: 'a@b.se' } as never, CTX)).rejects.toBeInstanceOf(EventContractError);
    expect(rows).toHaveLength(0);
  });
});
