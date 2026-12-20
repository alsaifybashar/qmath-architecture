import { GetObjectCommand, type DeleteObjectsCommand, type PutObjectCommand } from '@aws-sdk/client-s3';
import { assertPublishable } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { archiveKey, assembleExports, expireExports, runExportJob, s3ExportStore, type ExportStore } from './exports.js';
import { unzip } from './zip.test-helper.js';

const REQ = '01JTESTEXP0RT0000000000000A';
const USER = '01JTESTVSER00000000000000A';
const NOW = new Date('2026-12-20T10:00:00.456Z');
const EXPIRES = new Date('2026-12-27T10:00:00Z');
const tracker = { request_id: REQ, user_id: USER, participants: ['billing', 'content'] };

function memoryStore(objects: Record<string, string> = {}, failOn?: 'get' | 'put' | 'delete') {
  const files = new Map(Object.entries(objects).map(([k, v]) => [k, Buffer.from(v)]));
  const fail = (op: string) => {
    if (failOn === op) throw new Error(`storage ${op} failed`);
  };
  const store: ExportStore = {
    async get(key) {
      fail('get');
      const body = files.get(key);
      if (!body) throw new Error(`NoSuchKey ${key}`);
      return body;
    },
    async put(key, body) {
      fail('put');
      files.set(key, Buffer.from(body));
    },
    async delete(keys) {
      fail('delete');
      keys.forEach((k) => files.delete(k));
    },
    sign: async (key, ttl) => `https://storage.test/${key}?ttl=${ttl}`,
  };
  return { store, files };
}

const parts = { [`staging/${REQ}/billing.json`]: '{"module":"billing"}', [`staging/${REQ}/content.json`]: '{"module":"content"}' };

function setup(options: { marked?: boolean; due?: unknown[] } = {}) {
  return fakeDb((text) => {
    if (text.includes("status = 'PROCESSING' and participants <@")) return [tracker];
    if (text.includes("set status = 'READY'")) return options.marked === false ? [] : [{ expires_at: EXPIRES }];
    if (text.includes("status = 'READY' and expires_at <= now()")) return options.due ?? [];
    if (text.includes('from profile.users')) return [{ user_id: USER, display_name: 'Synthetic' }];
    return [];
  });
}

describe('assembleExports', () => {
  it('zips the parts with profile.json and a README, then sets READY for 7 days and emits user.export.ready in that transaction', async () => {
    const { db, calls } = setup();
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 1, assembleFailed: 0 });

    const archive = unzip(files.get(archiveKey(REQ)) as Buffer);
    expect(Object.keys(archive)).toEqual(['README.txt', 'profile.json', 'billing.json', 'content.json']);
    expect(archive['billing.json']).toBe('{"module":"billing"}');
    expect(JSON.parse(archive['profile.json'] ?? '')).toMatchObject({ module: 'profile', user: { user_id: USER } });
    expect(archive['README.txt']).toMatch(/GDPR Art\. 15[\s\S]*GDPR art\. 15/);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);

    const select = calls.find((c) => c.text.includes('participants <@'));
    expect(select?.text).toContain("e.kind = 'erasure' and e.status in ('IN_PROGRESS', 'COMPLETED')");
    const mark = calls.find((c) => c.text.includes("set status = 'READY'"));
    expect(mark?.values).toEqual([REQ, NOW, 7]);
    expect(mark?.text).toContain("status = 'PROCESSING'");
    const outbox = calls.filter((c) => c.text.includes('.outbox'));
    expect(outbox).toHaveLength(1);
    const envelope = assertPublishable('profile', JSON.parse(String(outbox[0]?.values[3])));
    expect(envelope['detail-type']).toBe('user.export.ready');
    expect(envelope.data).toEqual({ exportRequestId: REQ, userId: USER, expiresAt: '2026-12-27T10:00:00Z' });
  });

  it('leaves the tracker PROCESSING when a part cannot be read, so the next run retries', async () => {
    const { db, calls } = setup();
    const { store, files } = memoryStore({ [`staging/${REQ}/billing.json`]: '{}' });
    const errors: string[] = [];
    expect(await assembleExports({ db, exports: store, now: () => NOW, onError: (id) => errors.push(id) })).toEqual({ assembled: 0, assembleFailed: 1 });
    expect(errors).toEqual([REQ]);
    expect(files.has(archiveKey(REQ))).toBe(false);
    expect(calls.some((c) => c.text.includes("set status = 'READY'") || c.text.includes('.outbox'))).toBe(false);
  });

  it('leaves the tracker PROCESSING when the archive cannot be written', async () => {
    const { db, calls } = setup();
    const { store } = memoryStore(parts, 'put');
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 1 });
    expect(calls.some((c) => c.text.includes("set status = 'READY'"))).toBe(false);
  });

  it('deletes the archive again when the tracker changed meanwhile (an erasure started), and emits nothing', async () => {
    const { db, calls } = setup({ marked: false });
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(false);
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });

  it('starts no work after its deadline', async () => {
    const { db } = setup();
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW }, Date.now() - 1)).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(false);
  });
});

