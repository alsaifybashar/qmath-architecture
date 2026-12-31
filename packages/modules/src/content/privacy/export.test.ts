import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { drainQueue } from '@qmath/events';
import type { ConsumedEvent, Database, HandlerContext, Sql } from '@qmath/events';
import type { PutObjectCommand } from '@aws-sdk/client-s3';
import { contentExportHandler, s3ExportWriter } from './export.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const KEY = 'staging/exp_01JF9A0002/content.json';
const fixture = eventFixtures['user.export.requested'];
const event = { detailType: 'user.export.requested', source: 'qmath.profile', meta: fixture.meta, data: fixture.data } as ConsumedEvent<'user.export.requested'>;

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

function storage(fail = false) {
  const objects = new Map<string, string>();
  const write = async (key: string, body: string) => {
    if (fail) throw new Error('storage down');
    objects.set(key, body);
  };
  return { objects, write };
}

const ctx = (tx: Sql): HandlerContext => ({ tx, replayName: null, sideEffects: true });
const outboxEnvelopes = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('"content".outbox')).map((c) => JSON.parse(String(c.values[3])) as { data: unknown; meta: Record<string, string> });

describe('contentExportHandler', () => {
  it('writes the user content data to the staging key, then emits gdpr.export.part.ready with its size', async () => {
    const { tx, calls } = recorder((text) =>
      text.includes('content.progress') ? [{ lesson_id: '01JF9C0000000000000000000A', status: 'completed' }]
      : text.includes('content.lesson_notes') ? [{ lesson_id: '01JF9C0000000000000000000A', note: 'Remember <b>this</b>' }]
      : text.includes('content.book_') ? []
      : [{ tier: 'premium', status: 'active' }],
    );
    const { objects, write } = storage();
    await contentExportHandler(write)(event, ctx(tx));

    const body = objects.get(KEY) ?? '';
    expect(JSON.parse(body)).toEqual({
      module: 'content',
      progress: [{ lesson_id: '01JF9C0000000000000000000A', status: 'completed' }],
      notes: [{ lesson_id: '01JF9C0000000000000000000A', note: 'Remember <b>this</b>' }],
      bookAnnotations: [],
      bookPositions: [],
      entitlement: { tier: 'premium', status: 'active' },
    });
    const reads = calls.filter((c) => c.text.trimStart().startsWith('select'));
    for (const c of reads) expect(c.values).toEqual([USER]);

    const [ready] = outboxEnvelopes(calls);
    expect(ready?.data).toEqual({ exportRequestId: 'exp_01JF9A0002', module: 'content', s3Key: KEY, bytes: Buffer.byteLength(body) });
    expect(ready?.meta.causationId).toBe(fixture.meta.eventId);
    expect(ready?.meta.correlationId).toBe(fixture.meta.correlationId);
  });

  it('still writes a part for a user with no content data, so the export can complete', async () => {
    const { tx, calls } = recorder();
    const { objects, write } = storage();
    await contentExportHandler(write)(event, ctx(tx));
    expect(JSON.parse(objects.get(KEY) ?? '')).toEqual({ module: 'content', progress: [], notes: [], bookAnnotations: [], bookPositions: [], entitlement: null });
    expect(outboxEnvelopes(calls)).toHaveLength(1);
  });

  it('is idempotent on redelivery: the same object is overwritten and the same part is reported', async () => {
    const { tx, calls } = recorder();
    const { objects, write } = storage();
    await contentExportHandler(write)(event, ctx(tx));
    await contentExportHandler(write)(event, ctx(tx));
    expect([...objects.keys()]).toEqual([KEY]);
    const [first, second] = outboxEnvelopes(calls);
    expect(second?.data).toEqual(first?.data);
  });

  it('emits nothing when the storage write fails, so the transaction rolls back and the message is retried', async () => {
    const { tx, calls } = recorder();
    await expect(contentExportHandler(storage(true).write)(event, ctx(tx))).rejects.toThrow('storage down');
    expect(outboxEnvelopes(calls)).toHaveLength(0);
  });

  it('writes and emits nothing on a replay', async () => {
    const { tx, calls } = recorder();
    const { objects, write } = storage();
    await contentExportHandler(write)(event, { tx, replayName: 'rp_1', sideEffects: false });
    expect(objects.size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('is never called for a tombstoned user: the drain drops the event before any export is written', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.includes('read_events(')) {
        return [{ msg_id: '1', read_ct: 1, headers: null, message: { source: 'qmath.profile', 'detail-type': 'user.export.requested', meta: fixture.meta, data: fixture.data } }];
      }
      if (text.includes('processed_events')) return [{ event_id: fixture.meta.eventId }];
      if (text.includes('.tombstones')) return [{ x: 1 }];
      return [];
    });
    const db: Database = { query: (text, values) => tx.query(text, values), transaction: (fn) => fn(tx) };
    const { objects, write } = storage();
    const result = await drainQueue({ db, module: 'content', handlers: { 'user.export.requested': contentExportHandler(write) } });
    expect(result.tombstoned).toBe(1);
    expect(objects.size).toBe(0);
    expect(outboxEnvelopes(calls)).toHaveLength(0);
  });
});

describe('s3ExportWriter', () => {
  const env = { SUPABASE_S3_ENDPOINT: 'https://storage.example.test/storage/v1/s3', SUPABASE_S3_ACCESS_KEY_ID: 'id', SUPABASE_S3_SECRET_ACCESS_KEY: 'secret' };

  it('puts the part into the private gdpr-exports bucket', async () => {
    const sent: PutObjectCommand[] = [];
    await s3ExportWriter(env, async (c) => sent.push(c))(KEY, '{}');
    expect(sent[0]?.input).toEqual({ Bucket: 'gdpr-exports', Key: KEY, Body: '{}', ContentType: 'application/json' });
  });

  it.each(['SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_ACCESS_KEY_ID', 'SUPABASE_S3_SECRET_ACCESS_KEY'])('fails closed without %s', async (name) => {
    const sent: PutObjectCommand[] = [];
    await expect(s3ExportWriter({ ...env, [name]: '' }, async (c) => sent.push(c))(KEY, '{}')).rejects.toThrow('not configured');
    expect(sent).toHaveLength(0);
  });
});
