import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { EventContractError } from '@qmath/events';
import type { Sql } from '@qmath/events';
import {
  emitContentPublished,
  emitContentUnpublished,
  emitErasureCompleted,
  emitExportPartReady,
  emitLessonCompleted,
} from './producers.js';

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

const lesson = eventFixtures['lesson.completed'].data;

describe('content producers', () => {
  it.each([
    ['content.published', (tx: Sql) => emitContentPublished(tx, eventFixtures['content.published'].data, CTX), eventFixtures['content.published'].data],
    ['content.unpublished', (tx: Sql) => emitContentUnpublished(tx, eventFixtures['content.unpublished'].data, CTX), eventFixtures['content.unpublished'].data],
    ['lesson.completed', (tx: Sql) => emitLessonCompleted(tx, lesson, CTX), lesson],
    [
      'gdpr.erasure.completed',
      (tx: Sql) => emitErasureCompleted(tx, { erasureRequestId: 'ers_01JF9A0001', userId: USER, deletedCounts: { progress: 3 } }, CTX),
      { erasureRequestId: 'ers_01JF9A0001', userId: USER, module: 'content', deletedCounts: { progress: 3 } },
    ],
    [
      'gdpr.export.part.ready',
      (tx: Sql) => emitExportPartReady(tx, { exportRequestId: 'exp_01JF9A0002', s3Key: 'staging/exp_01JF9A0002/content.json', bytes: 10 }, CTX),
      { exportRequestId: 'exp_01JF9A0002', module: 'content', s3Key: 'staging/exp_01JF9A0002/content.json', bytes: 10 },
    ],
  ])('writes %s to content.outbox on the caller transaction', async (detailType, emit, data) => {
    const { tx, rows } = recorder();
    const eventId = await emit(tx);
    expect(eventId).toBe(CTX.eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toContain('insert into "content".outbox');
    const [id, source, type, json] = rows[0]?.values ?? [];
    expect([id, source, type]).toEqual([CTX.eventId, 'qmath.content', detailType]);
    const envelope = JSON.parse(String(json)) as { data: unknown; meta: { producer: string; correlationId: string } };
    expect(envelope.data).toEqual(data);
    expect(envelope.meta).toMatchObject({ producer: 'content', correlationId: CTX.correlationId });
  });

  it('rejects data that breaks the contract and writes nothing', async () => {
    const { tx, rows } = recorder();
    await expect(emitContentPublished(tx, { ...eventFixtures['content.published'].data, locales: [] }, CTX)).rejects.toBeInstanceOf(EventContractError);
    await expect(emitLessonCompleted(tx, { ...lesson, userId: 'not-a-ulid' }, CTX)).rejects.toBeInstanceOf(EventContractError);
    expect(rows).toHaveLength(0);
  });
});