describe('expireExports', () => {
  it('deletes the parts and the archive of exports past expires_at, then marks them EXPIRED', async () => {
    const { db, calls } = setup({ due: [tracker] });
    const { store, files } = memoryStore({ ...parts, [archiveKey(REQ)]: 'zip', 'staging/OTHER/billing.json': '{}' });
    expect(await expireExports({ db, exports: store })).toEqual({ expired: 1, expireFailed: 0 });
    expect([...files.keys()]).toEqual(['staging/OTHER/billing.json']);
    const mark = calls.find((c) => c.text.includes("set status = 'EXPIRED'"));
    expect(mark?.values).toEqual([REQ]);
    expect(mark?.text).toContain("status = 'READY'");
  });

  it('keeps the tracker READY when Storage fails, so the next run retries', async () => {
    const { db, calls } = setup({ due: [tracker] });
    const { store } = memoryStore({}, 'delete');
    const errors: unknown[] = [];
    expect(await expireExports({ db, exports: store, onError: (id, e) => errors.push([id, (e as Error).message]) })).toEqual({ expired: 0, expireFailed: 1 });
    expect(errors).toEqual([[REQ, 'storage delete failed']]);
    expect(calls.some((c) => c.text.includes("set status = 'EXPIRED'"))).toBe(false);
  });

  it('runs after assembly in the gdpr-exports job', async () => {
    const { db } = setup({ due: [tracker] });
    const { store } = memoryStore(parts);
    expect(await runExportJob({ db, exports: store, now: () => NOW })).toEqual({ assembled: 1, assembleFailed: 0, expired: 1, expireFailed: 0 });
  });
});

describe('s3ExportStore', () => {
  const env = { SUPABASE_S3_ENDPOINT: 'http://127.0.0.1:54321/storage/v1/s3', SUPABASE_S3_ACCESS_KEY_ID: 'k', SUPABASE_S3_SECRET_ACCESS_KEY: 's' };

  it('reads, writes and deletes in the private gdpr-exports bucket', async () => {
    const sent: unknown[] = [];
    const store = s3ExportStore(env, async (command) => {
      sent.push(command);
      return command instanceof GetObjectCommand ? { Body: { transformToByteArray: async () => new Uint8Array([1]) } } : {};
    });
    expect(await store.get('staging/x/billing.json')).toEqual(new Uint8Array([1]));
    await store.put('exports/x.zip', new Uint8Array([2]));
    await store.delete(['a', 'b']);
    expect(sent[0]).toBeInstanceOf(GetObjectCommand);
    expect((sent[1] as PutObjectCommand).input).toEqual({ Bucket: 'gdpr-exports', Key: 'exports/x.zip', Body: new Uint8Array([2]), ContentType: 'application/zip' });
    expect((sent[2] as DeleteObjectsCommand).input).toEqual({ Bucket: 'gdpr-exports', Delete: { Objects: [{ Key: 'a' }, { Key: 'b' }], Quiet: true } });
  });

  it('fails a delete that Storage reports as partly failed', async () => {
    const store = s3ExportStore(env, async () => ({ Errors: [{ Key: 'a' }] }));
    await expect(store.delete(['a'])).rejects.toThrow('delete failed for 1 objects');
  });

  it('presigns a GET of the archive for the given seconds', async () => {
    const url = new URL(await s3ExportStore(env).sign(archiveKey(REQ), 900));
    expect(url.pathname).toBe(`/storage/v1/s3/gdpr-exports/exports/qmath-export-${REQ}.zip`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
  });

  it('answers 503 DEPENDENCY_UNAVAILABLE when unconfigured', async () => {
    const store = s3ExportStore({});
    await expect(store.sign('k', 900)).rejects.toBeInstanceOf(ProblemError);
    await expect(store.get('k')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});
