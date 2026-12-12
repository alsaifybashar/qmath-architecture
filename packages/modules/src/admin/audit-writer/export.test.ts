import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { Actor, ModuleDb } from '../../db.js';
import { AUDIT_COPY_RETENTION_DAYS, exportAuditLog, s3AuditCopyStore } from './export.js';

function fakeDb(count: number, opts: { failMark?: boolean } = {}) {
  const rows = Array.from({ length: count }, (_, i) => ({ seq: i + 1, audit_id: `A${i + 1}`, row_hash: `h${i + 1}`, exported: false }));
  const actors: Actor[] = [];
  const db: ModuleDb = {
    async run(actor, fn) {
      actors.push(actor);
      return fn({
        query: async <R extends object>(text: string, values?: readonly unknown[]) => {
          if (text.includes('mark_audit_exported')) {
            if (opts.failMark) throw new Error('mark failed');
            for (const r of rows) if (r.seq <= Number(values?.[0])) r.exported = true;
            return { rows: [] as R[] };
          }
          const pending = rows.filter((r) => !r.exported).slice(0, Number(values?.[0]));
          return {
            rows: pending.map(({ exported: _, ...r }) => ({ seq: String(r.seq), line: JSON.stringify(r) })) as unknown as R[],
          };
        },
      });
    },
    end: async () => undefined,
  };
  return { db, rows, actors };
}

function memoryStore(fail = false) {
  const objects = new Map<string, string>();
  const put = async (key: string, body: string): Promise<void> => {
    if (fail) throw new Error('s3 down');
    objects.set(key, body);
  };
  return { objects, store: { put } };
}

describe('exportAuditLog', () => {
  it('copies unexported rows in batches as system work and marks each batch after its copy', async () => {
    const { db, rows, actors } = fakeDb(3);
    const { objects, store } = memoryStore();
    await expect(exportAuditLog(db, store, { batchSize: 2 })).resolves.toEqual({ copied: 3, more: false });
    expect([...objects.keys()]).toEqual(['audit/0000000000000000001-0000000000000000002.jsonl', 'audit/0000000000000000003-0000000000000000003.jsonl']);
    const lines = String(objects.get('audit/0000000000000000001-0000000000000000002.jsonl')).trimEnd().split('\n').map((l) => JSON.parse(l));
    expect(lines).toEqual([{ seq: 1, audit_id: 'A1', row_hash: 'h1' }, { seq: 2, audit_id: 'A2', row_hash: 'h2' }]);
    expect(rows.every((r) => r.exported)).toBe(true);
    expect(actors.every((a) => a.kind === 'system')).toBe(true);
  });

  it('writes nothing when every row is already exported', async () => {
    const { objects, store } = memoryStore();
    await expect(exportAuditLog(fakeDb(0).db, store)).resolves.toEqual({ copied: 0, more: false });
    expect(objects.size).toBe(0);
  });

  it('marks nothing when the copy fails, and the next run copies the same rows', async () => {
    const { db, rows } = fakeDb(2);
    await expect(exportAuditLog(db, memoryStore(true).store)).rejects.toThrow('s3 down');
    expect(rows.some((r) => r.exported)).toBe(false);
    const { objects, store } = memoryStore();
    await expect(exportAuditLog(db, store)).resolves.toEqual({ copied: 2, more: false });
    expect([...objects.keys()]).toEqual(['audit/0000000000000000001-0000000000000000002.jsonl']);
  });

  it('re-copies to the same key with the same content when marking failed', async () => {
    const failing = fakeDb(2, { failMark: true });
    const first = memoryStore();
    await expect(exportAuditLog(failing.db, first.store)).rejects.toThrow('mark failed');
    const second = memoryStore();
    await expect(exportAuditLog(fakeDb(2).db, second.store)).resolves.toEqual({ copied: 2, more: false });
    expect([...second.objects]).toEqual([...first.objects]);
  });

  it('starts no batch past the deadline and leaves the rest for the next run', async () => {
    const { db, rows } = fakeDb(5);
    const { objects, store } = memoryStore();
    let t = 0;
    const now = () => (t += 10);
    await expect(exportAuditLog(db, store, { batchSize: 2, deadline: 25, now })).resolves.toEqual({ copied: 4, more: true });
    expect(objects.size).toBe(2);
    expect(rows.filter((r) => !r.exported).map((r) => r.seq)).toEqual([5]);
    await expect(exportAuditLog(db, store, { batchSize: 2 })).resolves.toEqual({ copied: 1, more: false });
  });
});

describe('s3AuditCopyStore', () => {
  it('puts an Object Lock COMPLIANCE object retained long enough for the bucket policy', async () => {
    const sent: { input: Record<string, unknown> }[] = [];
    const client = { send: async (command: { input: Record<string, unknown> }) => void sent.push(command) } as unknown as S3Client;
    await s3AuditCopyStore(client, 'qmath-prod-audit', () => 0).put('audit/k.jsonl', 'x\n');
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'qmath-prod-audit',
      Key: 'audit/k.jsonl',
      Body: 'x\n',
      ChecksumAlgorithm: 'SHA256',
      ObjectLockMode: 'COMPLIANCE',
      ObjectLockRetainUntilDate: new Date(AUDIT_COPY_RETENTION_DAYS * 86_400_000),
    });
    expect(AUDIT_COPY_RETENTION_DAYS).toBeGreaterThanOrEqual(730);
  });

  it('propagates an S3 failure so the batch is not marked', async () => {
    const client = { send: async () => Promise.reject(new Error('AccessDenied')) } as unknown as S3Client;
    await expect(s3AuditCopyStore(client, 'b').put('audit/k.jsonl', 'x')).rejects.toThrow('AccessDenied');
  });
});
